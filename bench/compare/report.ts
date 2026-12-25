// Turns a saved comparison into tables.   npx tsx bench/compare/report.ts bench/results/compare-*.json
import { readFileSync } from "node:fs";
import { TASKS } from "./tasks.js";

type Row = { arm: string; task: string; run: number; pass: boolean; wrong: string; seconds: number; calls: number; input: number; output: number; peak: number; lost: number };
const NAMES: Record<string, string> = { ours: "This project", before: "This project, before", playwright: "Playwright MCP", devtools: "Chrome DevTools MCP", "browser-use": "browser-use" };
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};

export function report(file: string): string {
  const { model, effort, rows } = JSON.parse(readFileSync(file, "utf8")) as { model: string; effort: string; rows: Row[] };
  // A run in which the provider never answered some request says nothing about the tool, passed or not.
  const fair = rows.filter((r) => !r.lost);
  const arms = Object.keys(NAMES).filter((a) => fair.some((r) => r.arm === a));
  const parts = [`${model}, reasoning effort ${effort}. ${fair.length} runs, ${rows.length - fair.length} left out because the provider dropped a request.`];
  for (const [title, unseen] of [["Tasks used while building", false], ["Tasks added after the work was finished", true]] as const) {
    const names = TASKS.filter((t) => t.name !== "widgets" && !!t.unseen === unseen).map((t) => t.name);
    // Only task and run pairs that everyone finished, so nobody is compared on an easier set.
    const pairs = [...new Set(fair.filter((r) => names.includes(r.task)).map((r) => `${r.task} ${r.run}`))].filter((p) => arms.every((a) => fair.some((r) => r.arm === a && `${r.task} ${r.run}` === p)));
    if (!pairs.length) continue;
    const lines = arms.map((a) => {
      const mine = fair.filter((r) => r.arm === a && pairs.includes(`${r.task} ${r.run}`));
      const m = (k: "seconds" | "calls" | "input" | "output") => median(mine.map((r) => r[k]));
      return `| ${NAMES[a]} | ${mine.filter((r) => r.pass).length}/${mine.length} | ${m("seconds").toFixed(0)} s | ${m("calls")} | ${(m("input") / 1000).toFixed(1)}k | ${Math.round(m("output"))} |`;
    });
    parts.push(`${title} (${new Set(pairs.map((p) => p.replace(/ \d+$/, ""))).size} tasks, ${pairs.length} runs each)\n\n| | done right | median time | model calls | input tokens | output tokens |\n|---|---|---|---|---|---|\n${lines.join("\n")}`);
  }
  const failed = fair.filter((r) => !r.pass);
  if (failed.length) parts.push(`Failures:\n${failed.map((r) => `- ${NAMES[r.arm] ?? r.arm}, ${r.task} #${r.run}: ${r.wrong.replace(/\s+/g, " ").slice(0, 110)}`).join("\n")}`);
  return parts.join("\n\n");
}

if (process.argv[1]?.endsWith("report.ts")) for (const f of process.argv.slice(2)) console.log(report(f));
