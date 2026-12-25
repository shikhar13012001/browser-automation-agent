// A stand-in for the model that answers from a recording. Everything else in the demo is the real thing:
// the browser, the testers' steps, the replays and the checks all happen when you run it.
//
// Replies are looked up by what was asked first and by how many replies came before, so testers that run
// side by side can't get each other's. If the page has changed since the recording, the recorded steps
// fail on it like any wrong step would; nothing is made up to cover for it.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";

type Message = { role: string; content?: unknown };
type Reply = { message: unknown; usage: unknown };

// The prompt names the day and the time zone, which would tie the recording to where and when it was made.
const TODAY = /\n*Today is [^\n]*\(time zone [^)\n]*\)\./;

export function keyOf(messages: Message[]): string {
  const first = messages.filter((m) => m.role === "system" || m.role === "user").slice(0, 2);
  const turn = messages.filter((m) => m.role === "assistant").length;
  return `${createHash("sha256").update(JSON.stringify(first.map((m) => String(m.content).replace(TODAY, "")))).digest("hex").slice(0, 16)}:${turn}`;
}

// `send` asks a real model for the replies the file does not have yet, and adds them.
export async function recordedModel(file: string, port: number, send?: (body: object) => Promise<Record<string, unknown>>): Promise<{ stop: () => void; missing: () => number }> {
  const replies: Record<string, Reply> = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
  let missing = 0;
  const server = createServer(async (req, res) => {
    let raw = "";
    for await (const c of req) raw += c;
    const body = JSON.parse(raw) as { messages: Message[]; tools?: unknown[] };
    const key = keyOf(body.messages);
    if (send && !replies[key]) {
      const r = (await send(body)) as { choices: { message: Record<string, unknown> }[]; usage: unknown };
      const { role, content, tool_calls } = r.choices[0].message;
      replies[key] = { message: { role, content, ...(tool_calls ? { tool_calls } : {}) }, usage: r.usage };
      writeFileSync(file, JSON.stringify(replies, null, 1) + "\n");
    }
    const reply = replies[key];
    // Only the testers' questions count. How far a bug is shortened depends on the machine's speed, and a
    // review of steps nobody recorded a reply for just leaves the longer ones in the report.
    if (!reply && body.tools?.length) missing++;
    res.writeHead(reply ? 200 : 400, { "content-type": "application/json" }).end(JSON.stringify(reply ? { choices: [{ message: reply.message }], usage: reply.usage } : { error: { message: "the recording has no reply for this question" } }));
  });
  await new Promise<void>((r) => server.listen(port, "127.0.0.1", r));
  return { stop: () => server.close(), missing: () => missing };
}
