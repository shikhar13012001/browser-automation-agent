import { existsSync, realpathSync, statSync } from "node:fs";
import { delimiter, dirname, isAbsolute, resolve as resolvePath, sep } from "node:path";
import { fileURLToPath } from "node:url";
import type { ElementHandle, Frame, Page } from "puppeteer-core";
import { resolve, withNavigation } from "./browser.js";
import { MOD, pressCombo, realClick } from "./click.js";
import { DATEPICKER_SRC } from "./datepicker-src.js";
import { bestOptionIndex, strictOptionIndex } from "./format.js";

// Putting a value into a field, whatever kind it is, and reading back what the field then holds.

const REPO_ROOT = resolvePath(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const ALLOWED_DIRS = (process.env.INTENT_BROWSER_ALLOWED_DIRS ?? REPO_ROOT)
  .split(delimiter)
  .filter(Boolean)
  .map((d) => resolvePath(d));

// Upload paths are confined to allowed directories (default: this repo, which holds resumes/) so a
// page can't talk the agent into uploading arbitrary local files.
export function resolveUploadPath(p: string, allowed = ALLOWED_DIRS, root = REPO_ROOT): string {
  const abs = isAbsolute(p) ? resolvePath(p) : resolvePath(root, p);
  if (!existsSync(abs) || !statSync(abs).isFile()) throw new Error(`File not found: ${abs}`);
  const real = realpathSync(abs);
  const ok = allowed.some((d) => {
    const base = existsSync(d) ? realpathSync(d) : d;
    return real === base || real.startsWith(base.endsWith(sep) ? base : base + sep);
  });
  if (!ok) throw new Error(`Refusing to upload ${real}: outside allowed folders (${allowed.join(", ")}).`);
  return real;
}

async function info(handle: ElementHandle<Element>) {
  return handle.evaluate((el) => {
    const e = el as HTMLInputElement;
    return {
      tag: el.tagName.toLowerCase(),
      type: (e.getAttribute("type") || "").toLowerCase(),
      editable: (el as HTMLElement).isContentEditable,
      role: (el.getAttribute("role") || "").toLowerCase(),
      label: ((el as HTMLElement).innerText || el.getAttribute("aria-label") || "").replace(/\s+/g, " ").trim().slice(0, 40),
      hasPopup: !!el.getAttribute("aria-haspopup") && el.getAttribute("aria-haspopup") !== "false",
      hasList: el.hasAttribute("list"),
      autocomplete: !!el.getAttribute("aria-autocomplete"),
      checkable: (e.getAttribute("type") || "") === "checkbox" || (e.getAttribute("type") || "") === "radio" ||
        ["checkbox", "radio", "switch", "menuitemcheckbox", "menuitemradio"].includes((el.getAttribute("role") || "").toLowerCase()) ||
        el.hasAttribute("aria-pressed") || el.hasAttribute("aria-checked"),
    };
  });
}

async function clearAndType(page: Page, handle: ElementHandle<Element>, value: string): Promise<void> {
  await handle.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await handle.focus();
  // Keyboard select-all clears whatever is focused -- a plain input, a rich-text field, or a code
  // editor (Monaco/CodeMirror/Ace), where selecting the hidden textarea's own value does nothing.
  await pressCombo(page, `${MOD}+A`);
  await page.keyboard.press("Backspace");
  // Input.insertText: one trusted input event for the whole string -- fast even for long answers,
  // and React/Angular controlled inputs accept it like real typing. It fires no key events, though,
  // and older autocompletes and masks filter on keydown/keyup, so the last character is typed as a
  // real key press.
  if (!value) return;
  const chars = Array.from(value);
  const last = chars[chars.length - 1];
  const typable = /^[ -~]$/.test(last);
  const head = typable ? chars.slice(0, -1).join("") : value;
  if (head) await page.keyboard.sendCharacter(head);
  if (typable) await page.keyboard.type(last);
}

async function setNativeValue(handle: ElementHandle<Element>, value: string): Promise<void> {
  await handle.evaluate((el, v) => {
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(el, v);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }, value);
}

async function readValue(handle: ElementHandle<Element>): Promise<string> {
  return handle.evaluate((node) => {
    // Some controlled inputs replace their element on every keystroke; the typing then continued in
    // the new, focused element, so read that one instead of the detached original.
    const el = !node.isConnected && document.activeElement ? document.activeElement : node;
    const e = el as HTMLInputElement;
    return "value" in e && typeof e.value === "string" ? e.value : ((el as HTMLElement).innerText || "").trim();
  });
}

const TEXT_INPUT_TYPES = ["", "text", "email", "tel", "url", "search", "password", "number", "date", "time", "month", "week", "datetime-local", "color", "range"];

function wrongKind(id: number, verb: string, i: { tag: string; type: string; role: string; label?: string }, hint: string): Error {
  const what = i.role || (i.tag === "input" ? `input type=${i.type || "text"}` : i.tag);
  return new Error(`[${id}] is a ${what}${i.label ? ` "${i.label}"` : ""}, not something you can ${verb} -- ${hint}`);
}

const EDITOR_SEL = ".monaco-editor,.CodeMirror,.cm-editor,.ace_editor";

// Code editors auto-indent every typed newline, so typed code gains indentation cumulatively
// (seen on LeetCode's Monaco). Set the text through the editor's own API when it's reachable, else
// through a paste event (editors insert pasted text verbatim), then read the real text back.
async function doFillCode(page: Page, handle: ElementHandle<Element>, id: number, code: string): Promise<string> {
  type W = Window & {
    monaco?: { editor: { getEditors?: () => { getContainerDomNode(): Element; getModel(): { getFullModelRange(): unknown; getValue(): string }; executeEdits(src: string, edits: unknown[]): void; focus(): void; pushUndoStop?(): void }[] } };
    ace?: { edit(el: Element): { setValue(v: string, cursor: number): void; getValue(): string } };
  };
  const viaApi = await handle.evaluate((el, text) => {
    const w = window as unknown as W;
    const mon = el.closest(".monaco-editor");
    if (mon && w.monaco?.editor.getEditors) {
      const ed = w.monaco.editor.getEditors().find((e) => e.getContainerDomNode().contains(el));
      if (ed) {
        ed.focus();
        const model = ed.getModel();
        ed.executeEdits("intent-browser", [{ range: model.getFullModelRange(), text, forceMoveMarkers: true }]);
        ed.pushUndoStop?.();
        return { via: "Monaco API", value: model.getValue() };
      }
    }
    const cm5 = el.closest(".CodeMirror") as (Element & { CodeMirror?: { setValue(v: string): void; getValue(): string } }) | null;
    if (cm5?.CodeMirror) {
      cm5.CodeMirror.setValue(text);
      return { via: "CodeMirror API", value: cm5.CodeMirror.getValue() };
    }
    const cm6 = el.closest(".cm-editor")?.querySelector(".cm-content") as (Element & { cmView?: { view?: { state: { doc: { length: number; toString(): string } }; dispatch(tr: unknown): void } } }) | null;
    const view = cm6?.cmView?.view;
    if (view) {
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text } });
      return { via: "CodeMirror 6 API", value: view.state.doc.toString() };
    }
    const aceEl = el.closest(".ace_editor");
    if (aceEl && w.ace) {
      const ed = w.ace.edit(aceEl);
      ed.setValue(text, 1);
      return { via: "Ace API", value: ed.getValue() };
    }
    return null;
  }, code);
  if (viaApi) {
    return viaApi.value === code ? `filled [${id}] via the ${viaApi.via}` : `filled [${id}] via the ${viaApi.via}, but it now reads ${JSON.stringify(viaApi.value.slice(0, 200))}`;
  }
  await handle.focus();
  await pressCombo(page, `${MOD}+A`);
  await page.keyboard.press("Backspace");
  await handle.evaluate((el, text) => {
    const dt = new DataTransfer();
    dt.setData("text/plain", text);
    el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
  }, code);
  await new Promise((r) => setTimeout(r, 150));
  return `pasted code into [${id}] (no editor API available -- check the editor text in the new state)`;
}

