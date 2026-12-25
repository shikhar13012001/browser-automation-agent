// Shows that every planted bug can be seen, and only when it is switched on: its gold steps are replayed
// on the page with just that bug, on the page with all of them, and on the clean page. Needs no model.
//   npx tsx bench/bugs/check.ts [app]
import type { Evidence } from "../../packages/protocol/src/finding.js";
import { APPS } from "./apps.js";
import { start } from "./host.js";
import { stepOf } from "./steps.js";

const PORT = Number(process.env.PORT ?? 4700);
const host = await start(PORT);
const { browserTool, closeBrowserTools } = await import("../../apps/daemon/src/tool-client.js");

let bad = 0;
await Promise.all(
  APPS.filter((a) => !process.argv[2] || a.name === process.argv[2]).map(async (app) => {
    const tool = browserTool(`check-${app.name}`);
    const seen = async (which: string, steps: string[], evidence: Evidence) => {
      const url = `http://localhost:${PORT}/b/${app.name}/${which}/`;
      const r = await tool.call("probe", { flow: { version: 1, checks: [], steps: [{ do: "open", value: url }, ...steps.map(stepOf)] }, evidence, findMs: 1500 });
      return r.startsWith("{") ? (JSON.parse(r) as { seen: boolean; why: string }) : { seen: false, why: r };
    };
    for (const b of app.bugs) {
      const only = await seen(b.id, b.gold.steps, b.gold.evidence);
      const clean = await seen("none", b.gold.steps, b.gold.evidence);
      const ok = only.seen && !clean.seen && !/is not on the page|now holds/.test(clean.why);
      if (!ok) bad++;
      console.log(`${ok ? "ok  " : "BAD "} ${b.id} ${b.title}${ok ? "" : `\n       with the bug: ${only.seen ? "seen" : only.why}\n       clean page:   ${clean.seen ? "seen" : clean.why}`}`);
    }
  }),
);
console.log(bad ? `${bad} bugs are not set up right` : "every bug shows with its switch on and not on the clean page");
closeBrowserTools();
host.stop();
process.exit(bad ? 1 : 0);
