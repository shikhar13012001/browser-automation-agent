import { describeEvidence, hasEvidence, linesOf, quoted, readings, type Evidence, type Finding, type Proof } from "@intent-agent/protocol/finding";
import { buildFlow, describeStep, hasSecret, withStart, type Flow, type FlowStep, type RecordEntry } from "@intent-agent/protocol/flow";
import { playwrightTest } from "@intent-agent/protocol/playwright";
import type { OnEvent, Usage } from "./agent.js";
import { askModel } from "./model-api.js";
import { extractJson } from "./markers.js";
import { browserTool } from "./tool-client.js";

// Turns what a tester claims into something that can be trusted. For each report:
//   1. code repeats the recorded steps in a fresh browser context and checks the evidence, twice;
//   2. a reviewer that sees only the steps and the confirmed facts, never the tester's reasoning, says
//      whether a product team would call it a defect;
//   3. the model is asked whether the quoted evidence would be gone once the bug is fixed. If not, it may
//      offer a better quote, which code checks on a fresh page like the first one;
//   4. code drops every step the bug doesn't need, and the reviewer looks once more at what is left;
//   5. the result is written out as a Playwright test that fails until the bug is fixed.
// Whether it happened is a fact, so code decides it. Whether it is wrong is a judgement, so a model does.

type Probe = { seen: boolean; why: string; changed?: boolean; before: string; after: string; url: string; heading: string; ms: number };

const REPLAYS = 2;
// Shortening repeats the steps many times over; this keeps it to about a minute per bug.
const MAX_TRIES = 16;
const SHORTEN_MS = 60_000;

export type ProveOptions = {
  // Browser tools to use, one report at a time each.
  workers: string[];
  model: string;
  entries: RecordEntry[];
  // What the product is meant to do, if the user said.
  about?: string;
  // What the tester was asked to do or check. The reviewer has to know it too: a rule that is stated there and
  // nowhere on the page is still a rule.
  goal?: string;
  // Off: use the browser's own cookies (a site that needs its login).
  fresh?: boolean;
  // Called before every replay, e.g. to restore a test database.
  reset?: () => Promise<void>;
  shotFile?: (n: number) => string;
  review?: boolean;
  shorten?: boolean;
  // Off: take evidence as it is, without asking whether it would survive a fix.
  quotes?: boolean;
  onEvent?: OnEvent;
};

const REVIEWER = `You review bug reports for a web product. A program has just repeated the steps below on a fresh page and confirmed the facts, so take them as true. Decide whether a sensible product team would call this a defect.

It is a defect when the product contradicts what the user entered, contradicts itself (a total that does not add up, a count that is off, a filter showing what it should hide), loses data, ignores a click, does not do what the option chosen in the steps says (sorted by price, and the prices are in no order), says something untrue or misleading, or does not do what its owner's words below plainly say it must do.
It is not a defect when the product does what its own page says it does, rightly refuses bad input, or only words or orders things differently from what the tester expected; when the expectation is a guess about a rule that neither the page nor its owner states; or when the facts do not show what the tester says. Check arithmetic yourself.
When the report is that a warning, status or label is not shown, first ask whether these steps gave the product a reason to show it. It is not missing while the case it is for has not come up: with 40 in stock there is no low-stock warning to show, even if the owner lists one. It is missing when the case is there on the page, or when it belongs there always, such as a price or a total. This says nothing about wrong values, lost input or a wrong order.
Judge only the fault that the tester's expectation is about. If the page has a different fault, this report is still not a defect.

Reply with JSON only: {"verdict": "bug" | "not_a_bug" | "unsure", "why": "one sentence"}`;

const QUOTE = `A program has confirmed a bug in a web product. A test will be made from one piece of evidence: it fails while the evidence is true of the page, and passes once it is not. Decide whether that test would pass after the bug is fixed.

Work out what the page would show after the same steps if only this bug were fixed. Then check the evidence against that corrected page.
"gone": the evidence contains the wrong value, order or message itself, so it is not true of the corrected page.
"stays": the evidence is true of the corrected page too. That is so when it only quotes what the user typed or chose, the name of a button, field or heading, or a right value that stands next to the wrong one.
Several quoted lines mean: the page shows them in this order, with anything in between.

If it stays, give a better quote: either "shows", text copied exactly from the page after the last step that includes the wrong value and the label beside it, or "missing", the exact text a correct page would show there and this one doesn't. Give neither if the page holds nothing of the kind.

Reply with JSON only: {"corrected": "only the exact text the corrected page shows in that place", "evidence": "gone" | "stays", "shows": "...", "missing": "..."}`;

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s);

