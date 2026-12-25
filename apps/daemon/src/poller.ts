import { loadAttachments } from "./attachments.js";
import { directProvider, splitModel } from "./config.js";
import { readFile } from "node:fs/promises";
import type { Flow, ReplayReport, ReplayResult, Vars } from "@intent-agent/protocol/flow";
import { MODEL_CHAIN, runTask, type RunEventKind, type Usage } from "./agent.js";
import { buildPrompt, extractApproval, extractAttention, extractJson, notFiled, type TaskMode } from "./markers.js";
import { findLatestScreenshot, sendAttentionEmail } from "./notify.js";
import { ensureChrome } from "./chrome.js";
import type { Finding } from "@intent-agent/protocol/finding";
import { isIrreversible } from "@intent-agent/protocol/flow";
import { proveFindings } from "./prove.js";
import { clearRecording, readFindings, readRecording, recordedFlow } from "./recording.js";
import { replayFindings, runReplay, summarizeReplay, type RepairOutcome } from "./replay.js";
import { browserTool, guardBrowser } from "./tool-client.js";

const CLOUD_API_URL = process.env.CLOUD_API_URL ?? "http://localhost:3000";
const DEVICE_ID = process.env.DEVICE_ID ?? "laptop-1";
const POLL_INTERVAL_MS = Number(process.env.POLL_INTERVAL_MS ?? 3000);
const DASHBOARD_SECRET = process.env.DASHBOARD_SECRET;

function authHeaders(extra?: Record<string, string>): Record<string, string> {
  return { ...extra, ...(DASHBOARD_SECRET ? { Authorization: `Bearer ${DASHBOARD_SECRET}` } : {}) };
}

type CloudTask = {
  id: string;
  prompt: string;
  sessionId?: string;
  attachments?: string[];
  mode?: TaskMode;
  outputSchema?: string;
  requireApproval?: boolean;
  // Set on a replay: the saved flow to run and the values for its variables.
  flowId?: string;
  flow?: Flow;
  vars?: Vars;
};
type TaskStatus = "completed" | "failed" | "needs_attention" | "awaiting_approval";

type ReportExtras = {
  attentionScreenshotUrl?: string;
  model?: string;
  usage?: Usage;
  resultJson?: unknown;
  // What the run did, as a flow that can be saved and replayed.
  recording?: Flow;
  replay?: ReplayReport;
};

async function reportResult(
  id: string,
  status: TaskStatus,
  output: string,
  sessionId?: string,
  extras: ReportExtras = {},
  attempts = 3,
): Promise<void> {
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const res = await fetch(`${CLOUD_API_URL}/api/tasks/${id}`, {
        method: "PATCH",
        headers: authHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ status, output, sessionId, ...extras }),
      });
      if (!res.ok) throw new Error(`report failed with status ${res.status}`);
      return;
    } catch (err) {
      if (attempt === attempts) throw err;
      // A connection that's been idle for the whole task duration can be dead in the
      // client's keep-alive pool; retrying opens a fresh one instead of reusing it.
      await new Promise((resolve) => setTimeout(resolve, 500 * attempt));
    }
  }
}

// Events are posted one at a time, in order: concurrent posts can land out of order and scramble the trail.
let eventQueue: Promise<void> = Promise.resolve();

function postEvent(taskId: string, kind: RunEventKind, message: string): void {
  eventQueue = eventQueue.then(() =>
    fetch(`${CLOUD_API_URL}/api/tasks/${taskId}/events`, {
      method: "POST",
      headers: authHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ kind, message }),
    })
      .then((res) => {
        if (!res.ok) console.error(`[poller] event post for ${taskId} rejected with status ${res.status}`);
      })
      .catch((err) => console.error(`[poller] failed to post event for ${taskId}`, err)),
  );
}

// The model is instructed to end its response with a line starting "NEEDS_ATTENTION:" when it's
// genuinely stuck (see opencode.jsonc's browser agent prompt). Detection is done in markers.ts, not
// left to the model to "remember to call a tool" -- deterministic and daemon-owned.

