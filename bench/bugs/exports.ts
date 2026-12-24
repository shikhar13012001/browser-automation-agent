// Are the Playwright tests we hand over any good? For every planted bug, writes the test the product would
// export, then runs it against the page with the bug (it must fail) and the clean page (it must pass).
// Needs no model.   npx tsx bench/bugs/exports.ts
import { spawnSync } from "node:child_process";
import { stripVTControlCharacters } from "node:util";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { Finding } from "../../packages/protocol/src/finding.js";
import { playwrightTest } from "../../packages/protocol/src/playwright.js";
import { APPS, serve } from "./apps.js";
import { stepOf } from "./steps.js";

export type Case = { name: string; spec: string };
export type Outcome = Record<string, { ok: boolean; error: string }>;

// Runs specs with Playwright's own runner. The folder must be inside the repo, so they can import it.
export function runSpecs(cases: Case[]): Outcome {
  const dir = "bench/results/specs";
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  for (const c of cases) writeFileSync(`${dir}/${c.name}.spec.ts`, c.spec);
  const browser = process.env.CHROME ? `launchOptions: { executablePath: ${JSON.stringify(process.env.CHROME)} }, ` : "";
  writeFileSync(`${dir}/playwright.config.ts`, `export default { testDir: ".", fullyParallel: true, workers: 4, timeout: 20000, expect: { timeout: 3000 }, reporter: [["json", { outputFile: "out.json" }]], use: { ${browser}actionTimeout: 6000 } };\n`);
  const r = spawnSync("npx", ["playwright", "test", "-c", dir, "--trace", "off"], { encoding: "utf8" });
  if (!existsSync(`${dir}/out.json`)) throw new Error(r.stderr || r.stdout);
  const out = JSON.parse(readFileSync(`${dir}/out.json`, "utf8")) as { suites: { file: string; specs: { ok: boolean; tests: { results: { error?: { message?: string } }[] }[] }[] }[] };
  return Object.fromEntries(out.suites.map((s) => [s.file.replace(/\.spec\.ts$/, ""), { ok: s.specs.every((x) => x.ok), error: stripVTControlCharacters(s.specs[0].tests[0].results[0]?.error?.message ?? "").split("\n").slice(0, 6).join(" ").slice(0, 300) }]));
}

if (process.argv[1].endsWith("exports.ts")) {
  if (process.env.SERVE_ONLY) {
    createServer((req, res) => {
      const html = serve(new URL(req.url ?? "/", "http://x").pathname);
      res.writeHead(html ? 200 : 404, { "content-type": "text/html; charset=utf-8" }).end(html);
    }).listen(Number(process.env.SERVE_ONLY), "127.0.0.1");
  } else {
    // The runner blocks this process, so the pages are served from another one.
    const { spawn } = await import("node:child_process");
    const PORT = Number(process.env.PORT ?? 4790);
    const server = spawn(process.execPath, ["--import", "tsx", "bench/bugs/exports.ts"], { env: { ...process.env, SERVE_ONLY: String(PORT) }, stdio: "inherit" });
    for (let i = 0; i < 50 && !(await fetch(`http://localhost:${PORT}/b/tickets/none/`).then((r) => r.ok, () => false)); i++) await new Promise((r) => setTimeout(r, 200));
    const cases = APPS.flatMap((app) => app.bugs.flatMap((b) => [b.id, "none"].map((which): Case => {
      const steps = [{ do: "open", value: `http://localhost:${PORT}/b/${app.name}/${which}/` }, ...b.gold.steps.map(stepOf)];
      const finding: Finding = { title: b.title, evidence: b.gold.evidence, proof: { verdict: "proven", why: "", replays: { seen: 2, tried: 2 }, ms: 0, flow: { version: 1, steps, checks: [] } } };
      return { name: `${b.id}-${which === "none" ? "clean" : "bug"}`, spec: playwrightTest(finding)! };
    })));
    const out = runSpecs(cases);
    server.kill();
    let bad = 0;
    for (const b of APPS.flatMap((a) => a.bugs)) {
      const [bug, clean] = [out[`${b.id}-bug`], out[`${b.id}-clean`]];
      // Failing is not enough: it must fail at the check, not on the way there.
      const caught = !bug.ok && /expect\(|expect\./.test(bug.error);
      if (caught && clean.ok) continue;
      bad++;
      console.log(`BAD ${b.id} ${b.title}\n     with the bug: ${bug.ok ? "passed" : bug.error}\n     clean page:   ${clean.ok ? "passed" : clean.error}`);
    }
    console.log(`${cases.length / 2 - bad} of ${cases.length / 2} exported tests fail on the bug and pass on the clean page`);
    process.exit(bad ? 1 : 0);
  }
}