// "Missing" is true of anything a tester made up. Whether the words were ever on a page or typed in is
// something code knows, and the reviewer can weigh.
export function neverSeen(f: Finding, entries: RecordEntry[]): string[] {
  const text = entries.filter((e) => !f.at || e.at <= f.at).map((e) => (e.type === "page" ? e.page.text : (e.step.value ?? ""))).join("\n");
  return linesOf(f.evidence?.missing ?? "").filter((l) => !quoted(l, text));
}

// "ana+1@example.com (the email entered)": the address was typed, the note is the tester's. With it the text
// is missing from every page, also from a correct one.
export function withoutNote(f: Finding, entries: RecordEntry[]): Evidence {
  const missing = f.evidence!.missing;
  const bare = missing?.replace(/\s*\([^()\n]*\)\s*$/, "").trim();
  if (!bare || bare === missing || !neverSeen(f, entries).length) return f.evidence!;
  const cleaned = { ...f.evidence, missing: bare };
  return neverSeen({ ...f, evidence: cleaned }, entries).length ? f.evidence! : cleaned;
}

export async function review(model: string, f: Finding, steps: FlowStep[], p: Pick<Probe, "before" | "after">, { about = "", goal = "" } = {}, unseen: string[] = []): Promise<{ bug: boolean; why: string; usage: Usage }> {
  const question = [
    about && `The product, in its owner's words: ${about}`,
    goal && `What its owner asked the tester to do:\n${clip(goal, 6000)}`,
    `Steps:\n${steps.map((s, i) => `${i + 1}. ${describeStep(s)}`).join("\n")}`,
    `Confirmed after the last step: ${describeEvidence(f.evidence!)}.`,
    unseen.length && `No page in this run ever showed ${unseen.map((l) => `"${l}"`).join(" or ")}, and nobody typed it. If the page before the last step gives no reason to expect it, the tester made it up.`,
    `The tester says a correct product would do this instead: ${f.expected ?? "(not said)"}`,
    `The page before the last step:\n${clip(p.before, 2500) || "(none)"}`,
    `The page after it:\n${clip(p.after, 3500)}`,
  ].filter(Boolean).join("\n\n");
  const usage: Usage = { inputTokens: 0, outputTokens: 0, cost: 0 };
  for (let tries = 0; tries < 2; tries++) {
    const r = await askModel(model, REVIEWER, question);
    addUsage(usage, r.usage);
    const said = readVerdict(r.text);
    if (said) return { ...said, usage };
  }
  return { bug: false, why: "the reviewer gave no usable answer", usage };
}

// Reads the verdict even when the JSON around it is broken: a forgotten quotation mark once cost a real bug.
export function readVerdict(text: string): { bug: boolean; why: string } | undefined {
  const verdict = /"?verdict"?\s*:\s*"?(not_a_bug|bug|unsure)\b/i.exec(text)?.[1].toLowerCase();
  if (!verdict) return undefined;
  const why = (extractJson(text) as { why?: string } | undefined)?.why ?? /"?why"?\s*:\s*"?([\s\S]+?)"?\s*\}/i.exec(text)?.[1].trim() ?? "";
  return { bug: verdict === "bug", why };
}

export type QuoteCheck = { gone: boolean; corrected: string; better?: Evidence };

export function readQuoteCheck(text: string): QuoteCheck | undefined {
  const said = /"?evidence"?\s*:\s*"?(gone|stays)\b/i.exec(text)?.[1].toLowerCase();
  if (!said) return undefined;
  const j = (extractJson(text) ?? {}) as { corrected?: unknown; shows?: unknown; missing?: unknown };
  const words = (v: unknown) => (typeof v === "string" && /[\p{L}\p{N}]/u.test(v) && !/^(null|none|n\/a)$/i.test(v.trim()) ? v.trim() : undefined);
  const shows = words(j.shows);
  const missing = words(j.missing);
  return { gone: said === "gone", corrected: words(j.corrected) ?? "", ...(shows ? { better: { shows } } : missing ? { better: { missing } } : {}) };
}

