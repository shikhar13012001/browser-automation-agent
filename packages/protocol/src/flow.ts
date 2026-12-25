// A flow is a finished run saved as data, so it can be replayed without a model. The browser tool
// records what each action did (packages/browser-mcp/src/recorder.ts), the daemon turns that into a
// flow, the dashboard stores and edits it, and the browser tool replays it. Everything here is pure
// and has no imports, so all three can share it.

// How to find an element again. Ids only live as long as the page, and a label alone is often not
// unique ("Python" is both a checkbox and the chip around it), so the kind always counts, and the
// question a radio belongs to (group) or the row it sits in (near) count when they were recorded.
// One without a name is known by its icon and its place among the other nameless ones ("2 of 3").
export type Locator = { kind: string; label: string; section?: string; group?: string; near?: string; icon?: string; nth?: string };

export type FlowStep = {
  do: string;
  target?: Locator;
  // May contain {{name}} (a variable) or {{secret:name}} (read from the daemon's environment).
  value?: string;
  // The page the step ran on.
  at?: string;
  // The click visibly changed the page when recorded, so on replay "nothing happened" is a failure.
  changed?: boolean;
  // The site rewrote the typed value when recorded (an input mask), so a rewrite is expected.
  adjusted?: boolean;
  // click_text matched several elements when recorded.
  multi?: boolean;
  // Irreversible (submit, send, pay, delete): an approval run stops before it, and it is never repaired by a model.
  gate?: boolean;
  // Skipped when its target is not there (a cookie banner that only shows once).
  optional?: boolean;
  // Why this step can't be replayed, e.g. it was a click at screen coordinates.
  unsupported?: string;
};

export type FlowCheck = { type: "text" | "url"; value: string };

export type Flow = {
  version: 1;
  steps: FlowStep[];
  // What must be true at the end. "*" matches anything.
  checks: FlowCheck[];
  // Error messages and browser dialogs seen while recording; any other one fails a replay.
  errors?: string[];
  dialogs?: string[];
  // The variables' values from the recorded run, to prefill the next one.
  defaults?: Record<string, string>;
};

export type Vars = Record<string, string>;

export type RecordedPage = { url: string; heading?: string; text?: string; errors?: string[]; dialogs?: string[] };
export type RecordEntry =
  // raw: the wording the model asked for, when a dropdown resolved it to a differently worded option.
  | { type: "step"; at: number; step: FlowStep; raw?: string }
  | { type: "page"; at: number; page: RecordedPage };

// target: the element wasn't found or couldn't be reached -- the page may just have been redesigned, so it can be repaired.
// product: the page did something wrong. offtrack: a different page than recorded. input: a missing variable or secret.
export type FailureKind = "target" | "product" | "offtrack" | "input";

export type ReplayResult = {
  status: "passed" | "failed" | "paused";
  // Steps finished so far; also the index of the step that failed or is waiting.
  done: number;
  kind?: FailureKind;
  reason?: string;
  // The final checks that failed, as written in the flow.
  failedChecks?: { check: FlowCheck; reason: string }[];
  url: string;
  ms: number;
};

export type ReplayRepair = { step: number; was: string; now: string[] };
export type ReplayReport = ReplayResult & { total: number; repairs: ReplayRepair[] };

const IRREVERSIBLE = /\b(submit|send|pay|purchase|buy|place (?:the |my |your )?order|order now|delete|remove|confirm|book|publish|post|transfer|unsubscribe|cancel (?:my |the |your )?(?:order|subscription|plan|booking|account))\b/i;

// Links are left out: "Book a demo" as a link opens a page, the button on that page commits.
export function isIrreversible(kind: string | undefined, label: string | undefined): boolean {
  return kind !== "link" && !!label && IRREVERSIBLE.test(label);
}

const DISMISS = /cookie|^(accept|allow|reject|decline)( all| optional)?$|^(got it|no thanks|not now|maybe later|dismiss|skip( tour)?)$/i;

export function normText(s: string | undefined): string {
  return (s ?? "").replace(/\s+/g, " ").replace(/\s*\*+\s*$/, "").trim().toLowerCase();
}

const PLACEHOLDER = /\{\{\s*([^{}]+?)\s*\}\}/g;
const SECRET = /^secret:/;

function stringsOf(flow: Flow): string[] {
  const out: (string | undefined)[] = [];
  for (const s of flow.steps) out.push(s.value, s.target?.label, s.target?.section, s.target?.group, s.target?.near);
  out.push(...flow.checks.map((c) => c.value), ...(flow.errors ?? []), ...(flow.dialogs ?? []));
  return out.filter((x): x is string => typeof x === "string");
}

