import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { BrowserContext, CookieData, Page } from "puppeteer-core";

// A signed-in state, kept as a file and given to every clean browser context: cookies plus local storage, in
// Playwright's storageState format, so an exported test can use the same file. No tool shows its content to
// a model.
type Stored = { name: string; value: string };
type State = { cookies: (Omit<CookieData, "expires"> & { expires?: number })[]; origins: { origin: string; localStorage: Stored[] }[] };

// Read once: replays open a new context every few seconds.
let read: { file: string; state: State } | undefined;

export async function applySession(context: BrowserContext, file: string): Promise<void> {
  if (read?.file !== file) read = { file, state: JSON.parse(await readFile(file, "utf8")) as State };
  const { cookies = [], origins = [] } = read.state;
  if (cookies.length) await context.setCookie(...cookies.map(({ name, value, domain, path, expires, httpOnly, secure, sameSite }) => ({ name, value, domain, path, httpOnly, secure, sameSite, ...(expires && expires > 0 ? { expires } : {}) }) as CookieData));
  const stored = origins.filter((o) => o.localStorage?.length);
  if (!stored.length) return;
  // Local storage can only be written from a page of its own origin. An empty one is served from here, so
  // the product's scripts don't run before their data is in place.
  const page = await context.newPage();
  try {
    await page.setRequestInterception(true);
    page.on("request", (r) => void r.respond({ status: 200, contentType: "text/html", body: "<!doctype html>" }).catch(() => {}));
    for (const o of stored) {
      await page.goto(o.origin, { waitUntil: "domcontentloaded" });
      await page.evaluate((items) => items.forEach((i) => localStorage.setItem(i.name, i.value)), o.localStorage);
    }
  } finally {
    await page.close().catch(() => {});
  }
}

export async function saveSession(pages: Page[], context: BrowserContext, file: string): Promise<{ cookies: number; stored: number }> {
  const cookies = (await context.cookies()).map((c) => ({ name: c.name, value: c.value, domain: c.domain, path: c.path, expires: c.expires ?? -1, httpOnly: c.httpOnly ?? false, secure: c.secure, sameSite: ["Strict", "Lax", "None"].includes(c.sameSite ?? "") ? c.sameSite! : "Lax" }));
  const origins = new Map<string, Stored[]>();
  for (const f of pages.flatMap((p) => p.frames())) {
    const got = await f.evaluate(() => (location.origin === "null" ? undefined : { origin: location.origin, localStorage: Object.entries(localStorage).map(([name, value]) => ({ name, value: String(value) })) })).catch(() => undefined);
    if (got?.localStorage.length) origins.set(got.origin, got.localStorage);
  }
  const state = { cookies, origins: [...origins].map(([origin, localStorage]) => ({ origin, localStorage })) };
  // Whoever has this file is signed in, so only its owner may read it.
  await mkdir(dirname(file), { recursive: true, mode: 0o700 });
  await writeFile(file, JSON.stringify(state, null, 1), { mode: 0o600 });
  read = undefined;
  return { cookies: cookies.length, stored: state.origins.reduce((n, o) => n + o.localStorage.length, 0) };
}

const SIGN_OUT = /\b(sign|log)[\s_-]?(out|off)\b|\b(delete|close|deactivate) (my|your) account\b/i;

// Every tester and every replay shares the one sign-in. A tester that signs out ends it for all of them.
export function checkSignOut(a: { do: string; value?: string }, label?: string): void {
  const said = a.do === "click" ? label : a.do === "click_text" || a.do === "open" ? a.value : "";
  if (process.env.INTENT_BROWSER_SESSION && said && SIGN_OUT.test(said)) throw new Error(`${JSON.stringify(said)} was not used: all testers share this sign-in, and it would end it for everyone. Leave signing out alone`);
}