// "2026-11-15", "15 November 2026", "Nov 15, 2026". Slash dates are skipped: 03/04 is ambiguous.
export function parseDate(v: string): { y: number; m: number; d: number } | undefined {
  const iso = v.trim().match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (iso) return { y: Number(iso[1]), m: Number(iso[2]) - 1, d: Number(iso[3]) };
  if (!/[a-z]{3}/i.test(v) || !/\d{4}/.test(v)) return undefined;
  const t = Date.parse(v);
  if (Number.isNaN(t)) return undefined;
  const dt = new Date(t);
  return { y: dt.getFullYear(), m: dt.getMonth(), d: dt.getDate() };
}

// Read-only date fields only change through their calendar popup, which used to cost the model
// three or four calls (open, page months, find the day, often a look). Drive it here instead.
async function doFillDate(page: Page, handle: ElementHandle<Element>, id: number, frame: Frame, target: { y: number; m: number; d: number }): Promise<string> {
  const before = await readValue(handle);
  await realClick(page, handle, id);
  let shown = "";
  for (let step = 0; step < 30; step++) {
    await new Promise((r) => setTimeout(r, step ? 120 : 300));
    const r = (await frame.evaluate(`${DATEPICKER_SRC}(${JSON.stringify(target)})`)) as { status: string; shown: string };
    shown = r.shown;
    if (r.status === "nopicker") throw new Error(`[${id}] is read-only and no calendar opened when clicked -- click it and pick the date yourself`);
    if (r.status === "noday" || r.status === "nonav") {
      throw new Error(`[${id}]: the calendar shows ${shown || "a month"} but ${r.status === "noday" ? `day ${target.d} is not selectable` : "no next/previous-month control was found"} -- pick it yourself`);
    }
    const el = await frame.$("[data-ib-click]");
    if (!el) throw new Error(`[${id}]: lost track of the calendar`);
    await withNavigation(page, () => el.click());
    if (r.status === "day") {
      await new Promise((res) => setTimeout(res, 150));
      const now = await readValue(handle);
      return now && now !== before ? `picked ${shown.replace(/^\w/, (c) => c.toUpperCase())} ${target.d} in [${id}] (field shows ${JSON.stringify(now)})` : `clicked day ${target.d} of ${shown} in [${id}] (field shows ${JSON.stringify(now)})`;
    }
  }
  throw new Error(`[${id}]: could not reach ${target.y}-${target.m + 1} in the calendar (stuck at ${shown})`);
}

