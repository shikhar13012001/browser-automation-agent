import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { setConfigLayer } from "./config.js";
import { runDirect } from "./direct.js";
import { notFiled } from "./markers.js";
import { browserTool } from "./tool-client.js";

// A tester that follows a script: each reply is a tool call or a last answer. Returns what it was told.
async function tester(replies: (string | [string, object])[], maxSteps: number) {
  const told: string[] = [];
  let n = 0;
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const part of req) body += part;
    const last = (JSON.parse(body) as { messages: { role: string; content: unknown }[] }).messages.filter((m) => m.role === "user").at(-1)!;
    const said = typeof last.content === "string" ? last.content : JSON.stringify(last.content);
    if (told.at(-1) !== said) told.push(said);
    const r = replies[Math.min(n, replies.length - 1)];
    n++;
    const message = typeof r === "string" ? { content: r } : { content: null, tool_calls: [{ id: `c${n}`, type: "function", function: { name: r[0], arguments: JSON.stringify(r[1]) } }] };
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ choices: [{ message }], usage: { prompt_tokens: 1, completion_tokens: 1 } }));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  setConfigLayer({ provider: { fake: { options: { baseURL: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, apiKey: "none", directEngine: true } } }, agent: { browser: { maxSteps } } });
  const tool = browserTool("script");
  tool.tools = async () => ["state", "report_bug"].map((name) => ({ name, description: "", parameters: { type: "object", properties: {} } }));
  tool.call = async (name) => (name === "report_bug" ? "Filed as #1." : "Home");
  const r = await runDirect("fake/m", "Test it.", { sessionId: undefined } as never, () => {}, [], "script", true);
  server.close();
  return { told: told.slice(1), output: r.output };
}
const list = (...titles: string[]) => JSON.stringify({ summary: "s", findings: titles.map((title) => ({ title, category: "bug" })) });

test("a tester is told to file before its steps run out, once", async () => {
  const { told } = await tester([["state", {}]], 14);
  assert.equal(told.filter((t) => /10 steps are left/.test(t)).length, 1);
});

test("a bug that is only in the final list is asked for once, a filed one never", async () => {
  const { told, output } = await tester([["report_bug", { title: "Total is wrong" }], list("Total is wrong", "Pin does nothing"), list("Total is wrong", "Pin does nothing"), list("Total is wrong", "Pin does nothing")], 60);
  const asked = told.filter((t) => /never filed/.test(t));
  assert.equal(asked.length, 1);
  assert.match(asked[0], /Pin does nothing/);
  assert.doesNotMatch(asked[0], /Total is wrong/);
  assert.match(output, /Pin does nothing/);
});

test("a listed bug that was filed is not reported twice", () => {
  assert.deepEqual(notFiled([{ title: "Total is wrong." }, { title: "Pin does nothing" }, {}], ["total is  wrong"]), [{ title: "Pin does nothing" }]);
  assert.deepEqual(notFiled(undefined, []), []);
});
