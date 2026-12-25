// How fast are the browser tools themselves? No model: open a page, look at it again, type and look, on the
// 15 practice pages of bench/compare. For this project also saved proofs of every third planted bug.
//   RIVALS=<folder> npx tsx bench/speed.ts --arms ours,playwright,devtools --out bench/results/speed.json
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { cpus, tmpdir } from "node:os";
import { join } from "node:path";
import { launchChrome } from "../apps/daemon/src/chrome.js";
import { APPS } from "./bugs/apps.js";
import { start } from "./bugs/host.js";
import { stepOf } from "./bugs/steps.js";
import { serveSite } from "./compare/site.js";
import { TASKS } from "./compare/tasks.js";

const arg = (name: string, or: string) => (process.argv.includes(`--${name}`) ? process.argv[process.argv.indexOf(`--${name}`) + 1] : or);
const ARM = arg("arm", "");
const PORT = Number(arg("port", "4710"));
const TIMES = Number(arg("times", "5"));
const RIVALS = process.env.RIVALS ?? "";
const CHROME = process.env.CHROME ?? "/opt/pw-browsers/chromium";
const node = process.execPath;
const COMMANDS: Record<string, string[]> = {
  playwright: [node, join(RIVALS, "js/node_modules/@playwright/mcp/cli.js"), "--headless", "--isolated", "--no-sandbox", "--output-dir", join(tmpdir(), "playwright-mcp"), "--executable-path", CHROME],
  devtools: [node, join(RIVALS, "js/node_modules/.bin/chrome-devtools-mcp"), "--headless", "--isolated", "--executablePath", CHROME, "--chromeArg=--no-sandbox", "--no-usage-statistics"],
};
const quantile = (list: number[], q: number) => [...list].sort((a, b) => a - b)[Math.min(list.length - 1, Math.floor(list.length * q))];
const sum = (list: number[]) => ({ median: Math.round(quantile(list, 0.5)), p95: Math.round(quantile(list, 0.95)), n: list.length });

if (!ARM) {
  // Each tool gets a process and a browser of its own, one after the other.
  const out = arg("out", "bench/results/speed.json");
  const arms: Record<string, unknown> = {};
  for (const [i, name] of arg("arms", "ours").split(",").entries()) {
    const r = spawnSync(node, ["--import", "tsx", "bench/speed.ts", "--arm", name, "--port", String(PORT + i * 5), "--times", String(TIMES)], { encoding: "utf8", env: { ...process.env, INTENT_BROWSER_ISOLATE: "1", ...(COMMANDS[name] ? { INTENT_BROWSER_COMMAND: JSON.stringify(COMMANDS[name]) } : {}) }, maxBuffer: 1 << 26 });
    const line = r.stdout.split("\n").find((l) => l.startsWith("RESULT "));
    if (!line) throw new Error(`${name}: ${r.stderr.slice(-600)}`);
    arms[name] = JSON.parse(line.slice(7));
    const old = existsSync(out) ? JSON.parse(readFileSync(out, "utf8")).arms : {};
    writeFileSync(out, JSON.stringify({ machine: `${cpus().length} × ${cpus()[0]?.model}`, times: TIMES, arms: { ...old, ...arms } }, null, 1) + "\n");
    console.log(name, JSON.stringify(arms[name], (k, v) => (k === "pages" ? undefined : v)));
  }
  process.exit(0);
}

