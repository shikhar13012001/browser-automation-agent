// A line of page text: under which heading (s), and whether it is in a blocking dialog (d) or popup (p).
export type TextLine = { t: string; s: string; d?: boolean; p?: boolean };

export type Item = {
  id: number;
  kind: string;
  label: string;
  section?: string;
  value?: string;
  checked?: boolean;
  required?: boolean;
  disabled?: boolean;
  invalid?: boolean;
  hint?: string;
  expanded?: boolean;
  selected?: boolean;
  hidden?: boolean;
  inDialog?: boolean;
  inPopup?: boolean;
  lines?: number;
  chrome?: boolean;
  group?: string;
  // Visible text between the previous item and this one.
  before?: TextLine[];
  // For one without a name: its icon, and which of the nameless ones around it this is ("2 of 3").
  icon?: string;
  nth?: string;
  // Text of the row or card it sits in; only set when another element has the same kind and label.
  near?: string;
  options?: string[];
  optionsMore?: number;
  inputType?: string;
  href?: string;
  readonly?: boolean;
  hoverMenu?: boolean;
};

export type FrameData = {
  items: Item[];
  headings: string[];
  errors: string[];
  messages?: string[];
  dialogs: string[];
  popups?: string[];
  // The number the next new element would get.
  next?: number;
  chromeHidden: number;
  chromeNames?: string[];
  // Text after the last item.
  tail?: TextLine[];
  // Lines of text left out to keep the state short, and elements left out past the limit.
  textMore?: number;
  dropped?: number;
  scrolls?: { name: string; below: number }[];
  // Share of the window covered by the largest canvas, in percent.
  canvas?: number;
  textFrom?: number;
  // Passages matching a search.
  found?: string;
  textTotal?: number;
  gen: string;
  title: string;
  url: string;
  text?: string;
  summary?: string;
};

export type PageInfo = { tabIndex: number; tabCount: number };

function q(s: string): string {
  return JSON.stringify(s ?? "");
}

function shortHref(href: string, pageUrl: string): string {
  if (!href || href.startsWith("javascript:")) return "";
  try {
    const u = new URL(href, pageUrl);
    const base = new URL(pageUrl);
    const s = u.host === base.host ? u.pathname + u.search : u.host + u.pathname;
    return s.length > 60 ? s.slice(0, 59) + "…" : s;
  } catch {
    return "";
  }
}

// Many sites mark required fields only visually ("Email *"); treat a trailing asterisk as required
// and drop it from the label so it isn't printed twice.
function splitRequired(label: string): { label: string; starred: boolean } {
  const m = label.match(/^(.*?)\s*\*+\s*$/);
  return m ? { label: m[1], starred: true } : { label, starred: false };
}

export function formatItem(it: Item, pageUrl: string): string {
  const { label, starred } = splitRequired(it.label ?? "");
  let s = `[${it.id}] ${it.kind}`;
  if (it.inputType) s += `:${it.inputType}`;
  s += ` ${q(label)}`;
  if (it.icon) s += ` (${it.icon} icon)`;
  if (it.required || starred) s += " *";
  switch (it.kind) {
    case "checkbox":
    case "switch":
      s += it.checked ? " [x]" : " [ ]";
      break;
    case "radio":
      s += it.checked ? " (o)" : " ( )";
      break;
    case "select":
      s += ` = ${q(it.value ?? "")}`;
      if (it.options?.length) {
        s += ` options: ${it.options.join(" | ")}`;
        if (it.optionsMore) s += ` (+${it.optionsMore} more; select by label)`;
      }
      break;
    case "link": {
      const h = shortHref(it.href ?? "", pageUrl);
      if (h) s += ` -> ${h}`;
      break;
    }
    case "button":
    case "tab":
    case "option":
    case "menuitem":
      break;
    case "code":
      s += ` (${it.lines ?? 0} lines; fill replaces all of it) = ${q(it.value ?? "")}`;
      break;
    default:
      if (it.value !== undefined) s += ` = ${q(it.value)}`;
  }
  if (it.selected) s += " (selected)";
  if (it.expanded) s += " (open)";
  if (it.disabled) s += " (disabled)";
  if (it.readonly && !it.disabled) s += " (read-only: click it to open its picker)";
  if (it.hoverMenu) s += " (menu: click to open)";
  if (it.hidden && it.kind === "file") s += " (hidden input: use upload)";
  if (it.invalid) s += it.hint ? ` (INVALID: ${it.hint})` : " (INVALID)";
  return s;
}

