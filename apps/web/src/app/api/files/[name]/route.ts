import { NextRequest, NextResponse } from "next/server";
import { headersFor, read } from "@/lib/files";

export async function GET(_req: NextRequest, { params }: { params: Promise<{ name: string }> }) {
  const { name } = await params;
  const body = await read(name);
  return body === undefined ? NextResponse.json({ error: "not found" }, { status: 404 }) : new NextResponse(body, { headers: headersFor(name) });
}
