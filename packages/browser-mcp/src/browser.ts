import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { DIR, WORKER, workerFile } from "./paths.js";
import { dirname } from "node:path";
import puppeteer, { type Browser, type BrowserContext, type ElementHandle, type CDPSession, type Frame, type HTTPRequest, type Page, type Target } from "puppeteer-core";
import { EXTRACT_SRC } from "./extract-src.js";
import { formatState, type FrameData } from "./format.js";
import { applySession, saveSession } from "./session.js";

const CDP_URL = process.env.INTENT_BROWSER_CDP_URL ?? "http://127.0.0.1:9222";
export const SCREENSHOT_PATH = workerFile("latest.jpg");
const FRAME_STRIDE = 100_000;
// Numbers are never used twice in a session. When each page started again at 1, "Start trial" was [2] on
// both of two plan pages, and a model that had read them one after the other pressed it on the wrong one.
let nextId = 1;

let browser: Browser | undefined;
let current: Page | undefined;
const ownedPages = new Set<Page>();
const notes: string[] = [];

// Frame -> id base, so element ids from iframes never collide with the main frame's.
const frameBase = new WeakMap<Frame, number>();
const baseFrame = new Map<number, Frame>();
const baseGen = new Map<number, string>();
let nextBase = FRAME_STRIDE;

export type ItemKey = { kind: string; label: string; section: string; group?: string; near?: string; icon?: string; nth?: string; inputType?: string; disabled?: boolean; value?: string };
const lastItems = new Map<number, ItemKey>();
let lastDialogs = "";

// What the model was looking at: the latest state's element identities and open dialogs.
export function snapshot(): { dialogs: string; items: Map<number, ItemKey> } {
  return { dialogs: lastDialogs, items: new Map(lastItems) };
}

export function itemKey(id: number): ItemKey | undefined {
  return lastItems.get(id);
}

// The one element in the latest state with the same kind and label (and section, when that breaks a
// tie). Returns undefined when there's no match or it's ambiguous -- five "Delete" buttons in a
// list must not be guessed between.
export function findSameItem(key: ItemKey): number | undefined {
  const same = [...lastItems.entries()].filter(([, v]) => v.kind === key.kind && v.label === key.label);
  if (same.length === 1) return same[0][0];
  const inSection = same.filter(([, v]) => v.section === key.section);
  return inSection.length === 1 ? inSection[0][0] : undefined;
}

export function takeNotes(): string[] {
  return notes.splice(0, notes.length);
}

async function getBrowser(): Promise<Browser> {
  if (browser?.connected) return browser;
  browser = await puppeteer.connect({ browserURL: CDP_URL, defaultViewport: null, protocolTimeout: 60_000 });
  browser.on("targetcreated", onTargetCreated);
  browser.on("disconnected", () => {
    browser = undefined;
    current = undefined;
    ownedPages.clear();
  });
  return browser;
}

// A single agent works in the tab the user would be looking at. Parallel workers don't fight over
// the foreground: focus emulation (below) keeps each of their tabs rendering in the background.
async function toFront(page: Page): Promise<void> {
  if (!WORKER) await page.bringToFront().catch(() => {});
}

const watched = new WeakSet<Page>();

// Dialogs are accepted, except during a replay: there a dialog the recording didn't have ("Delete
// 412 customers?") is dismissed and reported, never agreed to.
let dialogAllowed: (message: string) => boolean = () => true;
const refusedDialogs: string[] = [];
const seenDialogs: string[] = [];

export function setDialogPolicy(allowed?: (message: string) => boolean): void {
  dialogAllowed = allowed ?? (() => true);
  refusedDialogs.length = 0;
}

export function takeRefusedDialogs(): string[] {
  return refusedDialogs.splice(0, refusedDialogs.length);
}

export function takeSeenDialogs(): string[] {
  return seenDialogs.splice(0, seenDialogs.length);
}