// Groups items under their section heading, prints radio/checkbox groups once, and lists any
// blocking dialog first because nothing else on the page can be clicked until it's handled.
export function formatState(frames: FrameData[], info: PageInfo): string {
  const main = frames[0];
  const lines: string[] = [];
  lines.push(`PAGE ${q(main.title)} ${main.url}`);
  if (info.tabCount > 1) lines.push(`TAB ${info.tabIndex + 1} of ${info.tabCount}`);

  const all = frames.flatMap((f) => f.items);
  const dialogs = frames.flatMap((f) => f.dialogs).filter(Boolean);
  const errors = frames.flatMap((f) => f.errors).filter(Boolean);

  // While a blocking dialog is open, only its elements are listed. Anything behind it can't be used,
  // and touching it usually closes the dialog -- listing it invited the model to click "New booking"
  // again on every turn, closing and re-creating the very form it was filling.
  const inDialog = all.filter((i) => i.inDialog);
  const blocked = dialogs.length > 0 && inDialog.length > 0;
  if (dialogs.length) lines.push(`DIALOG ${dialogs.map((d) => q(d)).join(", ")} is open -- work inside it:`);
  if (errors.length) lines.push(`ERRORS: ${errors.map((e) => q(e)).join(" | ")}`);
  const messages = frames.flatMap((f) => f.messages ?? []).filter(Boolean);
  if (messages.length) lines.push(`MESSAGES: ${messages.map((m) => q(m)).join(" | ")}`);
  const popupItems = blocked ? [] : all.filter((i) => i.inPopup);
  if (popupItems.length) {
    const names = frames.flatMap((f) => f.popups ?? []).filter(Boolean);
    lines.push(`POPUP ${names.length ? names.map((n) => q(n.slice(0, 40))).join(", ") + " " : ""}is open -- pick from it or press Escape:`);
    for (const it of all) {
      for (const l of it.before ?? []) if (l.p) lines.push(`  - ${l.t}`);
      if (it.inPopup) lines.push("  " + formatItem(it, main.url));
    }
  }
  const visible = (l: TextLine) => (blocked ? !!l.d : !(l.p && popupItems.length));
  if (blocked) {
    const behind = all.length - inDialog.length;
    if (behind) lines.push(`(${behind} elements behind the dialog are hidden until it closes)`);
  }

  let lastSection: string | undefined;
  let lastGroup: string | undefined;
  const enter = (sec: string) => {
    if (sec === lastSection) return;
    if (sec) lines.push(`## ${sec}`);
    lastSection = sec;
    lastGroup = undefined;
  };
  const say = (l: TextLine) => {
    if (!visible(l)) return;
    enter(l.s);
    lines.push(`- ${l.t}`);
  };
  for (const it of frames.flatMap((f) => [...f.items, ...(f.tail ?? [])])) {
    if (!("kind" in it)) {
      say(it);
      continue;
    }
    it.before?.forEach(say);
    if (blocked ? !it.inDialog : it.inPopup) continue;
    enter(it.section ?? "");
    const sec = it.section ?? "";
    // A legend is already printed as the section heading; only print the group line when it adds info.
    const groupLabel = it.group ? splitRequired(it.group).label : "";
    const grouped = (it.kind === "radio" || it.kind === "checkbox") && groupLabel && groupLabel !== splitRequired(sec).label;
    if (grouped && it.group !== lastGroup) {
      lines.push(`? ${q(groupLabel)}`);
      lastGroup = it.group;
    } else if (!grouped) {
      lastGroup = undefined;
    }
    lines.push((grouped ? "  " : "") + formatItem(it, main.url));
  }

  const hidden = frames.reduce((n, f) => n + (f.chromeHidden || 0), 0);
  const names = frames.flatMap((f) => f.chromeNames ?? []);
  if (hidden) lines.push(`(${hidden} header/nav/footer links hidden${names.length ? `: ${names.join(", ")}${names.length < hidden ? ", …" : ""}` : ""}; call state with all=true only if you need them)`);
  const sum = (pick: (f: FrameData) => number | undefined) => frames.reduce((n, f) => n + (pick(f) ?? 0), 0);
  const more = blocked ? 0 : sum((f) => f.textMore);
  if (more) lines.push(`(${more} more lines of page text not shown; search it with state find='words', or read it all with state text=true)`);
  const dropped = sum((f) => f.dropped);
  if (dropped) lines.push(`(the list is cut off: ${dropped} more elements are not listed. Narrow the page with its own search or filter, use click_text, or call state with all=true)`);
  for (const sc of blocked ? [] : frames.flatMap((f) => f.scrolls ?? [])) lines.push(`(${sc.name ? q(sc.name) : "a panel"} scrolls and has ${sc.below} more screens below; if what you need isn't listed, scroll it with the id of something in it)`);
  const canvas = Math.max(...frames.map((f) => f.canvas ?? 0));
  if (canvas >= 15) lines.push(`(a canvas covers ${canvas}% of the window; what is drawn on it can't be listed -- use look)`);
  // Confirmation, error and "thank you" pages have little or nothing to click; show what they say.
  if (all.length < 4 && !frames.some((f) => f.tail?.length || f.items.some((i) => i.before))) {
    const heads = main.headings.slice(0, 5);
    if (heads.length) lines.push(`HEADINGS: ${heads.map((h) => q(h)).join(" | ")}`);
    if (main.summary && !main.text) lines.push(`TEXT: ${main.summary}`);
  }
  if (!all.length && !main.headings.length && !main.summary && !main.tail?.length) lines.push("(page is empty so far -- it may still be loading; call state again, or use look)");
  for (const f of frames) {
    if (f.found !== undefined) lines.push(`FOUND: ${f.found || "nothing on this page has those words"}`);
    if (f.text === undefined || f.found !== undefined) continue;
    const from = f.textFrom ?? 0;
    const end = from + f.text.length;
    const part = f.textTotal && (from || end < f.textTotal) ? ` (${from}-${end} of ${f.textTotal} characters${end < f.textTotal ? `; text_from=${end} continues` : ""})` : "";
    if (f.text || part) lines.push(`TEXT${part}: ${f.text}`);
  }
  return lines.join("\n");
}

