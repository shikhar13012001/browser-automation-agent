import {
  describeStep, fillVars, flowSecrets, flowVars, hasSecret, matches, normText, samePage, secretEnvName,
  type FailureKind, type Flow, type FlowCheck, type FlowStep, type Locator, type ReplayResult, type Vars,
} from "@intent-agent/protocol/flow";
import { typedPassword } from "./recorder.js";
import { DEPENDENT, runOne, STALE, type Action, type Verb } from "./actions.js";
import { RetryableError, StopBatch } from "./click.js";
import {
  flushScreenshot, getPage, openUrl, pageFacts, readState, saveScreenshot, setDialogPolicy, settle, snapshot, takeNotes, takeRefusedDialogs,
  type ItemKey, type PageFacts,
} from "./browser.js";

// Replays a saved flow with no model. Two rules shape it: an element is found the same way every
// time or not at all (never a near match), and anything the recording didn't do -- a new error, a
// dead button, a rewritten value, an unknown dialog -- stops the run with the reason.

// How long to wait for an element to appear, and for the final checks to come true.
const DEFAULT_FIND_MS = Number(process.env.INTENT_FLOW_FIND_MS ?? 8000);
let findMs = DEFAULT_FIND_MS;
let judge = true;
// A cookie banner shows up with the page or shortly after, or not at all.
const OPTIONAL_MS = 1200;
const EFFECT_MS = 5000;

