import { NextRequest, NextResponse } from "next/server";
import { parseFlow, type Flow } from "@intent-agent/protocol/flow";
import { acceptRepair, deleteFlow, updateFlow } from "@/lib/store";

const UUID = /^[0-9a-f-]{36}$/i;

// { definition } saves an edited flow; { fromTask } takes over the version a replay repaired.
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const body = await req.json().catch(() => null);
  if (!UUID.test(id) || !body) return NextResponse.json({ error: "invalid request" }, { status: 400 });
  if (typeof body.fromTask === "string" && UUID.test(body.fromTask)) {
    const flow = await acceptRepair(id, body.fromTask);
    if (flow === "changed") return NextResponse.json({ error: "The flow was changed after this replay started. Run it again to get a repair of the current version." }, { status: 409 });
    return flow ? NextResponse.json(flow) : NextResponse.json({ error: "not found" }, { status: 404 });
  }
  let definition: Flow;
  try {
    definition = parseFlow(body.definition);
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "invalid flow" }, { status: 400 });
  }
  const flow = await updateFlow(id, definition);
  return flow ? NextResponse.json(flow) : NextResponse.json({ error: "not found" }, { status: 404 });
}

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!UUID.test(id)) return NextResponse.json({ error: "invalid id" }, { status: 400 });
  return (await deleteFlow(id)) ? new NextResponse(null, { status: 204 }) : NextResponse.json({ error: "not found" }, { status: 404 });
}