function norm(s: string): string {
  return s.toLowerCase().replace(/\s+/g, " ").trim();
}

// Picks the best option for a requested value: exact label, then exact value, then prefix, then
// substring, then the same words in another order or with extra detail. Returns -1 when nothing plausible matches so the caller can list
// the real options instead of guessing.
// Minutes since midnight for the first time in a string ("2:00 PM", "2 pm", "14:00", "02:00 p.m.").
// Needs a colon or am/pm so plain numbers ("3-5 years") are never read as times.
export function timeOf(s: string): number | undefined {
  const m = s.match(/\b(\d{1,2}):(\d{2})\s*([ap])?\.?\s*m?\.?|\b(\d{1,2})\s*([ap])\.?\s*m\b\.?/i);
  if (!m) return undefined;
  let h = Number(m[1] ?? m[4]);
  const min = Number(m[2] ?? 0);
  const ap = (m[3] ?? m[5] ?? "").toLowerCase();
  if (h > 23 || min > 59) return undefined;
  if (ap === "p" && h < 12) h += 12;
  if (ap === "a" && h === 12) h = 0;
  return h * 60 + min;
}

// "8 years" is not in the list, but "More than 5 years" is what a person would pick. Reads a quantity or
// a range as [from, to) plus its unit; undefined for anything else.
function rangeOf(text: string): { from: number; to: number; unit: string } | undefined {
  const t = norm(text).replace(/(\d),(?=\d{3})/g, "$1").replace(/[£$€₹]/g, "");
  const n = "(\\d+(?:\\.\\d+)?)";
  const unit = "\\s*([a-z%]*)$";
  const m = (re: string) => new RegExp(`^${re}${unit}`).exec(t);
  const u = (s: string) => s.replace(/^yrs?$/, "year").replace(/s$/, "");
  let r = m(`(?:less than|under|below|fewer than|<)\\s*${n}`);
  if (r) return { from: 0, to: +r[1], unit: u(r[2]) };
  r = m(`(?:up to|at most|<=|≤)\\s*${n}`);
  if (r) return { from: 0, to: +r[1] + 1e-9, unit: u(r[2]) };
  r = m(`(?:more than|over|above|greater than|>)\\s*${n}`);
  if (r) return { from: +r[1] + 1e-9, to: Infinity, unit: u(r[2]) };
  r = m(`(?:at least|>=|≥)\\s*${n}`) ?? m(`${n}\\s*(?:\\+|or more|and above|and over)`);
  if (r) return { from: +r[1], to: Infinity, unit: u(r[2]) };
  r = m(`${n}\\s*(?:-|–|—|to)\\s*${n}`);
  if (r) return { from: +r[1], to: +r[2] + 1e-9, unit: u(r[3]) };
  r = m(n);
  return r ? { from: +r[1], to: +r[1] + 1e-9, unit: u(r[2]) } : undefined;
}

