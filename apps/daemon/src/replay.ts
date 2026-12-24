import {
  buildFlow, describeStep, fillVars, hasSecret,
  type Flow, type FlowStep, type RecordEntry, type ReplayReport, type ReplayResult, type Vars,
} from "@intent-agent/protocol/flow";
import type { OnEvent, Usage } from "./agent.js";

// Runs a saved flow. The browser tool replays it without a model; a model is only brought in when a
// step's element can't be found, to get that one step done on the changed page, and then the replay
// carries on by itself. A failure that is the site's doing is reported, never worked around: a test
// that finds a way past the bug is worthless.

const MAX_REPAIRS = 3;

export type RepairOutcome = { output: string; recorded: RecordEntry[]; usage: Usage; model: string };

export type ReplayDeps = {
  replay: (args: { flow: Flow; vars: Vars; from: number; pauseAtGate: boolean }, onStep: (message: string) => void) => Promise<ReplayResult>;
  // Undefined when no model is available for repairs.
  repair?: (prompt: string) => Promise<RepairOutcome>;
  onEvent: OnEvent;
};

export type ReplayOutcome = {
  report: ReplayReport;
  // Set when a repair changed the flow: the version to save, once someone has looked at it.
  repaired?: Flow;
  usage?: Usage;
  model?: string;
};

function shown(step: FlowStep, vars: Vars): string {
  const f = (s: string) => fillVars(s, vars, (n) => `{{secret:${n}}}`);
  return describeStep({ ...step, ...(step.value === undefined ? {} : { value: f(step.value) }), ...(step.target ? { target: { kind: step.target.kind, label: f(step.target.label), ...(step.target.near ? { near: f(step.target.near) } : {}) } } : {}) });
}

export function repairPrompt(flow: Flow, vars: Vars, index: number, reason: string): string {
  const step = flow.steps[index];
  const t = step.target;
  const f = (s: string) => fillVars(s, vars, (n) => `{{secret:${n}}}`);
  const list = (from: number, to: number) => flow.steps.slice(from, to).map((s, i) => `${from + i + 1}. ${shown(s, vars)}`).join("\n") || "(none)";
  return `A saved browser flow is being replayed and one step could not be carried out because its element was not found. The page may have been redesigned. The browser is already on the right page.

Steps already done:
${list(Math.max(0, index - 8), index)}

The step to do now:
${index + 1}. ${shown(step, vars)}${step.value && step.do === "fill" ? `\nThe exact value: ${JSON.stringify(f(step.value))}` : ""}${t?.section ? `\nIt used to be under the heading "${f(t.section)}".` : ""}${t?.near ? `\nIt used to be in the row "${f(t.near)}".` : ""}${t?.group ? `\nIt belonged to "${f(t.group)}".` : ""}
What went wrong: ${reason}

Steps that will run automatically after it (do NOT do these):
${list(index + 1, index + 4)}

Call state first; do not open another address. Do only step ${index + 1}, with the element that now serves the same purpose, and nothing else. If the step is no longer needed (it is already done, or that dialog no longer appears), do nothing. Then end with a line saying exactly STEP_DONE.
If nothing on the page serves that purpose, or the page itself looks broken, do not look for another way around it: end with a line \`STEP_BROKEN: <what you see>\`. That is a useful result, not a failure.`;
}