class Failure extends Error {
  constructor(
    readonly kind: FailureKind,
    message: string,
    readonly failedChecks?: ReplayResult["failedChecks"],
  ) {
    super(message);
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// The question a radio button belongs to must match: with one "Yes" left on the page, it may answer
// something else. A name attribute (no spaces) is often generated, so it only breaks ties.
const isQuestion = (group: string | undefined) => /\s/.test(group ?? "");

export function findTarget(items: Iterable<[number, ItemKey]>, t: Locator): { id: number; item: ItemKey } | { count: number } {
  const same = (a: string | undefined, b: string | undefined) => normText(a) === normText(b);
  let found = [...items].filter(([, i]) => i.kind === t.kind && same(i.label, t.label));
  // The recording had several of these; without its row there is no telling which one this is.
  if (t.near) {
    const exact = found.filter(([, i]) => same(i.near, t.near));
    // The same row with another price, date or count in it is still that row, if it is the only one.
    const words = (s: string | undefined) => normText(s).replace(/[\d.,:/-]*\d[\d.,:/-]*/g, "#");
    found = exact.length ? exact : found.filter(([, i]) => words(i.near) === words(t.near));
  }
  if (isQuestion(t.group)) found = found.filter(([, i]) => same(i.group, t.group));
  for (const part of ["group", "section"] as const) {
    if (found.length < 2 || !t[part]) continue;
    const narrowed = found.filter(([, i]) => same(i[part], t[part]));
    if (narrowed.length) found = narrowed;
  }
  // Nameless ones count by icon and place, and only while there are as many of them as there were.
  if (!normText(t.label)) {
    if (t.icon) found = found.filter(([, i]) => i.icon === t.icon);
    if (t.nth) found = found.filter(([, i]) => i.nth === t.nth);
  }
  return found.length === 1 ? { id: found[0][0], item: found[0][1] } : { count: found.length };
}

function name(t: Locator): string {
  const of = t.near ? ` in the row "${t.near.slice(0, 60)}"` : isQuestion(t.group) ? ` for "${t.group}"` : "";
  return `${t.kind} ${t.label || !t.icon ? `"${t.label}"` : `with the ${t.icon} icon`}${of}`;
}

async function locate(t: Locator, step: FlowStep, maxMs: number): Promise<number | undefined> {
  const end = Date.now() + maxMs;
  let last: ReturnType<typeof findTarget>;
  for (let look = 0; ; look++) {
    // Buttons in the page's header and footer are only listed when asked for.
    await readState({ all: look > 0 });
    last = findTarget(snapshot().items, t);
    // A field that is still disabled is usually waiting for the one before it.
    if ("id" in last && !last.item.disabled) return last.id;
    if (Date.now() >= end) break;
    await sleep(200);
  }
  if ("id" in last) throw new Failure("product", `the ${name(t)} is disabled`);
  if (last.count > 1) throw new Failure("target", `${last.count} elements match the ${name(t)}`);
  if (step.optional) return undefined;
  const url = (await getPage()).url();
  if (!samePage(step.at, url)) throw new Failure("offtrack", `the ${name(t)} is not here: the flow should be on ${step.at} but the browser is on ${url}`);
  throw new Failure("target", `the ${name(t)} is not on the page`);
}

// judge false: only carry out the steps. Whether an error message or a dead button is the bug being looked
// for is then up to the caller.
export type ReplayOptions = { judge?: boolean; from?: number; findMs?: number; pauseAtGate?: boolean; onStep?: (n: number, message: string) => void };

export async function replayFlow(flow: Flow, vars: Vars, opts: ReplayOptions = {}): Promise<ReplayResult> {
  const started = Date.now();
  findMs = opts.findMs ?? DEFAULT_FIND_MS;
  judge = opts.judge ?? true;
  let done = opts.from ?? 0;
  const secret = (n: string) => typedPassword(n) ?? process.env[secretEnvName(n)];
  // Secrets go into the page and nowhere else: not into events, reasons or the dashboard.
  const secrets = flowSecrets(flow).map(secret).filter((v): v is string => !!v);
  const hide = (s: string) => secrets.reduce((t, v) => t.replaceAll(v, "•••"), s);
  const fill = (s: string) => fillVars(s, vars, secret);

  const finish = async (r: Pick<ReplayResult, "status"> & Partial<ReplayResult>): Promise<ReplayResult> => {
    const page = await getPage();
    await saveScreenshot(page);
    await flushScreenshot();
    return { done, url: page.url(), ms: Date.now() - started, ...r, ...(r.reason ? { reason: hide(r.reason) } : {}) };
  };

  const missing = [...flowVars(flow).filter((n) => !Object.hasOwn(vars, n)).map((n) => `a value for {{${n}}}`), ...flowSecrets(flow).filter((n) => !secret(n)).map((n) => `${secretEnvName(n)} in the daemon's environment`)];
  if (missing.length) return finish({ status: "failed", kind: "input", reason: `this flow needs ${missing.join(" and ")}` });

  const knownErrors = (flow.errors ?? []).map(fill);
  const knownDialogs = (flow.dialogs ?? []).map(fill);
  setDialogPolicy((message) => knownDialogs.some((d) => matches(d, message, true)));

  // Without a marked step, the last click is taken to be the one that commits.
  const lastClick = flow.steps.map((s) => ["click", "press", "click_text"].includes(s.do)).lastIndexOf(true);
  const gateAt = (i: number) => (flow.steps.some((s) => s.gate) ? !!flow.steps[i].gate : i === lastClick);

  try {
    for (; done < flow.steps.length; done++) {
      const step = flow.steps[done];
      if (opts.pauseAtGate && gateAt(done)) {
        // Prove the button is there and ready before asking someone to approve pressing it.
        if (step.target) await locate(fillTarget(step.target, fill), step, findMs);
        return await finish({ status: "paused", reason: describeStep(filled(step, vars)) });
      }
      const skipped = !(await runStep(step, fill, knownErrors));
      opts.onStep?.(done + 1, `${skipped ? "skipped (not shown): " : ""}${hide(describeStep(filled(step, vars)))}`);
    }
    await verify(flow.checks, fill);
    return await finish({ status: "passed" });
  } catch (err) {
    if (err instanceof Failure) return finish({ status: "failed", kind: err.kind, reason: err.message, ...(err.failedChecks ? { failedChecks: err.failedChecks.map((f) => ({ ...f, reason: hide(f.reason) })) } : {}) });
    // Not a judgement about the page (Chrome went away, a navigation timed out).
    return finish({ status: "failed", kind: "product", reason: err instanceof Error ? err.message : String(err) });
  } finally {
    setDialogPolicy();
    takeNotes();
  }
}

function fillTarget(t: Locator, fill: (s: string) => string): Locator {
  const f = (s: string | undefined) => (s === undefined ? undefined : fill(s));
  return { kind: t.kind, label: fill(t.label), section: f(t.section), group: f(t.group), near: f(t.near), icon: t.icon, nth: t.nth };
}

// For messages: variables are shown as their values, secrets stay as their names.
function filled(step: FlowStep, vars: Vars): FlowStep {
  const show = (s: string) => (hasSecret(s) ? s : fillVars(s, vars));
  return { ...step, ...(step.value === undefined ? {} : { value: show(step.value) }), ...(step.target ? { target: fillTarget(step.target, show) } : {}) };
}

// Returns false when an optional step was skipped.
async function runStep(step: FlowStep, fill: (s: string) => string, knownErrors: string[]): Promise<boolean> {
  if (step.unsupported) throw new Failure("target", `this step can't be replayed: ${step.unsupported}`);
  const value = step.value === undefined ? undefined : fill(step.value);
  if (step.do === "open") {
    await openUrl(value!);
    return true;
  }
  const target = step.target && fillTarget(step.target, fill);
  const clicky = DEPENDENT({ do: step.do as Verb }) || step.do === "click_text";
  let before: PageFacts | undefined;

  const attempt = async (): Promise<string | undefined> => {
    const id = target ? await locate(target, step, step.optional ? OPTIONAL_MS : findMs) : undefined;
    if (target && id === undefined) return undefined;
    if (clicky || step.do === "select") before = await pageFacts();
    const action: Action = { do: step.do as Verb, id, value };
    return runOne(await getPage(), action, true);
  };

  let result: string | undefined;
  try {
    result = await attempt().catch(async (err) => {
      // Raised before anything reached the page, so trying once more is safe.
      if (!(err instanceof RetryableError) && !(err instanceof Error && STALE.test(err.message))) throw err;
      await settle(await getPage());
      return attempt();
    });
  } catch (err) {
    if (err instanceof Failure) throw err;
    if (err instanceof StopBatch && step.do === "back") return true;
    const msg = err instanceof Error ? err.message : String(err);
    if (step.optional) return false;
    const unreachable = err instanceof RetryableError || STALE.test(msg) || /not something you can|no visible element with the text|not a file input/.test(msg);
    // The ids in messages mean nothing outside this run.
    throw new Failure(unreachable ? "target" : "product", `${target ? `the ${name(target)}: ` : ""}${msg.replace(/^\[\d+\]:? ?/, "").replace(/\[\d+\]/g, "it")}`);
  }
  if (result === undefined) return false;

  if (result.startsWith("filled ") && /field now shows/.test(result) && !step.adjusted) {
    const got = result.match(/field now shows ("(?:[^"\\]|\\.)*")/)?.[1] ?? "something else";
    throw new Failure("product", `typed ${JSON.stringify(value)} into the ${name(target!)}, but it now holds ${got}`);
  }
  if (/^(filled|typed).*no suggestion matched/.test(result) && !step.adjusted) {
    throw new Failure("product", `no suggestion in the ${name(target!)} matches ${JSON.stringify(value)}`);
  }
  if (step.do === "click_text" && /elements matched/.test(result) && !step.multi) {
    throw new Failure("product", `several elements now say ${JSON.stringify(value)}`);
  }
  if (result.startsWith("tried to")) throw new Failure("product", `the ${name(target!)} does not stay ${step.do === "check" ? "checked" : "unchecked"}`);

  if (before) {
    await settle(await getPage());
    let after = await pageFacts();
    for (let waited = 0; clicky && step.changed && after.signature === before.signature && waited < EFFECT_MS; waited += 250) {
      await sleep(250);
      after = await pageFacts();
    }
    const refused = takeRefusedDialogs();
    if (refused.length) throw new Failure("product", `the browser asked ${JSON.stringify(refused[0])}, which it did not do when recorded (answered no)`);
    if (judge && clicky && step.changed && after.signature === before.signature) {
      throw new Failure("product", `${step.do === "press" ? `pressing ${value || "Enter"}` : `clicking ${target ? `the ${name(target)}` : JSON.stringify(value)}`} did nothing; it changed the page when recorded`);
    }
    const fresh = !judge ? [] : after.errors.filter((e) => !before!.errors.includes(e) && !knownErrors.some((k) => matches(k, e, true)));
    if (fresh.length) throw new Failure("product", `the page showed an error: ${fresh.map((e) => JSON.stringify(e)).join(", ")}`);
  }
  return true;
}

async function verify(checks: FlowCheck[], fill: (s: string) => string): Promise<void> {
  let open = checks.map((check) => ({ check, type: check.type, value: fill(check.value) }));
  let url = "";
  for (let waited = 0; open.length; waited += 300) {
    const facts = await pageFacts();
    url = facts.url;
    const path = URL.canParse(url) ? new URL(url).pathname : url;
    open = open.filter((c) => !(c.type === "url" ? matches(c.value, decodeURI(path), true) : matches(c.value, facts.text)));
    if (waited >= findMs) break;
    if (open.length) await sleep(300);
  }
  if (open.length) {
    const failed = open.map((c) => ({ check: c.check, reason: c.type === "url" ? `the address should match ${c.value} (it is ${url})` : `the page should say "${c.value}"` }));
    throw new Failure("product", `at the end, ${failed.map((f) => f.reason).join(" and ")}`, failed);
  }
}
