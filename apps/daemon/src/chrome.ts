import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// The agent drives a Chrome started with a debug port. If that Chrome was closed or crashed while
// nobody was watching, every queued task would fail on its first tool call -- so before each task the
// daemon checks the port and, if it's down, starts that Chrome again (a separate instance with its
// own profile; the user's everyday Chrome is left alone).
const CDP_URL = process.env.INTENT_BROWSER_CDP_URL ?? "http://127.0.0.1:9222";
const PROFILE = process.env.INTENT_AGENT_CHROME_PROFILE;
const AUTOSTART = process.env.INTENT_AGENT_CHROME_AUTOSTART !== "0";

const CANDIDATES: Record<string, string[]> = {
  win32: [
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    `${process.env.LOCALAPPDATA ?? ""}\\Google\\Chrome\\Application\\chrome.exe`,
  ],
  darwin: ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"],
  linux: ["/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium", "/usr/bin/chromium-browser", "/opt/pw-browsers/chromium"],
};

async function reachable(): Promise<boolean> {
  try {
    const res = await fetch(`${CDP_URL}/json/version`, { signal: AbortSignal.timeout(2000) });
    return res.ok;
  } catch {
    return false;
  }
}

function chromePath(): string | undefined {
  if (process.env.INTENT_AGENT_CHROME_PATH) return process.env.INTENT_AGENT_CHROME_PATH;
  return (CANDIDATES[process.platform] ?? []).find((p) => existsSync(p));
}

// Resolves when the debug port answers; throws a message meant for the user when it can't be made to.
export async function ensureChrome(): Promise<void> {
  if (await reachable()) return;
  const port = new URL(CDP_URL).port || "9222";
  const exe = chromePath();
  if (!AUTOSTART || !PROFILE || !exe) {
    throw new Error(
      `Chrome is not reachable on ${CDP_URL}. Start it with remote debugging (scripts/start-debug-chrome.ps1)` +
        (PROFILE ? "" : ", or set INTENT_AGENT_CHROME_PROFILE in apps/daemon/.env so the daemon can start it itself") +
        ".",
    );
  }
  console.log(`[chrome] debug port ${port} is down -- starting Chrome with profile ${PROFILE}`);
  // The last three keep a covered/background window rendering at full speed (the tool also uses
  // focus emulation, but these cover tabs it hasn't touched yet).
  const flags = [
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${PROFILE}`,
    "--no-first-run",
    "--restore-last-session",
    "--disable-backgrounding-occluded-windows",
    "--disable-renderer-backgrounding",
    "--disable-background-timer-throttling",
  ];
  // Extensions inject content scripts into every page: with a copied everyday profile (~30 of them)
  // a navigation took ~1.6s instead of ~90ms. Logins live in cookies, so they still work without them.
  if (process.env.INTENT_AGENT_CHROME_EXTENSIONS !== "1") flags.push("--disable-extensions");
  const child = spawn(exe, flags, {
    detached: true,
    stdio: "ignore",
  });
  child.unref();
  for (let waited = 0; waited < 30_000; waited += 1000) {
    await new Promise((r) => setTimeout(r, 1000));
    if (await reachable()) {
      console.log("[chrome] Chrome is back");
      return;
    }
  }
  throw new Error(`Started Chrome but its debug port ${port} did not come up within 30s.`);
}

// The port asked for, or any free one. A taken port must not pass: the run would end up in someone else's Chrome.
function freePort(wanted: number): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once("error", () => reject(new Error(`Port ${wanted} is already in use`)));
    probe.listen(wanted, "127.0.0.1", () => {
      const { port } = probe.address() as { port: number };
      probe.close(() => resolve(port));
    });
  });
}

// A Chrome of its own for one test run: no window unless asked for, an empty profile that is deleted
// afterwards, and nothing to do with the user's browser. The browser tool is pointed at it.
export async function launchChrome(wanted = 0, show = false): Promise<{ stop: () => void }> {
  const port = await freePort(wanted);
  const exe = chromePath();
  if (!exe) throw new Error("Chrome was not found. Install it, or set INTENT_AGENT_CHROME_PATH to its program file.");
  const profile = mkdtempSync(join(tmpdir(), "intent-qa-"));
  const child = spawn(exe, [`--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, "--no-first-run", "--window-size=1280,900", "--disable-extensions", ...(show ? [] : ["--headless=new"]), ...(process.getuid?.() === 0 ? ["--no-sandbox"] : []), "about:blank"], { stdio: "ignore" });
  const stop = () => {
    // The caller usually ends the process right after this, so the folder has to go now.
    child.kill("SIGKILL");
    try {
      rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    } catch {
      // Windows can hold on to a file for a moment; it is in the temp folder anyway
    }
  };
  process.env.INTENT_BROWSER_CDP_URL = `http://127.0.0.1:${port}`;
  // Its recordings too: two runs at once use the same tester names, and would take each other's bug reports.
  process.env.INTENT_BROWSER_DIR = join(profile, "intent-browser");
  for (let waited = 0; waited < 15_000; waited += 100) {
    if (await fetch(`http://127.0.0.1:${port}/json/version`).then((r) => r.ok, () => false)) return { stop };
    await new Promise((r) => setTimeout(r, 100));
  }
  stop();
  throw new Error("Chrome did not start within 15 seconds");
}
