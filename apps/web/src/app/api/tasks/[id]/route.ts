import { NextRequest, NextResponse } from "next/server";
import { parseFlow, type Flow, type ReplayReport } from "@intent-agent/protocol/flow";
import { getTask, updateTask } from "@/lib/store";

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const task = await getTask(id);
  if (!task) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }
  return NextResponse.json(task);
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const body = await req.json().catch(() => null);
  if (!body) {
    return NextResponse.json({ error: "invalid JSON" }, { status: 400 });
  }
  let recording: Flow | undefined;
  if (body.recording) {
    try {
      recording = parseFlow(body.recording);
    } catch (err) {
      // The result matters more than its recording.
      console.error(`[tasks] ignoring the recording of ${id}`, err);
    }
  }
  const task = await updateTask(id, {
    status: body.status,
    output: body.output,
    ...(typeof body.sessionId === "string" ? { sessionId: body.sessionId } : {}),
    ...(typeof body.attentionScreenshotUrl === "string" ? { attentionScreenshotUrl: body.attentionScreenshotUrl } : {}),
    ...(typeof body.model === "string" ? { model: body.model } : {}),
    ...(body.usage && typeof body.usage === "object"
      ? {
          inputTokens: Number(body.usage.inputTokens) || 0,
          outputTokens: Number(body.usage.outputTokens) || 0,
          cost: Number(body.usage.cost) || 0,
        }
      : {}),
    ...(body.resultJson !== undefined && body.resultJson !== null ? { resultJson: body.resultJson } : {}),
    ...(recording ? { recording } : {}),
    ...(body.replay && typeof body.replay === "object" ? { replay: body.replay as ReplayReport } : {}),
  });
  if (!task) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }
  return NextResponse.json(task);
}
