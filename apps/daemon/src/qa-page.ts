import { describeEvidence, type Finding } from "@intent-agent/protocol/finding";
import type { BatchReport, Issue } from "@intent-agent/protocol/report";
import type { TestRun } from "./test-product.js";

// The report as one file: no scripts from elsewhere, screenshots inside it, so it can be mailed or attached.

const h = (s: unknown) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

const CSS = `:root{color-scheme:light dark;--bg:#f6f6f3;--card:#fff;--ink:#1c1f23;--soft:#5c6470;--line:#dcdcd5;--bad:#a8291b;--ok:#22683f;--code:#f0f0eb}
@media (prefers-color-scheme:dark){:root{--bg:#16181b;--card:#1e2125;--ink:#e8e8e4;--soft:#a0a7b1;--line:#343941;--bad:#ff9a8a;--ok:#86d3a3;--code:#16181b}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.55 system-ui,-apple-system,"Segoe UI",sans-serif}main{max-width:900px;margin:0 auto;padding:40px 20px 80px}
h1{font-size:30px;line-height:1.2;margin:0 0 6px;text-wrap:balance}h2{font-size:20px;margin:44px 0 12px}h3{font-size:18px;line-height:1.35;margin:0;text-wrap:balance}h4{font-size:14px;margin:18px 0 4px}p{margin:6px 0}.soft{color:var(--soft)}a{color:inherit}
article{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:20px 22px;margin:14px 0}.sev{color:var(--bad);font-weight:600;font-size:14px;margin:0 0 4px}.fact{color:var(--ok)}
ol{margin:4px 0;padding-left:22px}img{display:block;max-width:100%;border:1px solid var(--line);border-radius:6px;margin:14px 0}pre{background:var(--code);border:1px solid var(--line);border-radius:6px;padding:12px;overflow:auto;font:13px/1.5 ui-monospace,Menlo,Consolas,monospace}
details{margin-top:12px}summary{cursor:pointer;font-weight:600;font-size:15px}table{border-collapse:collapse;width:100%;font-size:14px}td,th{text-align:left;vertical-align:top;padding:6px 10px 6px 0;border-bottom:1px solid var(--line)}td.n{white-space:nowrap;font-variant-numeric:tabular-nums;color:var(--soft)}.wide{overflow-x:auto}`;

function proven(i: Issue, shots: Map<string, string>): string {
  const f = i.example;
  const p = f.proof!;
  const shot = p.screenshot && shots.get(p.screenshot);
  const cut = p.steps && p.steps.found > p.steps.kept ? `, cut down from ${p.steps.found} steps` : "";
  return `<article><p class=sev>${h(i.severity[0]?.toUpperCase() + i.severity.slice(1))}</p><h3>${h(i.title)}</h3>
<p class=fact>Repeated ${p.replays.seen} of ${p.replays.tried} times on a fresh page${cut}.</p>
<h4>Steps</h4><ol>${(f.steps ?? []).map((s) => `<li>${h(s)}</li>`).join("")}</ol>
<h4>What happens</h4><p>${h(f.actual)}</p><p class=soft>Checked by program: ${h(describeEvidence(f.evidence!))}.</p>
<h4>What should happen</h4><p>${h(f.expected)}</p>
${shot ? `<img src="${shot}" alt="The page after the last step, with the evidence outlined">` : ""}
${p.why ? `<p class=soft>Second opinion: ${h(p.why)}</p>` : ""}
${p.test ? `<details><summary>Playwright test that fails until this is fixed</summary><pre>${h(p.test)}</pre></details>` : ""}</article>`;
}

const REST: [string, string, (f: Finding) => string][] = [
  ["disputed", "It does happen, but the second opinion is that the product is right", (f) => f.proof?.why ?? ""],
  ["weak", "It happens and may be a bug, but the evidence would look the same on a correct page", (f) => f.proof?.why ?? ""],
  ["unproven", "Reported, but it did not happen again", (f) => f.proof?.why ?? ""],
  ["opinion", "Remarks a program can't check", (f) => f.actual ?? ""],
];

export function qaPage(run: TestRun, report: BatchReport, shots: Map<string, string>, note = ""): string {
  const good = report.issues.filter((i) => i.verdict === "proven");
  const rest = REST.map(([v, title, say]) => {
    const list = report.issues.filter((i) => i.verdict === v);
    return list.length ? `<h2>${title}</h2><div class=wide><table>${list.map((i) => `<tr><td><strong>${h(i.title)}</strong><br><span class=soft>${h(say(i.example))}</span></td></tr>`).join("")}</table></div>` : "";
  }).join("");
  const people = run.explorations.map((e) => `<details><summary>${h(e.persona)}: ${plural(e.findings.length, "report")} in ${e.seconds} s</summary>${e.summary ? `<p>${h(e.summary)}</p>` : ""}${e.error ? `<p class=sev>Stopped early: ${h(e.error)}</p>` : ""}<div class=wide><table>${run.events.filter((x) => x.who === e.persona).map((x) => `<tr><td class=n>${x.at.toFixed(1)} s</td><td>${h(x.message.length > 400 ? `${x.message.slice(0, 400)}…` : x.message)}</td></tr>`).join("")}</table></div></details>`).join("");
  return `<!doctype html><html lang=en><head><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><title>${h(plural(good.length, "proven bug"))} on ${h(run.url)}</title><style>${CSS}</style></head><body><main>
<h1>${good.length ? plural(good.length, "proven bug") : "No proven bugs"}</h1><p>${h(run.goal)}</p>
<p class=soft>${h(run.url)}. ${plural(run.explorations.length, "tester")}, ${run.seconds} s, ${plural(run.replays, "replay")}, ${(run.usage.inputTokens + run.usage.outputTokens).toLocaleString("en")} tokens.</p>${note ? `<p><strong>${h(note)}</strong></p>` : ""}
${good.map((i) => proven(i, shots)).join("")}${rest}
<h2>What each tester did</h2>${people}
</main></body></html>
`;
}
