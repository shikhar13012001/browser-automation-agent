// Testing behind a login, checked without a model: a person's sign-in is kept, every clean context starts
// signed in, nobody can end it by accident, and an exported test uses it too.   npx tsx bench/sign-in-test.ts
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import type { Finding } from "../packages/protocol/src/finding.js";
import { playwrightTest } from "../packages/protocol/src/playwright.js";

// Two products behind a login: one keeps its session in a cookie scripts can't read, the other keeps a token
// in local storage and is an empty page until its script has asked who is there.
const PORT = Number(process.env.PORT ?? 4950);
const live = new Set<string>();
const page = (body: string) => `<!doctype html><title>Desk</title><body>${body}</body>`;
const login = (to: string) => page(`<h1>Sign in</h1><form method=post action=${to}><label>Email <input name=email></label><label>Password <input name=password type=password></label><button>Sign in</button></form>`);
const site = createServer((req, res) => {
  const path = new URL(req.url!, "http://x").pathname;
  const html = (body: string, headers = {}) => res.writeHead(200, { "content-type": "text/html", ...headers }).end(body);
  const go = (to: string, headers = {}) => res.writeHead(303, { location: to, ...headers }).end();
  const sid = /sid=([\w-]+)/.exec(req.headers.cookie ?? "")?.[1] ?? "";
  if (path === "/revoke") return live.clear(), html("ok");
  if (path === "/login" && req.method === "POST") {
    const id = randomUUID();
    live.add(id);
    return go("/desk", { "set-cookie": `sid=${id}; HttpOnly; Path=/; SameSite=Lax` });
  }
  if (path === "/login") return html(login("/login"));
  if (path === "/logout") return live.delete(sid), go("/login");
  if (path === "/desk") return live.has(sid) ? html(page(`<h1>Hello Ana</h1><p id=n>Tasks: 3</p><button onclick="n.textContent='Tasks: 5'">Add task</button><header>${["Home", "Team", "Plans", "Files", "Notes", "Tags", "Help", "News", "Blog"].map((l) => `<a href="#${l}">${l}</a>`).join(" ")}<a href=/logout>Sign out</a></header>`)) : go("/login");
  if (path === "/token" && req.method === "POST") {
    const id = randomUUID();
    live.add(id);
    return html(`<script>localStorage.setItem("token","${id}");location="/spa"</script>`);
  }
  if (path === "/me") return live.has(req.headers.authorization ?? "") ? html("Ana") : res.writeHead(401).end();
  if (path === "/spa") return html(page(`<main id=m></main><script>fetch("/me",{headers:{authorization:localStorage.getItem("token")||""}}).then(async r=>{m.innerHTML=r.ok?"<h1>Hello "+await r.text()+"</h1>":${JSON.stringify(login("/token").replace(/<!.*?<body>|<\/body>/g, ""))}})</script>`));
  // Everybody makes up a password here. The product forgets nothing, but counts one point too many on the way back.
  if (path === "/join") return html(page(`<main id=m></main><script>
    let pw; const field = '<label>Password <input id=p type=password></label>';
    const home = (n) => { m.innerHTML = "<h1>Welcome</h1><p>Points: " + n + "</p><button id=out>Leave</button>"; out.onclick = back; };
    const back = () => { m.innerHTML = "<h1>Come back</h1>" + field + "<button id=b>Enter</button><p id=e></p>"; b.onclick = () => p.value === pw ? home(4) : (e.textContent = "Wrong password, " + (p.value.length) + " letters"); };
    m.innerHTML = "<h1>Join</h1>" + field + "<button id=b>Join</button>"; b.onclick = () => { pw = p.value; home(3); };
  </script>`));
  res.writeHead(404).end();
});