// While testing a product, script errors and failed requests are told to the agent as they happen: a
// tester with the console open. Otherwise they are noise, and most sites have some.
let watchTrouble = false;
const told = new Set<string>();
export function setTroubleWatch(on: boolean): void {
  watchTrouble = on;
  told.clear();
}
function trouble(message: string): void {
  if (!watchTrouble || told.has(message) || told.size > 20) return;
  told.add(message);
  notes.push(message);
}

// Chrome stops rendering a window that other apps cover, and the user being away usually means
// exactly that. A hidden page never runs requestAnimationFrame/IntersectionObserver callbacks and
// gets its timers throttled, so puppeteer's click() (which waits on an IntersectionObserver) hung
// until the 60s protocol timeout on every action. Focus emulation makes Chrome treat the page as
// visible and focused, whatever is on top of it. It lasts as long as this CDP session stays open.
const pageSession = new WeakMap<Page, CDPSession>();

async function keepRendering(page: Page): Promise<void> {
  try {
    const s = await page.createCDPSession();
    pageSession.set(page, s);
    await s.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  } catch {
    // older Chrome or a closing tab; actions still work, just slower when the window is covered
  }
}

// A cross-origin iframe lives in its own renderer process with its own CDP session, and the page's
// focus emulation doesn't reach it: in a background tab (a parallel worker's) it stayed unfocusable,
// so text typed "into" a payment or embedded form frame went nowhere. Each frame's session gets the
// same treatment the first time the frame is seen.
const emulated = new WeakSet<object>();
async function keepFrameRendering(frame: Frame): Promise<void> {
  try {
    // `client` exists on puppeteer's CDP frames but isn't in the public Frame type.
    const session = (frame as unknown as { client?: { send(method: string, params: object): Promise<unknown> } }).client;
    if (!session || emulated.has(session)) return;
    emulated.add(session);
    await session.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  } catch {
    // detached frame or a session that doesn't support it; nothing to do
  }
}

function watchPage(page: Page): Promise<void> {
  if (watched.has(page)) return Promise.resolve();
  watched.add(page);
  const rendering = keepRendering(page);
  page.on("pageerror", (e) => trouble(`The page's script failed: ${e instanceof Error ? e.message : String(e)}`));
  page.on("response", (r) => {
    if (r.status() >= 400 && ["document", "xhr", "fetch"].includes(r.request().resourceType())) trouble(`The server answered ${r.status()} to ${r.request().method()} ${r.url().slice(0, 120)}`);
  });
  page.on("dialog", (d) => {
    seenDialogs.push(d.message());
    if (d.type() !== "beforeunload" && !dialogAllowed(d.message())) {
      refusedDialogs.push(d.message());
      notes.push(`Browser ${d.type()} dialog said ${JSON.stringify(d.message())} -- dismissed it.`);
      void d.dismiss().catch(() => {});
      return;
    }
    notes.push(`Browser ${d.type()} dialog said ${JSON.stringify(d.message())} -- accepted it.`);
    void d.accept().catch(() => {});
  });
  return rendering;
}

// A click that opens a new tab (target=_blank "Apply" buttons) moves work into that tab, which is
// what a person would do; the previous tab stays open in the background.
async function onTargetCreated(target: Target): Promise<void> {
  if (target.type() !== "page" || !current) return;
  const opener = target.opener();
  if (!opener || opener !== current.target()) return;
  const page = await target.page();
  if (!page) return;
  const openerPage = current;
  ownedPages.add(page);
  if (!ISOLATE && !visiting) void rememberOwned(page);
  current = page;
  await watchPage(page);
  // Chrome throttles background tabs (timers, rendering); work in the tab the user would be looking at.
  await toFront(page);
  notes.push(`A new tab opened (${target.url() || "loading"}) -- now working in it.`);
  // Sign-in popups ("Continue with Google") close themselves when done; carry on in the tab that opened them.
  page.once("close", () => {
    ownedPages.delete(page);
    if (current === page) {
      current = openerPage && !openerPage.isClosed() ? openerPage : undefined;
      notes.push("That tab closed itself (e.g. a sign-in popup finished) -- back in the original tab.");
    }
  });
}