// A person testing a form leaves the field after typing in it, and only then do many pages recalculate.
// Without this a tester sees totals that "don't update".
let leaveField = false;
export function setLeaveField(on: boolean): void {
  leaveField = on;
}

export async function doFill(page: Page, id: number, value: string, strict = false): Promise<string> {
  const { handle, frame } = await resolve(id);
  const i = await info(handle);
  const date = parseDate(value);
  if (date && i.tag === "input" && (await handle.evaluate((el) => (el as HTMLInputElement).readOnly))) {
    return doFillDate(page, handle, id, frame, date);
  }
  if (i.tag === "select") return doSelect(page, id, value, false, strict);
  if (await handle.evaluate((el, sel) => !!el.closest(sel), EDITOR_SEL)) return doFillCode(page, handle, id, value);
  // Autocomplete fields (city, school, company pickers) usually only accept a value chosen from
  // their suggestions: text that is merely typed fails validation with the field looking filled.
  // Models reach for fill here as often as select, so fill does what was meant.
  if (value && i.tag === "input" && (i.role === "combobox" || i.hasList || i.autocomplete)) return doSelect(page, id, value, true);
  const fillable =
    i.tag === "textarea" || i.editable || (i.tag === "input" && TEXT_INPUT_TYPES.includes(i.type)) ||
    ["textbox", "searchbox", "combobox", "spinbutton"].includes(i.role);
  if (!fillable) throw wrongKind(id, "fill", i, "use click for buttons, or the id of the text field");
  if (["date", "time", "month", "week", "datetime-local", "color", "range"].includes(i.type)) {
    await setNativeValue(handle, value);
  } else {
    await clearAndType(page, handle, value);
    const got = await readValue(handle);
    // Same digits in another layout is an input mask at work; anything else lost characters.
    const masked = /\d/.test(value) && got.replace(/\D/g, "") === value.replace(/\D/g, "");
    if (got !== value && !i.editable && !masked) await setNativeValue(handle, value);
  }
  const got = await readValue(handle);
  if (leaveField && !i.editable) await handle.evaluate((el) => (el as HTMLElement).blur()).catch(() => {});
  return got === value ? `filled [${id}]` : `filled [${id}] (field now shows ${JSON.stringify(got.slice(0, 80))})`;
}

