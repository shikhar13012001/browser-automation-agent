import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { appendFileSync, mkdirSync } from "node:fs";
import type { Evidence } from "@intent-agent/protocol/finding";
import { parseFlow, type RecordEntry } from "@intent-agent/protocol/flow";
import { act, setGuard, VERBS } from "./actions.js";
import { closeTab, getPage, inFreshContext, keepSession, listTabs, openUrl, pageFacts, readState, waitWhileBusy, saveScreenshot, switchTab, setTroubleWatch, takeNotes, takeSeenDialogs } from "./browser.js";
import { recording, recordOpen, recordPage, recordUnsupported, setRecorder, setTypedPasswords, typedPasswords } from "./recorder.js";
import { fileReport, probe, setTesting } from "./prove.js";
import { replayFlow } from "./replay.js";
import { checkSignOut } from "./session.js";
import { look } from "./vision.js";
import { diffState } from "./format.js";
import { appendFile, mkdir, writeFile } from "node:fs/promises";
import { workerFile } from "./paths.js";
import { dirname } from "node:path";

// One browser, one agent: tool calls are serialised so parallel calls from the model can't
// interleave clicks and reads on the same tab.
let queue: Promise<unknown> = Promise.resolve();
let lastBatch = "";
let repeats = 0;
// Per-call durations (INTENT_BROWSER_TIMINGS=1) so benchmarks can split a run into browser time and
// model time.
const TIMINGS = process.env.INTENT_BROWSER_TIMINGS === "1" ? workerFile("timings.jsonl") : "";

function serial<T>(work: () => Promise<T>): Promise<T> {
  const fn = async () => {
    const t0 = Date.now();
    let out = "";
    try {
      const r = await work();
      out = (r as { content?: { text?: string }[] })?.content?.[0]?.text ?? "";
      return r;
    } finally {
      if (TIMINGS) {
        const line = { at: t0, ms: Date.now() - t0, call: lastSummary, result: out.split("\n").slice(0, 12).join(" | ").slice(0, 600) };
        void appendFile(TIMINGS, JSON.stringify(line) + "\n").catch(() => {});
      }
    }
  };
  const run = queue.then(fn, fn);
  queue = run.catch(() => {});
  return run;
}

// The daemon can't see inside a running model turn, so every tool call leaves a timestamp and a
// one-line summary here. The daemon uses it to tell a slow-but-working run from a stuck one, and to
// show what the agent is doing right now.
const ACTIVITY_FILE = workerFile("activity.json");
let lastSummary = "";
function recordActivity(tool: string, summary: string): void {
  lastSummary = `${tool}: ${summary}`;
  void mkdir(dirname(ACTIVITY_FILE), { recursive: true })
    .then(() => writeFile(ACTIVITY_FILE, JSON.stringify({ at: Date.now(), tool, summary: summary.slice(0, 200) })))
    .catch(() => {});
}

// The daemon turns this file into a flow after a successful run (apps/daemon/src/recording.ts). Off
// unless asked for: it holds what was typed into forms.
if (process.env.INTENT_BROWSER_RECORD === "1") {
  const file = workerFile("recording.jsonl");
  setRecorder((e: RecordEntry) => {
    try {
      mkdirSync(dirname(file), { recursive: true });
      appendFileSync(file, JSON.stringify(e) + "\n", { mode: 0o600 });
    } catch {
      // recording is a bonus; it must never break the run
    }
  });
}

async function notePage(): Promise<void> {
  if (!recording()) return;
  const { url, heading, text, errors } = await pageFacts();
  recordPage({ url, heading, text, errors, dialogs: takeSeenDialogs() });
}

function summarize(actions: Record<string, unknown>[]): string {
  return actions.map((a) => `${a.do}${a.id !== undefined ? ` [${a.id}]` : ""}${a.value !== undefined && a.do !== "fill" ? ` ${String(a.value).slice(0, 30)}` : ""}`).join(", ");
}

function text(s: string) {
  return { content: [{ type: "text" as const, text: s }] };
}

