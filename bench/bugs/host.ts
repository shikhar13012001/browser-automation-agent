// Serves the practice products and starts a headless Chrome of its own, on ports next to each other.
import { createServer } from "node:http";
import { launchChrome } from "../../apps/daemon/src/chrome.js";
import { serve } from "./apps.js";

export async function start(port: number): Promise<{ stop: () => void }> {
  const server = createServer((req, res) => {
    const html = serve(new URL(req.url ?? "/", "http://x").pathname);
    res.writeHead(html ? 200 : 404, { "content-type": "text/html; charset=utf-8" }).end(html ?? "not found");
  });
  await new Promise<void>((r) => server.listen(port, "127.0.0.1", r));
  const chrome = await launchChrome(port + 1);
  return { stop: () => (chrome.stop(), server.close()) };
}
