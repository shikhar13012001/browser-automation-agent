// Tests a web product from the command line and proves what it finds.
//   npm run qa -- https://staging.example.com "Sign up, create a project and invite a colleague"
import { exec } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createInterface } from "node:readline";
import { parseArgs, promisify } from "node:util";
import { config as loadEnv } from "dotenv";
import { buildBatchReport } from "@intent-agent/protocol/report";

const HELP = `npm run qa -- <url> "<journey>" [options]

  --persona <names>  newcomer, editor, breaker (default: all three, side by side)
  --about <text>     what the product is meant to do; rules a tester can't see on the page help most
  --sign-in          for a product behind a login: a window opens, you sign in with a test account, and the
                     sign-in is kept for the next runs. The model never sees your password
  --session <file>   use this sign-in instead: a Playwright storageState file, for example from CI
  --reset <command>  run before every replay, e.g. to restore a test database
  --model <name>     default: the first model in INTENT_AGENT_MODEL
  --out <folder>     default: qa-report
  --show             show the browser

Exits with 1 when a bug was proven, so it can guard a pull request. Test a copy, not production: the
testers send forms and delete things, and every report is repeated several times.`;

const root = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const home = process.env.INIT_CWD ?? process.cwd();
loadEnv({ path: [join(home, ".env"), join(root, "apps/daemon/.env")], quiet: true });
const { values: o, positionals } = parseArgs({
  allowPositionals: true,
  options: { persona: { type: "string", default: "newcomer,editor,breaker" }, about: { type: "string" }, reset: { type: "string" }, model: { type: "string" }, out: { type: "string", default: "qa-report" }, show: { type: "boolean" }, "sign-in": { type: "boolean" }, session: { type: "string" }, port: { type: "string", default: "0" }, note: { type: "string" }, help: { type: "boolean", short: "h" } },
});
const [url, goal] = positionals;
if (o.help || !url || !goal || !URL.canParse(url)) {
  console.log(HELP);
  process.exit(o.help ? 0 : 2);
}

process.env.INTENT_BROWSER_ISOLATE = "1";
const { launchChrome } = await import("./chrome.js");
const { directProvider, splitModel } = await import("./config.js");
const { sessionFile, sessionWorks, signIn } = await import("./session.js");
const { closeBrowserTools } = await import("./tool-client.js");
const { PERSONAS, testProduct } = await import("./test-product.js");
const { qaPage } = await import("./qa-page.js");
const { parseModelChain } = await import("./markers.js");

const model = o.model ?? parseModelChain(process.env.INTENT_AGENT_MODEL, "openai/gpt-6-luna")[0];
const personas = o.persona.split(",").map((name) => PERSONAS[name.trim()] ?? { name: name.trim().slice(0, 40).replace(/[^\w-]+/g, "-"), about: name.trim() });
const [providerID] = splitModel(model);
if (!directProvider(providerID)?.key) {
  console.error(`No API key for "${providerID}". Set it in apps/daemon/.env (see .env.example), or run "npm run demo", which needs none.`);
  process.exit(2);
}

const session = o.session ? resolve(home, o.session) : o["sign-in"] ? sessionFile(url) : "";
// True once Enter is pressed; false when nobody is there to press it.
const enter = () => new Promise<boolean>((done) => {
  console.log("Sign in in the window that has opened, with a test account. When you see the product, come back and press Enter here.");
  const lines = createInterface({ input: process.stdin });
  lines.once("line", () => (done(true), lines.close()));
  lines.once("close", () => done(false));
});

const out = resolve(home, o.out);
// A test left over from the last run would look like a bug of this one. Only files named the way this
// program names them are removed, since --out can be any folder.
for (const [folder, ours] of [["tests", /^\d+-[a-z0-9-]*\.spec\.ts$/], ["screenshots", /^\d+\.png$/]] as const) {
  mkdirSync(join(out, folder), { recursive: true });
  for (const f of readdirSync(join(out, folder))) if (ours.test(f)) rmSync(join(out, folder, f));
}
let chrome = await launchChrome(Number(o.port), o.show);
let code = 0;
try {
  if (session) {
    if (!(await sessionWorks(url, session))) {
      if (!o["sign-in"]) throw new Error(`The sign-in in ${session} does not work on ${url}: the page is the same with it and without it. Make a new one with --sign-in.`);
      closeBrowserTools();
      chrome.stop();
      await signIn(url, session, enter);
      chrome = await launchChrome(Number(o.port), o.show);
      if (!(await sessionWorks(url, session))) throw new Error("The sign-in did not carry over to a clean browser. Either the page looks the same to everyone (then give the address of a page only members see), or the product keeps its sign-in somewhere other than cookies and local storage, which isn't supported yet.");
    }
    process.env.INTENT_BROWSER_SESSION = session;
    closeBrowserTools();
    console.log(`Signed in with ${session}`);
  }
  const run = await testProduct({
    url,
    goal,
    about: o.about,
    personas,
    model,
    reset: o.reset ? async () => void (await promisify(exec)(o.reset!, { cwd: home, timeout: 60_000 })) : undefined,
    shotFile: (n) => join(out, "screenshots", `${n + 1}.png`),
    onEvent: (who, _kind, message) => console.log(`${who.padEnd(9)} ${message.replace(/\s+/g, " ").slice(0, 150)}`),
  });
  const report = buildBatchReport(run.explorations.map((e, i) => ({ id: String(i), label: e.persona, status: e.error ? "failed" : "completed", findings: run.findings.filter((f) => f.persona === e.persona) })));
  const proven = report.issues.filter((i) => i.verdict === "proven");
  const shots = new Map(proven.flatMap((i) => (i.example.proof?.screenshot ? [[i.example.proof.screenshot, `data:image/png;base64,${readFileSync(i.example.proof.screenshot).toString("base64")}`] as const] : [])));
  proven.forEach((i, n) => i.example.proof?.test && writeFileSync(join(out, "tests", `${n + 1}-${i.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60)}.spec.ts`), i.example.proof.test));
  writeFileSync(join(out, "report.html"), qaPage(run, report, shots, o.note));
  writeFileSync(join(out, "report.json"), JSON.stringify({ ...run, explorations: run.explorations.map(({ entries: _typed, ...e }) => e), issues: report.issues }, null, 1));

  const count = (v: string) => report.issues.filter((i) => i.verdict === v).length;
  console.log(`\n${proven.length} proven, ${count("disputed")} disputed, ${count("weak")} with weak evidence, ${count("unproven")} not repeated, ${count("opinion")} remarks. ${run.seconds} s, ${run.replays} replays, ${(run.usage.inputTokens + run.usage.outputTokens).toLocaleString("en")} tokens.`);
  for (const i of proven) console.log(`  ${i.severity}: ${i.title}`);
  console.log(`Report: ${relative(home, join(out, "report.html"))}`);
  const broken = run.explorations.filter((e) => e.error);
  for (const e of broken) console.error(`${e.persona} stopped early: ${e.error}`);
  if (session && !(await sessionWorks(url, session))) console.error("The sign-in stopped working during the run, so reports that did not happen again may be real. Sign in again and repeat it.");
  code = proven.length ? 1 : broken.length === run.explorations.length ? 2 : 0;
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  code = 2;
} finally {
  closeBrowserTools();
  chrome.stop();
}
process.exit(code);
