import { NextRequest, NextResponse } from "next/server";
import { keep, newFileName } from "@/lib/files";

export async function POST(req: NextRequest) {
  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  if (!file || !(file instanceof File)) {
    return NextResponse.json({ error: "file is required (multipart/form-data)" }, { status: 400 });
  }
  const name = newFileName(file.name);
  try {
    await keep(name, file);
  } catch (err) {
    console.error("[uploads] could not store the file", err);
    return NextResponse.json({ error: "Could not store the file. It needs a private Vercel Blob store, or INTENT_DATA_DIR; see docs/DASHBOARD.md." }, { status: 500 });
  }
  return NextResponse.json({ url: `/api/files/${name}`, mime: file.type || "application/octet-stream", filename: file.name }, { status: 201 });
}