const HOME_TAB_FILE = workerFile("home-tab.txt");
// Tabs the agent opened (Apply buttons, popups), across server restarts: ownedPages only knows the
// current process's, so leftovers from earlier runs piled up (9 tabs after a day of benchmarks).
const OWNED_TABS_FILE = workerFile("owned-tabs.txt");

async function rememberOwned(page: Page): Promise<void> {
  const id = targetId(page);
  if (!id) return;
  await mkdir(dirname(OWNED_TABS_FILE), { recursive: true }).catch(() => {});
  await appendFile(OWNED_TABS_FILE, id + "\n").catch(() => {});
}

async function closeLeftoverTabs(b: Browser, keep: Page): Promise<void> {
  let ids: string[] = [];
  try {
    ids = (await readFile(OWNED_TABS_FILE, "utf8")).split("\n").filter(Boolean);
  } catch {
    return;
  }
  const keepId = targetId(keep);
  for (const p of await b.pages()) {
    const id = targetId(p);
    if (id && id !== keepId && ids.includes(id)) await p.close().catch(() => {});
  }
  await writeFile(OWNED_TABS_FILE, "").catch(() => {});
}

function targetId(page: Page): string | undefined {
  return (page.target() as unknown as { _targetId?: string })._targetId;
}

// Reuse the agent's tab from a previous run (daemon restarts spawn a fresh server) instead of
// opening a new one every time; tabs piling up slows Chrome and confuses tab-aware tools.
async function adoptHomeTab(b: Browser): Promise<Page | undefined> {
  try {
    const id = (await readFile(HOME_TAB_FILE, "utf8")).trim();
    if (!id) return undefined;
    return (await b.pages()).find((p) => targetId(p) === id);
  } catch {
    return undefined;
  }
}

// With INTENT_BROWSER_ISOLATE=1 the agent works in its own incognito-like context: no cookies or storage
// from the browser's profile, and none shared between agents testing the same site side by side.
const ISOLATE = process.env.INTENT_BROWSER_ISOLATE === "1";
let home: BrowserContext | undefined;

export async function getPage(): Promise<Page> {
  const b = await getBrowser();
  if (current && !current.isClosed()) return current;
  if (ISOLATE) {
    if (!home || home.closed) home = await cleanContext(b);
    current = await home.newPage();
    ownedPages.add(current);
    await watchPage(current);
    return current;
  }
  let page = await adoptHomeTab(b);
  if (!page) {
    page = await b.newPage();
    const id = targetId(page);
    if (id) {
      await mkdir(dirname(HOME_TAB_FILE), { recursive: true }).catch(() => {});
      await writeFile(HOME_TAB_FILE, id).catch(() => {});
    }
  }
  ownedPages.add(page);
  await watchPage(page);
  current = page;
  return page;
}

// Runs something in a context of its own, with no cookies or storage, then goes back to the agent's tab.
let visiting = false;
// Empty, or signed in when a saved session was given.
async function cleanContext(b: Browser, session = process.env.INTENT_BROWSER_SESSION): Promise<BrowserContext> {
  const context = await b.createBrowserContext();
  if (session) await applySession(context, session);
  return context;
}

// Keeps the sign-in of the window the person has just used.
export async function keepSession(file: string): Promise<{ cookies: number; stored: number }> {
  const context = (await getPage()).browserContext();
  return saveSession(await context.pages(), context, file);
}

export async function inFreshContext<T>(fn: () => Promise<T>, session?: string): Promise<T> {
  const b = await getBrowser();
  const was = { current, owned: [...ownedPages] };
  const context = await cleanContext(b, session);
  try {
    visiting = true;
    ownedPages.clear();
    current = await context.newPage();
    ownedPages.add(current);
    await watchPage(current);
    return await fn();
  } finally {
    visiting = false;
    ownedPages.clear();
    for (const p of was.owned) ownedPages.add(p);
    current = was.current;
    await context.close().catch(() => {});
  }
}

