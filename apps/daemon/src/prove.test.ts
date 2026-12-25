import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import type { FlowStep } from "@intent-agent/protocol/flow";
import { setConfigLayer } from "./config.js";
import { buildPrompt } from "./markers.js";
import { deadClick, neverSeen, onlyAName, overruled, readQuoteCheck, readVerdict, review, shorten, usable, withoutNote } from "./prove.js";

const steps = (names: string): FlowStep[] => [...names].map((label) => ({ do: label === "o" ? "open" : "click", target: { kind: "button", label } }));
const names = (s: FlowStep[]) => s.map((x) => x.target!.label).join("");

test("shortening keeps only the steps the bug needs", async () => {
  let tries = 0;
  const got = await shorten(steps("oabcdefgz"), async (s) => (tries++, names(s).includes("c") && names(s).includes("f")));
  assert.equal(names(got), "ocfz");
  assert.ok(tries <= 16, `${tries} tries`);
});

test("the first and last step always stay", async () => {
  const seen: string[] = [];
  const got = await shorten(steps("oabz"), async (s) => (seen.push(names(s)), true));
  assert.equal(names(got), "oz");
  assert.ok(seen.every((s) => s.startsWith("o") && s.endsWith("z")));
});

test("nothing is dropped when every step matters, or when there is nothing to drop", async () => {
  assert.equal(names(await shorten(steps("oabz"), async () => false)), "oabz");
  assert.equal(names(await shorten(steps("oz"), async () => assert.fail("nothing to try"))), "oz");
});

test("only testers with the tool are told to file bugs", () => {
  assert.match(buildPrompt("x", { mode: "qa" }), /report_bug/);
  assert.doesNotMatch(buildPrompt("x", { mode: "qa", plain: true }), /report_bug/);
});

test("words that were never on a page are named", () => {
  const entries = [
    { type: "page" as const, at: 1, page: { url: "", heading: "", text: "Night Trains\n£120.00", errors: [], dialogs: [] } },
    { type: "step" as const, at: 2, step: { do: "fill" as const, value: "ana+shows@example.com" } },
    { type: "page" as const, at: 9, page: { url: "", heading: "", text: "Midnight Revue", errors: [], dialogs: [] } },
  ];
  assert.deepEqual(neverSeen({ at: 5, evidence: { missing: "Midnight Revue" } }, entries), ["Midnight Revue"]);
  assert.deepEqual(neverSeen({ at: 5, evidence: { missing: "Night Trains" } }, entries), []);
  assert.deepEqual(neverSeen({ at: 5, evidence: { missing: "ana+shows@example.com" } }, entries), []);
});

test("a tester's note after something that was typed is not part of the quote", () => {
  const entries = [
    { type: "step" as const, at: 2, step: { do: "fill" as const, value: "ana+shows@example.com" } },
    { type: "page" as const, at: 3, page: { url: "", heading: "", text: "Basket (2 items)", errors: [], dialogs: [] } },
  ];
  const clean = (missing: string) => withoutNote({ evidence: { missing, shows: "x" } }, entries);
  assert.deepEqual(clean("ana+shows@example.com (the email actually entered)"), { missing: "ana+shows@example.com", shows: "x" });
  assert.equal(clean("Basket (2 items)").missing, "Basket (2 items)");
  assert.equal(clean("Total (3 items)").missing, "Total (3 items)");
});

test("a verdict is read even from broken JSON", () => {
  assert.deepEqual(readVerdict('{"verdict": "bug", "why": The address was changed.}'), { bug: true, why: "The address was changed." });
  assert.deepEqual(readVerdict('```json\n{"verdict":"not_a_bug","why":"The page says so."}\n```'), { bug: false, why: "The page says so." });
  assert.deepEqual(readVerdict('{"verdict": "not_a_bug", "why": "They chose "All", not Leeds."}'), { bug: false, why: 'They chose "All", not Leeds.' });
  assert.equal(readVerdict("I would call this a bug."), undefined);
});

