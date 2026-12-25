// Files attached to a task are private to the dashboard. The daemon fetches them with its own login and
// sends the content along, so neither the model provider nor anybody else needs an address to them.
const TYPES: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", pdf: "application/pdf", txt: "text/plain", md: "text/markdown", csv: "text/csv", json: "application/json", html: "text/html" };

export async function loadAttachments(urls: string[], dashboard: string, headers: Record<string, string>): Promise<string[]> {
  return Promise.all(urls.map(async (url) => {
    // Only the dashboard's own files get its login. Other addresses stay addresses.
    if (!url.startsWith("/api/files/")) return url;
    const res = await fetch(new URL(url, dashboard), { headers });
    if (!res.ok) throw new Error(`Could not load the attached file (HTTP ${res.status})`);
    const name = url.split("/").pop()!.slice(37);
    const mime = TYPES[name.split(".").pop()!.toLowerCase()] ?? "application/octet-stream";
    return `data:${mime};name=${encodeURIComponent(name)};base64,${Buffer.from(await res.arrayBuffer()).toString("base64")}`;
  }));
}

export function readData(url: string): { mime: string; name: string; url: string; text?: string } {
  const [, mime, name, data] = /^data:([^;,]+)(?:;name=([^;,]*))?;base64,(.*)$/s.exec(url) ?? [];
  if (!mime) return { mime: "application/octet-stream", name: "file", url };
  const text = /^text\/|\/json$/.test(mime) ? Buffer.from(data, "base64").toString("utf8") : undefined;
  return { mime, name: decodeURIComponent(name ?? "file"), url: `data:${mime};base64,${data}`, ...(text === undefined ? {} : { text }) };
}