// Start of a new task: one agent tab, navigated in place. Tabs the agent opened earlier are closed
// so they don't pile up (piled-up tabs made chrome-devtools-mcp's new_page time out).
export async function openUrl(url: string): Promise<void> {
  const page = await getPage();
  for (const p of ownedPages) {
    if (p !== page && !p.isClosed()) await p.close().catch(() => {});
  }
  for (const p of ownedPages) if (p.isClosed()) ownedPages.delete(p);
  if (!ISOLATE && !visiting) await closeLeftoverTabs(await getBrowser(), page);
  await toFront(page);
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 45_000 });
  await settle(page, true);
  // Client-side redirects (auth checks, SPA routing) often fire just after the page looks done.
  for (let i = 0; i < 2; i++) {
    const before = page.url();
    await new Promise((r) => setTimeout(r, 400));
    if (page.url() === before) break;
    await settle(page, true);
  }
}

export async function listTabs(): Promise<{ pages: Page[]; index: number }> {
  const b = await getBrowser();
  const page = await getPage();
  const all = ISOLATE || visiting ? await page.browserContext().pages() : await b.pages();
  const pages = all.filter((p) => !p.url().startsWith("devtools://"));
  return { pages, index: Math.max(0, pages.indexOf(page)) };
}

export async function switchTab(index: number): Promise<void> {
  const { pages } = await listTabs();
  const p = pages[index];
  if (!p) throw new Error(`No tab ${index + 1}; there are ${pages.length}.`);
  current = p;
  await watchPage(p);
  await toFront(p);
}

export async function closeTab(index: number): Promise<void> {
  const { pages } = await listTabs();
  const p = pages[index];
  if (!p) throw new Error(`No tab ${index + 1}; there are ${pages.length}.`);
  await p.close();
  if (p === current) current = undefined;
  ownedPages.delete(p);
}

// Milliseconds since the page last changed. A string for the same reason as EXTRACT_SRC: as a function
// it threw "__name is not defined" in every page, the error was swallowed, and nothing ever waited for
// rendering to finish. Animations don't count, or a carousel would hold every read for the full limit:
// a style (or SVG) attribute counts the first time it changes, not while it keeps changing, and writing
// a value that is already there is no change.
const IDLE_SRC = String.raw`(function () {
  var q = window.__ibq;
  if (!q || q.doc !== document) {
    q = window.__ibq = { doc: document, last: performance.now() };
    var moving = new WeakMap();
    new MutationObserver(function (records) {
      var now = performance.now();
      for (var i = 0; i < records.length; i++) {
        var r = records[i];
        if (r.type === "attributes") {
          if (r.oldValue === r.target.getAttribute(r.attributeName)) continue;
          if (r.attributeName === "style" || r.target instanceof SVGElement) {
            var before = moving.get(r.target); moving.set(r.target, now);
            if (before !== undefined && now - before < 200) continue;
          }
        }
        q.last = now;
      }
    }).observe(document, { subtree: true, childList: true, attributes: true, attributeOldValue: true, characterData: true });
  }
  return performance.now() - q.last;
})()`;

async function idleFor(page: Page): Promise<number> {
  // Mid-navigation the call hangs or fails; either way the page is not idle.
  const read = (page.evaluate(IDLE_SRC) as Promise<number>).catch(() => 0);
  return Promise.race([read, new Promise<number>((r) => setTimeout(() => r(0), 1000))]);
}

// Waits for whatever an action caused. DOM-quiet alone isn't enough: an app that is checking a saved
// login shows its sign-in screen and sits silent while the session request is in flight, then
// redirects -- so network activity has to go quiet too, not just the DOM.
export async function settle(page: Page, afterNavigation = false): Promise<Page> {
  const p = current && !current.isClosed() ? current : page;
  // Interval polling, not the default requestAnimationFrame: rAF never fires in a page Chrome isn't rendering.
  await p.waitForFunction(() => document.readyState !== "loading", { timeout: 20_000, polling: 100 }).catch(() => {});
  await quiet(p, afterNavigation ? 400 : 200, afterNavigation ? 6000 : 3000);
  return p;
}