function namesIn(texts: string[]): string[] {
  return [...new Set(texts.flatMap((t) => [...t.matchAll(PLACEHOLDER)].map((m) => m[1])))];
}

export function flowVars(flow: Flow): string[] {
  return namesIn(stringsOf(flow)).filter((n) => !SECRET.test(n));
}

export function flowSecrets(flow: Flow): string[] {
  return namesIn(stringsOf(flow)).filter((n) => SECRET.test(n)).map((n) => n.replace(SECRET, ""));
}

export function hasSecret(value: string | undefined): boolean {
  return /\{\{\s*secret:/.test(value ?? "");
}

// The daemon's environment variable that holds a secret: "acme password" -> INTENT_SECRET_ACME_PASSWORD.
export function secretEnvName(name: string): string {
  return `INTENT_SECRET_${name.trim().toUpperCase().replace(/[^A-Z0-9]+/g, "_")}`;
}

// Replaces {{name}}. Unknown names throw: a half-filled value must never be typed into a site.
export function fillVars(text: string, vars: Vars, secret: (name: string) => string | undefined = () => undefined): string {
  return text.replace(PLACEHOLDER, (_, name: string) => {
    const isSecret = SECRET.test(name);
    const v = isSecret ? secret(name.replace(SECRET, "")) : Object.hasOwn(vars, name) ? vars[name] : undefined;
    if (v === undefined) {
      throw new Error(isSecret ? `the secret "${name.replace(SECRET, "")}" is not set (${secretEnvName(name.replace(SECRET, ""))} in the daemon's environment)` : `no value for {{${name}}}`);
    }
    return v;
  });
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Puts {{name}} back where a variable's value was used, so the flow works for the next row too.
// An exact match always counts; inside longer text only values of 4+ characters do, because a short
// one ("Yes", "1") turns up by accident.
export function parameterize(text: string, vars: Vars, hint = "", minExact = 1, minInside = 4): string {
  const entries = Object.entries(vars).filter(([, v]) => v.trim() !== "");
  const want = text.trim().toLowerCase();
  const exact = want.length >= minExact ? entries.filter(([, v]) => v.trim().toLowerCase() === want) : [];
  if (exact.length) {
    // Two variables with the same value: take the one whose name reads like the field's label.
    const h = hint.toLowerCase();
    const score = (name: string) => name.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 1 && h.includes(w)).length;
    return `{{${exact.sort((a, b) => score(b[0]) - score(a[0]))[0][0]}}}`;
  }
  const long = entries.filter(([, v]) => v.trim().length >= minInside).sort((a, b) => b[1].length - a[1].length);
  if (!long.length) return text;
  // One pass, longest value first, so a placeholder that was just inserted is never searched again.
  const re = new RegExp(`(?<![\\p{L}\\p{N}])(?:${long.map(([, v]) => escapeRe(v.trim())).join("|")})(?![\\p{L}\\p{N}])`, "giu");
  return text.replace(re, (m) => `{{${long.find(([, v]) => v.trim().toLowerCase() === m.toLowerCase())![0]}}}`);
}

const DATE_WORD = /^(?:mon|tues|wednes|thurs|fri|satur|sun)day$|^(?:january|february|march|april|june|july|august|september|october|november|december)$/i;
const changing = (w: string) => /\d/.test(w) || /^[A-Z]{2,}(?:-[A-Z]+)+$/.test(w) || DATE_WORD.test(w);

// Reference numbers, amounts and dates differ every time: "Order NW-4F2K9Z" -> "Order *".
function wildcards(text: string): string {
  return text
    .split(/(\{\{[^{}]*\}\})/)
    .map((part, i) => (i % 2 ? part : part.replace(/[A-Za-z0-9][A-Za-z0-9-]*/g, (w) => (changing(w) ? "*" : w))))
    .join("");
}

function urlPattern(url: string, vars: Vars): string | undefined {
  try {
    return new URL(url).pathname
      .split("/")
      .map((s) => {
        const p = parameterize(decodeURIComponent(s), vars, "", 4);
        return p.includes("{{") ? p : /\d{3,}|^[0-9a-f-]{16,}$/i.test(s) ? "*" : s;
      })
      .join("/");
  } catch {
    return undefined;
  }
}

// Same page, allowing ids in the path to differ (/orders/1041 and /orders/1187).
export function samePage(a: string | undefined, b: string | undefined): boolean {
  if (!a || !b) return true;
  try {
    return new URL(a).host === new URL(b).host && urlPattern(a, {}) === urlPattern(b, {});
  } catch {
    return a === b;
  }
}

// "*" matches anything; everything else is literal. Case and spacing are ignored.
export function matches(pattern: string, text: string, whole = false): boolean {
  // Not normText: that drops a trailing "*", which here is a wildcard and not a required-field mark.
  const squash = (t: string) => t.replace(/\s+/g, " ").trim().toLowerCase();
  const re = squash(pattern).split("*").map(escapeRe).join(".*?");
  return new RegExp(whole ? `^${re}$` : re, "s").test(squash(text));
}

const FIELD = new Set(["fill", "select", "check", "uncheck", "upload"]);
const sameTarget = (a: FlowStep, b: FlowStep) => !!a.target && !!b.target && JSON.stringify(a.target) === JSON.stringify(b.target);

// A field the agent set twice in a row only needs its last value.
function compact(steps: FlowStep[]): FlowStep[] {
  return steps.filter((s, i) => {
    if (!FIELD.has(s.do)) return true;
    for (let j = i + 1; j < steps.length && FIELD.has(steps[j].do); j++) if (sameTarget(s, steps[j])) return false;
    return true;
  });
}

export function buildFlow(entries: RecordEntry[], vars: Vars = {}): Flow | undefined {
  const steps = entries.flatMap((e): FlowStep[] => {
    if (e.type !== "step") return [];
    const s: FlowStep = { ...e.step };
    if (s.value !== undefined && !hasSecret(s.value) && !["press", "scroll", "wait"].includes(s.do)) {
      const hint = s.target?.label ?? "";
      const asked = e.raw === undefined ? undefined : parameterize(e.raw, vars, hint);
      s.value = asked && /^\{\{[^{}]+\}\}$/.test(asked) ? asked : parameterize(s.value, vars, hint);
    }
    if (s.target) {
      const p = (t: string | undefined) => (t ? parameterize(t, vars, "", 4) : undefined);
      s.target = JSON.parse(JSON.stringify({ kind: s.target.kind, label: p(s.target.label) ?? "", section: p(s.target.section), group: p(s.target.group), near: p(s.target.near), icon: s.target.icon, nth: s.target.nth })) as Locator;
    }
    if (s.do === "click" || s.do === "click_text") {
      const label = s.do === "click" ? s.target?.label : s.value;
      if (isIrreversible(s.target?.kind, label)) s.gate = true;
      else if (label && DISMISS.test(label)) s.optional = true;
    }
    return [s];
  });
  if (!steps.length) return undefined;

  const pages = entries.filter((e) => e.type === "page").map((e) => e.page);
  const collect = (pick: (p: RecordedPage) => string[] | undefined) => [...new Set(pages.flatMap((p) => pick(p) ?? []).map((t) => wildcards(parameterize(t, vars, "", 4))))];
  const errors = collect((p) => p.errors);
  const dialogs = collect((p) => p.dialogs);

  const checks: FlowCheck[] = [];
  const last = pages.at(-1);
  if (last) {
    const first = steps.find((s) => s.do === "open")?.value ?? steps[0].at;
    const path = urlPattern(last.url, vars);
    if (path && path !== "/" && !(first && samePage(first, last.url))) checks.push({ type: "url", value: path });
    const lines = last.heading ? [last.heading] : [];
    // A confirmation that repeats what was entered is the cheapest proof it was stored correctly. The
    // whole line is kept: a surname that shows up in the greeting must not vouch for the one in the
    // summary, which is cut short.
    for (const line of (last.text ?? "").split("\n").map((l) => l.trim())) {
      if (line && line.length <= 200 && lines.length < 6 && !lines.includes(line) && parameterize(line, vars, "", 3, 3) !== line) lines.push(line);
    }
    for (const line of lines) checks.push({ type: "text", value: wildcards(parameterize(line, vars, "", 3, 3)) });
  }

  const flow: Flow = { version: 1, steps: compact(steps), checks };
  if (errors.length) flow.errors = errors;
  if (dialogs.length) flow.dialogs = dialogs;
  const used = flowVars(flow).filter((n) => Object.hasOwn(vars, n));
  if (used.length) flow.defaults = Object.fromEntries(used.map((n) => [n, vars[n]]));
  return flow;
}

// A task that was approved or continued is two recordings of one journey.
export function mergeFlows(first: Flow, second: Flow): Flow {
  const union = (a?: string[], b?: string[]) => {
    const u = [...new Set([...(a ?? []), ...(b ?? [])])];
    return u.length ? u : undefined;
  };
  return JSON.parse(
    JSON.stringify({
      version: 1,
      steps: compact([...first.steps, ...second.steps]),
      checks: second.checks.length ? second.checks : first.checks,
      errors: union(first.errors, second.errors),
      dialogs: union(first.dialogs, second.dialogs),
      defaults: first.defaults || second.defaults ? { ...first.defaults, ...second.defaults } : undefined,
    }),
  ) as Flow;
}

// A flow must begin by opening its page; one recorded from a page that was already open doesn't.
export function withStart(flow: Flow): Flow {
  const s = flow.steps[0];
  if (!s || s.do === "open") return flow;
  if (!s.at) throw new Error("The recording has no starting page");
  return { ...flow, steps: [{ do: "open", value: s.at }, ...flow.steps] };
}

export function describeStep(s: FlowStep): string {
  // Three "Add to basket" buttons on a page: say which one.
  const label = s.target?.label || s.target?.kind || "";
  const near = s.target?.near?.split(label).map((x) => x.trim()).filter(Boolean)[0] ?? "";
  const where = s.target ? `"${label}"${near ? ` (${near.length > 50 ? `${near.slice(0, 49)}…` : near})` : ""}` : "";
  const value = s.value === undefined ? "" : s.value.length > 60 ? `${s.value.slice(0, 59)}…` : s.value;
  if (s.unsupported) return `${s.do}: ${s.unsupported}`;
  switch (s.do) {
    case "open": return `open ${value}`;
    case "fill": return `fill ${where} with "${value}"`;
    case "select": return `choose "${value}" in ${where}`;
    case "upload": return `upload ${value} to ${where}`;
    case "click_text": return `click the text "${value}"`;
    case "press": return `press ${value || "Enter"}${where && ` in ${where}`}`;
    case "wait_for": return `wait for "${value}"`;
    default: return [s.do, where || value].filter(Boolean).join(" ");
  }
}

// Everything a recorded step can be.
export const FLOW_VERBS = ["open", "back", "click", "click_text", "click_at", "fill", "select", "check", "uncheck", "upload", "press", "scroll", "wait_for", "wait", "tab"];
const NEEDS_TARGET = new Set(["click", "fill", "select", "check", "uncheck", "upload"]);
const MAX_STEPS = 500;

// Checks a flow that arrives over HTTP (from the daemon or the step editor) and drops unknown fields.
export function parseFlow(input: unknown): Flow {
  const f = input as Partial<Flow> | null;
  if (!f || typeof f !== "object" || !Array.isArray(f.steps) || !f.steps.length) throw new Error("A flow needs at least one step");
  if (f.steps.length > MAX_STEPS) throw new Error(`Too many steps (max ${MAX_STEPS})`);
  const str = (v: unknown) => (typeof v === "string" ? v : undefined);
  const flag = (v: unknown) => (v === true ? true : undefined);
  const strs = (v: unknown) => (Array.isArray(v) && v.length ? v.filter((x): x is string => typeof x === "string") : undefined);
  const steps = f.steps.map((raw, i) => {
    const s = (raw ?? {}) as Partial<FlowStep>;
    if (!FLOW_VERBS.includes(String(s.do))) throw new Error(`Step ${i + 1}: unknown action "${String(s.do)}"`);
    const t = s.target && typeof s.target === "object" ? s.target : undefined;
    if (!t && NEEDS_TARGET.has(s.do!) && !s.unsupported) throw new Error(`Step ${i + 1}: "${s.do}" needs a target`);
    return {
      do: s.do,
      target: t && { kind: String(t.kind ?? ""), label: String(t.label ?? ""), section: str(t.section), group: str(t.group), near: str(t.near), icon: str(t.icon), nth: str(t.nth) },
      value: str(s.value), at: str(s.at), changed: flag(s.changed), adjusted: flag(s.adjusted), multi: flag(s.multi),
      gate: flag(s.gate), optional: flag(s.optional), unsupported: str(s.unsupported),
    };
  });
  const checks = (Array.isArray(f.checks) ? f.checks : []).map((c) => {
    if ((c?.type !== "text" && c?.type !== "url") || typeof c.value !== "string" || !c.value.trim()) throw new Error("A check needs a type (text or url) and a value");
    return { type: c.type, value: c.value };
  });
  const defaults = f.defaults && typeof f.defaults === "object" ? Object.fromEntries(Object.entries(f.defaults).filter(([, v]) => typeof v === "string")) : undefined;
  // The round trip drops the undefined fields.
  return JSON.parse(JSON.stringify({ version: 1, steps, checks, errors: strs(f.errors), dialogs: strs(f.dialogs), defaults })) as Flow;
}
