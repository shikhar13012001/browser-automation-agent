import type { Page } from "puppeteer-core";
import { isIrreversible } from "@intent-agent/protocol/flow";
import { findSameItem, getPage, itemKey, openUrl, pageFacts, readState, resolve, saveScreenshot, settle, snapshot, withNavigation, type ItemKey } from "./browser.js";
import { pressCombo, realClick, RetryableError, StopBatch } from "./click.js";
import { doCheck, doFill, doSelect, doUpload } from "./fields.js";
import { clickAt, clickText, scroll } from "./page-actions.js";
import { recordAction, recording } from "./recorder.js";
import { checkSignOut } from "./session.js";

export const VERBS = [
  "click",
  "click_text",
  "click_at",
  "fill",
  "select",
  "check",
  "uncheck",
  "upload",
  "press",
  "scroll",
  "wait_for",
  "wait",
  "open",
  "back",
] as const;
export type Verb = (typeof VERBS)[number];
// `label` targets an element by its label instead of an id. It is resolved against the live page
// when the action runs, so one batch can reach fields that only appear after an earlier click (a
// tab's fields, an accordion, the next page of a form) -- one model call instead of two or three.
export type Action = { do: Verb; id?: number; value?: string; label?: string };

// Small models fill every optional schema field with a default (id 0, value "", wait 20000...).
// Treat those as absent so a default can never be read as an instruction.
export function normalizeAction(raw: Record<string, unknown>): Action {
  const verb = String(raw.do ?? "").trim().toLowerCase().replace(/[\s-]+/g, "_") as Verb;
  if (!VERBS.includes(verb)) throw new Error(`unknown action "${raw.do}" -- use one of: ${VERBS.join(", ")}`);
  const idNum = typeof raw.id === "string" ? Number(raw.id) : (raw.id as number | undefined);
  const id = typeof idNum === "number" && Number.isInteger(idNum) && idNum > 0 ? idNum : undefined;
  const value = raw.value === undefined || raw.value === null ? undefined : String(raw.value);
  const takesId = !["wait_for", "wait", "open", "back", "click_text", "click_at"].includes(verb);
  const label = takesId && typeof raw.label === "string" && raw.label.trim() ? raw.label.trim() : undefined;
  const a: Action = { do: verb, id: takesId ? id : undefined, value };
  if (label && a.id === undefined) a.label = label;
  return a;
}

// Finds the element for a label-targeted action on the current page, waiting briefly for it to
// appear (tab panels and next pages render a moment after the click). Clicks need an exact label
// match, so a vague label can never press the wrong button; fields also accept one unique partial
// match. Ambiguity is an error, never a guess.
async function idForLabel(a: Action): Promise<number> {
  const want = a.label!.toLowerCase().replace(/\s*\*+\s*$/, "").trim();
  const clicky = a.do === "click" || a.do === "press";
  let reason = "";
  for (let waited = 0; waited <= 3000; waited += 300) {
    if (waited) await new Promise((r) => setTimeout(r, 300));
    await readState();
    const items = [...snapshot().items.entries()].map(([id, v]) => ({ id, kind: v.kind, label: v.label.toLowerCase().replace(/\s*\*+\s*$/, "").trim() }));
    const exact = items.filter((i) => i.label === want);
    if (exact.length === 1) return exact[0].id;
    if (exact.length > 1) {
      reason = `${exact.length} elements are labelled ${JSON.stringify(a.label)} -- use an id`;
      break;
    }
    if (!clicky) {
      const part = items.filter((i) => i.label.includes(want));
      if (part.length === 1) return part[0].id;
      if (part.length > 1) {
        reason = `${part.length} elements match ${JSON.stringify(a.label)} (${part.slice(0, 4).map((p) => JSON.stringify(p.label)).join(", ")}) -- use the exact label or an id`;
        break;
      }
    }
    reason = `no element labelled ${JSON.stringify(a.label)}${clicky ? " (clicks need the exact label)" : ""} -- check the state`;
  }
  throw new Error(reason);
}

function needId(a: Action): number {
  if (a.id === undefined) throw new Error(`"${a.do}" needs an id from the latest state`);
  return a.id;
}

function needValue(a: Action): string {
  if (!a.value) throw new Error(`"${a.do}" needs a value`);
  return a.value;
}