const FILLER = new Set(["a", "an", "and", "the", "of", "or", "to", "in", "for", "please"]);

export function bestOptionIndex(options: { label: string; value?: string }[], wanted: string): number {
  const w = norm(wanted);
  if (!w) return -1;
  const labels = options.map((o) => norm(o.label));
  const values = options.map((o) => norm(o.value ?? ""));
  let i = labels.indexOf(w);
  if (i >= 0) return i;
  i = values.indexOf(w);
  if (i >= 0) return i;
  // Times before substring matching: "2:00" is a substring of "12:00".
  const t = timeOf(wanted);
  if (t !== undefined) {
    i = options.findIndex((o) => timeOf(o.label) === t);
    if (i >= 0) return i;
  }
  // A quantity goes to the one range that holds all of it. Also before substrings: "8 years" is in
  // "18 years".
  const q = /^\d/.test(w) ? rangeOf(w) : undefined;
  if (q) {
    const fits = options.flatMap((o, idx) => {
      const r = rangeOf(o.label);
      return r && r.from <= q.from && r.to >= q.to && (!r.unit || !q.unit || r.unit === q.unit) ? [idx] : [];
    });
    if (fits.length === 1) return fits[0];
  }
  i = labels.findIndex((l) => l.startsWith(w));
  if (i >= 0) return i;
  i = labels.findIndex((l) => { const at = l.indexOf(w); return at >= 0 && !(/^\d/.test(w) && /\d/.test(l[at - 1] ?? "")); });
  if (i >= 0) return i;
  // From here on the wording differs, so nothing that was asked for may be missing from the option: the
  // caller gets an error with the real options instead. "Most words in common" picked "1-2 years" for
  // "6+ years" and "Send to all customers" for "Send to me".
  const wordsOf = (t: string) => t.split(/[^\p{L}\p{N}+]+/u).filter((x) => x && !FILLER.has(x));
  const want = wordsOf(w);
  const all = (need: string[], have: string[]) => need.length > 0 && need.every((x) => have.some((h) => h === x || (x.length > 3 && h.startsWith(x))));
  const holding = labels.flatMap((l, idx) => (all(want, wordsOf(l)) ? [idx] : []));
  if (holding.length) return holding.sort((a, b) => labels[a].length - labels[b].length)[0];
  // The other way round: "India (+91)" for an option "India". The most specific option wins, a tie doesn't.
  const within = labels.map((l) => (all(wordsOf(l), want) ? wordsOf(l).length : 0));
  const top = Math.max(0, ...within);
  return top && within.filter((n) => n === top).length === 1 ? within.indexOf(top) : -1;
}