// Code has the last word where it can: "+44 113 496" is not gone when the corrected page would say
// "+44 113 496 0505". Then the corrected text itself, missing today, is what tells the two apart.
export function overruled(said: QuoteCheck, e: Evidence, name = false): QuoteCheck {
  if (name) return { ...said, gone: false };
  if (!said.gone || !e.shows || !quoted(e.shows, said.corrected)) return said;
  return { ...said, gone: false, better: { missing: said.corrected } };
}

// "Delete line 1" is on the page because there is a line 1, whichever line went. A control that was used was
// there before the bug, so its name alone shows nothing.
export function onlyAName(e: Evidence, steps: FlowStep[]): boolean {
  const plain = (s = "") => s.replace(/[\s*:]+/g, " ").trim().toLowerCase();
  return !!e.shows && steps.some((s) => s.target && plain(s.target.label) === plain(e.shows));
}

// Evidence can be true and still prove nothing: "Delete line 1" is on the page whether or not the right line
// goes. Whether it would survive a fix takes knowing what the right page looks like, so a model says it.
// "Cancel hold" quoted as proof that Cancel hold does nothing: the name decides nothing, but the report
// means that the click did nothing, and that is something code can see.
export function deadClick(e: Evidence, steps: FlowStep[], p: Pick<Probe, "changed">): boolean {
  const last = steps.at(-1);
  return last?.do === "click" && !e.missing && !e.field && onlyAName(e, [last]) && p.changed === false;
}

async function quoteCheck(model: string, f: Finding, evidence: Evidence, steps: FlowStep[], p: Pick<Probe, "before" | "after">, about = ""): Promise<{ said?: QuoteCheck; usage: Usage; calls: number }> {
  // The one part code can see. It is a hint and no more: a sort that does nothing also leaves the page as it was.
  const already = !!evidence.shows && !evidence.missing && quoted(evidence.shows, p.before);
  const name = !evidence.missing && onlyAName(evidence, steps);
  const question = [
    about && `The product: ${about}`,
    `The bug: ${f.title}`,
    `Expected: ${f.expected ?? "(not said)"}\nActual: ${f.actual ?? "(not said)"}`,
    `Steps:\n${steps.map((s, i) => `${i + 1}. ${describeStep(s)}`).join("\n")}`,
    `The evidence: ${describeEvidence(evidence)}.${name ? " That is only the name of a control the tester used, so it stays. Give a better quote." : already ? " The page showed this before the last step as well." : ""}`,
    `The page before the last step:\n${clip(p.before, 2500) || "(none)"}`,
    `The page after it:\n${clip(p.after, 3500)}`,
  ].filter(Boolean).join("\n\n");
  const usage: Usage = { inputTokens: 0, outputTokens: 0, cost: 0 };
  for (let calls = 1; ; calls++) {
    // A model can think until its allowance is used up and send nothing. The same question would end the same
    // way, so the second one is put differently and gets more room.
    const r = await askModel(model, QUOTE, calls === 1 ? question : `${question}\n\nYour first answer was never finished. Don't work it out again in full: compare only the place the bug is about, and reply with the JSON.`, calls === 1 ? undefined : 24_576).catch((err) => {
      // Not every provider allows that much, and an answer that never came must not undo two good replays.
      if (calls === 1) throw err;
    });
    if (!r) return { usage, calls };
    addUsage(usage, r.usage);
    const said = readQuoteCheck(r.text);
    if (said || calls === 2) return { said: said && overruled(said, evidence, name), usage, calls };
  }
}

// Delta debugging: tries to leave out ever smaller runs of steps, keeping whatever still shows the bug.
// The first step (it opens the page) and the last (it triggers the bug) always stay.
export async function shorten(steps: FlowStep[], still: (s: FlowStep[]) => Promise<boolean>): Promise<FlowStep[]> {
  let kept = steps;
  for (let size = Math.ceil((kept.length - 2) / 2); size >= 1; size = size === 1 ? 0 : Math.ceil(size / 2)) {
    for (let at = kept.length - 1 - size; at >= 1; at -= size) {
      const without = [...kept.slice(0, at), ...kept.slice(at + size)];
      if (await still(without)) kept = without;
    }
  }
  return kept;
}

