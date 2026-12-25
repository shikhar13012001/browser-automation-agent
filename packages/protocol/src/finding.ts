// A bug report that can be checked. The agent files it with evidence a program can test on the page
// (text shown, text missing, a field's value, a click that did nothing), so plain code can repeat the
// steps on a fresh page and see whether the same thing happens. Pure, no imports: the browser tool, the
// daemon, the dashboard and the benchmark share it.
import type { Flow } from "./flow.js";

export type Evidence = {
  // The page shows this, and should not. Several lines: it shows them in this order.
  shows?: string;
  // The page should show this, and does not.
  missing?: string;
  // This field holds this value, and should not.
  field?: string;
  holds?: string;
  // The last click or key press changed nothing.
  noEffect?: boolean;
};

export type Seen = { url: string; heading: string; text: string; fields: { label: string; value: string }[]; changed: boolean };

// proven: it happened again on a fresh page, and a reviewer that never saw the tester's reasoning agrees it is a defect.
// disputed: it happened again, but the reviewer thinks the product is right.
// weak: it happened again and may well be a bug, but the evidence would look the same on a correct page.
// unproven: repeating the steps did not show it.
// opinion: nothing in it can be checked by a program.
export type Verdict = "proven" | "disputed" | "weak" | "unproven" | "opinion";

export type Proof = {
  verdict: Verdict;
  why: string;
  // Times it was seen again, and tried, on a fresh page.
  replays: { seen: number; tried: number };
  flow?: Flow;
  // Steps before and after shortening.
  steps?: { found: number; kept: number };
  // Playwright test: fails while the bug is there.
  test?: string;
  screenshot?: string;
  ms: number;
};

export type Finding = {
  // Findings with an id only merge with the same id; without one, similar wording merges.
  id?: string;
  severity?: string;
  category?: string;
  title?: string;
  url?: string;
  heading?: string;
  steps?: string[];
  expected?: string;
  actual?: string;
  evidence?: Evidence;
  // What the tester quoted, when that would not have shown the bug and was replaced.
  filedEvidence?: Evidence;
  // When it was filed, which says which recorded steps led to it.
  at?: number;
  proof?: Proof;
};

export function hasEvidence(e: Evidence | undefined): e is Evidence {
  return !!e && !!(e.shows || e.missing || (e.field && e.holds !== undefined) || e.noEffect);
}

const GAP = String.raw`[\s|·•]*`;

// Whole words and whole numbers only: "Venkataraghavan-Subr" is not shown by a page that says
// "Venkataraghavan-Subramaniam", nor "€45" by "€45.50". Spacing is ignored, because a row's cells are
// joined differently in the agent's view and in the page's own text.
export function quoteRegex(quote: string): RegExp {
  return new RegExp(linesOf(quote).map(lineSource).join(String.raw`[\s\S]*`), "iu");
}

function lineSource(q: string): string {
  const body = q.split(/[\s|·•]+/).filter(Boolean).map((w) => w.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")).join(GAP);
  const before = /^[\p{L}\p{N}]/u.test(q) ? String.raw`(?<![\p{L}\p{N}])` : "";
  const after = /\p{N}$/u.test(q) ? String.raw`(?![\p{L}\p{N}]|[.,]\p{N})` : /\p{L}$/u.test(q) ? String.raw`(?![\p{L}\p{N}])` : "";
  return before + body + after;
}

export const linesOf = (quote: string): string[] => quote.split("\n").map((l) => l.trim()).filter(Boolean);

export function quoted(quote: string, text: string): boolean {
  return linesOf(quote).length > 0 && quoteRegex(quote).test(text);
}

// Testers copy from their own view of the page, where a basket row reads
// `- Winter Choir / [76] textbox:number "Tickets" = "1" / - £9.00`. This keeps the page's words, one piece to
// a line, because controls stand between them on the real page.
export function pieces(quote: string): string {
  return quote
    .split(/\n|\s(?:[/|·•;]|\.{3}|…)\s/)
    .map((l) => l.trim().replace(/^(#+|-)\s+/, "").replace(/^\[\d+\]\s*[\w:-]+\s+"([^"]*)".*$/, "$1").trim())
    .filter((l) => /[\p{L}\p{N}]/u.test(l))
    .join("\n");
}

// Ways to read a quote, strictest first. Testers wrap the page's words in their own:
// `Booking fee (5%) · £9.12 — 8% of £114`, or `rows include "Night Trains · Bath" and "Salt Road · Leeds"`.
// Whichever reading is used, all of it has to be on the page.
export function readings(quote: string): string[] {
  const inQuotes = [...quote.matchAll(/["“]([^"“”]+)["”]/g)].map((m) => m[1].trim()).filter((q) => /\s/.test(q) || /\d/.test(q));
  const beforeRemark = quote.split(/\s[—–]\s/)[0];
  return [quote, pieces(quote), pieces(inQuotes.join("\n")), pieces(beforeRemark)].filter(Boolean);
}

const plain = (s: string) => s.replace(/\s+/g, " ").replace(/\s*\*+\s*$/, "").trim().toLowerCase();

// Why the page does not back the report up, or "" when it does.
export function contradiction(e: Evidence, seen: Seen): string {
  if (e.shows && !quoted(e.shows, seen.text)) {
    const gone = linesOf(e.shows).find((l) => !quoted(l, seen.text));
    return gone ? `the page does not say "${gone}"` : "the page says all of that, but not in this order";
  }
  if (e.missing && quoted(e.missing, seen.text)) return `the page does say "${e.missing}"`;
  if (e.field && e.holds !== undefined) {
    const f = seen.fields.filter((x) => plain(x.label) === plain(e.field!));
    if (!f.length) return `there is no field "${e.field}"`;
    if (!f.some((x) => plain(x.value) === plain(e.holds!))) return `"${e.field}" holds "${f[0].value}", not "${e.holds}"`;
  }
  if (e.noEffect && seen.changed) return "the last click did change the page";
  return "";
}

export function describeEvidence(e: Evidence): string {
  return [
    e.shows && `the page shows ${linesOf(e.shows).map((l) => `"${l}"`).join(", then ")}`,
    e.missing && `the page does not show ${linesOf(e.missing).map((l) => `"${l}"`).join(" and ")}`,
    e.field && e.holds !== undefined && `the field "${e.field}" holds "${e.holds}"`,
    e.noEffect && "the last click changes nothing on the page",
  ].filter(Boolean).join(", and ");
}