// Only requests that change what the page shows count: documents, XHR/fetch, scripts, stylesheets.
// Images, fonts, media, beacons and sockets don't, and anything open longer than LONG_LIVED_MS is
// treated as long-polling/streaming. puppeteer's waitForNetworkIdle counts everything, so on real
// sites (analytics, chat widgets, live updates) every click waited out its full timeout.
const COUNTED = new Set(["document", "xhr", "fetch", "script", "stylesheet"]);
const LONG_LIVED_MS = 1500;
const DOM_QUIET_MS = 200;
const inflight = new WeakMap<Page, Map<HTTPRequest, number>>();

function trackNetwork(page: Page): void {
  if (inflight.has(page)) return;
  const m = new Map<HTTPRequest, number>();
  inflight.set(page, m);
  page.on("request", (r) => {
    if (COUNTED.has(r.resourceType())) m.set(r, Date.now());
  });
  const done = (r: HTTPRequest) => void m.delete(r);
  page.on("requestfinished", done);
  page.on("requestfailed", done);
  page.on("framenavigated", (f) => {
    if (f === page.mainFrame()) for (const [r, t] of m) if (Date.now() - t > LONG_LIVED_MS) m.delete(r);
  });
}

// Both at once: no request that matters for idleMs, and no change to the page for 200ms.
async function quiet(page: Page, idleMs: number, capMs: number): Promise<void> {
  trackNetwork(page);
  const m = inflight.get(page)!;
  const end = Date.now() + capMs;
  let quietSince = Date.now();
  while (Date.now() < end) {
    const now = Date.now();
    let busy = false;
    for (const t of m.values()) if (now - t < LONG_LIVED_MS) busy = true;
    if (busy) quietSince = now;
    const still = await idleFor(page);
    if (!busy && now - quietSince >= idleMs && still >= DOM_QUIET_MS) return;
    await new Promise((r) => setTimeout(r, 40));
  }
}

export async function withNavigation<T>(page: Page, fn: () => Promise<T>): Promise<T> {
  let navigated = false;
  const onNav = (f: Frame) => {
    if (f === page.mainFrame()) navigated = true;
  };
  page.on("framenavigated", onNav);
  try {
    const result = await fn();
    // Long enough for a click's navigation or new tab to start, short enough not to add up.
    await new Promise((r) => setTimeout(r, 150));
    if (navigated) {
      await page.waitForFunction(() => document.readyState !== "loading", { timeout: 30_000, polling: 100 }).catch(() => {});
    }
    return result;
  } finally {
    page.off("framenavigated", onNav);
  }
}

function baseFor(frame: Frame, isMain: boolean): number {
  if (isMain) return 0;
  let b = frameBase.get(frame);
  if (b === undefined) {
    b = nextBase;
    nextBase += FRAME_STRIDE;
    frameBase.set(frame, b);
  }
  baseFrame.set(b, frame);
  return b;
}

// "Checking…", "Saving…": the page says itself that it isn't done, often with a timer and no request to
// wait for. A page that always says so (an endless list's "Loading more…") is only waited for once.
const BUSY_SRC = String.raw`(function () {
  var out = [], walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT), n;
  while ((n = walk.nextNode())) {
    var t = n.nodeValue.trim();
    if (t.length < 60 && /^(please wait\b.*|one moment\b.*|\w+ing\b[^.…]{0,40}(…|\.\.\.))$/i.test(t) && n.parentElement.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) out.push(t);
  }
  document.querySelectorAll("[aria-busy=true]").forEach(function (e) { if (e.checkVisibility()) out.push("aria-busy"); });
  return location.pathname + "|" + out.join("|");
})()`;
let alwaysBusy = "";

export async function waitWhileBusy(capMs = 5000): Promise<void> {
  const page = await getPage();
  for (const started = Date.now(); ; await new Promise((r) => setTimeout(r, 150))) {
    const busy = await (page.evaluate(BUSY_SRC) as Promise<string>).catch(() => "|");
    if (busy.endsWith("|") || busy === alwaysBusy) return;
    if (Date.now() - started > capMs) {
      alwaysBusy = busy;
      return;
    }
  }
}

