import type { FlowStep, Locator, RecordEntry, RecordedPage } from "@intent-agent/protocol/flow";
import type { ItemKey } from "./browser.js";
import type { Action } from "./actions.js";

// Notes down what each successful action did, in a form that can be found again on a later visit
// (kind, label, question, row -- not the id, which dies with the page). The server decides where
// entries go; without a sink nothing is recorded.
let sink: ((e: RecordEntry) => void) | undefined;
// The latest step and page, for a bug report that says what the last click did or what a message said
// before it faded.
let last: { step?: FlowStep; page?: RecordedPage } = {};

export function latest(): Readonly<typeof last> {
  return last;
}

export function setRecorder(fn: ((e: RecordEntry) => void) | undefined): void {
  sink = fn;
}

export function recording(): boolean {
  return !!sink;
}

export function recordPage(page: RecordedPage): void {
  last.page = page;
  sink?.({ type: "page", at: Date.now(), page });
}

export function recordOpen(url: string): void {
  last = { step: { do: "open", value: url } };
  sink?.({ type: "step", at: Date.now(), step: last.step! });
}

export function recordUnsupported(verb: string, why: string, at: string): void {
  sink?.({ type: "step", at: Date.now(), step: { do: verb, at, unsupported: why } });
}

export function locatorOf(k: ItemKey): Locator {
  const l: Locator = { kind: k.kind, label: k.label.replace(/\s*\*+\s*$/, "") };
  if (k.section) l.section = k.section;
  if (k.group) l.group = k.group;
  if (k.near) l.near = k.near;
  if (k.icon) l.icon = k.icon;
  if (k.nth) l.nth = k.nth;
  return l;
}

const TARGETED = new Set(["click", "fill", "select", "check", "uncheck", "upload", "press", "scroll"]);

// result is the action's own "ok" text, which says which option was really picked and whether the
// site changed what was typed.
export function recordAction(a: Action, key: ItemKey | undefined, result: string, at: string, changed: boolean): void {
  if (!sink) return;
  const step: FlowStep = { do: a.do, at };
  let raw: string | undefined;
  if (key) step.target = locatorOf(key);
  else if (TARGETED.has(a.do) && (a.id !== undefined || a.label !== undefined)) step.unsupported = "the element was not in the page list";
  if (a.do === "click_at") step.unsupported = "it was a click at screen coordinates";

  if (a.value !== undefined) step.value = a.value;
  if (key?.inputType === "password") {
    // Never written down: a replay reads it from the daemon's environment.
    let host = "";
    try {
      host = new URL(at).hostname.replace(/^www\./, "");
    } catch {
      // about:blank or similar
    }
    step.value = `{{secret:${`${host} ${key.label || "password"}`.trim()}}}`;
  } else {
    const picked = result.match(/^selected ("(?:[^"\\]|\\.)*") in/)?.[1];
    if (picked) {
      const label = JSON.parse(picked) as string;
      if (label !== a.value) raw = a.value;
      step.value = label;
    }
  }
  if (/field (?:now )?shows|it now reads|no suggestion matched/.test(result)) step.adjusted = true;
  if (/elements matched/.test(result)) step.multi = true;
  if (changed) step.changed = true;
  last.step = step;
  sink({ type: "step", at: Date.now(), step, ...(raw !== undefined ? { raw } : {}) });
}
