import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { get, put } from "@vercel/blob";

// Attached files and screenshots. They can show anything that was on the user's screen, so nothing hands out
// an address that works without signing in: the dashboard keeps /api/files/<name> and serves it itself.
const FOLDER = process.env.INTENT_DATA_DIR ? join(process.env.INTENT_DATA_DIR, "uploads") : undefined;
// A Blob store is private or public for good, chosen when it is made. "public" keeps an older store working.
const ACCESS = process.env.BLOB_ACCESS === "public" ? "public" : "private";

const NAME = /^[0-9a-f-]{36}-[a-zA-Z0-9._-]{1,120}$/;
export const isFileName = (name: string): boolean => NAME.test(name);

export function newFileName(original: string): string {
  return `${crypto.randomUUID()}-${original.replace(/[^a-zA-Z0-9._-]/g, "_").slice(-120) || "file"}`;
}

export async function keep(name: string, file: File): Promise<void> {
  if (FOLDER) {
    await mkdir(FOLDER, { recursive: true, mode: 0o700 });
    await writeFile(join(FOLDER, name), Buffer.from(await file.arrayBuffer()), { mode: 0o600 });
  } else await put(name, file, { access: ACCESS });
}

export async function read(name: string): Promise<BodyInit | undefined> {
  if (!isFileName(name)) return undefined;
  if (FOLDER) return readFile(join(FOLDER, name)).then((b) => new Uint8Array(b), () => undefined);
  const found = await get(name, { access: ACCESS });
  return found?.statusCode === 200 ? found.stream : undefined;
}

// Only pictures are shown in the browser. Anything else, such as an HTML file, is a download, so an uploaded
// page cannot run as part of the dashboard.
const PICTURES: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp" };
export function headersFor(name: string): Record<string, string> {
  const picture = PICTURES[name.split(".").pop()!.toLowerCase()];
  return {
    "Content-Type": picture ?? "application/octet-stream",
    "Content-Disposition": picture ? "inline" : `attachment; filename="${name.slice(37)}"`,
    "Content-Security-Policy": "default-src 'none'; sandbox",
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": "private, max-age=3600",
  };
}
