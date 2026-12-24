import assert from "node:assert/strict";
import { test } from "node:test";
import { chatResponse, dropOldPages, PAGE_REMOVED } from "./chat-api.js";
import { splitModel } from "./config.js";
import { startUrl } from "./direct.js";

test("startUrl only takes an address the task tells it to go to", () => {
  assert.equal(startUrl("Go to http://a.test/x and buy a lamp"), "http://a.test/x");
  assert.equal(startUrl("https://a.test/job.\nApply to this"), "https://a.test/job");
  assert.equal(startUrl("<context>see https://me.test</context>\n\nOpen https://a.test"), "https://a.test");
  assert.equal(startUrl("Post the link https://a.test on my page"), undefined);
  assert.equal(startUrl("Do not open https://a.test"), undefined);
  assert.equal(startUrl("Compare https://a.test and https://b.test"), undefined);
});

test("splitModel keeps slashes in the model's own name", () => {
  assert.deepEqual(splitModel("nvidia/nvidia/nemotron"), ["nvidia", "nvidia/nemotron"]);
  assert.deepEqual(splitModel("openai/gpt-6-luna"), ["openai", "gpt-6-luna"]);
});

test("dropOldPages keeps what happened and the newest pages", () => {
  const tool = (content: string) => ({ role: "tool" as const, content, tool_call_id: "x" });
  const got = dropOldPages([tool('PAGE "A" u\n[1] a'), tool('ok  clicked [1]\n\nPAGE "B" u\n[2] b'), tool("Error: nope"), tool('ok  clicked [2]\n\nPAGE "C" u')], 1).map((m) => m.content);
  assert.deepEqual(got, [PAGE_REMOVED, `ok  clicked [1]\n\n${PAGE_REMOVED}`, "Error: nope", 'ok  clicked [2]\n\nPAGE "C" u']);
});

test("a chat provider gets the whole conversation, and tool calls come back in the engine's shape", async () => {
  const sent: Record<string, unknown>[] = [];
  const call = { id: "c1", type: "function", function: { name: "open", arguments: '{"url":"u"}' } };
  const send = async (b: Record<string, unknown>) => (sent.push(b), { choices: [{ message: sent.length === 1 ? { content: null, tool_calls: [call] } : { content: "done" } }], usage: { prompt_tokens: 10, completion_tokens: 2 } });
  const base = { model: "m", instructions: "sys", tools: [], reasoning: { effort: "low" } };
  const a = await chatResponse({ ...base, input: [{ role: "user", content: [{ type: "input_text", text: "hi" }] }] }, send);
  assert.deepEqual(a.output, [{ type: "function_call", call_id: "c1", name: "open", arguments: '{"url":"u"}' }]);
  const b = await chatResponse({ ...base, previous_response_id: a.id, input: [{ type: "function_call_output", call_id: "c1", output: "ok" }] }, send);
  assert.equal(sent[1].reasoning_effort, "low");
  assert.deepEqual((sent[1].messages as { role: string }[]).map((m) => m.role), ["system", "user", "assistant", "tool"]);
  assert.deepEqual(b.output, [{ type: "message", content: [{ type: "output_text", text: "done" }] }]);
});
