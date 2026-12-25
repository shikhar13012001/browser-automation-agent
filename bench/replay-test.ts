// Record and replay, end to end and without a model: this script plays the model's part, driving the
// real tool server by the ids in its page states, and the daemon's own code turns the recording into
// a flow and replays it. Needs the fixture server (node bench/fixture/server.mjs) and debug Chrome on
// 9222, like zoo-test.
//   npx tsx bench/replay-test.ts            # everything, about 80s
//   npx tsx bench/replay-test.ts personas   # only the persona sheet, on the clean and the buggy site
//   npx tsx bench/replay-test.ts safety     # only approval, repair and safety; can run next to personas
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { flowVars, type Flow, type ReplayResult, type Vars } from "../packages/protocol/src/flow.js";

process.env.INTENT_FLOW_FIND_MS ??= "3000";
const part = process.argv[2];
const W = `replay${part ?? ""}`;
const { browserTool, guardBrowser, closeBrowserTools } = await import("../apps/daemon/src/tool-client.js");
const { clearRecording, readRecording, recordedFlow } = await import("../apps/daemon/src/recording.js");
const { runReplay } = await import("../apps/daemon/src/replay.js");
const { parseCsv } = await import("../apps/web/src/lib/batch.js");

const BASE = process.env.BENCH_URL ?? "http://localhost:4545";
const RESUME = ".data/replay-resume.pdf"; // git-ignored, and inside the folder uploads are allowed from
mkdirSync(".data", { recursive: true });
if (!existsSync(RESUME)) writeFileSync(RESUME, "%PDF-1.4\n%%EOF\n");
const tool = browserTool(W);
let state = "";

async function call(name: string, args: Record<string, unknown>): Promise<string> {
  state = await tool.call(name, args);
  if (state.startsWith("Error:") || /^ERR /m.test(state)) throw new Error(state.slice(0, 400));
  return state;
}
function id(kind: string, label: string, nth = 0): number {
  const hits = [...state.matchAll(/^\s*\[(\d+)\] ([a-z]+)\S* "(.*?)"/gm)].filter((m) => m[2] === kind && m[3].startsWith(label));
  if (!hits[nth]) throw new Error(`no ${kind} "${label}" in:\n${state}`);
  return Number(hits[nth][1]);
}
const act = (...actions: Record<string, unknown>[]) => call("act", { actions });
const submitted = async (email: string) => ((await (await fetch(`${BASE}/api/submissions`)).json()) as { data: Record<string, unknown> }[]).filter((s) => s.data.email === email).map((s) => s.data);

const usage = { inputTokens: 0, outputTokens: 0, cost: 0 };
async function play(flow: Flow, vars: Vars, opts: { approval?: boolean; worker?: string; repair?: () => Promise<string> } = {}) {
  return runReplay(flow, vars, !!opts.approval, {
    onEvent: () => {},
    replay: async (args) => {
      const out = await browserTool(opts.worker ?? W).call("replay", args);
      if (out.startsWith("Error:")) throw new Error(out);
      return JSON.parse(out) as ReplayResult;
    },
    repair: opts.repair && (async () => {
      const since = Date.now();
      await guardBrowser(W, true);
      try {
        return { output: await opts.repair!(), usage, model: "stub", recorded: await readRecording(W, since) };
      } finally {
        await guardBrowser(W, false);
      }
    }),
  });
}

let failed = 0;
async function test(name: string, fn: () => Promise<string | void>): Promise<void> {
  const t = Date.now();
  try {
    const note = await fn();
    console.log(`PASS  ${name.padEnd(58)} ${String(Date.now() - t).padStart(6)}ms${note ? `  ${note}` : ""}`);
  } catch (err) {
    failed++;
    console.log(`FAIL  ${name}\n      ${err instanceof Error ? err.message : String(err)}`);
  }
}
function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message);
}

const people = parseCsv(readFileSync("bench/qa/personas.csv", "utf8"));
const ravi = people.find((p) => p.persona === "Happy path")!;
let flow!: Flow;

