// The one door to the model for every benchmark. It holds the API key, pins the model and the reasoning
// effort, keeps under the provider's rate limit whoever is calling, and counts calls and tokens per run.
import { readFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { Agent, EnvHttpProxyAgent, setGlobalDispatcher } from "undici";

setGlobalDispatcher(new EnvHttpProxyAgent());
export const arg = (name: string, or: string) => (process.argv.includes(`--${name}`) ? process.argv[process.argv.indexOf(`--${name}`) + 1] : or);
const UPSTREAM = process.env.MODEL_URL ?? "https://integrate.api.nvidia.com/v1";
export const MODEL = arg("model", "nvidia/nemotron-3.5-super-vl-120b-a12b");
export const EFFORT = arg("effort", "low");
const PER_MINUTE = Number(arg("rpm", "30"));
// Waiting for the provider happens in here, so the caller must not lose patience meanwhile.
process.env.INTENT_AGENT_STEP_TIMEOUT_MS ??= String(20 * 60_000);
// Nor may the clock end a run: 25 minutes is a normal limit, but not when most of them were spent waiting.
// The number of steps is the limit here.
process.env.INTENT_AGENT_MAX_RUN_MS ??= String(6 * 3600_000);
const key = process.env.MODEL_KEY_FILE ? readFileSync(process.env.MODEL_KEY_FILE, "utf8").trim() : (process.env.MODEL_KEY ?? "");

export type Meter = { calls: number; input: number; cached: number; output: number; first: number; waited: number; modelMs: number; peak: number; errors: string[]; asking: number; lost: number };
export const newMeter = (): Meter => ({ calls: 0, input: 0, cached: 0, output: 0, first: 0, waited: 0, modelMs: 0, peak: 0, errors: [], asking: 0, lost: 0 });
export const meters = new Map<string, Meter>();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Requests start evenly spaced, whoever sends them. A provider can count the requests it refuses, so that
// asking again and again keeps it refusing: after a refusal everybody is quiet for a while, longer each
// time, and the spacing grows until requests get through.
const GAP = 60_000 / PER_MINUTE;
let gap = GAP;
let slot = 0;
let quiet = 0;
let pause = 10_000;
async function turn(): Promise<void> {
  for (;;) {
    const at = Math.max(Date.now(), slot);
    slot = at + gap;
    await sleep(at - Date.now());
    if (Date.now() >= quiet) return;
    slot = Math.max(slot, quiet);
  }
}
function refused(sent: number): void {
  // Several requests on their way at once are one refusal, not several.
  if (sent < quiet) return;
  quiet = Date.now() + pause;
  pause = Math.min(pause * 2, 60_000);
  gap = Math.min(gap * 1.3, 12_000);
}
function accepted(): void {
  pause = 10_000;
  gap = Math.max(gap * 0.95, GAP);
}

export async function relay(req: IncomingMessage, res: ServerResponse, run: string): Promise<void> {
  const m = meters.get(run);
  let raw = "";
  for await (const c of req) raw += c;
  if (!m) return void res.writeHead(404).end();
  const asked = JSON.parse(raw) as Record<string, unknown>;
  const stream = asked.stream === true;
  const body = { ...asked, model: MODEL, reasoning_effort: EFFORT, stream: false, stream_options: undefined };
  const came = Date.now();
  if (!m.first) m.first = came;
  m.asking++;
  let gone = 0;
  res.once("close", () => {
    m.asking--;
    if (!res.writableEnded) gone = Date.now();
  });
  for (let attempt = 0; ; attempt++) {
    await turn();
    // Whoever asked has given up. Asking on would only take turns from the others.
    if (gone) {
      // Only until then: from there on it may be waiting for its next request already.
      m.waited += gone - came;
      m.lost++;
      return;
    }
    const t = Date.now();
    let status = 0;
    let text = "";
    try {
      const r = await fetch(`${UPSTREAM}/chat/completions`, { method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(10 * 60_000) });
      status = r.status;
      text = await r.text();
    } catch (e) {
      text = e instanceof Error ? e.message : String(e);
    }
    // The provider refusing or failing is not the tool's fault: try again, and don't count the time.
    if (status === 429 && Date.now() - came < 15 * 60_000) {
      if (m.errors.length < 50) m.errors.push("429");
      refused(t);
      attempt--;
      continue;
    }
    if ((status === 0 || status >= 500) && attempt < 6) {
      m.errors.push(`${status} ${text.slice(0, 80)}`);
      await sleep(1500 * (attempt + 1));
      continue;
    }
    if (status === 200) accepted();
    m.waited += t - came;
    m.modelMs += Date.now() - t;
    m.calls++;
    if (status !== 200) {
      m.lost++;
      m.errors.push(`${status} ${text.slice(0, 200)}`);
      return void res.writeHead(status || 502, { "content-type": "application/json" }).end(text);
    }
    const reply = JSON.parse(text);
    const u = reply.usage ?? {};
    m.input += u.prompt_tokens ?? 0;
    m.peak = Math.max(m.peak, u.prompt_tokens ?? 0);
    m.cached += u.prompt_tokens_details?.cached_tokens ?? 0;
    m.output += u.completion_tokens ?? 0;
    if (!stream) return void res.writeHead(200, { "content-type": "application/json" }).end(text);
    const msg = reply.choices?.[0]?.message ?? {};
    const chunk = (choices: unknown[], extra = {}) => `data: ${JSON.stringify({ id: reply.id, object: "chat.completion.chunk", created: reply.created, model: reply.model, choices, ...extra })}\n\n`;
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.write(chunk([{ index: 0, delta: { role: "assistant", content: msg.content ?? "", tool_calls: msg.tool_calls?.map((c: object, index: number) => ({ index, ...c })) }, finish_reason: null }]));
    res.write(chunk([{ index: 0, delta: {}, finish_reason: reply.choices?.[0]?.finish_reason ?? "stop" }]));
    res.write(chunk([], { usage: u }));
    return void res.end("data: [DONE]\n\n");
  }
}

// One request from this process, with the same pacing and retries.
export async function ask(body: object): Promise<Record<string, unknown>> {
  const server = (await import("node:http")).createServer((req, res) => void relay(req, res, "ask"));
  meters.set("ask", meters.get("ask") ?? newMeter());
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  try {
    const { port } = server.address() as { port: number };
    const r = await fetch(`http://localhost:${port}/`, { method: "POST", body: JSON.stringify(body), dispatcher: new Agent({ headersTimeout: 0, bodyTimeout: 0 }) } as RequestInit);
    return (await r.json()) as Record<string, unknown>;
  } finally {
    server.close();
  }
}