test("the answer about a quote is read, with or without a better one", () => {
  assert.deepEqual(readQuoteCheck('{"corrected":"Total £12","evidence":"gone","shows":null}'), { gone: true, corrected: "Total £12" });
  assert.deepEqual(readQuoteCheck('```json\n{"corrected":"£12","evidence":"stays","shows":"Total £15","missing":""}\n```'), { gone: false, corrected: "£12", better: { shows: "Total £15" } });
  assert.deepEqual(readQuoteCheck('{"corrected": £12, "evidence": "stays"'), { gone: false, corrected: "" });
  assert.equal(readQuoteCheck("It would be gone."), undefined);
});

test("a better quote has to be on the page, new, and not made up", () => {
  const page = "New order\nDelete line 1\nTotal\n£15.00";
  const known = () => [];
  assert.deepEqual(usable({ shows: "Total £15.00" }, { shows: "Delete line 1" }, page, known), { shows: "Total £15.00" });
  assert.equal(usable({ shows: "Total £12.00" }, { shows: "Delete line 1" }, page, known), undefined);
  assert.equal(usable({ shows: "Delete line 1" }, { shows: "Delete line 1" }, page, known), undefined);
  assert.deepEqual(usable({ missing: "Delete line 2" }, {}, page, known), { missing: "Delete line 2" });
  assert.equal(usable({ missing: "£15.00" }, {}, page, known), undefined);
  assert.equal(usable({ missing: "Saved!" }, {}, page, () => ["Saved!"]), undefined);
});

test("a quote that is part of the corrected text is not gone, whatever the model says", () => {
  const cut = overruled({ gone: true, corrected: "Phone: +44 113 496 0505" }, { shows: "Phone: +44 113 496" });
  assert.deepEqual(cut, { gone: false, corrected: "Phone: +44 113 496 0505", better: { missing: "Phone: +44 113 496 0505" } });
  assert.equal(overruled({ gone: true, corrected: "Total £12.00" }, { shows: "Total £15.00" }).gone, true);
  assert.equal(overruled({ gone: true, corrected: "Total £12.00" }, { shows: "Add" }, true).gone, false);
  assert.ok(onlyAName({ shows: "Delete line 1" }, [{ do: "click", target: { kind: "button", label: "Delete line 1" } }]));
  assert.ok(!onlyAName({ shows: "Total £15.00" }, [{ do: "click", target: { kind: "button", label: "Delete line 1" } }]));
});

test("a button quoted because it does nothing is judged by what the click did", () => {
  const click = (label: string): FlowStep => ({ do: "click", target: { kind: "button", label } });
  const same = { changed: false };
  assert.ok(deadClick({ shows: "Cancel hold" }, [click("Catalogue"), click("Cancel hold")], same));
  // The page changed, so the report is about something else.
  assert.ok(!deadClick({ shows: "Cancel hold" }, [click("Cancel hold")], { changed: true }));
  // Another button than the last one, or a quote that says more than a name.
  assert.ok(!deadClick({ shows: "Cancel hold" }, [click("Cancel hold"), click("My books")], same));
  assert.ok(!deadClick({ shows: "Moss Cancel hold" }, [click("Cancel hold")], same));
});

test("the reviewer is told what the tester was asked to check", async () => {
  let asked = "";
  const server = createServer(async (req, res) => {
    for await (const part of req) asked += part;
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ choices: [{ message: { content: '{"verdict": "bug", "why": "w"}' } }], usage: {} }));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  setConfigLayer({ provider: { fake: { options: { baseURL: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, apiKey: "none", directEngine: true } } } });
  const r = await review("fake/m", { title: "t", evidence: { missing: "Sign up" } }, steps("oa"), { before: "", after: "Home" }, { about: "A forum.", goal: "FT-01: A visitor can sign up." });
  server.close();
  assert.equal(r.bug, true);
  assert.match(asked, /A forum\./);
  assert.match(asked, /FT-01: A visitor can sign up\./);
});