await test("a run is recorded as a flow", async () => {
  await clearRecording(W);
  await call("open", { url: `${BASE}/jobs/sde1` });
  await act({ do: "click", id: id("button", "Accept all cookies") });
  await act({ do: "click", id: id("link", "Apply now") });
  await act({ do: "click", id: id("link", "Continue as guest") });
  await act(
    { do: "fill", id: id("textbox", "First name"), value: "Ravvi" }, // corrected below, as models do
    { do: "fill", id: id("textbox", "First name"), value: ravi.first_name },
    { do: "fill", id: id("textbox", "Last name"), value: ravi.last_name },
    { do: "fill", id: id("textbox", "Email address"), value: ravi.email },
    { do: "select", id: id("select", "Country code"), value: ravi.phone_code },
    { do: "fill", id: id("textbox", "Phone number"), value: ravi.phone },
    { do: "fill", id: id("combobox", "City"), value: ravi.city },
    { do: "click", id: id("button", "Next") },
  );
  await act(
    { do: "upload", id: id("file", "Upload resume"), value: RESUME },
    { do: "fill", id: id("textbox", "Current employer"), value: "Acme Corp" },
    { do: "fill", id: id("textbox", "Current job title"), value: "Engineer" },
    { do: "select", id: id("select", "Years of experience"), value: ravi.experience },
    { do: "fill", id: id("textbox", "University"), value: "IIT Delhi" },
    { do: "fill", id: id("textbox", "Graduation year"), value: "2019" },
    { do: "check", id: id("checkbox", "Python") },
    { do: "click", id: id("button", "Next") },
  );
  await act(
    { do: "check", id: id("radio", "Yes") },
    { do: "fill", id: id("textarea", "Why do you want"), value: "I enjoy building reliable backend systems and want to do that here." },
    { do: "check", id: id("checkbox", "I confirm") },
    { do: "click", id: id("button", "Submit application") },
  );
  const f = await recordedFlow(W, ravi);
  check(f, "nothing was recorded");
  flow = f;
  const vars = flowVars(flow).sort().join(",");
  check(vars === "city,email,experience,first_name,last_name,phone,phone_code", `variables: ${vars}`);
  check(flow.steps.filter((s) => s.target?.label === "First name").length === 1, "the corrected field was not collapsed into one step");
  check(flow.steps.filter((s) => s.gate).map((s) => s.target?.label).join() === "Submit application", "Submit should be the only irreversible step");
  check(flow.steps.find((s) => s.target?.label === "Accept all cookies")?.optional, "the cookie banner should be optional");
  const checks = flow.checks.map((c) => c.value);
  for (const c of ["Application received", "Thank you, {{first_name}}. Your reference number is *.", "Applicant: {{first_name}} {{last_name}} · {{email}}"]) check(checks.includes(c), `checks: ${checks.join(" | ")}`);
  return `${flow.steps.length} steps, checks: ${flow.checks.map((c) => c.value).join(" | ")}`;
});
if (!flow) process.exit(1);

await test("it replays with other data, three times", async () => {
  const times: number[] = [];
  for (const p of [people[0], people[4], ravi]) {
    const { report } = await play(flow, p);
    check(report.status === "passed", report.reason!);
    const d = (await submitted(p.email)).at(-1)!;
    for (const [k, v] of [["firstName", p.first_name], ["phone", p.phone], ["city", p.city], ["experience", p.experience]]) check(d[k] === v, `${k}: ${String(d[k])} instead of ${v}`);
    times.push(report.ms);
  }
  return `${times.map((t) => `${(t / 1000).toFixed(1)}s`).join(", ")}`;
});