// A better quote in the page's own words, if it is one: on the page (or, for missing words, not on it), known
// from the run rather than invented, and not the old quote again.
export function usable(better: Evidence, was: Evidence, page: string, invented: (e: Evidence) => string[]): Evidence | undefined {
  if (better.shows) {
    const shows = readings(better.shows).find((r) => quoted(r, page));
    return shows && shows !== was.shows ? { shows } : undefined;
  }
  return better.missing && better.missing !== was.missing && !quoted(better.missing, page) && !invented(better).length ? { missing: better.missing } : undefined;
}

function addUsage(a: Usage, b: Usage): void {
  a.inputTokens += b.inputTokens;
  a.outputTokens += b.outputTokens;
  a.cost += b.cost;
}

export type Proved = { findings: Finding[]; usage: Usage; calls: number; replays: number };

export async function proveFindings(found: Finding[], o: ProveOptions): Promise<Proved> {
  const usage = { inputTokens: 0, outputTokens: 0, cost: 0 } as Usage;
  let calls = 0;
  let replays = 0;
  const out: Finding[] = [...found];
  // Reports whose quote was replaced by one that decides.
  const replaced = new Map<number, Evidence>();

  const prove = async (f: Finding, n: number, worker: string): Promise<Proof> => {
    const started = Date.now();
    const finish = (p: Omit<Proof, "ms">): Proof => ({ ...p, ms: Date.now() - started });
    const none = { seen: 0, tried: 0 };
    if (!hasEvidence(f.evidence)) return finish({ verdict: "opinion", why: "nothing in it can be checked by a program", replays: none });
    const recorded = buildFlow(o.entries.filter((e) => !f.at || e.at <= f.at));
    if (!recorded) return finish({ verdict: "unproven", why: "no steps were recorded", replays: none });
    const asFiled = f.evidence;
    let evidence = withoutNote(f, o.entries);
    f = { ...f, evidence };
    const unseen = neverSeen(f, o.entries);
    const whole: Flow = { ...withStart(recorded), checks: [] };
    const probe = async (steps: FlowStep[], extra: object = {}): Promise<Probe> => {
      replays++;
      await o.reset?.();
      const r = await browserTool(worker).call("probe", { flow: { ...whole, steps }, evidence, url: f.url, heading: f.heading, fresh: o.fresh ?? true, ...extra });
      return r.startsWith("{") ? (JSON.parse(r) as Probe) : { seen: false, why: r.replace(/^Error: /, ""), before: "", after: "", url: "", heading: "", ms: 0 };
    };

    // The whole run, or only what came after the page was last opened: earlier wandering can hold a step
    // that doesn't repeat, and usually has nothing to do with the bug.
    const lastOpen = whole.steps.map((s) => s.do).lastIndexOf("open");
    let steps = whole.steps;
    let first = await probe(steps);
    if (!first.seen && lastOpen > 0) {
      steps = whole.steps.slice(lastOpen);
      const again = await probe(steps);
      if (again.seen) first = again;
    }
    if (!first.seen) return finish({ verdict: "unproven", why: first.why, replays: { seen: 0, tried: 1 } });
    let seen = 1;
    for (let i = 1; i < REPLAYS; i++) if ((await probe(steps)).seen) seen++;
    if (seen < REPLAYS) return finish({ verdict: "unproven", why: `it was only seen ${seen} time${seen === 1 ? "" : "s"} in ${REPLAYS} tries`, replays: { seen, tried: REPLAYS } });

    let verdict: Proof["verdict"] = "proven";
    let why = "";
    if (o.review !== false) {
      const r = await review(o.model, f, steps, first, o, unseen);
      calls++;
      addUsage(usage, r.usage);
      why = r.why;
      if (!r.bug) verdict = "disputed";
    }

    if (verdict === "proven" && o.quotes !== false && deadClick(evidence, steps, first)) {
      const was = evidence;
      evidence = { noEffect: true };
      let held = true;
      for (let i = 0; held && i < REPLAYS; i++) held = (await probe(steps)).seen;
      if (!held) evidence = was;
    }

    // A click that does nothing needs no quote: once fixed, it does something.
    const quotes = evidence.shows || evidence.missing || evidence.field;
    if (verdict === "proven" && o.quotes !== false && quotes) {
      const ask = async (e: Evidence): Promise<QuoteCheck | undefined> => {
        const r = await quoteCheck(o.model, f, e, steps, first, o.about);
        calls += r.calls;
        addUsage(usage, r.usage);
        return r.said;
      };
      const said = await ask(evidence);
      if (!said?.gone) {
        const was = evidence;
        const better = said?.better && usable(said.better, was, first.after, (e) => neverSeen({ ...f, evidence: e }, o.entries));
        let held = false;
        if (better) {
          evidence = better;
          held = true;
          for (let i = 0; held && i < REPLAYS; i++) held = (await probe(steps)).seen;
          // The new quote has to pass the same question, or the fault has only moved.
          held &&= !!(await ask(better))?.gone;
        }
        if (!held) {
          evidence = was;
          verdict = "weak";
          why = said ? `a correct page would show the same evidence${said.corrected ? `; it should say: ${said.corrected}` : ""}` : "nobody could say whether the evidence would be gone after a fix";
        }
      }
    }

    const all = steps.length;
    if (verdict === "proven" && o.shorten !== false && all > 2) {
      const until = Date.now() + SHORTEN_MS;
      let tries = 0;
      let last: Probe | undefined;
      const short = await shorten(steps, async (s) => {
        if (tries++ >= MAX_TRIES || Date.now() > until) return false;
        const p = await probe(s, { findMs: 1500 });
        if (p.seen) last = p;
        return p.seen;
      });
      if (short.length < all && last) {
        // A step can matter without changing the page: "add to cart, and the cart still says 0" also
        // says 0 when nothing was added. If the short version no longer reads as a bug, keep the long one.
        // The bug is proven either way, so a model that can't be reached here costs only the shorter steps.
        const r = o.review === false ? undefined : await review(o.model, { ...f, evidence }, short, last, o, unseen).catch(() => null);
        if (r) {
          calls++;
          addUsage(usage, r.usage);
        }
        if (r === undefined || r?.bug) steps = short;
      }
    }
    const shot = o.shotFile?.(n);
    const picture = shot ? await probe(steps, { shot }) : undefined;
    if (evidence !== asFiled) replaced.set(n, evidence);
    return finish({ verdict, why, replays: { seen, tried: REPLAYS }, flow: { ...whole, steps }, steps: { found: all, kept: steps.length }, ...(picture?.seen ? { screenshot: shot } : {}) });
  };

  // The first worker is the tester's own. The others need the passwords it made up to repeat its steps.
  const withPasswords = o.entries.some((e) => e.type === "step" && hasSecret(e.step.value));
  if (withPasswords && o.workers.length > 1) {
    const typed = await browserTool(o.workers[0]).call("passwords", {});
    if (typed.startsWith("{")) await Promise.all(o.workers.slice(1).map((w) => browserTool(w).call("passwords", { set: JSON.parse(typed) as object })));
  }

  const queue = found.map((f, n) => ({ f, n }));
  await Promise.all(
    o.workers.map(async (worker) => {
      for (let next = queue.shift(); next; next = queue.shift()) {
        const { f, n } = next;
        const proof = await prove(f, n, worker).catch((err): Proof => ({ verdict: "unproven", why: err instanceof Error ? err.message : String(err), replays: { seen: 0, tried: 0 }, ms: 0 }));
        const done: Finding = { ...f, ...(replaced.has(n) ? { evidence: replaced.get(n), filedEvidence: f.evidence } : {}), steps: proof.flow?.steps.map(describeStep) ?? f.steps, proof };
        const test = proof.verdict === "proven" ? playwrightTest(done, !!process.env.INTENT_BROWSER_SESSION) : undefined;
        if (test) proof.test = test;
        out[n] = done;
        o.onEvent?.("verification", `${proof.verdict}: ${f.title}${proof.why ? ` (${clip(proof.why, 160)})` : ""}`);
      }
    }),
  );
  if (withPasswords) await Promise.all(o.workers.map((w) => browserTool(w).call("passwords", { set: {} })));
  return { findings: out, usage, calls, replays };
}