export async function runReplay(flow: Flow, vars: Vars, requireApproval: boolean, deps: ReplayDeps): Promise<ReplayOutcome> {
  let current = flow;
  let from = 0;
  let ms = 0;
  const repairs: ReplayReport["repairs"] = [];
  let usage: Usage | undefined;
  let model: string | undefined;

  for (;;) {
    const r = await deps.replay({ flow: current, vars, from, pauseAtGate: requireApproval }, (m) => deps.onEvent("action", m));
    ms += r.ms;
    const end = (extra: Partial<ReplayResult> = {}): ReplayOutcome => ({
      report: { ...r, ms, ...extra, total: current.steps.length, repairs },
      ...(repairs.length ? { repaired: current } : {}),
      ...(usage ? { usage, model } : {}),
    });
    if (r.status !== "failed" || r.kind !== "target") return end();

    const step = current.steps[r.done];
    const why = r.reason ?? "its element was not found";
    // A model must not choose what to press when pressing it can't be undone, nor see a password.
    const blocked = step.gate ? "it can't be undone" : hasSecret(step.value) ? "it uses a secret" : repairs.length >= MAX_REPAIRS ? `${MAX_REPAIRS} steps were already repaired in this run` : !deps.repair ? "no model is set up for repairs" : "";
    if (blocked) return end({ reason: `${why} (not repaired automatically: ${blocked})` });

    deps.onEvent("status", `Step ${r.done + 1} needs a repair: ${why}. Asking the model to do just that step.`);
    const t0 = Date.now();
    let fix: RepairOutcome;
    try {
      fix = await deps.repair!(repairPrompt(current, vars, r.done, why));
    } catch (err) {
      return end({ reason: `${why} (the repair failed: ${err instanceof Error ? err.message : String(err)})` });
    }
    ms += Date.now() - t0;
    usage = { inputTokens: (usage?.inputTokens ?? 0) + fix.usage.inputTokens, outputTokens: (usage?.outputTokens ?? 0) + fix.usage.outputTokens, cost: (usage?.cost ?? 0) + fix.usage.cost };
    model = fix.model;

    const broken = fix.output.match(/STEP_BROKEN:\s*(.+)/)?.[1]?.trim();
    if (broken) return end({ kind: "product", reason: `${why}. The model looked and found no replacement: ${broken}` });
    if (!/STEP_DONE/.test(fix.output)) return end({ reason: `${why} (the repair did not finish)` });

    const steps = buildFlow(fix.recorded, vars)?.steps ?? [];
    if (steps.some((s) => s.do === "open" || s.do === "back" || s.unsupported)) {
      return end({ reason: `${why} (the model did it in a way that can't be saved: ${steps.map(describeStep).join(", ")})` });
    }
    const was = describeStep(step);
    // Nothing had to be done: the step only applies sometimes, like a banner that shows once.
    const now: FlowStep[] = steps.length ? steps : [{ ...step, optional: true }];
    current = { ...current, steps: [...current.steps.slice(0, r.done), ...now, ...current.steps.slice(r.done + 1)] };
    repairs.push({ step: r.done + 1, was, now: steps.length ? steps.map(describeStep) : [`${was} (only when shown)`] });
    deps.onEvent("verification", `Repaired step ${r.done + 1}: ${was} -> ${steps.length ? steps.map(describeStep).join(", ") : "skip when not shown"}`);
    from = r.done + now.length;
  }
}

// What the dashboard shows as the task's answer.
export function summarizeReplay(r: ReplayReport, checks: number): string {
  const time = `${(r.ms / 1000).toFixed(1)}s`;
  const repaired = r.repairs.length ? ` ${r.repairs.length} step${r.repairs.length === 1 ? " was" : "s were"} repaired by the model; review the change and update the flow.` : "";
  if (r.status === "passed") return `Passed: ${r.total} steps and ${checks} check${checks === 1 ? "" : "s"} in ${time}.${repaired}`;
  if (r.status === "paused") return `Ready after ${r.done} of ${r.total} steps. Waiting for your approval to: ${r.reason}`;
  const where = r.done < r.total ? `Failed at step ${r.done + 1} of ${r.total}` : `All ${r.total} steps ran, but the final check failed`;
  return `${where} after ${time}: ${r.reason}.${repaired}`;
}

// A failed replay in the shape QA runs report, so a batch merges both into one list of issues.
export function replayFindings(flow: Flow, vars: Vars, r: ReplayReport): { summary: string; findings: Record<string, unknown>[] } {
  const summary = summarizeReplay(r, flow.checks.length);
  // A missing variable or an unexpected sign-in page says nothing about the product.
  if (r.status !== "failed" || r.kind === "input" || r.kind === "offtrack") return { summary, findings: [] };
  const last = Math.min(r.done, flow.steps.length - 1);
  // One finding per failed check: a wrong greeting must not hide the cut-off surname next to it. The
  // title keeps the variable's name, so the same bug merges across the rows of a batch.
  if (r.failedChecks?.length) {
    const steps = flow.steps.map((s) => shown(s, vars));
    return {
      summary,
      findings: r.failedChecks.map(({ check, reason }) => ({
        id: `check:${check.type}:${check.value}`, severity: "major", category: "bug", url: r.url, steps,
        title: `Final ${check.type === "url" ? "address is not" : "page does not say"} "${check.value}"`.slice(0, 140),
        expected: `At the end, ${reason}`,
        actual: check.type === "url" ? `The address is ${r.url}` : "That text is not on the page",
      })),
    };
  }
  return {
    summary,
    findings: [{
      severity: "major", category: "bug", title: (r.reason ?? "Replay failed").replace(/^the /, "").slice(0, 140), url: r.url,
      steps: flow.steps.slice(0, last + 1).map((s) => shown(s, vars)),
      expected: r.done < flow.steps.length ? `The step works as it did when the flow was recorded: ${shown(flow.steps[last], vars)}` : "The final checks pass",
      actual: r.reason,
    }],
  };
}