// For replaying a saved flow, where a near miss is a finding ("6+ years" is gone from the list) and
// must not be papered over with "1-2 years". Accepts the exact label or value, the same time, or the
// only option that contains all of the wanted text.
export function strictOptionIndex(options: { label: string; value?: string }[], wanted: string): number {
  const w = norm(wanted);
  if (!w) return -1;
  const exact = options.findIndex((o) => norm(o.label) === w);
  if (exact >= 0) return exact;
  const value = options.findIndex((o) => norm(o.value ?? "") === w);
  if (value >= 0) return value;
  const t = timeOf(wanted);
  if (t !== undefined) return options.findIndex((o) => timeOf(o.label) === t);
  const holding = options.map((o, i) => (norm(o.label).includes(w) ? i : -1)).filter((i) => i >= 0);
  return holding.length === 1 ? holding[0] : -1;
}

const ITEM_LINE = /^\s*\[(\d+)\] /;

function itemLines(state: string): Map<string, string> {
  const m = new Map<string, string>();
  for (const line of state.split("\n")) {
    const id = line.match(ITEM_LINE)?.[1];
    if (id) m.set(id, line.trim());
  }
  return m;
}

// What changed between the state the model last saw and the current one, for the same page. A form
// page is 1-4k tokens and was re-sent after every action; most of it never changes. Returns the full
// state when a diff would mislead or not help: a different page, a dialog opening or closing, a small
// page, or most of the page changed.
export function diffState(prev: string | undefined, next: string): string {
  if (!prev) return next;
  const prevLines = prev.split("\n");
  const lines = next.split("\n");
  if (prevLines[0] !== lines[0]) return next;
  const dialogOf = (ls: string[]) => ls.find((l) => l.startsWith("DIALOG ")) ?? "";
  if (dialogOf(prevLines) !== dialogOf(lines)) return next;

  const before = itemLines(prev);
  const now = itemLines(next);
  if (now.size < 8) return next;
  const prevOther = new Set(prevLines.filter((l) => !ITEM_LINE.test(l)));

  const out: string[] = [];
  let section = "";
  let group = "";
  let changed = 0;
  for (const line of lines) {
    const id = line.match(ITEM_LINE)?.[1];
    if (id) {
      if (before.get(id) === line.trim()) continue;
      changed++;
      if (section) out.push(section);
      if (group) out.push(group);
      section = group = "";
      out.push(line);
    } else if (line.startsWith("## ")) {
      section = line;
      group = "";
    } else if (line.startsWith("? ")) {
      group = line;
    } else if (/^(PAGE|TAB|DIALOG|ERRORS|MESSAGES|POPUP) /.test(line) || line.startsWith("POPUP")) {
      out.push(line);
    } else if (!prevOther.has(line)) {
      out.push(line); // a note, HEADINGS or TEXT line that wasn't there before
    }
  }
  if (changed > 0.6 * now.size) return next;

  const gone = [...before.keys()].filter((id) => !now.has(id));
  if (!changed && !gone.length) out.push("(no visible change on the page)");
  if (gone.length) out.push(gone.length <= 30 ? `GONE: ${gone.map((g) => `[${g}]`).join(" ")}` : `GONE: ${gone.length} elements`);
  out.push(`(only changes are listed; the other ${now.size - changed} elements are unchanged and their ids are still valid -- call state for the full list)`);
  return out.join("\n");
}