// Marks plain elements with a click listener for the extractor. Only the DevTools side can see
// listeners, so this runs through its own console API (getEventListeners).
const CLICK_LISTENERS_SRC = String.raw`(function () {
  var found = window.__ibClicks = new WeakSet(), els = document.querySelectorAll("div,span,li,img,p,td,i,figure");
  if (els.length > 5000) return;
  for (var i = 0; i < els.length; i++) { var l = getEventListeners(els[i]); if (l.click || l.mousedown) found.add(els[i]); }
})()`;

async function markClickListeners(page: Page): Promise<void> {
  let s = pageSession.get(page);
  if (!s) {
    s = await page.createCDPSession();
    pageSession.set(page, s);
  }
  await Promise.race([s.send("Runtime.evaluate", { expression: CLICK_LISTENERS_SRC, includeCommandLineAPI: true, silent: true }), new Promise((r) => setTimeout(r, 1000))]);
}

export async function readState(opts: { all?: boolean; text?: boolean; textFrom?: number; find?: string } = {}): Promise<string> {
  const page = await getPage();
  const frames: FrameData[] = [];
  // All frames are read at once: an ad-heavy page has 10-20 iframes, and one after another they
  // added up. A sub-frame that doesn't answer within 3s (a hung ad or tracker) is left out rather
  // than holding up the whole read.
  const candidates = page.frames().filter((f) => f === page.mainFrame() || !(f.detached || f.url() === "about:blank" || !f.url()));
  await Promise.all([...candidates.map(keepFrameRendering), markClickListeners(page).catch(() => {})]);
  let failure = "";
  const readFrame = (frame: Frame) => {
    const isMain = frame === page.mainFrame();
    const read = frame.evaluate(`${EXTRACT_SRC}(${JSON.stringify({ all: !!opts.all, text: (!!opts.text || !!opts.find) && isMain, textFrom: opts.textFrom, find: opts.find, first: isMain ? nextId : 1 })})`) as Promise<FrameData>;
    const guarded = isMain ? read : Promise.race([read, new Promise<undefined>((r) => setTimeout(() => r(undefined), 3000))]);
    return guarded.catch((e) => {
      if (isMain) failure = e instanceof Error ? e.message.split("\n")[0] : String(e);
      return undefined;
    });
  };
  const results = await Promise.all(candidates.map(readFrame));
  // Without its main frame a page looks like a nearly empty one, and the model acts on that. Usually
  // it was mid-navigation, so one more try; after that, say so instead of showing the rest.
  const mainAt = candidates.indexOf(page.mainFrame());
  if (!results[mainAt]) {
    await new Promise((r) => setTimeout(r, 500));
    results[mainAt] = await readFrame(page.mainFrame());
    if (!results[mainAt]) return `(could not read the page -- it may be mid-navigation; try state again. ${failure})`;
  }
  for (let fi = 0; fi < candidates.length; fi++) {
    const frame = candidates[fi];
    const data = results[fi];
    const isMain = frame === page.mainFrame();
    if (!data) continue;
    if (!isMain && !data.items.length) continue;
    const base = baseFor(frame, isMain);
    if (isMain) {
      baseFrame.set(0, frame);
      nextId = data.next && data.next > nextId ? data.next % (FRAME_STRIDE - 5000) : nextId;
    }
    baseGen.set(base, data.gen);
    if (base) for (const it of data.items) it.id += base;
    frames.push(data);
  }
  lastItems.clear();
  lastDialogs = frames.flatMap((f) => f.dialogs).join("|");
  for (const f of frames) for (const it of f.items) {
    lastItems.set(it.id, { kind: it.kind, label: it.label, section: it.section ?? "", group: it.group, near: it.near, icon: it.icon, nth: it.nth, inputType: it.inputType, disabled: it.disabled, value: it.value ?? (it.checked === undefined ? undefined : it.checked ? "checked" : "unchecked") });
  }
  const silent = [...new Set(candidates.filter((_, i) => !results[i]).map((f) => URL.canParse(f.url()) ? new URL(f.url()).host : "an embedded page"))];
  const { pages, index } = await listTabs();
  const state = formatState(frames, { tabIndex: index, tabCount: pages.length });
  return silent.length ? `${state}\n(embedded content from ${silent.slice(0, 5).join(", ")} did not answer and is not listed)` : state;
}

