// One comparison run through the daemon's own model loop, started by run.ts. INTENT_BROWSER_COMMAND
// swaps the browser tool, so another tool gets the same loop, model and limits as ours.
import { setConfigLayer } from "../../apps/daemon/src/config.js";
import { runDirect } from "../../apps/daemon/src/direct.js";
import { browserTool, closeBrowserTools } from "../../apps/daemon/src/tool-client.js";

const { BENCH_RUN: run = "", BENCH_MODEL: model = "", BENCH_LLM: baseURL, BENCH_TASK: task = "", BENCH_STEPS: steps, BENCH_PROMPT: prompt } = process.env;
setConfigLayer({
  provider: { bench: { options: { baseURL, apiKey: "none", directEngine: true } } },
  agent: { browser: { maxSteps: Number(steps), ...(prompt ? { prompt } : {}) } },
});
process.env.INTENT_BROWSER_VISION_URL = prompt ? "" : baseURL;
process.env.INTENT_BROWSER_VISION_KEY = "none";
process.env.INTENT_BROWSER_VISION_MODEL = model;
delete process.env.OPENAI_API_KEY;
await browserTool(run).tools();
let result: { answer: string; at: number; error?: string };
try {
  const r = await runDirect(`bench/${model}`, task, {}, (kind, text) => process.env.BENCH_TRACE && console.error(`${kind}: ${text}`), [], run);
  result = { answer: r.output, at: Date.now() };
} catch (e) {
  result = { answer: "", at: Date.now(), error: e instanceof Error ? e.message : String(e) };
}
console.log(`RESULT ${JSON.stringify(result)}`);
closeBrowserTools();
process.exit(0);
