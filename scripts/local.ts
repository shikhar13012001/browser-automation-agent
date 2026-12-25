// The dashboard and the daemon on this machine, with no accounts: `npm run local`. Tasks go into a Postgres
// that runs inside the dashboard, and files into a folder. Nothing outside this computer can connect.
import { spawn, spawnSync } from "node:child_process";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const port = process.env.PORT ?? "3000";
const url = `http://127.0.0.1:${port}`;
const env = { ...process.env, INTENT_DATA_DIR: process.env.INTENT_DATA_DIR ?? join(homedir(), ".intent-agent", "dashboard") };
const run = (args: string[], cwd: string, extra: Record<string, string> = {}) => spawn(process.execPath, args, { cwd, env: { ...env, ...extra }, stdio: "inherit" });

const next = join(root, "node_modules/next/dist/bin/next");
const dev = process.argv.includes("--dev");
if (!dev) {
  console.log("Building the dashboard...");
  const built = spawnSync(process.execPath, [next, "build"], { cwd: join(root, "apps/web"), env, encoding: "utf8" });
  if (built.status) {
    console.error(built.stdout + built.stderr);
    process.exit(1);
  }
}
const web = run([next, dev ? "dev" : "start", "-H", "127.0.0.1", "-p", port], join(root, "apps/web"));
const children = [web];
const stop = () => { for (const c of children) c.kill(); };
process.on("SIGINT", stop).on("SIGTERM", stop);
web.on("exit", (code) => { stop(); process.exitCode ??= code ?? 0; });

while (web.exitCode === null && !(await fetch(`${url}/login`).then((r) => r.ok, () => false))) await new Promise((r) => setTimeout(r, 500));
if (web.exitCode === null && !process.argv.includes("--no-daemon")) {
  const daemon = run(["--import", "tsx", "src/index.ts"], join(root, "apps/daemon"), { CLOUD_API_URL: url });
  daemon.on("exit", () => console.log("The daemon has stopped. The dashboard is still open; press Ctrl+C to close it."));
  children.push(daemon);
}
if (web.exitCode === null) console.log(`\nDashboard: ${url}\nIts data:  ${env.INTENT_DATA_DIR}\n`);