export type PageFacts = { url: string; signature: string; errors: string[]; heading: string; text: string };

// A quick look at the page for recording and replaying: a signature that differs when anything a
// person could see changed, the error messages on show, and what the page says. The same function
// serves both, so what counted as a change or an error while recording counts the same on replay.
const FACTS_SRC = String.raw`(function () {
  function vis(el) { var r = el.getBoundingClientRect(); return r.width > 1 && r.height > 1 && (typeof el.checkVisibility !== "function" || el.checkVisibility()); }
  function txt(el) { return (el.innerText || "").replace(/\s+/g, " ").trim(); }
  var errors = [];
  document.querySelectorAll("[role=alert],[aria-live=assertive]").forEach(function (el) { var t = vis(el) ? txt(el).slice(0, 160) : ""; if (t && errors.indexOf(t) < 0 && errors.length < 10) errors.push(t); });
  document.querySelectorAll("[aria-invalid=true]").forEach(function (el) {
    ((el.getAttribute("aria-errormessage") || "") + " " + (el.getAttribute("aria-describedby") || "")).trim().split(/\s+/).forEach(function (id) {
      var n = id && document.getElementById(id), t = n && vis(n) ? txt(n).slice(0, 160) : "";
      if (t && errors.indexOf(t) < 0 && errors.length < 10) errors.push(t);
    });
  });
  var state = [];
  document.querySelectorAll("input,select,textarea").forEach(function (el) { state.push(el.type === "password" ? el.value.length : el.value, el.checked ? 1 : 0, el.disabled ? 1 : 0); });
  document.querySelectorAll("[aria-expanded],[aria-pressed],[aria-selected],[aria-checked],[data-state],dialog").forEach(function (el) {
    state.push(["aria-expanded", "aria-pressed", "aria-selected", "aria-checked", "data-state", "open"].map(function (a) { return el.getAttribute(a) || ""; }).join(""));
  });
  var body = document.body ? document.body.innerText : "";
  var all = location.href + "|" + document.querySelectorAll("*").length + "|" + body + "|" + state.join(",");
  var h = 5381; for (var i = 0; i < all.length; i++) h = ((h * 33) ^ all.charCodeAt(i)) >>> 0;
  var head = Array.prototype.find.call(document.querySelectorAll("h1,h2,[role=heading]"), function (el) { return vis(el) && txt(el); });
  return { signature: h.toString(36) + all.length, errors: errors, heading: head ? txt(head).slice(0, 160) : "", text: body.replace(/[^\S\n]+/g, " ").slice(0, 20000) };
})()`;

export async function pageFacts(): Promise<PageFacts> {
  const page = await getPage();
  const main = page.mainFrame();
  const frames = page.frames().filter((f) => f === main || !(f.detached || !f.url() || f.url() === "about:blank"));
  const read = await Promise.all(
    frames.map((f) =>
      Promise.race([
        (f.evaluate(FACTS_SRC) as Promise<Omit<PageFacts, "url">>).catch(() => undefined),
        // A hung ad frame must not hold this up; the main frame gets longer.
        new Promise<undefined>((r) => setTimeout(() => r(undefined), f === main ? 5000 : 400)),
      ]),
    ),
  );
  const got = read.filter((x) => x !== undefined);
  return {
    url: page.url(),
    signature: [page.url(), targetId(page) ?? "", ...got.map((g) => g.signature)].join("|"),
    errors: [...new Set(got.flatMap((g) => g.errors))],
    heading: read[frames.indexOf(main)]?.heading ?? "",
    text: got.map((g) => g.text).join("\n"),
  };
}

// The latest screenshot is written in the background; a run that is about to report waits for it.
export async function flushScreenshot(): Promise<void> {
  for (let waited = 0; shotRunning && waited < 4000; waited += 50) await new Promise((r) => setTimeout(r, 50));
}

