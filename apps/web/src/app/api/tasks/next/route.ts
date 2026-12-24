import { NextRequest, NextResponse } from "next/server";
import { claimNextTask, getFlow, touchDevice } from "@/lib/store";

export async function GET(req: NextRequest) {
  const deviceId = req.nextUrl.searchParams.get("device");
  if (!deviceId) {
    return NextResponse.json({ error: "device query param is required" }, { status: 400 });
  }
  await touchDevice(deviceId);

  const task = await claimNextTask(deviceId);
  if (!task) {
    return new NextResponse(null, { status: 204 });
  }
  // A replay gets the flow as it is now, so an edit applies to tasks that are already queued.
  return NextResponse.json(task.flowId ? { ...task, flow: (await getFlow(task.flowId))?.definition } : task);
}
