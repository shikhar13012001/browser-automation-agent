// Turns saved bug-benchmark runs into tables.   npx tsx bench/bugs/report.ts bench/results/bugs-*.json
import { readFileSync } from "node:fs";
import { hasEvidence, type Finding } from "../../packages/protocol/src/finding.js";
import { APPS } from "./apps.js";

type Scored = Finding & { truth?: string; filedTruth?: string; judged?: string };
type Row = { app: string; heldOut: boolean; page: string; tester: string; run: number; seconds: number; proveSeconds: number; input: number; proveInput: number; findings: Scored[]; error?: string };

// What the pages themselves say where they can, else the judge.
const real = (f: Scored): string => (f.truth && f.truth !== "none" ? f.truth : (f.judged ?? "false"));
// Stricter: when only several bugs together show it, the steps may simply not fit the clean page, so the judge
// has to agree as well.
const surely = (f: Scored) => real(f) !== "false" && (real(f) !== "several" || (f.judged ?? "false") !== "false");
// Remarks of taste are left out. A report with evidence always counts, whatever it calls itself.
const isBug = (f: Scored) => ["bug", "content"].includes(f.category ?? "bug") || hasEvidence(f.evidence);
const pct = (a: number, b: number) => (b ? `${Math.round((100 * a) / b)}% (${a}/${b})` : "-");
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

// Which reports a reader would be shown.
const STAGES: Record<string, (f: Scored) => boolean> = {
  "everything reported": isBug,
  "+ happened again twice": (f) => isBug(f) && ["proven", "disputed", "weak"].includes(f.proof?.verdict ?? ""),
  "+ reviewer agrees": (f) => isBug(f) && ["proven", "weak"].includes(f.proof?.verdict ?? ""),
  "+ evidence decides it (proven)": (f) => isBug(f) && f.proof?.verdict === "proven",
};

// Up to the last stage a report is scored by the tester's own quote, so one set of runs shows what replacing
// weak quotes is worth.
const asFiled = (f: Scored): Scored => (f.filedTruth ? { ...f, truth: f.filedTruth } : f);
const LAST = Object.keys(STAGES).at(-1)!;

function line(name: string, rows: Row[][], keep: (f: Scored) => boolean): string {
  const see = keep === STAGES[LAST] ? (f: Scored) => f : asFiled;
  // One entry of `rows` is one team: its reports are read together.
  const teams = rows.map((team) => ({ app: team[0].app, page: team[0].page, kept: team.flatMap((r) => r.findings.filter(keep).map(see)) }));
  const buggy = teams.filter((t) => t.page === "all");
  const clean = teams.filter((t) => t.page === "none");
  const kept = buggy.flatMap((t) => t.kept);
  const right = kept.filter((f) => real(f) !== "false").length;
  // Named by the pages where they single one out, else by the judge: the same yardstick for reports with and
  // without evidence.
  const found = buggy.map((t) => new Set(t.kept.map((f) => (real(f) === "several" ? f.judged : real(f)) ?? "").filter((x) => /^[A-Z]\d$/.test(x))).size);
  const total = buggy.map((t) => APPS.find((a) => a.name === t.app)!.bugs.length);
  const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
  return `| ${name} | ${pct(right, kept.length)} | ${pct(kept.filter(surely).length, kept.length)} | ${pct(sum(found), sum(total))} | ${clean.length ? (clean.flatMap((t) => t.kept).length / clean.length).toFixed(2) : "-"} | ${Math.round(mean(buggy.map((_, i) => sum(rows.filter((r) => r[0].page === "all")[i].map((r) => r.input + r.proveInput)))) / 1000)}k |`;
}

export function report(files: string[]): string {
  const saved = files.map((f) => JSON.parse(readFileSync(f, "utf8")) as { model: string; effort: string; rows: Row[] });
  const all = saved.flatMap((s) => s.rows);
  const parts: string[] = [];
  for (const held of [false, true]) {
    const rows = all.filter((r) => r.heldOut === held);
    if (!rows.length) continue;
    const alone = (t: string) => rows.filter((r) => r.tester === t).map((r) => [r]);
    const teamOf = (pick: (r: Row) => boolean) => Object.values(Object.groupBy(rows.filter(pick), (r) => `${r.app} ${r.page} ${r.run}`)) as Row[][];
    const three = Object.values(Object.groupBy(rows.filter((r) => r.tester === "general"), (r) => `${r.app} ${r.page}`)) as Row[][];
    const lines = [
      ...(alone("plain").length ? [line("plain tester (before): every claim", alone("plain"), isBug)] : []),
      ...Object.entries(STAGES).map(([n, keep]) => line(`one tester: ${n}`, alone("general"), keep)),
      ...(three.some((t) => t.length > 1) ? [line(`the same tester ${Math.max(...three.map((t) => t.length))} times: proven`, three, STAGES[LAST])] : []),
      ...(rows.some((r) => r.tester === "editor") ? Object.entries(STAGES).map(([n, keep]) => line(`three personas: ${n}`, teamOf((r) => ["newcomer", "editor", "breaker"].includes(r.tester)), keep)) : []),
    ];
    parts.push(`${held ? "Held-out products" : "Products used while building"} (${[...new Set(rows.map((r) => r.app))].join(", ")})\n\n| reports shown | right | right, strict | bugs found | reports per bug-free page | input tokens |\n|---|---|---|---|---|---|\n${lines.join("\n")}`);
  }
  // Where the pages and the judge both have an answer, do they agree?
  const both = all.flatMap((r) => r.findings).filter((f) => f.truth && f.truth !== "none" && f.truth !== "several");
  parts.push(`The judge agrees with the pages on ${pct(both.filter((f) => f.judged === f.truth).length, both.length)} of the reports the pages can decide.`);
  const steps = all.flatMap((r) => r.findings).flatMap((f) => (f.proof?.verdict === "proven" && f.proof.steps ? [f.proof.steps] : []));
  if (steps.length) parts.push(`Steps to reproduce: ${mean(steps.map((s) => s.found)).toFixed(1)} recorded, ${mean(steps.map((s) => s.kept)).toFixed(1)} after shortening (${steps.length} proven reports).`);
  const lost = all.filter((r) => r.error);
  if (lost.length) parts.push(`${lost.length} of ${all.length} runs ended with an error: ${[...new Set(lost.map((r) => r.error!.slice(0, 80)))].join("; ")}`);
  return parts.join("\n\n");
}

if (process.argv[1]?.endsWith("report.ts")) console.log(report(process.argv.slice(2)));