// Resolves an id from the latest state to a live element, refusing ids from an earlier document so
// a stale id can never silently hit a different element on a new page.
export async function resolve(id: number): Promise<{ handle: ElementHandle<Element>; frame: Frame }> {
  const base = Math.floor(id / FRAME_STRIDE) * FRAME_STRIDE;
  const frame = baseFrame.get(base);
  if (!frame || frame.detached) throw new Error(`[${id}] is from a page that is gone -- call state again.`);
  const gen = baseGen.get(base);
  const local = id - base;
  const handle = (await frame.evaluateHandle(
    (lid, g) => {
      const reg = (window as unknown as { __ib?: { gen: string; byId: Map<number, Element> } }).__ib;
      if (!reg || reg.gen !== g) return "stale";
      const el = reg.byId.get(lid);
      if (!el || !el.isConnected) return "gone";
      return el;
    },
    local,
    gen,
  )) as ElementHandle<Element> | { jsonValue(): Promise<unknown> };
  const asEl = (handle as ElementHandle<Element>).asElement?.();
  if (!asEl) {
    const v = await (handle as { jsonValue(): Promise<unknown> }).jsonValue();
    if (v === "stale") throw new Error(`[${id}] is from before the page changed -- use the ids in the latest state.`);
    throw new Error(`[${id}] is no longer on the page -- use the ids in the latest state.`);
  }
  return { handle: asEl as ElementHandle<Element>, frame };
}

// Captures through CDP directly. puppeteer's page.screenshot() activates the tab first, and with
// several workers that meant tabs stealing the foreground from each other after every action --
// which broke typing into cross-origin iframes in whichever tab had just lost it. Focus emulation
// keeps a background tab rendering, so it can be captured where it is.
async function capture(page: Page, params: { format: "jpeg" | "png"; quality?: number; clip?: { x: number; y: number; width: number; height: number; scale: number } }): Promise<string> {
  let s = pageSession.get(page);
  if (!s) {
    s = await page.createCDPSession();
    pageSession.set(page, s);
  }
  const r = (await s.send("Page.captureScreenshot", params)) as { data: string };
  return r.data;
}

// Only used to attach to attention alerts, so it never holds up the agent: it runs in the
// background (one at a time, latest request wins) with a short timeout -- capturing a tab Chrome
// considers hidden can stall until the 60s CDP timeout, which once added minutes to a run.
let shotRunning = false;
let shotPending: Page | undefined;
export async function saveScreenshot(page: Page): Promise<void> {
  shotPending = page;
  if (shotRunning) return;
  shotRunning = true;
  void (async () => {
    try {
      while (shotPending) {
        const p = shotPending;
        shotPending = undefined;
        if (p.isClosed()) continue;
        await mkdir(DIR, { recursive: true }).catch(() => {});
        await Promise.race([
          capture(p, { format: "jpeg", quality: 60 })
            .then((data) => writeFile(SCREENSHOT_PATH, Buffer.from(data, "base64")))
            .catch(() => {}),
          new Promise((r) => setTimeout(r, 4000)),
        ]);
      }
    } finally {
      shotRunning = false;
    }
  })();
}

// Downscaled so it fits the model's inline image limit (a full-resolution viewport was dropped as
// "could not be resized below the inline image size limit") and costs fewer image tokens.
export async function screenshotBase64(): Promise<{ data: string; mime: string }> {
  const page = await getPage();
  // Cap the longest side, in real pixels: a portrait monitor gives a tall viewport (1152x1914 at
  // 125% scaling = ~1440x2390 px), so capping only the width still produced an oversized image.
  const { w, h, dpr } = await page.evaluate(() => ({ w: innerWidth, h: innerHeight, dpr: devicePixelRatio || 1 }));
  const scale = Math.min(1, 1280 / (Math.max(w, h, 1) * dpr));
  const format = process.env.INTENT_BROWSER_SHOT_FORMAT === "jpeg" ? "jpeg" : "png";
  const data = await capture(page, { format, ...(format === "jpeg" ? { quality: 55 } : {}), clip: { x: 0, y: 0, width: w, height: h, scale } });
  return { data, mime: `image/${format}` };
}
