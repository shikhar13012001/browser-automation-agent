import { readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Finding } from "@intent-agent/protocol/finding";
import { buildFlow, type Flow, type RecordEntry, type Vars } from "@intent-agent/protocol/flow";

// The browser tool writes each successful action here while a task runs (packages/browser-mcp/src/
// recorder.ts); a finished task's file becomes the flow it can be replayed from. The tool inherits
// this process's environment under both engines, so setting the switch here covers both.
// INTENT_AGENT_RECORD=0 turns it off.
if (process.env.INTENT_AGENT_RECORD === "0") delete process.env.INTENT_BROWSER_RECORD;
else process.env.INTENT_BROWSER_RECORD = "1";

const fileFor = (worker: string, name = "recording") => join(process.env.INTENT_BROWSER_DIR ?? join(tmpdir(), "intent-browser"), worker ? `${name}-${worker}.jsonl` : `${name}.jsonl`);

export async function clearRecording(worker: string): Promise<void> {
  await rm(fileFor(worker), { force: true }).catch(() => {});
  await rm(fileFor(worker, "findings"), { force: true }).catch(() => {});
}

// The bugs the agent filed while testing, in order.
export async function readFindings(worker: string): Promise<Finding[]> {
  const text = await readFile(fileFor(worker, "findings"), "utf8").catch(() => "");
  return text.split("\n").filter(Boolean).map((line) => JSON.parse(line) as Finding);
}

export async function readRecording(worker: string, since = 0): Promise<RecordEntry[]> {
  const text = await readFile(fileFor(worker), "utf8").catch(() => "");
  return text.split("\n").flatMap((line) => {
    try {
      const e = JSON.parse(line) as RecordEntry;
      return e.at >= since ? [e] : [];
    } catch {
      return []; // the empty last line, or one cut off by a crash
    }
  });
}

export async function recordedFlow(worker: string, vars: Vars = {}): Promise<Flow | undefined> {
  return buildFlow(await readRecording(worker), vars);
}