const qaFlow = (): Flow => JSON.parse(JSON.stringify(flow).replaceAll("/jobs/sde1", "/qa/jobs/sde1").replaceAll("/apply/sde1", "/qa/apply/sde1")) as Flow;
const GREETING = /^at the end, the page should say "Thank you, \w+\. Your reference number is \*\."$/;
const EXPECTED: Record<string, RegExp> = {
  // Every run that gets to the end meets the wrong greeting; the ones below fail before that.
  "Senior engineer": /clicking the button "Next" did nothing/,
  "Long surname": /page should say "Thank you, Lakshmi.*and.*Applicant: Lakshmi Venkataraghavan-Subramaniam/,
  "Applying from Spain": /no option like "\+34 Spain"/,
  "Plus-address user": /showed an error:.*valid email/,
};
// Every persona on both sites, four at a time in tabs of their own.
const jobs = part === "safety" ? [] : people.flatMap((p) => [{ p, buggy: true }, { p, buggy: false }]);
await Promise.all(
  Array.from({ length: 4 }, async (_, n) => {
    for (let job = jobs.shift(); job; job = jobs.shift()) {
      const { p, buggy } = job;
      await test(`${buggy ? "buggy" : "clean"} site, ${p.persona}`, async () => {
        const { report } = await play(buggy ? qaFlow() : flow, p, { worker: `${W}${n}` });
        if (!buggy) return check(report.status === "passed", `false alarm: ${report.reason}`);
        check(report.kind === "product" && (EXPECTED[p.persona] ?? GREETING).test(report.reason ?? ""), `${report.status}: ${report.reason}`);
        return `found: ${report.reason!.slice(0, 100)}`;
      });
    }
  }),
);

if (part !== "personas") await safety();

