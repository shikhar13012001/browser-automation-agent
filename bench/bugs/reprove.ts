// Proves the reports of an earlier run again, with the prover as it is now. Testing is the slow part, so
// this is how a change to the prover is tried: same reports, same steps, other verdicts.
//
//   MODEL_KEY_FILE=~/nv.key npx tsx bench/bugs/reprove.ts --from bench/results/bugs-held-out-2.json --verdicts weak
//
// It says nothing about how a change does on products nobody has seen. That takes new runs.
import { readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { Probe } from "../../packages/browser-mcp/src/prove.js";
import { describeEvidence, type Finding } from "../../packages/protocol/src/finding.js";
import type { Flow, RecordEntry } from "../../packages/protocol/src/flow.js";
import { arg, meters, MODEL, newMeter, relay } from "../meter.js";
import { APPS } from "./apps.js";
import { start } from "./host.js";

const PORT = Number(arg("port", "4960"));
process.env.INTENT_BROWSER_ISOLATE = "1";
delete process.env.OPENAI_API_KEY;
const host = await start(PORT);
meters.set("again", newMeter());
const door = createServer((req, res) => void relay(req, res, "again").catch((e) => res.writableEnded || res.writeHead(500).end(String(e)))).listen(PORT + 2, "127.0.0.1");
const { setConfigLayer } = await import("../../apps/daemon/src/config.js");
setConfigLayer({ provider: { bench: { options: { baseURL: `http://localhost:${PORT + 2}`, apiKey: "none", directEngine: true } } } });
const { proveFindings } = await import("../../apps/daemon/src/prove.js");
const { browserTool, closeBrowserTools } = await import("../../apps/daemon/src/tool-client.js");

type Saved = { app: string; page: string; run: number; findings: (Finding & { truth?: string })[] };
const wanted = arg("verdicts", "proven,disputed,weak").split(",");
const out = arg("out", "");
// The practice products ran on another port then.
const here = <T>(x: T): T => JSON.parse(JSON.stringify(x).replace(/localhost:\d+\/b\//g, `localhost:${PORT}/b/`)) as T;
const jobs = arg("from", "").split(",").flatMap((file) => (JSON.parse(readFileSync(file, "utf8")).rows as Saved[]).flatMap((r) => r.findings.filter((f) => f.proof?.flow && wanted.includes(f.proof.verdict)).map((f) => ({ r, f: here(f) }))));
const lines: object[] = [];

await Promise.all(Array.from({ length: Number(arg("jobs", "3")) }, async (_, n) => {
  const worker = `again${n}`;
  const probe = async (flow: Flow, evidence: Finding["evidence"]) => {
    const r = await browserTool(worker).call("probe", { flow, evidence, findMs: 1500 });
    return r.startsWith("{") ? (JSON.parse(r) as Probe) : undefined;
  };
  for (let job = jobs.shift(); job; job = jobs.shift()) {
    const { r, f } = job;
    const app = APPS.find((a) => a.name === r.app);
    const flow: Flow = { ...f.proof!.flow!, checks: [] };
    const evidence = f.filedEvidence ?? f.evidence;
    const seen = await probe(flow, evidence);
    const text = (t: string, at: number): RecordEntry => ({ type: "page", at, page: { url: "", heading: "", text: t, errors: [], dialogs: [] } });
    const entries: RecordEntry[] = [...flow.steps.map((step, at): RecordEntry => ({ type: "step", at, step })), text(seen?.before ?? "", 90), text(seen?.after ?? "", 91)];
    const { findings: [now] } = await proveFindings([{ ...f, evidence, at: undefined, filedEvidence: undefined, proof: undefined }], { workers: [worker], model: `bench/${MODEL}`, entries, about: app?.about, goal: app?.goal });
    // Does the evidence it ended up with tell the page from its clean twin? The page says so, not the model.
    const clean = JSON.parse(JSON.stringify(now.proof?.flow ?? flow).replaceAll(`/b/${r.app}/${r.page}/`, `/b/${r.app}/none/`)) as Flow;
    const decides = !(await probe(clean, now.evidence))?.seen;
    const line = { app: r.app, page: r.page, run: r.run, title: f.title, truth: f.truth, was: f.proof!.verdict, now: now.proof!.verdict, evidence: describeEvidence(now.evidence!), decides, why: now.proof!.why };
    lines.push(line);
    console.log(`${line.was} -> ${line.now}${line.now === "proven" ? (decides ? " (gone on the clean page)" : " (STILL THERE on the clean page)") : ""}  ${r.app}: ${f.title}\n    ${line.evidence.slice(0, 160)}\n    ${line.why}`);
    if (out) writeFileSync(out, JSON.stringify({ model: MODEL, lines }, null, 1));
  }
}));
closeBrowserTools();
host.stop();
door.close();
process.exit(0);
