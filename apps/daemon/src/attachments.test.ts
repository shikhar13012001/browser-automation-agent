import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { loadAttachments, readData } from "./attachments.js";

test("attached files are fetched with the dashboard's login, and only from the dashboard", async () => {
  const asked: string[] = [];
  const server = createServer((req, res) => {
    asked.push(`${req.url} ${req.headers.authorization}`);
    res.writeHead(req.headers.authorization === "Bearer s" ? 200 : 401).end("name,mail\nAda,ada@example.com");
  }).listen(0);
  const at = `http://localhost:${(server.address() as AddressInfo).port}`;
  const file = "/api/files/0f0fda89-1b8f-441b-9e3e-c5816934229e-people list.csv".replace(" ", "_");
  const [loaded, elsewhere] = await loadAttachments([file, "https://example.com/cv.pdf"], at, { Authorization: "Bearer s" });
  assert.deepEqual(readData(loaded), { mime: "text/csv", name: "people_list.csv", url: `data:text/csv;base64,${Buffer.from("name,mail\nAda,ada@example.com").toString("base64")}`, text: "name,mail\nAda,ada@example.com" });
  assert.equal(elsewhere, "https://example.com/cv.pdf");
  assert.deepEqual(asked, [`${file} Bearer s`]);
  await assert.rejects(loadAttachments([file], at, {}), /HTTP 401/);
  server.close();
});