async function uploadScreenshot(taskId: string, taskStartedAt: number, worker: string): Promise<string | undefined> {
  const path = await findLatestScreenshot(taskStartedAt, worker);
  if (!path) return undefined;
  try {
    const bytes = await readFile(path);
    const form = new FormData();
    const jpg = path.endsWith(".jpg");
    form.append("file", new Blob([bytes], { type: jpg ? "image/jpeg" : "image/png" }), `attention-${taskId}.${jpg ? "jpg" : "png"}`);
    const res = await fetch(`${CLOUD_API_URL}/api/uploads`, { method: "POST", headers: authHeaders(), body: form });
    if (!res.ok) return undefined;
    const data: { url: string } = await res.json();
    return data.url;
  } catch (err) {
    console.error(`[poller] failed to upload attention screenshot for ${taskId}`, err);
    return undefined;
  }
}

let chromeOutage = false;

// Claims the next queued task, or returns undefined when there is none (or the browser is down).
async function claim(): Promise<CloudTask | undefined> {
  // Don't claim a task the browser can't run: while Chrome is down (and can't be restarted) tasks
  // stay queued instead of each failing, and the user is told once per outage.
  try {
    await ensureChrome();
    chromeOutage = false;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (!chromeOutage) {
      chromeOutage = true;
      console.error(`[poller] not taking tasks: ${message}`);
      await sendAttentionEmail({ taskId: "-", prompt: "Browser unavailable", description: `${message}\nQueued tasks will wait until Chrome is back.`, taskStartedAt: Date.now(), kind: "Paused" });
    }
    return undefined;
  }
  const res = await fetch(`${CLOUD_API_URL}/api/tasks/next?device=${DEVICE_ID}`, { headers: authHeaders() });
  if (res.status === 204) return undefined;
  if (!res.ok) {
    console.error(`poll failed: ${res.status}`);
    return undefined;
  }
  return (await res.json()) as CloudTask;
}

// Replays a saved flow. Repairs need a model that works in the same browser tool as the replay,
// which is what the direct engine does; without one a step that can't be found is simply reported.
async function runFlowTask(task: CloudTask, worker: string): Promise<void> {
  const startedAt = Date.now();
  const vars = task.vars ?? {};
  const onEvent = (kind: RunEventKind, message: string) => postEvent(task.id, kind, message);
  const models = process.env.INTENT_FLOW_REPAIR !== "0" ? MODEL_CHAIN.filter((m) => directProvider(splitModel(m)[0])?.key) : [];

  const repair = async (prompt: string): Promise<RepairOutcome> => {
    const since = Date.now();
    await guardBrowser(worker, true);
    try {
      const r = await runTask(prompt, undefined, onEvent, [], { models, engine: "direct", includeContext: false, worker });
      return { output: r.output, usage: r.usage, model: r.model, recorded: await readRecording(worker, since) };
    } finally {
      await guardBrowser(worker, false);
    }
  };

  let status: TaskStatus = "failed";
  let output: string;
  let extras: ReportExtras = {};
  try {
    if (!task.flow) throw new Error("The saved flow no longer exists");
    const flow = task.flow;
    await clearRecording(worker);
    const { report, repaired, usage, model } = await runReplay(flow, vars, !!task.requireApproval, {
      onEvent,
      repair: models.length ? repair : undefined,
      replay: async (args, onStep) => {
        const out = await browserTool(worker).call("replay", args, onStep);
        if (out.startsWith("Error:")) throw new Error(out.slice(7));
        return JSON.parse(out) as ReplayResult;
      },
    });
    status = report.status === "passed" ? "completed" : report.status === "paused" ? "awaiting_approval" : "failed";
    output = summarizeReplay(report, flow.checks.length);
    extras = { replay: report, usage, model, recording: repaired };
    if (task.mode === "qa") extras.resultJson = replayFindings(flow, vars, report);
    if (status !== "completed") extras.attentionScreenshotUrl = await uploadScreenshot(task.id, startedAt, worker);
  } catch (err) {
    output = err instanceof Error ? err.message : String(err);
  }
  await clearRecording(worker);
  console.log(`[poller] replay ${task.id} ${status}: ${output}`);
  await reportResult(task.id, status, output, undefined, extras).catch((err) => console.error(`[poller] replay ${task.id} finished but could not report the result`, err));
  if (status === "failed") await sendAttentionEmail({ taskId: task.id, prompt: task.prompt, description: output, dashboardUrl: `${CLOUD_API_URL}/`, taskStartedAt: startedAt, kind: "Failed", worker });
}

