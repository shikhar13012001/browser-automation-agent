import type { ElementHandle, Page } from "puppeteer-core";
import { withNavigation } from "./browser.js";

// Pressing things: what is really under the pointer, and getting the click to the right process.

export class StopBatch extends Error {}

// Raised only before anything was sent to the page (element stale/gone, or covered), so retrying is
// safe. A failure after a click was delivered is never retried -- that could submit twice.
export class RetryableError extends StopBatch {}

// Returns why a click at the element's centre would not reach it (e.g. a cookie banner on top),
// or "" when it's clear. Clicking through an overlay could hit an ad or the wrong control.
// Sticky headers, chat widgets and bottom bars cover whatever scrolls under them, so a covered
// element is tried again at the other scroll positions before giving up.
async function coveredBy(handle: ElementHandle<Element>): Promise<string> {
  return handle.evaluate((el) => {
    let cover = "";
    for (const block of ["center", "end", "start"] as ScrollLogicalPosition[]) {
      el.scrollIntoView({ block, inline: "center" });
      const r = el.getBoundingClientRect();
      const x = r.left + r.width / 2;
      const y = r.top + r.height / 2;
      const hit = (el.getRootNode() as Document).elementFromPoint?.(x, y) ?? document.elementFromPoint(x, y);
      if (!hit || hit === el || el.contains(hit) || hit.contains(el)) return "";
      const lab = hit.closest("label");
      if (lab && (lab.contains(el) || (el.id && lab.htmlFor === el.id))) return "";
      const t = ((hit as HTMLElement).innerText || hit.getAttribute("aria-label") || hit.tagName).replace(/\s+/g, " ").trim();
      cover = cover || t.slice(0, 80) || hit.tagName.toLowerCase();
    }
    el.scrollIntoView({ block: "center", inline: "center" });
    return cover;
  });
}

export async function realClick(page: Page, handle: ElementHandle<Element>, id: number): Promise<void> {
  const visible = await handle.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return r.width > 1 && r.height > 1 && (typeof (el as HTMLElement).checkVisibility !== "function" || (el as HTMLElement).checkVisibility());
  });
  if (!visible) {
    // Custom-styled checkbox/radio: the real input is hidden, its label is what users click.
    const labelled = await handle.evaluate((el) => {
      const lab = el.closest("label") || (el.id ? document.querySelector(`label[for="${CSS.escape(el.id)}"]`) : null);
      if (lab) {
        (lab as HTMLElement).click();
        return true;
      }
      (el as HTMLElement).click();
      return true;
    });
    if (labelled) return;
  }
  const cover = await coveredBy(handle);
  if (cover) throw new RetryableError(`[${id}] is covered by ${JSON.stringify(cover)} -- close/accept that first.`);
  await withNavigation(page, async () => {
    if (!(await clickInOwnProcess(page, handle))) await handle.click();
  });
}

type RawSession = { send(method: string, params: object): Promise<unknown> };

// An element in a cross-origin iframe lives in another renderer process. puppeteer clicks at page
// coordinates and Chrome routes the event into that process by hit-testing the displayed surface --
// which a tab that isn't the selected one doesn't have, so in a parallel worker's tab the click was
// reported done and never arrived (typing did, since keys follow focus). Such elements are clicked
// through their own frame's session instead, in that frame's coordinates. Returns false for
// ordinary elements, which keep the normal path.
async function clickInOwnProcess(page: Page, handle: ElementHandle<Element>): Promise<boolean> {
  const own = (handle.frame as unknown as { client?: RawSession }).client;
  const main = (page.mainFrame() as unknown as { client?: RawSession }).client;
  if (!own || !main || own === main) return false;
  const pt = await handle.evaluate((el) => {
    el.scrollIntoView({ block: "center", inline: "center" });
    const r = el.getBoundingClientRect();
    let x = r.left + r.width / 2;
    let y = r.top + r.height / 2;
    // Same-process frames nested inside this process's root frame: add their offsets.
    try {
      for (let w: Window = window; w.frameElement; w = w.parent) {
        const fr = w.frameElement.getBoundingClientRect();
        x += fr.left;
        y += fr.top;
      }
    } catch {
      // crossed into another origin: this is the process root
    }
    return { x, y };
  });
  await own.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: pt.x, y: pt.y, button: "none", buttons: 0 });
  await own.send("Input.dispatchMouseEvent", { type: "mousePressed", x: pt.x, y: pt.y, button: "left", buttons: 1, clickCount: 1 });
  await own.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: pt.x, y: pt.y, button: "left", buttons: 0, clickCount: 1 });
  return true;
}

export const MOD = process.platform === "darwin" ? "Meta" : "Control";

// Presses a key or a combination like "Control+A", "Shift+Tab", "Meta+Enter".
export async function pressCombo(page: Page, combo: string): Promise<void> {
  const keys = combo.split("+").map((k) => k.trim()).filter(Boolean) as Parameters<Page["keyboard"]["press"]>[0][];
  if (keys.length <= 1) return page.keyboard.press(keys[0] ?? "Enter");
  const mods = keys.slice(0, -1);
  for (const m of mods) await page.keyboard.down(m);
  try {
    await page.keyboard.press(keys[keys.length - 1]);
  } finally {
    for (const m of mods.reverse()) await page.keyboard.up(m);
  }
}