// While a model repairs one step of a saved flow it may only find its way back to that step. Anything
// irreversible is refused here, in code, rather than left to the prompt.
let guarded = false;
export function setGuard(on: boolean): void {
  guarded = on;
}

function checkGuard(a: Action, key: ItemKey | undefined): void {
  checkSignOut(a, key?.label);
  if (!guarded) return;
  const refuse =
    a.do === "click_at" ? "clicks at coordinates"
    : a.do === "press" && /enter/i.test(a.value || "Enter") ? "pressing Enter, which can submit a form,"
    : a.do === "click" && isIrreversible(key?.kind, key?.label) ? `clicking ${JSON.stringify(key?.label)}`
    : a.do === "click_text" && isIrreversible(undefined, a.value) ? `clicking ${JSON.stringify(a.value)}`
    : "";
  if (refuse) throw new StopBatch(`${refuse} is not allowed while repairing a saved flow`);
}

function describe(a: Action): string {
  return JSON.stringify(a);
}

export const STALE = /no longer on the page|from before the page changed|from a page that is gone/;

// If an element went stale, disappeared or was briefly covered (e.g. a loading overlay), re-read the
// page once; if exactly one element with the same kind and label is there, retry on it. If the page
// didn't change, the original error stands and the model handles it as usual.
// The element the last action ran on, for the recorder: ids are gone by the time it is written down.
let actedOn: ItemKey | undefined;

async function runWithRetry(page: Page, a: Action): Promise<string> {
  if (a.label !== undefined && a.id === undefined) {
    const id = await idForLabel(a);
    const r = await runWithRetry(page, { ...a, id, label: undefined });
    return `${r} (${JSON.stringify(a.label)})`;
  }
  // The model may know this one from a fuller view than the last one read here (a link in the header).
  // Without its name it could not be recorded, and nothing could tell that it says "Sign out".
  if (a.id !== undefined && !itemKey(a.id)) await readState({ all: true });
  actedOn = a.id !== undefined ? itemKey(a.id) : undefined;
  checkGuard(a, actedOn);
  try {
    return await runOne(page, a);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const retryable = err instanceof RetryableError || STALE.test(msg);
    const key = a.id !== undefined ? itemKey(a.id) : undefined;
    if (!retryable || !key) throw err;
    await settle(page);
    await readState();
    const again = findSameItem(key);
    if (again === undefined) throw err;
    const result = await runOne(page, { ...a, id: again });
    return `${result} (retried: [${a.id}] had changed, same element is now [${again}])`;
  }
}

export async function runOne(page: Page, a: Action, strict = false): Promise<string> {
  switch (a.do) {
    case "open":
      await openUrl(needValue(a));
      throw new StopBatch(`opened ${a.value}`);
    case "back":
      await withNavigation(page, () => page.goBack({ waitUntil: "domcontentloaded", timeout: 30_000 }));
      throw new StopBatch("went back");
    case "fill":
      return doFill(page, needId(a), a.value ?? "", strict);
    case "select":
      return doSelect(page, needId(a), needValue(a), false, strict);
    case "check":
    case "uncheck":
      return doCheck(page, needId(a), a.do === "check");
    case "upload":
      return doUpload(needId(a), needValue(a));
    case "click": {
      const id = needId(a);
      const { handle } = await resolve(id);
      const url = page.url();
      await realClick(page, handle, id);
      return page.url() !== url ? `clicked [${id}] -> page changed` : `clicked [${id}]`;
    }
    case "press": {
      if (a.id !== undefined) await (await resolve(a.id)).handle.focus();
      const key = a.value || "Enter";
      await withNavigation(page, () => pressCombo(page, key));
      return `pressed ${key}`;
    }
    case "scroll":
      return scroll(page, a.id, a.value);
    case "wait_for": {
      const text = needValue(a);
      await page.waitForFunction((t) => !!document.body && document.body.innerText.toLowerCase().includes(t), { timeout: 15_000, polling: 200 }, text.toLowerCase());
      return `saw ${JSON.stringify(text)}`;
    }
    case "click_text":
      return clickText(page, needValue(a));
    case "click_at":
      return clickAt(page, needValue(a));
    case "wait": {
      const ms = Math.min(Math.max(Number(a.value) || 1000, 0), 10_000);
      await new Promise((r) => setTimeout(r, ms));
      return `waited ${ms}ms`;
    }
  }
}