async function safety(): Promise<void> {
  const relabel = (from: string, to: string): Flow => JSON.parse(JSON.stringify(flow).replace(`"label":"${from}"`, `"label":"${to}"`)) as Flow;

  await test("approval: stops before Submit, sends nothing", async () => {
    const { report } = await play(flow, { ...ravi, email: "approval@example.test" }, { approval: true });
    check(report.status === "paused" && /Submit application/.test(report.reason!), `${report.status}: ${report.reason}`);
    check(!(await submitted("approval@example.test")).length, "it was submitted");
  });

  await test("a renamed button is repaired once, then replays by itself", async () => {
    const old = relabel("Continue as guest", "Go on without an account"); // as if recorded before a redesign
    const { report, repaired } = await play(old, ravi, {
      repair: async () => {
        await call("state", {});
        await act({ do: "click", id: id("link", "Continue as guest") });
        return "STEP_DONE";
      },
    });
    check(report.status === "passed" && report.repairs.length === 1 && repaired, `${report.status}: ${report.reason}`);
    const again = await play(repaired, ravi);
    check(again.report.status === "passed" && !again.report.repairs.length, `the repaired flow: ${again.report.reason}`);
  });

  await test("an irreversible step is never repaired by a model", async () => {
    let asked = false;
    const { report } = await play(relabel("Submit application", "Send it"), { ...ravi, email: "guard@example.test" }, { repair: async () => ((asked = true), "STEP_DONE") });
    check(report.status === "failed" && !asked && /can't be undone/.test(report.reason!), `${report.status}: ${report.reason}`);
  });

  await test("a repair cannot press Submit", async () => {
    await guardBrowser(W, true);
    const out = await tool.call("act", { actions: [{ do: "click", label: "Submit application" }] });
    await guardBrowser(W, false);
    check(/not allowed while repairing/.test(out), out.slice(0, 200));
    check(!(await submitted("guard@example.test")).length, "it was submitted");
  });

  const page = (html: string) => `data:text/html,${encodeURIComponent(`<h1>Customers</h1>${html}`)}`;
  const ROWS = (names: string[]) => page(`<table>${names.map((n) => `<tr><td>${n}</td><td><button onclick="this.closest('tr').remove();document.querySelector('h1').textContent='Archived ${n}'">Archive</button></td></tr>`).join("")}</table>`);

  await test("the right row is found after the list is reordered", async () => {
    await clearRecording(W);
    await call("open", { url: ROWS(["Asha Test", "Bo Lee", "Cy Fox"]) });
    await act({ do: "click", id: id("button", "Archive", 1) });
    const f = (await recordedFlow(W, { customer: "Bo Lee" }))!;
    check(f.steps[1].target?.near?.includes("{{customer}}"), JSON.stringify(f.steps[1]));
    f.steps[0].value = ROWS(["Cy Fox", "Dee Ray", "Bo Lee", "Asha Test"]);
    const ok = await play(f, { customer: "Dee Ray" });
    check(ok.report.status === "passed", ok.report.reason!);
    const gone = await play(f, { customer: "Nobody Here" });
    check(gone.report.status === "failed", "it clicked some other row");
  });

  // Three buttons without any name, as many generated apps have them.
  const STEPPER = (rows: number) => page(`<p id=n>0</p>${`<section><h2>Tickets</h2><button onclick="n.textContent--"><svg width=16 height=16></svg></button><button onclick="n.textContent++"><svg width=16 height=16></svg></button><button onclick="n.textContent=0"><svg width=16 height=16></svg></button></section>`.repeat(rows)}`);

  await test("nameless buttons are told apart by their place", async () => {
    await clearRecording(W);
    await call("open", { url: STEPPER(1) });
    const second = Number([...state.matchAll(/\[(\d+)\] button/g)][1][1]);
    await act({ do: "click", id: second });
    const f = (await recordedFlow(W))!;
    check(f.steps[1].target?.nth === "2 of 3", JSON.stringify(f.steps[1]));
    const ok = await play(f, {});
    check(ok.report.status === "passed", ok.report.reason!);
    check(/\b1\b/.test((await call("state", { text: true })).split("TEXT:").pop()!), "it pressed another button");
    f.steps[0].value = STEPPER(2);
    check((await play(f, {})).report.status === "failed", "it guessed on a page with more of them");
  });

  await test("a header link seen earlier is recorded by its name", async () => {
    const links = ["Home", "Venues", "Tips", "Checklists", "Favourites", "Prices", "About", "Help", "Contact", "Blog"];
    await clearRecording(W);
    await call("open", { url: page(`<header>${links.map((l) => `<a href="#${l}">${l}</a>`).join(" ")}</header><main><input aria-label=Search></main>`) });
    await call("state", { all: true });
    const tips = id("link", "Tips");
    // A label that isn't there makes the tool read the page again, without the header.
    await tool.call("act", { actions: [{ do: "click", label: "Nowhere" }] });
    await act({ do: "click", id: tips });
    const f = (await recordedFlow(W))!;
    check(f.steps.at(-1)!.target?.label === "Tips", JSON.stringify(f.steps.at(-1)));
    const { report } = await play(f, {});
    check(report.status === "passed", report.reason!);
  });

  await test("an unexpected confirm() is refused and reported", async () => {
    const f: Flow = { version: 1, checks: [], steps: [{ do: "open", value: page(`<button onclick="document.title=confirm('Delete 412 customers?')?'gone':'kept'">Tidy up</button>`) }, { do: "click", target: { kind: "button", label: "Tidy up" } }] };
    const { report } = await play(f, {});
    check(report.kind === "product" && /Delete 412 customers/.test(report.reason!), `${report.status}: ${report.reason}`);
    check(/PAGE "kept"/.test(await call("state", {})), "the dialog was accepted");
    const known = await play({ ...f, dialogs: ["Delete * customers?"] }, {});
    check(known.report.status === "passed", known.report.reason!);
  });

  await test("a password is never written to the recording", async () => {
    await clearRecording(W);
    await call("open", { url: `${BASE}/apply/sde1/start` });
    await act({ do: "fill", id: id("textbox", "Email"), value: "a@example.test" }, { do: "fill", id: id("textbox", "Password"), value: "hunter2-secret" });
    check(!JSON.stringify(await readRecording(W)).includes("hunter2"), "the password is in the recording");
    const f = (await recordedFlow(W))!;
    check(f.steps[2].value!.startsWith("{{secret:"), JSON.stringify(f.steps[2]));
    const { report } = await play(f, {});
    check(report.kind === "input" && /INTENT_SECRET_/.test(report.reason!), `${report.status}: ${report.reason}`);
  });
}

console.log(failed ? `\n${failed} failed` : "\nall passed");
closeBrowserTools();
process.exit(failed ? 1 : 0);
