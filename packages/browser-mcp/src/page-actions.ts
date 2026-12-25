import type { ElementHandle, Page } from "puppeteer-core";
import { resolve, withNavigation } from "./browser.js";
import { realClick } from "./click.js";
import { FIND_TEXT_SRC } from "./find-text-src.js";

// What acts on the page as a whole instead of on a numbered element.

export async function scroll(page: Page, id: number | undefined, value: string | undefined): Promise<string> {
  if (id !== undefined && !value) {
    await (await resolve(id)).handle.evaluate((el) => el.scrollIntoView({ block: "center" }));
    return `scrolled to [${id}]`;
  }
  // With an id and a direction, scroll the list/panel that element sits in (infinite lists,
  // dropdown menus, chat panes) instead of the whole page.
  // "bottom"/"top" jump to the end, which is what makes infinite lists load their next page.
  const how = (value ?? "down").toLowerCase();
  const r = id !== undefined ? await resolve(id) : null;
  const target = r ? r.handle : null;
  const where = await (r ? r.frame : page.mainFrame()).evaluate(
    (el, mode) => {
      let box: Element | null = null;
      for (let p: Element | null = el; p && p !== document.documentElement; p = p.parentElement) {
        const s = getComputedStyle(p);
        if (/(auto|scroll)/.test(s.overflowY) && p.scrollHeight > p.clientHeight + 2) {
          box = p;
          break;
        }
      }
      const sc = box ?? document.scrollingElement ?? document.documentElement;
      const h = box ? box.clientHeight : window.innerHeight;
      if (mode === "bottom") sc.scrollTop = sc.scrollHeight;
      else if (mode === "top") sc.scrollTop = 0;
      else sc.scrollBy(0, (mode === "up" ? -0.8 : 0.8) * h);
      const w = window as unknown as { __ibScroll?: Element };
      w.__ibScroll = sc;
      return { where: box ? "its scrollable container" : "the page", height: sc.scrollHeight };
    },
    target,
    how,
  );
  await new Promise((r) => setTimeout(r, 600)); // lazy lists load more when scrolled
  // Say whether more content loaded and whether the end was reached, so the model doesn't
  // keep scrolling blind (or ask look, which only sees the viewport).
  const after = await (r ? r.frame : page.mainFrame()).evaluate(() => {
    const sc = (window as unknown as { __ibScroll?: Element }).__ibScroll;
    if (!sc) return null;
    return { height: sc.scrollHeight, atEnd: sc.scrollTop + sc.clientHeight >= sc.scrollHeight - 4, atTop: sc.scrollTop <= 0 };
  });
  const grew = after && after.height > where.height ? "; more content loaded" : "";
  const end = after?.atEnd ? "; reached the end" : after?.atTop && how === "up" ? "; at the top" : "";
  return `scrolled ${where.where} ${how}${grew}${end}`;
}

// Fallbacks for things the state list missed: click by visible text, or at coordinates from look.
export async function clickText(page: Page, text: string): Promise<string> {
  const search = async () => {
    const handle = await page.evaluateHandle(`${FIND_TEXT_SRC}(${JSON.stringify(text)})`);
    const got = (await handle.evaluate((r) => (r ? { total: (r as { total: number }).total, text: (r as { text: string }).text } : null))) as {
      total: number;
      text: string;
    } | null;
    return { found: handle, info: got };
  };
  let { found, info } = await search();
  // Not on the page yet: it may be further down an infinite list or a lazy-loaded page. Scroll
  // every scrollable area to its end (that's what triggers loading) and look again.
  let scrolled = 0;
  while (!info && scrolled < 8) {
    // Scrolls every scrollable area that isn't at its end, and returns their total height so
    // growth (new items loaded) can be told apart from "nothing more to load".
    const step = await page.evaluate(() => {
      let any = false;
      let height = 0;
      const boxes = [document.scrollingElement ?? document.documentElement, ...Array.from(document.querySelectorAll("*")).filter((e) => {
        const s = getComputedStyle(e);
        return /(auto|scroll)/.test(s.overflowY) && e.scrollHeight > e.clientHeight + 2;
      })];
      for (const b of boxes) {
        height += b.scrollHeight;
        if (b.scrollTop + b.clientHeight < b.scrollHeight - 4) {
          b.scrollTop = b.scrollHeight;
          any = true;
        }
      }
      return { any, height };
    });
    if (step.any) scrolled++;
    // Wait for the text, or for the lists to grow, instead of a fixed pause: a lazy list fed by
    // the network can take well over half a second, and giving up early looked like "not found".
    let grew = false;
    for (let waited = 0; waited < 2000 && !info && !grew; waited += 200) {
      await new Promise((res) => setTimeout(res, 200));
      ({ found, info } = await search());
      if (!info) grew = (await page.evaluate("[document.scrollingElement||document.documentElement].concat(Array.from(document.querySelectorAll('*')).filter(function(e){var s=getComputedStyle(e);return /(auto|scroll)/.test(s.overflowY)&&e.scrollHeight>e.clientHeight+2})).reduce(function(n,b){return n+b.scrollHeight},0)")) as number > step.height;
    }
    if (!info && !grew && !step.any) break;
  }
  if (!info) throw new Error(`no visible element with the text ${JSON.stringify(text)}${scrolled ? ` (scrolled to the end of every list ${scrolled} times)` : ""}`);
  const el = (await found.evaluateHandle((r) => (r as { el: Element }).el)).asElement() as ElementHandle<Element>;
  const url = page.url();
  await realClick(page, el, 0);
  const note = info.total > 1 ? ` (${info.total} elements matched; clicked the one in an open popup or the most specific)` : "";
  return `clicked text ${JSON.stringify(info.text)}${note}${page.url() !== url ? " -> page changed" : ""}`;
}

export async function clickAt(page: Page, at: string): Promise<string> {
  const [x, y] = at
    .split(/[ ,]+/)
    .map((n) => Number(n));
  if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error(`click_at needs "x,y" in page pixels, got ${JSON.stringify(at)}`);
  const hit = await page.evaluate(
    (px, py) => {
      const el = document.elementFromPoint(px, py) as HTMLElement | null;
      return el ? `${el.tagName.toLowerCase()} ${JSON.stringify((el.innerText || el.getAttribute("aria-label") || "").trim().slice(0, 40))}` : "nothing";
    },
    x,
    y,
  );
  await withNavigation(page, () => page.mouse.click(x, y));
  return `clicked at ${x},${y} (${hit})`;
}