async function visibleOptions(frame: Frame): Promise<ElementHandle<Element>[]> {
  const all = await frame.$$(
    '[role=option],[role=listbox] li,[role=menuitemradio],[role=menuitem],[class*="option" i]:not(option):not(select)',
  );
  // Checked concurrently: one round trip per option, one after another, took about a second on a
  // 300-item country list.
  const oks = await Promise.all(
    all.map((h) =>
      h
        .evaluate((el) => {
          const r = el.getBoundingClientRect();
          const t = ((el as HTMLElement).innerText || "").trim();
          return r.width > 1 && r.height > 1 && t.length > 0 && t.length < 120 && !el.querySelector("[role=option]");
        })
        .catch(() => false),
    ),
  );
  return all.filter((_, i) => oks[i]);
}

// fromFill: called for fill on an autocomplete input. The text is typed either way; a matching
// suggestion is picked if one shows up, and the typed text is simply kept if none does.
// strict (replays): a value that isn't clearly one of the options is an error, never the closest one.
export async function doSelect(page: Page, id: number, value: string, fromFill = false, strict = false): Promise<string> {
  const best = strict ? strictOptionIndex : bestOptionIndex;
  const { handle, frame } = await resolve(id);
  const i = await info(handle);
  if (i.tag === "select") {
    const readOptions = () =>
      handle.evaluate((el) => Array.from((el as HTMLSelectElement).options).map((o) => ({ label: o.text.trim(), value: o.value })));
    let options = await readOptions();
    let idx = best(options, value);
    // Options often load after a field this one depends on changes (time slots after a date): wait.
    for (let waited = 0; idx < 0 && waited < 6000; waited += 300) {
      await new Promise((r) => setTimeout(r, 300));
      options = await readOptions();
      idx = best(options, value);
    }
    if (idx < 0) {
      throw new Error(
        `[${id}] has no option like ${JSON.stringify(value)}. Options: ${options
          .slice(0, 30)
          .map((o) => o.label)
          .join(" | ")}`,
      );
    }
    await (handle as ElementHandle<HTMLSelectElement>).select(options[idx].value);
    return `selected ${JSON.stringify(options[idx].label)} in [${id}] (native)`;
  }

  // Custom dropdown/combobox: open it, type to filter when it's a text input, pick the best option.
  const opensList = i.role === "combobox" || i.role === "listbox" || i.hasPopup || (i.tag === "input" && (i.hasList || i.autocomplete));
  if (!opensList) throw wrongKind(id, "select from", i, "use click for a button, or the id of the dropdown");
  const typable = i.tag === "input" || i.tag === "textarea" || i.editable;
  // select matches loosely (the model asked to choose something like this). fill must not: on a
  // search box a loosely matching suggestion would run a different search, so it only takes the
  // suggestion that is exactly what was typed, or the single one that starts with it.
  const pick = (labels: string[]): number => {
    if (!fromFill) return best(labels.map((t) => ({ label: t })), value);
    const want = value.trim().toLowerCase();
    const low = labels.map((t) => t.trim().toLowerCase());
    const exact = low.indexOf(want);
    if (exact >= 0) return exact;
    const starts = low.map((t, n) => (t.startsWith(want) ? n : -1)).filter((n) => n >= 0);
    return starts.length === 1 ? starts[0] : -1;
  };
  // A list that is already open is closed by the click meant to open it.
  const wasOpen = !typable && (await visibleOptions(frame)).length > 0;
  await realClick(page, handle, id);
  if (typable) await clearAndType(page, handle, value);
  let same = 0;
  let texts: string[] = [];
  let opts: ElementHandle<Element>[] = [];
  for (let waited = 0; waited <= (fromFill ? 1200 : 2500); waited += 100) {
    if (waited) await new Promise((r) => setTimeout(r, 100));
    opts = await visibleOptions(frame);
    if (wasOpen && !opts.length && waited === 200) await realClick(page, handle, id);
    const last = texts.join("|");
    texts = await Promise.all(opts.map((o) => o.evaluate((el) => ((el as HTMLElement).innerText || "").replace(/\s+/g, " ").trim())));
    if (pick(texts) >= 0) break;
    // The whole list is there and what was asked for isn't in it: no point in waiting longer.
    same = texts.length && texts.join("|") === last ? same + 1 : 0;
    if (!typable && same >= 8) break;
  }
  const idx = pick(texts);
  if (idx < 0 && fromFill) {
    const got = await readValue(handle);
    const seen = texts.length ? `; suggestions shown: ${texts.slice(0, 8).join(" | ")}` : "";
    return `filled [${id}] (typed ${JSON.stringify(got.slice(0, 60))}; no suggestion matched to pick${seen})`;
  }
  if (idx < 0) {
    const shown = texts.slice(0, 15).join(" | ");
    // Left open, the list covers the fields below it and the rest of the batch fails too.
    if (shown && !typable) {
      await page.keyboard.press("Escape");
      if ((await visibleOptions(frame)).length) await realClick(page, handle, id).catch(() => {});
    }
    throw new Error(
      shown
        ? `[${id}] opened but no option matches ${JSON.stringify(value)}. Visible options: ${shown}`
        : `[${id}] ${typable ? `typed ${JSON.stringify(value)} but` : ""} no dropdown options appeared.`,
    );
  }
  await opts[idx].evaluate((el) => el.scrollIntoView({ block: "center" }));
  await withNavigation(page, () => opts[idx].click());
  return `selected ${JSON.stringify(texts[idx])} in [${id}]`;
}

