import { NextRequest, NextResponse } from "next/server";
import { createFlow, listFlows } from "@/lib/store";

export async function GET() {
  return NextResponse.json(await listFlows());
}

// Saves what a finished task did as a flow that can be replayed.
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  const name = typeof body?.name === "string" ? body.name.trim() : "";
  if (!name || name.length > 80 || typeof body.taskId !== "string" || !/^[0-9a-f-]{36}$/i.test(body.taskId)) {
    return NextResponse.json({ error: "name (max 80 chars) and taskId are required" }, { status: 400 });
  }
  try {
    const flow = await createFlow(name, body.taskId);
    return flow ? NextResponse.json(flow, { status: 201 }) : NextResponse.json({ error: `There is already a flow called "${name}"` }, { status: 409 });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "Could not save the flow" }, { status: 400 });
  }
}
