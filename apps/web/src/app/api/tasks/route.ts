import { NextRequest, NextResponse } from "next/server";
import { flowVars, type Vars } from "@intent-agent/protocol/flow";
import { createTask, getFlow, listTasks, type TaskMode } from "@/lib/store";

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  if (body && typeof body.flowId === "string") return runFlow(body);
  if (!body || typeof body.prompt !== "string" || body.prompt.length === 0) {
    return NextResponse.json({ error: "prompt is required" }, { status: 400 });
  }
  if (body.mode !== undefined && body.mode !== "standard" && body.mode !== "qa") {
    return NextResponse.json({ error: "mode must be 'standard' or 'qa'" }, { status: 400 });
  }
  const task = await createTask(body.prompt, {
    continuesTaskId: typeof body.continueFrom === "string" ? body.continueFrom : undefined,
    attachments: Array.isArray(body.attachments) ? body.attachments.filter((a: unknown) => typeof a === "string") : undefined,
    mode: body.mode as TaskMode | undefined,
    outputSchema: typeof body.outputSchema === "string" && body.outputSchema.trim() ? body.outputSchema : undefined,
    requireApproval: typeof body.requireApproval === "boolean" ? body.requireApproval : undefined,
  });
  return NextResponse.json(task, { status: 201 });
}

// Queues a replay of a saved flow.
async function runFlow(body: { flowId: string; vars?: unknown; mode?: unknown; requireApproval?: unknown }) {
  const flow = /^[0-9a-f-]{36}$/i.test(body.flowId) ? await getFlow(body.flowId) : undefined;
  if (!flow) return NextResponse.json({ error: "flow not found" }, { status: 404 });
  const given = (body.vars ?? {}) as Record<string, unknown>;
  const names = flowVars(flow.definition);
  const missing = names.filter((n) => typeof given[n] !== "string" || !given[n]);
  if (missing.length) return NextResponse.json({ error: `Missing values: ${missing.join(", ")}` }, { status: 400 });
  const vars: Vars = Object.fromEntries(names.map((n) => [n, given[n] as string]));
  const task = await createTask(`Replay: ${flow.name}`, {
    flowId: flow.id,
    vars,
    mode: body.mode === "qa" ? "qa" : undefined,
    requireApproval: body.requireApproval === true,
  });
  return NextResponse.json(task, { status: 201 });
}

export async function GET() {
  return NextResponse.json(await listTasks());
}
