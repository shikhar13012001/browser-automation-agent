import { randomUUID } from "node:crypto";
import type { ApiResponse } from "./model-api.js";

// Most providers other than OpenAI (NVIDIA, Groq, OpenRouter, a local server) offer the older chat
// completions API. It keeps nothing between requests, so the conversation lives here and is sent in
// full each time. This translates to and from the Responses shape the direct engine speaks, so there
// is one agent loop, not two.

type ToolCall = { id: string; type: "function"; function: { name: string; arguments: string } };
type Message = { role: "system" | "user" | "assistant" | "tool"; content: unknown; tool_calls?: ToolCall[]; tool_call_id?: string };
type InputItem = { type?: string; role?: string; call_id?: string; output?: string; content?: { type: string; text?: string; image_url?: string; file_url?: string; filename?: string }[] };

// Conversations a follow-up task may continue. They don't survive a daemon restart; the engine then
// starts a new one, as it does when a conversation stored by OpenAI has expired.
const conversations = new Map<string, Message[]>();
const KEEP = 50;

export const UNKNOWN_CONVERSATION = "conversation not found";

export function hasConversation(id: string): boolean {
  return conversations.has(id);
}

function toMessages(input: InputItem[]): Message[] {
  return input.map((i): Message => {
    if (i.type === "function_call_output") return { role: "tool", tool_call_id: i.call_id, content: i.output ?? "" };
    const parts = (i.content ?? []).map((c) =>
      c.type === "input_image" ? { type: "image_url", image_url: { url: c.image_url } } : { type: "text", text: c.type === "input_file" ? `Attached file: ${c.file_url ?? `${c.filename} (this model cannot open it)`}` : (c.text ?? "") },
    );
    // Plain text where possible: some servers reject lists of parts for models without vision.
    return { role: "user", content: parts.every((p) => p.type === "text") ? parts.map((p) => ("text" in p ? p.text : "")).join("\n") : parts };
  });
}

export const PAGE_REMOVED = "(an older view of the page, removed: the latest one is below)";

// Every tool result carries the whole page, and without a stored conversation all of them are paid
// for again on every step. Older views are cut down to what happened, the result lines above the
// page. A few are kept: a task may compare what two pages said.
const KEEP_PAGES = Number(process.env.INTENT_AGENT_KEEP_PAGES ?? 3);

export function dropOldPages(messages: Message[], keep = KEEP_PAGES): Message[] {
  let seen = 0;
  return [...messages]
    .reverse()
    .map((m) => {
      if (typeof m.content !== "string" || (m.role !== "tool" && m.role !== "user")) return m;
      const at = m.content.search(/^PAGE "/m);
      if (at < 0 || ++seen <= keep) return m;
      return { ...m, content: `${m.content.slice(0, at)}${PAGE_REMOVED}` };
    })
    .reverse();
}

type ChatBody = {
  choices?: { message?: { content?: string | null; tool_calls?: ToolCall[] } }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number; prompt_tokens_details?: { cached_tokens?: number }; completion_tokens_details?: { reasoning_tokens?: number } };
};

// `send` posts a chat completions request and returns the parsed reply.
export async function chatResponse(body: Record<string, unknown>, send: (body: Record<string, unknown>) => Promise<unknown>): Promise<ApiResponse> {
  const previous = body.previous_response_id as string | undefined;
  const before = previous ? conversations.get(previous) : [];
  if (!before) throw new Error(UNKNOWN_CONVERSATION);
  const history = [...before, ...toMessages(body.input as InputItem[])];
  const tools = body.tools as { name: string; description: string; parameters: unknown }[] | undefined;
  const effort = (body.reasoning as { effort?: string } | undefined)?.effort;
  const reply = (await send({
    model: body.model,
    messages: [{ role: "system", content: body.instructions }, ...dropOldPages(history)],
    // Some servers refuse an empty list.
    ...(tools?.length ? { tools: tools.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.parameters } })) } : {}),
    ...(body.tool_choice ? { tool_choice: body.tool_choice } : {}),
    ...(effort ? { reasoning_effort: effort } : {}),
    max_tokens: typeof body.max_output_tokens === "number" ? body.max_output_tokens : 8192,
  })) as ChatBody;

  const message = reply.choices?.[0]?.message;
  if (!message) throw new Error(`${String(body.model)}: the reply had no message`);
  const calls = message.tool_calls ?? [];
  const id = `chat_${randomUUID()}`;
  conversations.set(id, [...history, { role: "assistant", content: message.content || (calls.length ? "" : "(empty)"), ...(calls.length ? { tool_calls: calls } : {}) }]);
  if (previous) conversations.delete(previous);
  while (conversations.size > KEEP) conversations.delete(conversations.keys().next().value!);

  const u = reply.usage;
  return {
    id,
    output: [
      ...(message.content?.trim() ? [{ type: "message" as const, content: [{ type: "output_text", text: message.content }] }] : []),
      ...calls.map((c) => ({ type: "function_call" as const, call_id: c.id, name: c.function.name, arguments: c.function.arguments })),
    ],
    usage: u && {
      input_tokens: u.prompt_tokens ?? 0,
      output_tokens: u.completion_tokens ?? 0,
      input_tokens_details: { cached_tokens: u.prompt_tokens_details?.cached_tokens ?? 0 },
      output_tokens_details: { reasoning_tokens: u.completion_tokens_details?.reasoning_tokens ?? 0 },
    },
  };
}