// The last full state the model was shown. With INTENT_BROWSER_DIFF=1, an act on the same page
// returns only the difference. It is off by default: measured on the zoo task it saved no time
// (cached input is nearly free) and cost accuracy -- 4 of 6 runs perfect with diffs against 6 of 6
// without, because the full state after each act is what the model checks its work against. It is
// kept for pages too large to resend.
let seen: string | undefined;
const DIFF = process.env.INTENT_BROWSER_DIFF === "1";

async function withState(prefix: string, opts: { all?: boolean; text?: boolean; textFrom?: number; find?: string; diff?: boolean } = {}) {
  const state = await readState(opts);
  const notes = takeNotes();
  const shown = opts.diff && DIFF ? diffState(seen, state) : state;
  // Variants with extra content (all links, page text) aren't a baseline for later diffs.
  seen = opts.all || opts.text || opts.find ? undefined : state;
  return text([prefix, ...notes.map((n) => `note: ${n}`), shown].filter(Boolean).join("\n\n"));
}

function fail(err: unknown) {
  return { isError: true, ...text(`Error: ${err instanceof Error ? err.message : String(err)}`) };
}

const server = new McpServer({ name: "intent-browser", version: "1.0.0" });

// Some models write "9" for 9, "true" for true, or a whole list as text. What they mean is clear, and refusing
// it sends a small model into puzzling over the schema for the rest of the run.
const meant = (v: unknown) => {
  if (typeof v !== "string" || !/^\s*(-?\d+|true|false|\[[^]*\])\s*$/.test(v)) return v;
  try {
    return JSON.parse(v);
  } catch {
    return v;
  }
};
const whole = z.preprocess(meant, z.number().int());
const flag = z.preprocess(meant, z.boolean());

server.registerTool(
  "open",
  {
    description: "Go to a URL in the agent's tab (reused across tasks) and return the page state.",
    inputSchema: { url: z.string().describe("Absolute URL") },
  },
  ({ url }) =>
    serial(async () => {
      recordActivity("open", `Opening ${url}`);
      try {
        checkSignOut({ do: "open", value: url });
        await openUrl(url);
        recordOpen(url);
        await saveScreenshot(await getPage());
        await notePage();
        return await withState("");
      } catch (e) {
        return fail(e);
      }
    }),
);

server.registerTool(
  "state",
  {
    description:
      "Current page, in order: [id] kind \"label\" = value for what you can act on (* = required, [x]/( ) = checked, INVALID = failed validation), and lines starting with \"- \" for visible text. In a table or list, a \"- \" line is a row and the elements under it belong to that row. text=true gives the full readable text instead (only when you need long content, e.g. a job description); text_from continues where it was cut. On a long page, find='refund personalised' is far quicker: it returns only the passages with those words. all=true also lists header/nav/footer links.",
    inputSchema: {
      text: flag.optional(),
      find: z.string().optional().describe("words to search the page's text for"),
      text_from: whole.optional().describe("with text=true: start at this character"),
      all: flag.optional(),
    },
  },
  ({ text: withText, text_from: textFrom, find, all }) =>
    serial(async () => {
      recordActivity("state", "Reading the page");
      try {
        return await withState("", { text: withText || !!textFrom, textFrom, find: find || undefined, all });
      } catch (e) {
        return fail(e);
      }
    }),
);

const actionSchema = z.object({
  do: z.enum(VERBS),
  id: whole.optional().describe("element id from the latest state"),
  label: z
    .string()
    .optional()
    .describe("instead of id: the element's label, for elements that only appear after an earlier action in this batch (a tab's fields, the next form page)"),
  value: z
    .string()
    .optional()
    .describe("fill: text | select: option wording | upload: file path | press: key | open: URL | wait_for: text | scroll: down/up | wait: ms"),
});

