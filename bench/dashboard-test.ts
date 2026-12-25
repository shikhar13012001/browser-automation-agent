// The dashboard as `npm run local` starts it, over HTTP: tasks, files, and who may see them. No model.
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const port = Number(process.env.WEB_PORT ?? 4760);
const url = `http://127.0.0.1:${port}`;
const data = mkdtempSync(join(tmpdir(), "dashboard-"));
// The build is shared with a dashboard that may be in use on this machine, so it is only tested in CI, or on request.
const BUILT = !!process.env.CI || process.argv.includes("--built");
const SECRET = "a long password for this test";
let bad = 0;
const ok = (name: string, pass: unknown, note = "") => {
  if (!pass) bad++;
  console.log(`${pass ? "ok " : "BAD"} ${name}${pass || !note ? "" : `: ${note}`}`);
};
async function start(): Promise<() => Promise<void>> {
  const env = { ...process.env, INTENT_DATA_DIR: data, PORT: String(port), DASHBOARD_SECRET: SECRET };
  delete (env as NodeJS.ProcessEnv).DATABASE_URL;
  const child = spawn(process.execPath, ["--import", "tsx", join(root, "scripts/local.ts"), "--no-daemon", ...(BUILT ? [] : ["--dev"])], { cwd: root, env });
  let said = "";
  for (const s of [child.stdout, child.stderr]) s.on("data", (d) => (said += d));
  const ended = new Promise<void>((r) => child.on("exit", () => r()));
  for (let i = 0; !(await fetch(`${url}/login`).then((r) => r.ok, () => false)); i++) {
    if (i > 240 || child.exitCode !== null) {
      child.kill();
      throw new Error(`the dashboard did not start:\n${said.slice(-800)}`);
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  return () => (child.kill(), ended);
}
const daemon = { Authorization: `Bearer ${SECRET}` };
const call = (path: string, init: RequestInit = {}) => fetch(url + path, { redirect: "manual", ...init });
const json = (body: unknown, headers: Record<string, string>, method = "POST") => ({ method, headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) });

let stop = await start();
try {
  ok("without signing in: the page leads to the login, the API says no", (await call("/")).status === 307 && (await call("/api/tasks")).status === 401);
  ok("a wrong password is refused", (await call("/api/login", json({ password: "guess" }, {}))).status === 401);
  const login = await call("/api/login", json({ password: SECRET }, {}));
  const set = login.headers.get("set-cookie") ?? "";
  const cookie = { Cookie: set.split(";")[0] };
  ok("the cookie does not contain the password", login.status === 200 && !decodeURIComponent(set).includes(SECRET) && /httponly/i.test(set), set);
  ok("the password itself is no longer accepted as a cookie", (await call("/api/tasks", { headers: { Cookie: `intent_agent_auth=${encodeURIComponent(SECRET)}` } })).status === 401);
  ok("signed in, the page opens", (await call("/", { headers: cookie })).status === 200);

  const form = new FormData();
  form.append("file", new File(["<script>alert(1)</script>"], "notes.html", { type: "text/html" }));
  const file = (await (await call("/api/uploads", { method: "POST", headers: cookie, body: form })).json()) as { url: string };
  ok("an attached file has no public address", file.url?.startsWith("/api/files/"), JSON.stringify(file));
  ok("and cannot be read without signing in", (await call(file.url)).status === 401);
  const got = await call(file.url, { headers: daemon });
  ok("the daemon reads it with its own login", (await got.text()) === "<script>alert(1)</script>");
  ok("an uploaded page is a download, not a page", got.headers.get("content-disposition")?.startsWith("attachment") && got.headers.get("content-security-policy")?.includes("sandbox"));

  const made = (await (await call("/api/tasks", json({ prompt: "Count the invoices", attachments: [file.url] }, cookie))).json()) as { id: string };
  const claims = await Promise.all(Array.from({ length: 4 }, () => call("/api/tasks/next?device=test", { headers: daemon })));
  ok("of four workers asking at once, one gets the task", claims.filter((r) => r.status === 200).length === 1 && claims.filter((r) => r.status === 204).length === 3, claims.map((r) => r.status).join());
  await call(`/api/tasks/${made.id}/events`, json({ kind: "action", message: "Opening the list" }, daemon));
  await call(`/api/tasks/${made.id}`, json({ status: "completed", output: "3", resultJson: { count: 3 }, usage: { inputTokens: 5, outputTokens: 1, cost: 0 } }, daemon, "PATCH"));
  await stop();
  stop = await start();
  const after = (await (await call(`/api/tasks/${made.id}`, { headers: cookie })).json()) as { status: string; output: string; resultJson: { count: number }; attachments: string[] };
  ok("after a restart the task, its result, the file and the sign-in are still there", after.status === "completed" && after.output === "3" && after.resultJson.count === 3 && after.attachments[0] === file.url && (await call(file.url, { headers: cookie })).status === 200, JSON.stringify(after).slice(0, 300));
} finally {
  await stop();
  rmSync(data, { recursive: true, force: true });
}
console.log(bad ? `${bad} failed` : "all ok");
process.exit(bad ? 1 : 0);
