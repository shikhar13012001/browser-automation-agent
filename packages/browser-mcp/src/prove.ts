import { contradiction, quoted, quoteRegex, readings, type Evidence, type Finding, type Seen } from "@intent-agent/protocol/finding";
import { samePage, normText, withStart, type Flow } from "@intent-agent/protocol/flow";
import { appendFileSync, mkdirSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { setLeaveField } from "./fields.js";
import { getPage, inFreshContext, pageFacts, readState, screenshotBase64, snapshot } from "./browser.js";
import { workerFile } from "./paths.js";
import { keepPasswords, latest } from "./recorder.js";
import { replayFlow } from "./replay.js";

// Bug reports with evidence: taking one down, and checking one again on a fresh page. No model here.

const CLICKS = new Set(["click", "click_text", "click_at", "press"]);
let filed = new Set<string>();
let count = 0;
let on = false;

export function setTesting(testing: boolean): void {
  on = testing;
  setLeaveField(testing);
  keepPasswords(testing);
  filed = new Set();
  count = 0;
}

// What the page says, both as text and as the agent sees it (labels and values of controls).
async function look(changed: boolean): Promise<Seen> {
  await readState({ all: true });
  const items = [...snapshot().items.values()];
  const facts = await pageFacts();
  const controls = items.flatMap((i) => [i.label, i.value ?? ""]).filter(Boolean);
  return { url: facts.url, heading: facts.heading, text: [facts.text, ...controls].join("\n"), fields: items.filter((i) => i.value !== undefined).map((i) => ({ label: i.label, value: i.value! })), changed };
}

// The lines that share the most words with a quote that isn't there, so the next try can be exact.
function closest(quote: string, page: string): string {
  const words = new Set(normText(quote).split(/[\s|·•]+/));
  const lines = [...new Set(page.split("\n").map((l) => l.trim()).filter(Boolean))];
  const score = (l: string) => normText(l).split(/[\s|·•]+/).filter((w) => words.has(w)).length;
  return lines.map((l) => [score(l), l] as const).sort((a, b) => b[0] - a[0]).slice(0, 4).filter(([n]) => n > 0).map(([, l]) => `  ${l.slice(0, 160)}`).join("\n") || "  (nothing like it)";
}

const OPINION = new Set(["ux", "accessibility", "content", "performance"]);

export async function fileReport(input: Finding & Evidence): Promise<string> {
  if (!on) return "Error: bug reports are only taken while testing a product.";
  const { shows, missing, field, holds, noEffect, ...rest } = input;
  let evidence: Evidence = JSON.parse(JSON.stringify({ shows: shows?.trim() || undefined, missing: missing?.trim() || undefined, field: field?.trim() || undefined, holds, noEffect: noEffect || undefined }));
  const checkable = Object.keys(evidence).length > 0;
  if (!checkable && !OPINION.has(rest.category ?? "")) {
    return "Not filed: a bug needs evidence that can be checked on this page. Give shows (exact text that should not be there), missing (exact text that should be there), field and holds (a wrong value), or no_effect (the last click did nothing).";
  }
  // A description is missing from every page, so it would always count as confirmed.
  if (evidence.missing && /["“][^"”]+["”]/.test(evidence.missing)) return `Not filed: missing describes the words instead of giving them. Give only the text a correct page would show, for example ${/["“][^"”]+["”]/.exec(evidence.missing)![0]}.`;
  const step = latest().step;
  const seen = await look(!step || !CLICKS.has(step.do) || !!step.changed);
  // A message that has faded since the action still counts: it was there when the action finished.
  const after = latest().page?.text;
  if (evidence.shows) {
    const ways = readings(evidence.shows);
    evidence.shows = ways.find((r) => quoted(r, seen.text) || (!!after && quoted(r, after))) ?? ways[1] ?? ways[0];
  }
  let wrong = checkable ? contradiction(evidence, seen) : "";
  if (wrong && evidence.shows && after) wrong = contradiction(evidence, { ...seen, text: after });
  // The quote carries the report. Something extra that doesn't hold ("field: Booking fee", which is no field)
  // is left out instead of sinking it.
  if (wrong && evidence.shows) {
    const quote = { shows: evidence.shows };
    if (!contradiction(quote, seen)) {
      wrong = "";
      evidence = quote;
    }
  }
  // For a matter of taste the quote is a bonus: without it, it is still a remark.
  if (wrong && rest.category !== "content" && OPINION.has(rest.category ?? "")) return file(rest, seen);
  if (wrong) return `Not filed: ${wrong}.${evidence.shows ? ` The closest it says is:\n${closest(evidence.shows, seen.text)}\n` : " "}Quote what the page in front of you shows, or drop the report if you were mistaken.`;
  return file({ ...rest, ...(checkable ? { evidence } : {}) }, seen);
}

function file(f: Finding, seen: Seen): string {
  // Near the end some models file their whole list once more.
  const keys = [normText(f.title ?? ""), ...(f.evidence ? [JSON.stringify([f.evidence, seen.url.split(/[?#]/)[0]])] : [])];
  if (keys.some((k) => filed.has(k))) return "Already filed. No need to mention it again.";
  keys.forEach((k) => filed.add(k));
  const finding: Finding = { ...f, url: seen.url, heading: seen.heading, at: Date.now() };
  const to = workerFile("findings.jsonl");
  mkdirSync(dirname(to), { recursive: true });
  appendFileSync(to, JSON.stringify(finding) + "\n", { mode: 0o600 });
  return `Filed as #${++count}. It will be checked by repeating your steps on a fresh page. Carry on testing.`;
}

export type Probe = {
  // The steps ran and the page backs the report up.
  seen: boolean;
  why: string;
  // Whether the last step changed the page at all.
  changed?: boolean;
  before: string;
  after: string;
  url: string;
  heading: string;
  ms: number;
};

export type ProbeOptions = { flow: Flow; evidence: Evidence; url?: string; heading?: string; fresh?: boolean; findMs?: number; shot?: string };

// Repeats the steps, then asks the page the same question the report answered. It must also end on the
// page the report was filed on: text is missing from every other page too.
export async function probe(o: ProbeOptions): Promise<Probe> {
  const started = Date.now();
  setLeaveField(true);
  const run = async (): Promise<Probe> => {
    const flow: Flow = { ...withStart(o.flow), checks: [] };
    const n = flow.steps.length;
    const done = (seen: boolean, why: string, before = "", s?: Seen): Probe => ({ seen, why, before: before.slice(0, 6000), after: (s?.text ?? "").slice(0, 6000), url: s?.url ?? "", heading: s?.heading ?? "", changed: s?.changed, ms: Date.now() - started });
    if (n > 1) {
      const r = await replayFlow({ ...flow, steps: flow.steps.slice(0, -1) }, {}, { findMs: o.findMs, judge: false });
      if (r.status !== "passed") return done(false, `the steps could not be repeated: ${r.reason}`);
    }
    const before = n > 1 ? await pageFacts() : undefined;
    const last = await replayFlow(flow, {}, { from: n - 1, findMs: o.findMs, judge: false });
    if (last.status !== "passed") return done(false, `the last step could not be repeated: ${last.reason}`, before?.text);
    let s: Seen;
    let why = "";
    // Text may take a moment to appear; text that is missing must still be missing after that moment.
    const until = Date.now() + (o.evidence.shows || o.evidence.field ? 2500 : 0);
    if (o.evidence.missing || o.evidence.noEffect) await new Promise((r) => setTimeout(r, 1200));
    for (;;) {
      s = await look(!before || (await pageFacts()).signature !== before.signature);
      why = contradiction(o.evidence, s);
      if (!why || Date.now() >= until) break;
      await new Promise((r) => setTimeout(r, 250));
    }
    if (!why && o.url && !samePage(o.url, s.url)) why = `it ended on ${s.url}, not on ${o.url}`;
    if (!why && o.heading && normText(o.heading).replace(/\d+/g, "") !== normText(s.heading).replace(/\d+/g, "")) why = `it ended on the page "${s.heading}", not on "${o.heading}"`;
    if (!why && o.shot) await photograph(o.evidence, o.shot);
    return done(!why, why, before?.text, s);
  };
  try {
    return await (o.fresh === false ? run() : inFreshContext(run));
  } finally {
    setLeaveField(on);
  }
}

// A picture of the page with the quoted text outlined.
async function photograph(e: Evidence, file: string): Promise<void> {
  const page = await getPage();
  await page
    .evaluate(
      (source, field) => {
        const re = source ? new RegExp(source, "iu") : undefined;
        let best: HTMLElement | undefined;
        for (const el of document.querySelectorAll<HTMLElement>("body *")) {
          const hit = re ? re.test(el.innerText ?? "") : field && (el as HTMLInputElement).labels?.[0]?.innerText.trim().startsWith(field);
          if (hit && el.getClientRects().length && (!best || best.contains(el))) best = el;
        }
        if (!best) return;
        best.scrollIntoView({ block: "center" });
        best.style.outline = "3px solid #d92d20";
        best.style.outlineOffset = "4px";
        best.style.borderRadius = "2px";
      },
      e.shows ? quoteRegex(e.shows).source : "",
      e.field ?? "",
    )
    .catch(() => {});
  const { data } = await screenshotBase64();
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, Buffer.from(data, "base64"));
}