server.registerTool(
  "act",
  {
    description:
      "Run actions in order, then return the new page state. Batch a whole page in ONE call: every fill/select/check/upload, then the Next/Continue/Save click last. Each action: {do, id?, label?, value?}. For an element that only appears after an earlier click in the same batch (fields in a tab or accordion you open, the fields of the next form page), use label instead of id, e.g. [{do:'click', id:10}, {do:'fill', label:'Billing email', value:'x'}]; clicks by label need the exact label. do = click | click_text (value = visible text, when an element is missing from the state) | click_at (value = 'x,y' from look) | fill | select (native or custom dropdown; picks the closest option) | check | uncheck | upload (value = file path) | press (value = key, id optional) | scroll | wait_for (value = text) | wait (value = ms) | open (value = URL) | back. Use ids from the latest state. After a failed click, or once the page changes, the remaining id-based actions are skipped (label-based ones still run).",
    inputSchema: { actions: z.preprocess(meant, z.array(actionSchema).min(1).max(60)) },
  },
  ({ actions }) =>
    serial(async () => {
      recordActivity("act", `${actions.length} action${actions.length === 1 ? "" : "s"}: ${summarize(actions as Record<string, unknown>[])}`);
      try {
        // A confused model can resend the same failing batch forever; the third identical one is
        // refused so it has to change approach (or stop with NEEDS_ATTENTION) instead of looping.
        const key = JSON.stringify(actions);
        repeats = key === lastBatch ? repeats + 1 : 1;
        lastBatch = key;
        if (repeats >= 3) {
          return fail(
            "You have sent this exact batch 3 times and it did not work. Do not send it again: read the latest state, use only ids listed there, change your approach, or stop with NEEDS_ATTENTION explaining what is blocking you.",
          );
        }
        const report = await act(actions as Record<string, unknown>[]);
        await waitWhileBusy();
        await notePage();
        return await withState(report, { diff: true });
      } catch (e) {
        return fail(e);
      }
    }),
);

server.registerTool(
  "tabs",
  {
    description: "List open tabs; optionally switch to or close one (1-based).",
    inputSchema: { switch: whole.optional(), close: whole.optional() },
  },
  ({ switch: sw, close }) =>
    serial(async () => {
      try {
        if (close !== undefined) await closeTab(close - 1);
        if (sw !== undefined) {
          await switchTab(sw - 1);
          if (recording()) recordUnsupported("tab", "it switched to another open tab", (await getPage()).url());
          return await withState(`switched to tab ${sw}`);
        }
        const { pages, index } = await listTabs();
        return text(pages.map((p, i) => `${i === index ? "*" : " "} ${i + 1}. ${p.url()}`).join("\n"));
      } catch (e) {
        return fail(e);
      }
    }),
);

server.registerTool(
  "look",
  {
    description:
      "Look at the screen and answer a question about it, when the state can't tell you (a control missing from the list, a canvas or image, a calendar grid, what's visually selected). Ask a specific question; for 'where is X' it returns x,y points you can use with {do:'click_at', value:'x,y'}.",
    inputSchema: { question: z.string().describe("What you need to know, e.g. 'Where is the language dropdown and what does it show?'") },
  },
  ({ question }) =>
    serial(async () => {
      recordActivity("look", `Looking at the screen: ${question}`);
      try {
        const r = await look(question);
        const pts = r.points.map((p) => `${p.label || "point"} at ${p.x},${p.y}`).join("; ");
        return text(`${r.answer}${pts ? `\nPOINTS: ${pts}` : ""}`);
      } catch (e) {
        return fail(e);
      }
    }),
);

// Offered to a model only while it tests a product (the daemon leaves it out otherwise).
server.registerTool(
  "report_bug",
  {
    description:
      "File a bug the moment you see it, while the page still shows it. Give evidence a program can check on this page: shows = exact text on the page that is wrong; missing = exact text that should be on this page and is not; field + holds = a field and the wrong value it has; no_effect = true when your last click or key press should have done something and changed nothing. Quote whole lines or amounts, not single words; several lines may be quoted, in the order the page has them. For a matter of taste (category ux, accessibility, content, performance) evidence may be left out.",
    inputSchema: {
      title: z.string().describe("the defect in one line"),
      severity: z.enum(["critical", "major", "minor", "suggestion"]),
      category: z.enum(["bug", "ux", "accessibility", "content", "performance"]),
      expected: z.string().describe("what a correct product would do here, and why"),
      actual: z.string().describe("what it does"),
      shows: z.string().optional(),
      missing: z.string().optional(),
      field: z.string().optional(),
      holds: z.string().optional(),
      no_effect: flag.optional(),
    },
  },
  ({ no_effect: noEffect, ...input }) =>
    serial(async () => {
      recordActivity("report_bug", input.title);
      try {
        return text(await fileReport({ ...input, noEffect }));
      } catch (e) {
        return fail(e);
      }
    }),
);

