// How many real bugs does the tester find, and how much of what it reports is wrong? Live, with a model.
//
//   MODEL_KEY_FILE=~/nv.key npx tsx bench/bugs/run.ts --apps dev --runs 3 --out bench/results/bugs.json
//
// Every tester works on a page with all of its product's bugs switched on, or on the clean page. Scoring
// doesn't depend on wording: a report's steps and evidence are repeated on the clean page and on the pages
// with one bug each. Seen on the clean page: false. Seen with only bug X: it is bug X. The plain tester
// (the old QA mode) gives no evidence, so its reports go to a judge model that has the list of planted
// bugs; the same judge also scores the reports with evidence, which shows how far it can be trusted.
import { mkdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { describeEvidence, hasEvidence, type Finding } from "../../packages/protocol/src/finding.js";
import { buildFlow, withStart, type Flow } from "../../packages/protocol/src/flow.js";
import { arg, EFFORT, meters, MODEL, newMeter, relay } from "../meter.js";
import { APPS, type App } from "./apps.js";
import { start } from "./host.js";

const PORT = Number(arg("port", "4800"));
const JOBS = Number(arg("jobs", "5"));
const out = arg("out", `bench/results/bugs-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
mkdirSync("bench/results", { recursive: true });
process.env.INTENT_BROWSER_ISOLATE = "1";
delete process.env.OPENAI_API_KEY;
const host = await start(PORT);
const door = createServer((req, res) => void relay(req, res, "bugs").catch((e) => res.writableEnded || res.writeHead(500).end(String(e)))).listen(PORT + 2, "127.0.0.1");
meters.set("bugs", newMeter());

const { setConfigLayer } = await import("../../apps/daemon/src/config.js");
setConfigLayer({ provider: { bench: { options: { baseURL: `http://localhost:${PORT + 2}`, apiKey: "none", directEngine: true } } }, agent: { browser: { maxSteps: Number(arg("steps", "45")) } } });
const { askModel } = await import("../../apps/daemon/src/model-api.js");
const { extractJson } = await import("../../apps/daemon/src/markers.js");
const { proveFindings } = await import("../../apps/daemon/src/prove.js");
const { explore, PERSONAS } = await import("../../apps/daemon/src/test-product.js");
const { browserTool, closeBrowserTools } = await import("../../apps/daemon/src/tool-client.js");
const model = `bench/${MODEL}`;

// "false": not a planted bug. "none": could not be repeated at all, so the page can't say.
// filedTruth: the same question put to the tester's own quote, where a better one replaced it.
export type Scored = Finding & { truth?: string; filedTruth?: string; judged?: string };
type Row = { app: string; heldOut: boolean; page: "all" | "none"; tester: string; run: number; seconds: number; proveSeconds: number; input: number; output: number; proveInput: number; proveCalls: number; replays: number; summary: string; error?: string; findings: Scored[] };

async function probe(worker: string, flow: Flow, f: Finding): Promise<boolean> {
  const r = await browserTool(worker).call("probe", { flow, evidence: f.evidence, heading: f.heading, findMs: 1500 });
  return r.startsWith("{") && (JSON.parse(r) as { seen: boolean }).seen;
}

async function truthOf(app: App, page: string, f: Finding, recorded: Flow | undefined, worker: string): Promise<string> {
  const flow = f.proof?.flow ?? recorded;
  if (!hasEvidence(f.evidence) || !flow) return "none";
  const on = (which: string): Flow => ({ ...flow, checks: [], steps: flow.steps.map((s) => (s.value?.includes(`/b/${app.name}/${page}/`) ? { ...s, value: s.value.replace(`/${app.name}/${page}/`, `/${app.name}/${which}/`) } : s)) });
  if (await probe(worker, on("none"), f)) return "false";
  if (page === "none") return "none";
  for (const b of app.bugs) if (await probe(worker, on(b.id), f)) return b.id;
  // Neither the clean page nor any single bug shows it: it takes two bugs at once, or never repeated.
  return (await probe(worker, on("all"), f)) ? "several" : "none";
}

async function judge(app: App, page: string, f: Finding): Promise<string> {
  const bugs = page === "none" ? [] : app.bugs;
  const r = await askModel(model, `You match a tester's report to a list of known bugs. Answer with JSON only: {"id": "<id of the known bug it describes, or none>"}. It matches only if it describes the same fault in the same place; a report about something else, however sensible, is "none".`, `${app.about}\n\nKnown bugs:\n${bugs.map((b) => `${b.id}: ${b.title}`).join("\n") || "(none)"}\n\nReport: ${f.title}\nExpected: ${f.expected ?? ""}\nActual: ${f.actual ?? ""}${f.evidence ? `\nEvidence: ${describeEvidence(f.evidence)}` : ""}`);
  const id = String((extractJson(r.text) as { id?: string } | undefined)?.id ?? "none");
  return bugs.some((b) => b.id === id) ? id : "false";
}

const rows: Row[] = [];
const testers = arg("testers", "plain,general,newcomer,editor,breaker").split(",");
async function one(app: App, page: "all" | "none", tester: string, run: number): Promise<void> {
  const worker = `b-${app.name}-${page}-${tester}-${run}`;
  const e = await explore({ url: `http://localhost:${PORT}/b/${app.name}/${page}/`, goal: app.goal, about: app.about, persona: PERSONAS[tester], worker, model, plain: tester === "plain", onEvent: process.env.BENCH_TRACE ? (k, m) => console.error(`${worker} ${k}: ${m}`) : undefined });
  const t = Date.now();
  const p = tester === "plain" ? { findings: e.findings, usage: { inputTokens: 0, outputTokens: 0, cost: 0 }, calls: 0, replays: 0 } : await proveFindings(e.findings, { workers: [worker], model, entries: e.entries, about: app.about, goal: app.goal });
  const proveSeconds = Math.round((Date.now() - t) / 1000);
  const findings: Scored[] = [];
  for (const f of p.findings) {
    const recorded = buildFlow(e.entries.filter((x) => !f.at || x.at <= f.at));
    const flow = recorded && withStart(recorded);
    findings.push({ ...f, truth: await truthOf(app, page, f, flow, worker), ...(f.filedEvidence ? { filedTruth: await truthOf(app, page, { ...f, evidence: f.filedEvidence }, flow, worker) } : {}), judged: await judge(app, page, f) });
  }
  const row: Row = { app: app.name, heldOut: app.heldOut, page, tester, run, seconds: e.seconds, proveSeconds, input: e.usage.inputTokens, output: e.usage.outputTokens, proveInput: p.usage.inputTokens, proveCalls: p.calls, replays: p.replays, summary: e.summary, ...(e.error ? { error: e.error } : {}), findings };
  rows.push(row);
  writeFileSync(out, JSON.stringify({ model: MODEL, effort: EFFORT, rows }, null, 1));
  console.log(`${app.name.padEnd(9)} ${page.padEnd(4)} ${tester.padEnd(9)} #${run} ${String(row.seconds).padStart(4)}s +${String(proveSeconds).padStart(3)}s ${String(row.input).padStart(7)} in  ${findings.map((f) => `${f.proof?.verdict ?? "claim"}:${f.truth === "none" ? `?${f.judged}` : f.truth}`).join(" ") || "-"}${e.error ? `  [${e.error.slice(0, 120)}]` : ""}`);
}

const which = arg("apps", "dev");
const apps = APPS.filter((a) => which === "all" || (which === "dev" ? !a.heldOut : which === "held" ? a.heldOut : which.split(",").includes(a.name)));
const pages = arg("pages", "all,none").split(",") as ("all" | "none")[];
const queue = Array.from({ length: Number(arg("runs", "1")) }, (_, n) => apps.flatMap((a) => pages.flatMap((p) => testers.map((t) => () => one(a, p, t, n + 1))))).flat();
await Promise.all(Array.from({ length: JOBS }, async () => {
  for (let next = queue.shift(); next; next = queue.shift()) await next().catch((e) => console.log(`run lost: ${e instanceof Error ? e.message : e}`));
}));
const { report } = await import("./report.js");
console.log(`\n${report([out])}\nsaved ${out}`);
closeBrowserTools();
host.stop();
door.close();
process.exit(0);
