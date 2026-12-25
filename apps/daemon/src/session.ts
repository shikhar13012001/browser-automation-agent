import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { launchChrome } from "./chrome.js";
import { browserTool, closeBrowserTools } from "./tool-client.js";

// Testing behind a login. A person signs in once, by hand, in a window of its own, so passwords, codes sent
// to a phone and single sign-on all work and none of it goes near the model. What is kept is the signed-in
// state, which every tester and every replay starts from.

export const sessionFile = (url: string) => join(homedir(), ".intent-agent", "sessions", `${new URL(url).host.replace(/[^\w.-]+/g, "-")}.json`);

type View = { url: string; heading: string; text: string; password: boolean };

async function view(url: string, file: string): Promise<View> {
  const r = await browserTool("session").call("session", { url, file });
  if (!r.startsWith("{")) throw new Error(r.replace(/^Error: /, ""));
  return JSON.parse(r) as View;
}

// Whether the kept sign-in opens anything: the page is read with it and without it. A product whose session
// has run out shows both the same login page.
export async function sessionWorks(url: string, file: string): Promise<boolean> {
  if (!existsSync(file)) return false;
  const signedIn = await view(url, file);
  const stranger = await view(url, "");
  const place = (v: View) => v.url.split(/[?#]/)[0];
  const words = (v: View) => v.text.replace(/\d+/g, "").replace(/\s+/g, " ");
  if (place(signedIn) !== place(stranger)) return true;
  return words(signedIn) !== words(stranger) && !(signedIn.password && stranger.password);
}

// Opens a window, waits until `ready` says the person is done, and keeps the sign-in.
export async function signIn(url: string, file: string, ready: () => Promise<boolean>, show = true): Promise<void> {
  const chrome = await launchChrome(0, show);
  try {
    const tool = browserTool("signin");
    const opened = await tool.call("open", { url });
    if (opened.startsWith("Error")) throw new Error(opened);
    if (!(await ready())) throw new Error("Nobody signed in. Run this in a terminal, or pass --session with a Playwright storageState file.");
    const r = await tool.call("session", { save: file });
    if (!r.startsWith("{")) throw new Error(`The sign-in could not be kept: ${r}`);
  } finally {
    // The next Chrome has another port, which these tools would not know about.
    closeBrowserTools();
    chrome.stop();
  }
}