if (process.argv.includes("--serve")) {
  site.listen(PORT, "127.0.0.1");
} else {
  // Playwright's runner blocks this process, so the products are served from another one.
  const server = spawn(process.execPath, ["--import", "tsx", "bench/sign-in-test.ts", "--serve"], { env: { ...process.env, PORT: String(PORT) }, stdio: "inherit" });
  const base = `http://localhost:${PORT}`;
  for (let i = 0; i < 50 && !(await fetch(`${base}/login`).then((r) => r.ok, () => false)); i++) await new Promise((r) => setTimeout(r, 200));
  const dir = mkdtempSync(join(tmpdir(), "sign-in-test-"));
  process.env.INTENT_BROWSER_ISOLATE = "1";
  delete process.env.INTENT_BROWSER_SESSION;
  const { launchChrome } = await import("../apps/daemon/src/chrome.js");
  const { sessionWorks, signIn } = await import("../apps/daemon/src/session.js");
  const { browserTool, closeBrowserTools } = await import("../apps/daemon/src/tool-client.js");
  const { runSpecs } = await import("./bugs/exports.js");
  let chrome: { stop: () => void } | undefined;
  let failed = 0;
  const step = async (name: string, run: () => Promise<unknown>) => {
    try {
      await run();
      console.log(`ok   ${name}`);
    } catch (e) {
      failed++;
      console.log(`BAD  ${name}\n       ${e instanceof Error ? e.message.split("\n").slice(0, 6).join("\n       ") : e}`);
    }
  };
  // What the person at the window does.
  const person = async () => {
    const tool = browserTool("signin");
    const state = await tool.call("state", {});
    const id = (label: string) => Number(new RegExp(`\\[(\\d+)\\][^\\n]*"${label}`).exec(state)?.[1]);
    const r = await tool.call("act", { actions: [{ do: "fill", id: id("Email"), value: "ana@example.com" }, { do: "fill", id: id("Password"), value: "secret" }, { do: "click", id: id("Sign in") }] });
    assert.match(r, /Hello Ana/, r);
    return true;
  };
  const files = { desk: join(dir, "desk.json"), spa: join(dir, "spa.json") };
  const flow = (path: string) => ({ version: 1 as const, checks: [], steps: [{ do: "open" as const, value: `${base}/${path}` }] });
  const probe = async (worker: string, path: string) => JSON.parse(await browserTool(worker).call("probe", { flow: flow(path), evidence: { shows: "Hello Ana" } })) as { seen: boolean; why: string };

  for (const [path, file] of Object.entries(files)) await step(`${path}: a person signs in once and it is kept`, () => signIn(`${base}/${path}`, file, person, false));
  await step("the file can be read by its owner only", async () => assert.equal(statSync(files.desk).mode & 0o777, 0o600));
  chrome = await launchChrome();
  for (const [path, file] of Object.entries(files)) {
    await step(`${path}: a clean browser is signed out without it, signed in with it`, async () => {
      assert.equal((await probe(`out-${path}`, path)).seen, false);
      assert.equal(await sessionWorks(`${base}/${path}`, file), true);
      process.env.INTENT_BROWSER_SESSION = file;
      for (let i = 0; i < 2; i++) assert.deepEqual([(await probe(`in-${path}`, path)).why], [""]);
      assert.match(await browserTool(`in-${path}`).call("open", { url: `${base}/${path}` }), /Hello Ana/);
      delete process.env.INTENT_BROWSER_SESSION;
    });
  }
  await step("a tester can't sign everyone out", async () => {
    const tool = browserTool("in-desk");
    const id = Number(/\[(\d+)\][^\n]*"Sign out"/.exec(await tool.call("state", { all: true }))?.[1]);
    assert.match(await tool.call("act", { actions: [{ do: "click", id }] }), /share this sign-in/);
    assert.match(await tool.call("open", { url: `${base}/logout` }), /share this sign-in/);
    // Also when the page was read again since without its header.
    await tool.call("act", { actions: [{ do: "click", label: "Nowhere" }] });
    assert.match(await tool.call("act", { actions: [{ do: "click", id }] }), /share this sign-in/);
    assert.equal(await sessionWorks(`${base}/desk`, files.desk), true);
  });
  await step("an exported test signs in with the same file, and holds no secret", async () => {
    const f: Finding = { title: "Add task adds two", evidence: { shows: "Tasks: 5" }, proof: { verdict: "proven", why: "", replays: { seen: 2, tried: 2 }, ms: 0, flow: { version: 1, checks: [], steps: [{ do: "open", value: `${base}/desk` }, { do: "click", target: { kind: "button", label: "Add task" } }] } } };
    const spec = playwrightTest(f, true)!;
    assert.ok(!spec.includes("sid") && !spec.includes(dir));
    process.env.QA_SESSION = files.desk;
    const fixed = playwrightTest({ ...f, evidence: { shows: "Tasks: 9" } }, true)!;
    const r = runSpecs([{ name: "bug", spec }, { name: "fixed", spec: fixed }]);
    assert.match(r.bug.error, /toContainText/);
    assert.ok(r.fixed.ok, r.fixed.error);
  });
  await step("a password made up while testing can be typed again, and is written nowhere", async () => {
    const { proveFindings } = await import("../apps/daemon/src/prove.js");
    const { clearRecording, readFindings, readRecording } = await import("../apps/daemon/src/recording.js");
    const tool = browserTool("made-up");
    // New ones every time, so nothing here looks like somebody's password.
    const [right, wrong] = [randomUUID(), randomUUID()];
    await clearRecording("made-up");
    await tool.call("testing", { on: true });
    let page = await tool.call("open", { url: `${base}/join` });
    const act = async (...actions: [string, string, string?][]) => (page = await tool.call("act", { actions: actions.map(([d, label, value]) => ({ do: d, label, value })) }));
    await act(["fill", "Password", right], ["click", "Join"]);
    await act(["click", "Leave"]);
    await act(["fill", "Password", wrong], ["click", "Enter"]);
    assert.match(page, /Wrong password/, page);
    const file = (title: string, shows: string) => tool.call("report_bug", { title, severity: "minor", category: "bug", expected: "e", actual: "a", shows });
    assert.match(await file("It says how long the password was", `Wrong password, ${wrong.length} letters`), /^Filed/);
    await act(["fill", "Password", right], ["click", "Enter"]);
    assert.match(await file("A point too many", "Points: 4"), /^Filed/);
    await tool.call("testing", { on: false });
    const found = await readFindings("made-up");
    const entries = await readRecording("made-up");
    const r = await proveFindings(found, { workers: ["made-up", "made-up-2"], model: "none", entries, review: false, quotes: false, shorten: false });
    assert.deepEqual(r.findings.map((f) => [f.proof?.verdict, f.proof?.why]), [["proven", ""], ["proven", ""]]);
    assert.ok(![right, wrong].some((p) => JSON.stringify([found, entries, r]).includes(p)), "a password was written down");
    for (const w of ["made-up", "made-up-2"]) assert.equal(await browserTool(w).call("passwords", {}), "{}");
  });
  await step("an ended session is noticed", async () => {
    await fetch(`${base}/revoke`);
    for (const [path, file] of Object.entries(files)) assert.equal(await sessionWorks(`${base}/${path}`, file), false, path);
  });
  closeBrowserTools();
  chrome.stop();
  server.kill();
  rmSync(dir, { recursive: true, force: true });
  console.log(failed ? `${failed} failed` : "signing in works");
  process.exit(failed ? 1 : 0);
}
