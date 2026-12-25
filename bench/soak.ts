// Does it survive being left alone? Repeats bug proofs non-stop, several at a time, and watches what is left
// behind: memory, open tabs, Chrome processes, and wrong answers. Needs no model.
//   npx tsx bench/soak.ts --minutes 60 --out bench/results/soak.json
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { APPS } from "./bugs/apps.js";
import { start } from "./bugs/host.js";
import { stepOf } from "./bugs/steps.js";

const arg = (name: string, or: string) => (process.argv.includes(`--${name}`) ? process.argv[process.argv.indexOf(`--${name}`) + 1] : or);
const PORT = Number(arg("port", "4980"));
const MINUTES = Number(arg("minutes", "10"));
const JOBS = Number(arg("jobs", "3"));
const EVERY = Number(arg("every", "60")) * 1000;
process.env.INTENT_BROWSER_ISOLATE = "1";
const host = await start(PORT);
const { browserTool, closeBrowserTools } = await import("../apps/daemon/src/tool-client.js");

type Sample = { minute: number; proofs: number; wrong: number; slowest: number; chromeMb: number; chromeProcesses: number; toolsMb: number; tabs: number };
const samples: Sample[] = [];
const wrong: string[] = [];
let proofs = 0;
let slowest = 0;

// Everything this process started, by walking the process table.
function family(): { cmd: string; mb: number }[] {
  const rows = execFileSync("ps", ["-eo", "pid=,ppid=,rss=,args="], { encoding: "utf8" }).split("\n").flatMap((l) => {
    const m = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/.exec(l);
    return m ? [{ pid: +m[1], ppid: +m[2], mb: +m[3] / 1024, cmd: m[4] }] : [];
  });
  const mine = new Set([process.pid]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const r of rows) if (mine.has(r.ppid) && !mine.has(r.pid)) grew = !!mine.add(r.pid);
  }
  return rows.filter((r) => mine.has(r.pid) && r.pid !== process.pid);
}
async function sample(began: number): Promise<void> {
  const all = family();
  const chrome = all.filter((p) => /chrom/i.test(p.cmd) && !/index\.ts/.test(p.cmd));
  const tabs = (await fetch(`${process.env.INTENT_BROWSER_CDP_URL}/json/list`).then((r) => r.json())) as { type: string }[];
  const s: Sample = { minute: Math.round((Date.now() - began) / 6000) / 10, proofs, wrong: wrong.length, slowest, chromeMb: Math.round(chrome.reduce((n, p) => n + p.mb, 0)), chromeProcesses: chrome.length, toolsMb: Math.round(all.filter((p) => /browser-mcp/.test(p.cmd)).reduce((n, p) => n + p.mb, 0)), tabs: tabs.filter((t) => t.type === "page").length };
  slowest = 0;
  samples.push(s);
  console.log(JSON.stringify(s));
  writeFileSync(arg("out", "bench/results/soak.json"), JSON.stringify({ minutes: MINUTES, jobs: JOBS, wrong, samples }, null, 1));
}

const cases = APPS.flatMap((app) => app.bugs.flatMap((bug) => [bug.id, "none"].map((page) => ({ app, bug, page }))));
const began = Date.now();
const until = began + MINUTES * 60_000;
let next = 0;
const timer = setInterval(() => void sample(began), EVERY);
await Promise.all(Array.from({ length: JOBS }, async (_, n) => {
  while (Date.now() < until) {
    const { app, bug, page } = cases[next++ % cases.length];
    const t = Date.now();
    const r = await browserTool(`soak-${n}`).call("probe", { flow: { version: 1, checks: [], steps: [{ do: "open", value: `http://localhost:${PORT}/b/${app.name}/${page}/` }, ...bug.gold.steps.map(stepOf)] }, evidence: bug.gold.evidence, findMs: 1500 });
    slowest = Math.max(slowest, Date.now() - t);
    proofs++;
    const seen = r.startsWith("{") && (JSON.parse(r) as { seen: boolean }).seen;
    if (seen !== (page !== "none") || !r.startsWith("{")) wrong.push(`${bug.id} on ${page}: ${r.slice(0, 200)}`);
  }
}));
clearInterval(timer);
await sample(began);
closeBrowserTools();
host.stop();
await new Promise((r) => setTimeout(r, 3000));
// esbuild belongs to tsx, which runs this file.
const left = family().filter((p) => !/^ps |esbuild/.test(p.cmd));
console.log(left.length ? `left running: ${left.map((p) => p.cmd.slice(0, 80)).join("; ")}` : "nothing left running");
for (const w of wrong.slice(0, 10)) console.log(`wrong: ${w}`);
process.exit(wrong.length || left.length ? 1 : 0);