// Re-reads the page after a click and compares it with the state the batch was planned against. If
// a dialog opened or closed, or an element a later action targets vanished or became something
// else, the remaining actions would hit the wrong thing (e.g. fields behind a new dialog).
async function planInvalidated(before: ReturnType<typeof snapshot>, rest: Action[]): Promise<string> {
  // Label-targeted (and id-less) actions are resolved on the live page, so they can't be misdirected.
  if (rest.every((r) => r.id === undefined)) return "";
  await readState();
  const now = snapshot();
  if (now.dialogs !== before.dialogs) return now.dialogs ? "a dialog opened" : "the dialog closed";
  for (const r of rest) {
    if (r.id === undefined) continue;
    const was = before.items.get(r.id);
    if (!was) continue; // not in the state the model saw; that action will report its own error
    const is = now.items.get(r.id);
    if (!is) return `[${r.id}] "${was.label}" is no longer on the page`;
    if (was.kind !== is.kind || was.label !== is.label) return `[${r.id}] is now a different element`;
  }
  return "";
}

export const DEPENDENT = (a: Action) => a.do === "click" || a.do === "press";

export async function act(rawActions: Record<string, unknown>[]): Promise<string> {
  let page = await getPage();
  const lines: string[] = [];
  const startUrl = page.url();
  const actions: Action[] = [];
  for (const raw of rawActions) {
    try {
      actions.push(normalizeAction(raw));
    } catch (err) {
      return `ERR ${err instanceof Error ? err.message : String(err)} (nothing was done)`;
    }
  }
  const before = snapshot();
  for (let n = 0; n < actions.length; n++) {
    const a = actions[n];
    const at = page.url();
    const noting = recording();
    const clicky = DEPENDENT(a) || a.do === "click_text" || a.do === "click_at";
    let settled = false;
    try {
      const facts = noting && clicky ? await pageFacts() : undefined;
      const result = await runWithRetry(page, a);
      lines.push("ok  " + result);
      if (noting) {
        const key = actedOn;
        if (facts) {
          page = await settle(page);
          settled = true;
        }
        recordAction(a, key, result, at, !!facts && (await pageFacts()).signature !== facts.signature);
      }
      // Only clicks/keys (and custom dropdowns, which are clicks) can re-render or navigate; fills,
      // native selects, checks and uploads apply synchronously, so waiting after them is pure cost.
      const customSelect = a.do === "select" && !result.includes("native");
      if ((DEPENDENT(a) || customSelect) && n < actions.length - 1) {
        if (!settled) page = await settle(page);
        const changed = await planInvalidated(before, actions.slice(n + 1));
        if (changed) {
          lines.push(`--  ${changed} after ${describe(a)}; skipped the remaining ${actions.length - n - 1} -- re-plan with the ids below`);
          break;
        }
      }
      if (page.url() !== startUrl && n < actions.length - 1 && actions.slice(n + 1).some((x) => x.id !== undefined)) {
        lines.push(`--  page changed after action ${n + 1}; skipped the remaining ${actions.length - n - 1} (re-plan from the new state)`);
        break;
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (err instanceof StopBatch) {
        const moved = msg.startsWith("opened") || msg.startsWith("went");
        if (moved) recordAction(a, undefined, msg, at, false);
        lines.push((moved ? "ok  " : "ERR ") + msg);
        if (n < actions.length - 1) lines.push(`--  skipped the remaining ${actions.length - n - 1}`);
        break;
      }
      lines.push(`ERR ${describe(a)}: ${msg}`);
      if (DEPENDENT(a)) {
        if (n < actions.length - 1) lines.push(`--  skipped the remaining ${actions.length - n - 1} (they depended on that click)`);
        break;
      }
    }
  }
  page = await settle(page);
  await saveScreenshot(page);
  // In a 25-action batch one ERR line is easy to miss, and a missed one is a task reported done
  // that isn't. Say it first.
  const failed = lines.filter((l) => l.startsWith("ERR ")).length;
  const skipped = lines.some((l) => l.startsWith("--  "));
  if (failed || skipped) {
    lines.unshift(`!! NOT ALL DONE: ${failed} action${failed === 1 ? "" : "s"} failed${skipped ? " and the rest of the batch was skipped" : ""} -- fix the ERR/-- lines below before moving on.`);
  }
  return lines.join("\n");
}