// For the daemon only, never offered to a model: the daemon filters these names out of the tool list,
// and other MCP clients don't set the variable.
if (process.env.INTENT_BROWSER_CONTROL === "1") {
  server.registerTool(
    "replay",
    {
      description: "Replay a saved flow without a model. Returns a ReplayResult as JSON.",
      inputSchema: { flow: z.unknown(), vars: z.record(z.string(), z.string()), from: whole.optional(), pauseAtGate: flag.optional() },
    },
    ({ flow, vars, from, pauseAtGate }, extra) =>
      serial(async () => {
        recordActivity("replay", "Replaying a saved flow");
        try {
          const parsed = parseFlow(flow);
          const token = extra._meta?.progressToken;
          const onStep = (n: number, message: string) => {
            if (token !== undefined) void extra.sendNotification({ method: "notifications/progress", params: { progressToken: token, progress: n, total: parsed.steps.length, message } }).catch(() => {});
          };
          return text(JSON.stringify(await replayFlow(parsed, vars, { from, pauseAtGate, onStep })));
        } catch (e) {
          return fail(e);
        }
      }),
  );
  server.registerTool(
    "testing",
    { description: "Take bug reports, and pass on script errors and failed requests.", inputSchema: { on: flag } },
    ({ on }) =>
      serial(async () => {
        setTesting(on);
        setTroubleWatch(on);
        return text("ok");
      }),
  );
  server.registerTool(
    "passwords",
    { description: "The passwords typed while testing. With set, replaces them.", inputSchema: { set: z.record(z.string(), z.string()).optional() } },
    ({ set }) =>
      serial(async () => {
        if (set) setTypedPasswords(set);
        return text(JSON.stringify(typedPasswords()));
      }),
  );
  server.registerTool(
    "probe",
    {
      description: "Repeat a bug report's steps on a fresh page and check its evidence. Returns a Probe as JSON.",
      inputSchema: { flow: z.unknown(), evidence: z.unknown(), url: z.string().optional(), heading: z.string().optional(), fresh: flag.optional(), findMs: z.number().optional(), shot: z.string().optional() },
    },
    ({ flow, evidence, ...rest }) =>
      serial(async () => {
        recordActivity("probe", "Checking a bug report on a fresh page");
        try {
          return text(JSON.stringify(await probe({ flow: parseFlow(flow), evidence: evidence as Evidence, ...rest })));
        } catch (e) {
          return fail(e);
        }
      }),
  );
  server.registerTool(
    "session",
    { description: "Keep the sign-in of the current window in a file, or (file left empty: signed out) read a page in a clean context with a kept one.", inputSchema: { save: z.string().optional(), url: z.string().optional(), file: z.string().optional() } },
    ({ save, url, file }) =>
      serial(async () => {
        try {
          if (save) return text(JSON.stringify(await keepSession(save)));
          return text(JSON.stringify(await inFreshContext(async () => {
            await openUrl(url!);
            const page = await getPage();
            const { heading, text: words } = await pageFacts();
            return { url: page.url(), heading, text: words.slice(0, 20_000), password: !!(await page.$("input[type=password]")) };
          }, file ?? "")));
        } catch (e) {
          return fail(e);
        }
      }),
  );
  server.registerTool(
    "guard",
    { description: "Refuse irreversible clicks until turned off.", inputSchema: { on: flag } },
    ({ on }) =>
      serial(async () => {
        setGuard(on);
        return text("ok");
      }),
  );
}

await server.connect(new StdioServerTransport());
// When the OpenCode server that spawned us dies, stdin closes. Exit instead of lingering: on Windows
// an orphan keeps inherited handles (it held OpenCode's port 4096, so the next server failed to start).
process.stdin.on("end", () => process.exit(0));
process.stdin.on("close", () => process.exit(0));
