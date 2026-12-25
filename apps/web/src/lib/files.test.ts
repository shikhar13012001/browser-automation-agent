import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "files-"));
process.env.INTENT_DATA_DIR = dir;

test("files are kept for their owner only, and only their own names can be read", async () => {
  const { keep, newFileName, read } = await import("./files");
  const name = newFileName("../../my résumé.pdf");
  assert.match(name, /^[0-9a-f-]{36}-[a-zA-Z0-9._-]+\.pdf$/);
  await keep(name, new File(["hello"], "x"));
  assert.equal(statSync(join(dir, "uploads", name)).mode & 0o077, 0);
  assert.equal(new TextDecoder().decode((await read(name)) as Uint8Array), "hello");
  for (const bad of ["../secret", "..%2fsecret", `${name}/../x`, newFileName("other.pdf")]) assert.equal(await read(bad), undefined, bad);
});

test("an uploaded page is a download, a picture is shown", async () => {
  const { headersFor, newFileName } = await import("./files");
  const page = headersFor(newFileName("evil.html"));
  assert.equal(page["Content-Type"], "application/octet-stream");
  assert.equal(page["Content-Disposition"], 'attachment; filename="evil.html"');
  assert.match(headersFor(newFileName("evil.svg"))["Content-Disposition"], /^attachment/);
  assert.equal(headersFor(newFileName("shot.PNG"))["Content-Type"], "image/png");
});