// Bugs filed during a dashboard test are proven in the user's own Chrome, with its logins, and against
// whatever address they gave. Steps that send, pay or delete are therefore not repeated unless the site
// runs on this machine or INTENT_QA_REPEAT=1 says it is a test copy.
async function proveInPlace(task: CloudTask, worker: string, model: string, report: { findings?: Finding[] } | undefined): Promise<{ report: { findings?: Finding[] }; usage?: Usage }> {
  const filed = await readFindings(worker);
  const remarks = notFiled(report?.findings, filed.map((f) => f.title));
  if (!filed.length || !directProvider(splitModel(model)[0])?.key) return { report: { ...report, findings: [...filed, ...remarks] } };
  const entries = await readRecording(worker);
  const local = (url?: string) => !!url && URL.canParse(url) && /^(localhost|127\.|\[::1\]|.*\.(local|test|localhost)$)/.test(new URL(url).hostname);
  const commits = (f: Finding) => entries.some((e) => e.type === "step" && (!f.at || e.at <= f.at) && ["click", "click_text", "press"].includes(e.step.do) && isIrreversible(e.step.target?.kind, e.step.target?.label ?? e.step.value));
  const safe = filed.filter((f) => !task.requireApproval && (process.env.INTENT_QA_REPEAT === "1" || local(f.url) || !commits(f)));
  const skipped = filed.filter((f) => !safe.includes(f)).map((f): Finding => ({ ...f, proof: { verdict: "unproven", why: "not repeated: the steps send, pay for or delete something (INTENT_QA_REPEAT=1 allows it)", replays: { seen: 0, tried: 0 }, ms: 0 } }));
  const proved = await proveFindings(safe, { workers: [worker], model, entries, goal: task.prompt, fresh: false, onEvent: (kind, message) => postEvent(task.id, kind, message) });
  return { report: { ...report, findings: [...proved.findings, ...skipped, ...remarks] }, usage: proved.usage };
}

