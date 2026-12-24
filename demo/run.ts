// The whole thing, on your machine, with no API key:   npm run demo
//
// A small ticket shop with seven planted bugs is served locally, and testers go through it in a real
// headless Chrome. Only the model's words come from a recording (demo/replies.json, made with
// `npm run demo -- --record`); every click, replay, check and screenshot happens now.
import { spawn, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { serve } from "../bench/bugs/apps.js";
import { recordedModel } from "./model.js";

// Fixed, because the address is part of what the testers were asked.
const SHOP = 4555;
const MODEL = 4556;
const url = `http://localhost:${SHOP}/b/tickets/all/`;
const record = process.argv.includes("--record");
const check = process.argv.includes("--check");

let send: ((body: object) => Promise<Record<string, unknown>>) | undefined;
if (record) {
  const { ask } = await import("../bench/meter.js");
  send = ask;
}
const shop = createServer((req, res) => {
  const html = serve(new URL(req.url ?? "/", url).pathname);
  res.writeHead(html ? 200 : 404, { "content-type": "text/html; charset=utf-8" }).end(html);
}).listen(SHOP, "127.0.0.1");
shop.on("error", (e: NodeJS.ErrnoException) => {
  console.error(e.code === "EADDRINUSE" ? `Port ${SHOP} is taken. Is the demo already running?` : e.message);
  process.exit(2);
});
if (process.argv.includes("--shop")) {
  console.log(`The shop with its bugs: ${url}\nWithout them:           ${url.replace("/all/", "/none/")}`);
  await new Promise(() => {});
}
const model = await recordedModel("demo/replies.json", MODEL, send);

const note = "Demo: the testers' words come from a recording. The browser, the replays and the checks are live.";
if (!record) console.log(`${note}\n`);
const args = ["--import", "tsx", "apps/daemon/src/qa.ts", url, "Find an event, buy tickets for two different events, use the promo code SPRING10, and check out.", "--about", "Stagedoor sells theatre and concert tickets.", "--persona", "newcomer,editor", "--model", "custom/recorded", ...(record ? [] : ["--note", note])];
const code = await new Promise<number>((r) => spawn(process.execPath, args, { stdio: "inherit", env: { ...process.env, INTENT_MODEL_URL: `http://localhost:${MODEL}`, OPENAI_API_KEY: "" } }).on("close", (c) => r(c ?? 1)));
model.stop();
shop.close();

if (check) {
  // For CI: the recording still fits the product, and bugs are still proven from it.
  const { issues } = JSON.parse(readFileSync("qa-report/report.json", "utf8")) as { issues: { verdict?: string }[] };
  const proven = issues.filter((i) => i.verdict === "proven").length;
  const ok = proven >= 2 && model.missing() === 0;
  console.log(ok ? "demo ok" : `demo broken: ${proven} proven, ${model.missing()} questions without a recorded reply`);
  process.exit(ok ? 0 : 1);
}
if (code <= 1 && !process.env.CI && process.stdout.isTTY) {
  const opener = process.platform === "darwin" ? "open" : process.platform === "win32" ? "explorer" : "xdg-open";
  spawnSync(opener, ["qa-report/report.html"], { stdio: "ignore" });
}
process.exit(code > 1 ? code : 0);
