import type { Usage, UsageDetail } from "./agent.js";
import { chatResponse } from "./chat-api.js";
import { directProvider, reasoningEffort, splitModel, type Provider } from "./config.js";

// Everything between the daemon and a model provider: requests with retries, the two kinds of API, what a
// reply said and what it cost. The Responses API is the shape used inside; a provider that speaks chat
// completions is translated in chat-api.ts.

const STEP_TIMEOUT_MS = Number(process.env.INTENT_AGENT_STEP_TIMEOUT_MS ?? 120_000);

// USD per 1M tokens: [fresh input, cached input, output]. INTENT_AGENT_PRICES adds or overrides
// entries as JSON, e.g. {"my-model":[0.2,0.02,0.8]}. Unknown models are reported with cost 0.
const PRICES: Record<string, [number, number, number]> = {
  "gpt-6-luna": [0.1, 0.01, 0.5],
  "gpt-4o-mini": [0.15, 0.075, 0.6],
  "gpt-4.1-mini": [0.4, 0.1, 1.6],
  "gpt-4.1-nano": [0.1, 0.025, 0.4],
  "gpt-5-mini": [0.25, 0.025, 2],
  ...(JSON.parse(process.env.INTENT_AGENT_PRICES ?? "{}") as Record<string, [number, number, number]>),
};
const warnedPrice = new Set<string>();

export type FunctionCall = { type: "function_call"; call_id: string; name: string; arguments: string };
type OutputItem = FunctionCall | { type: "message"; content?: { type: string; text?: string }[] } | { type: string };
export type ApiResponse = {
  id: string;
  output: OutputItem[];
  usage?: { input_tokens: number; output_tokens: number; input_tokens_details?: { cached_tokens?: number }; output_tokens_details?: { reasoning_tokens?: number } };
  error?: { message?: string } | null;
};

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export async function callModel(provider: Provider, body: Record<string, unknown>): Promise<ApiResponse> {
  if (!provider.key) throw new Error(`${provider.keyName || "the API key"} is not set`);
  return provider.api === "chat" ? chatResponse(body, (b) => post(provider, b)) : ((await post(provider, body)) as ApiResponse);
}

async function post(provider: Provider, body: Record<string, unknown>): Promise<unknown> {
  for (let attempt = 0; ; attempt++) {
    let res: Response;
    try {
      res = await fetch(provider.url, {
        method: "POST",
        headers: { Authorization: `Bearer ${provider.key}`, "Content-Type": "application/json" },
        body: JSON.stringify(body),
        // Three times the usual room for an answer takes about three times as long.
        signal: AbortSignal.timeout(Number(body.max_output_tokens ?? body.max_tokens ?? 0) > 8192 ? STEP_TIMEOUT_MS * 3 : STEP_TIMEOUT_MS),
      });
    } catch (err) {
      // Network blips and step timeouts: a model request has no side effects, so retrying is safe.
      if (attempt < 2) {
        await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
        continue;
      }
      throw new Error(`${body.model}: request failed (${err instanceof Error ? err.message : String(err)})`);
    }
    if (res.ok) return res.json();
    const text = await res.text();
    let message = text.slice(0, 300);
    try {
      message = (JSON.parse(text) as { error?: { message?: string } }).error?.message ?? message;
    } catch {
      // not JSON; keep the raw text
    }
    if ((res.status === 429 || res.status >= 500) && attempt < 3 && !/quota|billing/i.test(message)) {
      await new Promise((r) => setTimeout(r, 3000 * (attempt + 1)));
      continue;
    }
    throw new ApiError(`${body.model}: ${message}`, res.status);
  }
}

export const noUsage = (): UsageDetail => ({ input: 0, cacheRead: 0, cacheWrite: 0, output: 0, reasoning: 0, steps: 0, toolCalls: 0 });

export function count(d: UsageDetail, res: ApiResponse): void {
  const u = res.usage;
  if (u) {
    const cached = u.input_tokens_details?.cached_tokens ?? 0;
    d.input += u.input_tokens - cached;
    d.cacheRead += cached;
    const reasoning = u.output_tokens_details?.reasoning_tokens ?? 0;
    d.output += u.output_tokens - reasoning;
    d.reasoning += reasoning;
  }
  d.steps++;
}

export function costOf(modelID: string, d: UsageDetail): number {
  const price = PRICES[modelID];
  if (!price && !warnedPrice.has(modelID)) {
    warnedPrice.add(modelID);
    console.warn(`[direct] no price known for ${modelID}; its cost is reported as 0 (set INTENT_AGENT_PRICES)`);
  }
  return price ? (d.input * price[0] + d.cacheRead * price[1] + (d.output + d.reasoning) * price[2]) / 1e6 : 0;
}

export const said = (res: ApiResponse) =>
  res.output
    .flatMap((o) => (o.type === "message" && "content" in o ? (o.content ?? []) : []))
    .filter((c) => c.type === "output_text")
    .map((c) => c.text ?? "")
    .join("\n")
    .trim();

// One question, no tools and no history.
export async function askModel(model: string, instructions: string, question: string, room?: number): Promise<{ text: string; usage: Usage }> {
  const [providerID, modelID] = splitModel(model);
  const provider = directProvider(providerID);
  if (!provider) throw new Error(`the direct engine does not know provider "${providerID}"`);
  const effort = reasoningEffort(providerID, modelID);
  const res = await callModel(provider, { model: modelID, instructions, input: [{ role: "user", content: [{ type: "input_text", text: question }] }], ...(effort ? { reasoning: { effort } } : {}), ...(room ? { max_output_tokens: room } : {}) });
  if (res.error?.message) throw new Error(`${model}: ${res.error.message}`);
  const d = noUsage();
  count(d, res);
  return { text: said(res), usage: { inputTokens: d.input + d.cacheRead, outputTokens: d.output + d.reasoning, cost: costOf(modelID, d), detail: d } };
}