createServer((req, res) => void serveSite(req, res, new URL(req.url ?? "/", `http://localhost:${PORT}`)).then((ok) => ok || res.writeHead(404).end())).listen(PORT, "127.0.0.1");
const chrome = ARM === "ours" ? await launchChrome() : undefined;
const { browserTool, closeBrowserTools } = await import("../apps/daemon/src/tool-client.js");
const tool = browserTool("speed");
const timed = async <T>(run: () => Promise<T>): Promise<[number, T]> => {
  const t = performance.now();
  const r = await run();
  return [performance.now() - t, r];
};
const call = async (name: string, args: Record<string, unknown>) => {
  const out = await tool.call(name, args);
  if (/^(Error:|### Error|ERR |Input validation)/m.test(out)) throw new Error(`${name}: ${out.slice(0, 300)}`);
  return out;
};

// The same three things for every tool. Each ends with the page as a model would get it.
let pageId = 0;
type Driver = { open: (url: string) => Promise<string>; look: () => Promise<string>; type: (field: string, text: string) => Promise<string>; field: (name: string) => RegExp };
const DRIVERS: Record<string, Driver> = {
  ours: { open: (url) => call("open", { url }), look: () => call("state", {}), type: (id, value) => call("act", { actions: [{ do: "fill", id: Number(id), value }] }), field: (name) => new RegExp(`\\[(\\d+)\\] textbox "${name}`) },
  playwright: {
    open: async (url) => (await call("browser_navigate", { url }), call("browser_snapshot", {})),
    look: () => call("browser_snapshot", {}),
    type: async (target, text) => (await call("browser_type", { target, text }), call("browser_snapshot", {})),
    field: (name) => new RegExp(`textbox "${name}[^\\n]*?\\[ref=(\\w+)\\]`),
  },
  devtools: {
    open: async (url) => {
      if (pageId) await call("navigate_page", { pageId, url });
      else {
        const said = await call("new_page", { url });
        pageId = Number(/(\d+):[^\n]*\[selected\]/.exec(said)?.[1] ?? 0);
        if (!pageId) throw new Error(`no page in: ${said.slice(0, 400)}`);
      }
      return call("take_snapshot", { pageId });
    },
    look: () => call("take_snapshot", { pageId }),
    type: (uid, value) => call("fill", { pageId, uid, value, includeSnapshot: true }),
    field: (name) => new RegExp(`uid=(\\S+) textbox "${name}`),
  },
};
// One ordinary text field on each page that has one.
const FIELDS: Record<string, string> = { delivery: "Street address", profile: "Full name", zoo: "Company name" };
const d = DRIVERS[ARM];
const [startup] = await timed(() => tool.tools());
const open: number[] = [], look: number[] = [], type: number[] = [];
const pages: Record<string, number> = {};
for (const t of TASKS) {
  const url = `http://localhost:${PORT}/t/speed/${t.start}`;
  for (let i = 0; i < TIMES; i++) {
    const [ms, view] = await timed(() => d.open(url));
    open.push(ms);
    pages[t.start] = view.length;
    look.push((await timed(d.look))[0]);
    if (FIELDS[t.start]) {
      const field = d.field(FIELDS[t.start]).exec(view)?.[1];
      if (!field) throw new Error(`${t.start}: no field ${FIELDS[t.start]}`);
      const [took, after] = await timed(() => d.type(field, `text ${i}`));
      if (!after.includes(`text ${i}`)) throw new Error(`${t.start}: the typed text is not on the page`);
      type.push(took);
    }
  }
}
const result: Record<string, unknown> = { startupMs: Math.round(startup), openMs: sum(open), lookMs: sum(look), typeMs: sum(type), viewChars: { median: quantile(Object.values(pages), 0.5), total: Object.values(pages).reduce((a, b) => a + b, 0) }, pages };

if (ARM === "ours") {
  // A saved proof: a clean browser, all steps, then the question whether the bug is there.
  const host = await start(PORT + 1);
  const proofs: number[] = [];
  let steps = 0;
  const bugs = APPS.flatMap((app) => app.bugs.map((bug) => ({ app, bug }))).filter((_, i) => i % 3 === 0);
  await browserTool("proof").tools();
  for (const { app, bug } of bugs) {
    const [ms, out] = await timed(() => browserTool("proof").call("probe", { flow: { version: 1, checks: [], steps: [{ do: "open", value: `http://localhost:${PORT + 1}/b/${app.name}/${bug.id}/` }, ...bug.gold.steps.map(stepOf)] }, evidence: bug.gold.evidence, findMs: 1500 }));
    if (!JSON.parse(out).seen) throw new Error(`${bug.id} was not seen`);
    proofs.push(ms);
    steps += bug.gold.steps.length + 1;
  }
  result.proofMs = { ...sum(proofs), stepsPerProof: Math.round((steps / bugs.length) * 10) / 10 };
  host.stop();
}
console.log(`RESULT ${JSON.stringify(result)}`);
closeBrowserTools();
chrome?.stop();
process.exit(0);
