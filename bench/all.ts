// Every check that needs a browser but no model, side by side in one headless Chrome.   npm run test:browser
import { spawn } from "node:child_process";
import { launchChrome } from "../apps/daemon/src/chrome.js";

const CHECKS: [name: string, args: string[]][] = [
  ["every kind of control (29 widgets)", ["bench/zoo-test.ts"]],
  ["what the model gets to read", ["bench/read-test.ts", "--cases"]],
  ["record, replay, repair, approval", ["bench/replay-test.ts", "safety"]],
  ["one saved flow for every persona", ["bench/replay-test.ts", "personas"]],
  ["testing behind a login", ["bench/sign-in-test.ts"]],
  ["the dashboard on one machine", ["bench/dashboard-test.ts"]],
  ["planted bugs: tickets", ["bench/bugs/check.ts", "tickets"]],
  ["planted bugs: contacts", ["bench/bugs/check.ts", "contacts"]],
  ["planted bugs: invoices", ["bench/bugs/check.ts", "invoices"]],
  ["planted bugs: clinic", ["bench/bugs/check.ts", "clinic"]],
  ["planted bugs: library", ["bench/bugs/check.ts", "library"]],
  ["planted bugs: hours", ["bench/bugs/check.ts", "hours"]],
  ["exported Playwright tests", ["bench/bugs/exports.ts"]],
];
const JOBS = Number(process.env.JOBS ?? 5);

const site = spawn(process.execPath, ["bench/fixture/server.mjs"], { stdio: "ignore" });
const chrome = await launchChrome(Number(process.env.CDP_PORT ?? 9444));
let failed = 0;
const queue = CHECKS.map(([name, args], n) => async () => {
  const started = Date.now();
  let out = "";
  const child = spawn(process.execPath, ["--import", "tsx", ...args], { env: { ...process.env, WEB_PORT: "4990", PORT: String(4900 + n * 4), INTENT_BROWSER_WORKER: `check${n}` } });
  for (const s of [child.stdout, child.stderr]) s.on("data", (d) => (out += d));
  const code = await new Promise((r) => child.on("close", r));
  if (code) failed++;
  console.log(`${code ? "FAIL" : "ok  "} ${name} (${Math.round((Date.now() - started) / 1000)} s)${code ? `\n${out.trimEnd().split("\n").slice(-25).map((l) => `     ${l}`).join("\n")}` : ""}`);
});
await Promise.all(Array.from({ length: JOBS }, async () => { for (let next = queue.shift(); next; next = queue.shift()) await next(); }));
chrome.stop();
site.kill();
console.log(failed ? `${failed} of ${CHECKS.length} failed` : `all ${CHECKS.length} passed`);
process.exit(failed ? 1 : 0);