async function checkedState(handle: ElementHandle<Element>): Promise<boolean> {
  return handle.evaluate((el) => (el as HTMLInputElement).checked === true || el.getAttribute("aria-checked") === "true");
}

export async function doCheck(page: Page, id: number, want: boolean): Promise<string> {
  const { handle } = await resolve(id);
  const i = await info(handle);
  if (!i.checkable) throw wrongKind(id, want ? "check" : "uncheck", i, "use click to press a button");
  if ((await checkedState(handle)) === want) return `[${id}] already ${want ? "checked" : "unchecked"}`;
  await realClick(page, handle, id);
  const now = await checkedState(handle);
  if (now !== want) {
    await handle.evaluate((el) => (el as HTMLElement).click());
  }
  return `${(await checkedState(handle)) === want ? "" : "tried to "}${want ? "checked" : "unchecked"} [${id}]`;
}

export async function doUpload(id: number, path: string): Promise<string> {
  const file = resolveUploadPath(path);
  const { handle } = await resolve(id);
  let input: ElementHandle<Element> | null = (await handle.evaluate((el) => el.matches('input[type="file"]'))) ? handle : null;
  if (!input) {
    const found = await handle.evaluateHandle((el) => {
      const inside = el.querySelector('input[type="file"]');
      if (inside) return inside;
      const forId = el.closest("label")?.htmlFor || el.getAttribute("for");
      if (forId) {
        const t = document.getElementById(forId);
        if (t && t.matches('input[type="file"]')) return t;
      }
      let p: Element | null = el.parentElement;
      for (let i = 0; p && i < 4; i++, p = p.parentElement) {
        const f = p.querySelector('input[type="file"]');
        if (f) return f;
      }
      return null;
    });
    input = found.asElement() as ElementHandle<Element> | null;
  }
  if (!input) throw new Error(`[${id}] is not a file input and none was found next to it.`);
  await (input as ElementHandle<HTMLInputElement>).uploadFile(file);
  const names = await input.evaluate((el) => Array.from((el as HTMLInputElement).files ?? []).map((f) => f.name).join(", "));
  if (!names) throw new Error(`Upload to [${id}] did not register a file.`);
  return `uploaded ${names} to [${id}]`;
}
