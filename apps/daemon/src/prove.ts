import { describeEvidence, hasEvidence, linesOf, quoted, type Finding, type Proof } from "@intent-agent/protocol/finding";
import { buildFlow, describeStep, withStart, type Flow, type FlowStep, type RecordEntry } from "@intent-agent/protocol/flow";
import { playwrightTest } from "@intent-agent/protocol/playwright";
import type { OnEvent, Usage } from "./agent.js";
import { askModel } from "./direct.js";
import { extractJson } from "./markers.js";
import { browserTool } from "./tool-client.js";

// Turns what a tester claims into something that can be trusted. For each report:
//   1. code repeats the recorded steps in a fresh browser context and checks the evidence, twice;
//   2. a reviewer that sees only the steps and the confirmed facts, never the tester's reasoning, says
//      whether a product team would call it a defect;
//   3. code drops every step the bug doesn't need, and the reviewer looks once more at what is left;
//   4. the result is written out as a Playwright test that fails until the bug is fixed.
// Whether it happened is a fact, so code decides it. Whether it is wrong is a judgement, so a model does.

type Probe = { seen: boolean; why: string; before: string; after: string; url: string; heading: string; ms: number };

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
  // Off: use the browser's own cookies (a site that needs its login).
  fresh?: boolean;
  // Called before every replay, e.g. to restore a test database.
  reset?: () => Promise<void>;
  shotFile?: (n: number) => string;
  review?: boolean;
  shorten?: boolean;
  onEvent?: OnEvent;
};

const REVIEWER = `You review bug reports for a web product. A program has just repeated the steps below on a fresh page and confirmed the facts, so take them as true. Decide whether a sensible product team would call this a defect.

It is a defect when the product contradicts what the user entered, contradicts itself (a total that does not add up, a count that is off, a filter showing what it should hide), loses data, ignores a click, or says something untrue or misleading.
It is not a defect when the product does what its own page says it does, rightly refuses bad input, or only words or orders things differently from what the tester expected; when the expectation is a guess about a rule the page never states; or when the facts do not show what the tester says. Check arithmetic yourself.

Reply with JSON only: {"verdict": "bug" | "not_a_bug" | "unsure", "why": "one sentence"}`;

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s);

// "Missing" is true of anything a tester made up. Whether the words were ever on a page or typed in is
// something code knows, and the reviewer can weigh.
export function neverSeen(f: Finding, entries: RecordEntry[]): string[] {
  const text = entries.filter((e) => !f.at || e.at <= f.at).map((e) => (e.type === "page" ? e.page.text : (e.step.value ?? ""))).join("\n");
  return linesOf(f.evidence?.missing ?? "").filter((l) => !quoted(l, text));
}

export async function review(model: string, f: Finding, steps: FlowStep[], p: Pick<Probe, "before" | "after">, about = "", unseen: string[] = []): Promise<{ bug: boolean; why: string; usage: Usage }> {
  const question = [
    about && `The product: ${about}`,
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

  const prove = async (f: Finding, n: number, worker: string): Promise<Proof> => {
    const started = Date.now();
    const finish = (p: Omit<Proof, "ms">): Proof => ({ ...p, ms: Date.now() - started });
    const none = { seen: 0, tried: 0 };
    if (!hasEvidence(f.evidence)) return finish({ verdict: "opinion", why: "nothing in it can be checked by a program", replays: none });
    const recorded = buildFlow(o.entries.filter((e) => !f.at || e.at <= f.at));
    if (!recorded) return finish({ verdict: "unproven", why: "no steps were recorded", replays: none });
    const unseen = neverSeen(f, o.entries);
    const whole: Flow = { ...withStart(recorded), checks: [] };
    const probe = async (steps: FlowStep[], extra: object = {}): Promise<Probe> => {
      replays++;
      await o.reset?.();
      const r = await browserTool(worker).call("probe", { flow: { ...whole, steps }, evidence: f.evidence, url: f.url, heading: f.heading, fresh: o.fresh ?? true, ...extra });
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
      const r = await review(o.model, f, steps, first, o.about, unseen);
      calls++;
      addUsage(usage, r.usage);
      why = r.why;
      if (!r.bug) verdict = "disputed";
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
        const r = o.review === false ? undefined : await review(o.model, f, short, last, o.about, unseen).catch(() => null);
        if (r) {
          calls++;
          addUsage(usage, r.usage);
        }
        if (r === undefined || r?.bug) steps = short;
      }
    }
    const shot = o.shotFile?.(n);
    const picture = shot ? await probe(steps, { shot }) : undefined;
    return finish({ verdict, why, replays: { seen, tried: REPLAYS }, flow: { ...whole, steps }, steps: { found: all, kept: steps.length }, ...(picture?.seen ? { screenshot: shot } : {}) });
  };

  const queue = found.map((f, n) => ({ f, n }));
  await Promise.all(
    o.workers.map(async (worker) => {
      for (let next = queue.shift(); next; next = queue.shift()) {
        const { f, n } = next;
        const proof = await prove(f, n, worker).catch((err): Proof => ({ verdict: "unproven", why: err instanceof Error ? err.message : String(err), replays: { seen: 0, tried: 0 }, ms: 0 }));
        const done: Finding = { ...f, steps: proof.flow?.steps.map(describeStep) ?? f.steps, proof };
        const test = proof.verdict === "proven" ? playwrightTest(done) : undefined;
        if (test) proof.test = test;
        out[n] = done;
        o.onEvent?.("verification", `${proof.verdict}: ${f.title}${proof.why ? ` (${clip(proof.why, 160)})` : ""}`);
      }
    }),
  );
  return { findings: out, usage, calls, replays };
}