// Runs one claimed task on the given worker (its own browser tab) and reports the outcome.
async function runClaimed(task: CloudTask, worker: string): Promise<void> {
  if (task.flowId) return runFlowTask(task, worker);
  console.log(
    `[poller] running task ${task.id}${worker ? ` on ${worker}` : ""}${task.sessionId ? ` (continuing session ${task.sessionId})` : ""}: ${task.prompt}`,
  );

  const taskStartedAt = Date.now();
  let output: string;
  let sessionId: string | undefined;
  let model: string;
  let usage: Usage;
  await clearRecording(worker);
  // Where a person has to approve the last step, the page's own "are you sure?" is not the agent's to answer.
  if (task.requireApproval) await guardBrowser(worker, true);
  try {
    const result = await runTask(
      buildPrompt(task.prompt, {
        mode: task.mode,
        outputSchema: task.outputSchema,
        requireApproval: task.requireApproval,
      }),
      task.sessionId,
      (kind, message) => postEvent(task.id, kind, message),
      await loadAttachments(task.attachments ?? [], CLOUD_API_URL, authHeaders()),
      { includeContext: task.mode !== "qa", worker, testing: task.mode === "qa" },
    );
    output = result.output;
    sessionId = result.sessionId;
    model = result.model;
    usage = result.usage;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[poller] task ${task.id} failed: ${message}`);
    if (task.requireApproval) await guardBrowser(worker, false).catch(() => {});
    await reportResult(task.id, "failed", message, task.sessionId).catch((reportErr) =>
      console.error(`[poller] also failed to report failure for ${task.id}`, reportErr),
    );
    // Unattended runs: a failure is as worth knowing about as a block.
    await sendAttentionEmail({ taskId: task.id, prompt: task.prompt, description: `The task failed: ${message}`, dashboardUrl: `${CLOUD_API_URL}/`, taskStartedAt, kind: "Failed", worker });
    return;
  }

  const attentionDescription = extractAttention(output);
  const approvalDescription = attentionDescription ? undefined : extractApproval(output);
  const wantsJson = task.mode === "qa" || Boolean(task.outputSchema?.trim());
  let resultJson = wantsJson ? extractJson(output) : undefined;
  if (task.requireApproval) await guardBrowser(worker, false).catch(() => {});
  if (task.mode === "qa") {
    const p = await proveInPlace(task, worker, model, resultJson as { findings?: Finding[] } | undefined);
    resultJson = p.report;
    if (p.usage) usage = { ...usage, inputTokens: usage.inputTokens + p.usage.inputTokens, outputTokens: usage.outputTokens + p.usage.outputTokens, cost: usage.cost + p.usage.cost };
  }
  const recording = await recordedFlow(worker, task.vars);
  await clearRecording(worker); // it holds what was typed into forms
  const base: ReportExtras = { model, usage, ...(resultJson !== undefined ? { resultJson } : {}), ...(recording ? { recording } : {}) };

  try {
    if (approvalDescription) {
      const screenshotUrl = await uploadScreenshot(task.id, taskStartedAt, worker);
      await reportResult(task.id, "awaiting_approval", output, sessionId, { ...base, attentionScreenshotUrl: screenshotUrl });
      console.log(`[poller] task ${task.id} awaiting approval: ${approvalDescription}`);
    } else if (attentionDescription) {
      const screenshotUrl = await uploadScreenshot(task.id, taskStartedAt, worker);
      await reportResult(task.id, "needs_attention", output, sessionId, { ...base, attentionScreenshotUrl: screenshotUrl });
      console.log(`[poller] task ${task.id} needs attention: ${attentionDescription}`);
      await sendAttentionEmail({
        taskId: task.id,
        prompt: task.prompt,
        description: attentionDescription,
        dashboardUrl: `${CLOUD_API_URL}/`,
        taskStartedAt,
        worker,
      });
    } else {
      await reportResult(task.id, "completed", output, sessionId, base);
      console.log(`[poller] task ${task.id} completed`);
    }
  } catch (err) {
    // The task genuinely finished (one way or another) -- don't overwrite that with a false
    // "failed" status. Leave it as "running"; the real result is recoverable from the opencode session.
    console.error(`[poller] task ${task.id} finished but could not report the result`, err);
  }
}

// A device runs one task at a time, so any task still marked running for this device at startup was
// interrupted by a crash or restart. Fail it instead of leaving it running forever.
async function failOrphanedTasks(): Promise<void> {
  try {
    const res = await fetch(`${CLOUD_API_URL}/api/tasks`, { headers: authHeaders() });
    if (!res.ok) return;
    const tasks = (await res.json()) as { id: string; status: string; deviceId?: string; sessionId?: string }[];
    for (const t of tasks.filter((x) => x.status === "running" && x.deviceId === DEVICE_ID)) {
      await reportResult(t.id, "failed", "Interrupted: the daemon restarted while this task was running. Re-run or continue it.", t.sessionId);
      console.log(`[poller] marked orphaned task ${t.id} as failed`);
    }
  } catch (err) {
    console.error("[poller] could not check for orphaned tasks", err);
  }
}

// How many tasks run at once, each in its own tab of the same Chrome. The first worker keeps the
// unnamed default tab, so a single-worker daemon behaves exactly as before.
const CONCURRENCY = Math.max(1, Number(process.env.INTENT_AGENT_CONCURRENCY ?? 1));

export function startPolling(): void {
  console.log(`[poller] polling ${CLOUD_API_URL} as device "${DEVICE_ID}" every ${POLL_INTERVAL_MS}ms, ${CONCURRENCY} worker${CONCURRENCY === 1 ? "" : "s"}`);
  const free = Array.from({ length: CONCURRENCY }, (_, n) => (n === 0 ? "" : `w${n + 1}`));
  let wake: () => void = () => {};
  // One dispatcher, not one poll loop per worker: it claims a task, hands it to a free worker and
  // polls again at once (a batch no longer idles POLL_INTERVAL_MS between tasks), and only waits when
  // the queue is empty or every worker is busy. Idle polling stays at one request per interval
  // however many workers there are.
  const dispatch = async () => {
    for (;;) {
      if (!free.length) {
        await new Promise<void>((r) => (wake = r));
        continue;
      }
      let task: CloudTask | undefined;
      try {
        task = await claim();
      } catch (err) {
        console.error("[poller] error", err);
      }
      if (!task) {
        await new Promise((r) => setTimeout(r, POLL_INTERVAL_MS));
        continue;
      }
      const worker = free.shift()!;
      void runClaimed(task, worker)
        .catch((err) => console.error("[poller] error", err))
        .finally(() => {
          free.push(worker);
          wake();
        });
    }
  };
  // Before the first claim: a task claimed meanwhile would look orphaned too.
  void failOrphanedTasks().then(dispatch);
}
