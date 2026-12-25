// Can the pipeline tell a quote that shows a bug from one that a correct page would show as well?
//
//   MODEL_KEY_FILE=~/nv.key npx tsx bench/bugs/quotes.ts --apps dev --out bench/results/quotes.json
//
// The cases make themselves. Every planted bug is reported twice with its gold steps: once with its gold
// evidence, and once with a line that the buggy page and its clean twin both show, the one closest to the
// bug's own words. The first should stay proven. The second should be replaced by a quote that tells the two
// pages apart, or be called weak.
import { mkdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { dirname } from "node:path";
import { describeEvidence, quoted, type Evidence, type Finding } from "../../packages/protocol/src/finding.js";
import type { FlowStep, RecordEntry } from "../../packages/protocol/src/flow.js";
import { arg, EFFORT, meters, MODEL, newMeter, relay } from "../meter.js";
import { APPS, type App, type Bug } from "./apps.js";
import { start } from "./host.js";
import { stepOf } from "./steps.js";

const PORT = Number(arg("port", "4840"));
const out = arg("out", "bench/results/quotes.json");
mkdirSync(dirname(out), { recursive: true });
process.env.INTENT_BROWSER_ISOLATE = "1";
delete process.env.OPENAI_API_KEY;
const host = await start(PORT);
const door = createServer((req, res) => void relay(req, res, "quotes").catch((e) => res.writableEnded || res.writeHead(500).end(String(e)))).listen(PORT + 2, "127.0.0.1");
meters.set("quotes", newMeter());
const { setConfigLayer } = await import("../../apps/daemon/src/config.js");
setConfigLayer({ provider: { bench: { options: { baseURL: `http://localhost:${PORT + 2}`, apiKey: "none", directEngine: true } } } });
const { proveFindings } = await import("../../apps/daemon/src/prove.js");
const { browserTool, closeBrowserTools } = await import("../../apps/daemon/src/tool-client.js");

type Probe = { seen: boolean; before: string; after: string };
type Case = { bug: string; quote: "good" | "weak"; evidence: string; verdict: string; now?: string; right: boolean; why: string };
const words = (s: string) => new Set(s.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []);

function shared(b: Bug, buggy: string, clean: string): string | undefined {
  const about = words(`${b.title} ${b.gold.steps.at(-1)}`);
  const lines = [...new Set(buggy.split("\n").map((l) => l.trim()))].filter((l) => l.length > 3 && quoted(l, clean));
  const score = (l: string) => [...words(l)].filter((w) => about.has(w)).length;
  return lines.sort((x, y) => score(y) - score(x))[0];
}

const cases: Case[] = [];
async function one(app: App, b: Bug, worker: string): Promise<void> {
  const steps = (page: string): FlowStep[] => [{ do: "open", value: `http://localhost:${PORT}/b/${app.name}/${page}/` }, ...b.gold.steps.map(stepOf)];
  const probe = async (page: string, evidence: Evidence) => JSON.parse(await browserTool(worker).call("probe", { flow: { version: 1, checks: [], steps: steps(page) }, evidence, findMs: 1500 })) as Probe;
  const buggy = await probe(b.id, b.gold.evidence);
  const clean = await probe("none", b.gold.evidence);
  const weak = shared(b, buggy.after, clean.after);
  const page = (text: string, at: number): RecordEntry => ({ type: "page", at, page: { url: "", heading: "", text, errors: [], dialogs: [] } });
  const entries: RecordEntry[] = [...steps(b.id).map((step, at): RecordEntry => ({ type: "step", at, step })), page(buggy.before, 90), page(buggy.after, 91)];
  for (const [quote, evidence] of [["good", b.gold.evidence], ...(weak ? [["weak", { shows: weak }] as const] : [])] as const) {
    const f: Finding = { title: b.title, category: "bug", severity: "major", actual: b.title, evidence };
    const { findings: [r] } = await proveFindings([f], { workers: [worker], model: `bench/${MODEL}`, entries, about: app.about, review: false, shorten: false });
    const verdict = r.proof!.verdict;
    // Proven is right if the quote now tells the pages apart; the clean page is asked, not the model.
    const decides = verdict === "proven" && !(await probe("none", r.evidence!)).seen;
    cases.push({ bug: b.id, quote, evidence: describeEvidence(evidence), verdict, ...(r.filedEvidence ? { now: describeEvidence(r.evidence!) } : {}), right: quote === "good" ? decides : decides || verdict === "weak", why: r.proof!.why });
    const c = cases.at(-1)!;
    console.log(`${c.right ? "ok  " : "BAD "} ${c.bug} ${c.quote} ${c.verdict.padEnd(8)} ${c.evidence.slice(0, 90)}${c.now ? `  ->  ${c.now.slice(0, 90)}` : ""}${c.right || !c.why ? "" : `  (${c.why.slice(0, 140)})`}`);
    writeFileSync(out, JSON.stringify({ model: MODEL, effort: EFFORT, cases }, null, 1));
  }
}

const which = arg("apps", "dev");
const only = arg("bugs", "").split(",").filter(Boolean);
const queue = APPS.filter((a) => which === "all" || (which === "dev" ? !a.heldOut : which === "held" ? a.heldOut : which.split(",").includes(a.name))).flatMap((a) => a.bugs.filter((b) => !only.length || only.includes(b.id)).map((b) => ({ a, b })));
await Promise.all(Array.from({ length: Number(arg("jobs", "5")) }, async (_, n) => {
  for (let next = queue.shift(); next; next = queue.shift()) await one(next.a, next.b, `q${n}`).catch((e) => console.log(`lost: ${e instanceof Error ? e.message : e}`));
}));
const count = (quote: string, test: (c: Case) => boolean) => `${cases.filter((c) => c.quote === quote && test(c)).length} of ${cases.filter((c) => c.quote === quote).length}`;
console.log(`
good quotes kept or improved: ${count("good", (c) => c.right)}
weak quotes caught: ${count("weak", (c) => c.right)}, of which given a better one: ${count("weak", (c) => c.right && c.verdict === "proven")}
model calls: ${meters.get("quotes")!.calls}, input tokens: ${meters.get("quotes")!.input}`);
closeBrowserTools();
host.stop();
door.close();
process.exit(0);
