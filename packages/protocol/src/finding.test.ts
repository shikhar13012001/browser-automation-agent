import assert from "node:assert/strict";
import { test } from "node:test";
import { contradiction, hasEvidence, pieces, quoted, type Seen } from "./finding.js";
import { playwrightTest } from "./playwright.js";

const seen: Seen = { url: "u", heading: "Basket", text: "Subtotal\n£45.50\nBooking fee (5%)\n£2.28", fields: [{ label: "City *", value: "Pune" }], changed: true };

test("a quote matches whole words and numbers, whatever the spacing", () => {
  assert.ok(quoted("Subtotal · £45.50", seen.text));
  assert.ok(quoted("booking fee (5%) £2.28", seen.text));
  assert.ok(!quoted("£45", seen.text), "£45 is not shown by £45.50");
  assert.ok(!quoted("£45.5", seen.text));
  assert.ok(!quoted("Sub", seen.text));
  assert.ok(!quoted("", seen.text));
  assert.ok(quoted("Subtotal\n£45.50", seen.text), "every line has to be there");
  assert.ok(!quoted("Subtotal\n£99", seen.text));
  assert.ok(!quoted("£45.50\nSubtotal", seen.text), "in that order");
  assert.equal(pieces('## Your basket / - Winter Choir / [76] textbox:number "Tickets" = "1" / - £9.00 / [77] button "Remove"'), "Your basket\nWinter Choir\nTickets\n£9.00\nRemove");
  assert.equal(pieces("- Winter Choir · £9.00"), "Winter Choir\n£9.00");
  assert.equal(pieces("Night Trains · £120.00 ... Total ; £117.60"), "Night Trains\n£120.00\nTotal\n£117.60");
});

test("evidence is held against the page", () => {
  assert.equal(contradiction({ shows: "Subtotal £45.50" }, seen), "");
  assert.match(contradiction({ shows: "Subtotal £99" }, seen), /does not say/);
  assert.equal(contradiction({ missing: "Total" }, seen), "");
  assert.match(contradiction({ missing: "Subtotal" }, seen), /does say/);
  assert.equal(contradiction({ field: "city", holds: "Pune" }, seen), "");
  assert.match(contradiction({ field: "City", holds: "" }, seen), /holds "Pune"/);
  assert.match(contradiction({ field: "Town", holds: "" }, seen), /no field/);
  assert.match(contradiction({ noEffect: true }, seen), /did change/);
});

test("an empty field is evidence, no evidence is not", () => {
  assert.ok(hasEvidence({ field: "City", holds: "" }));
  assert.ok(!hasEvidence({ field: "City" }));
  assert.ok(!hasEvidence({}));
  assert.ok(!hasEvidence(undefined));
});

test("the exported test checks for the fixed product and keeps secrets out", () => {
  const code = playwrightTest({
    title: 'Fee is "wrong"',
    evidence: { shows: "Fee (5%) £3.04" },
    proof: { verdict: "proven", why: "", replays: { seen: 2, tried: 2 }, ms: 0, flow: { version: 1, checks: [], steps: [{ do: "open", value: "http://a.test" }, { do: "fill", target: { kind: "textbox", label: "Password" }, value: "{{secret:shop password}}" }, { do: "click", target: { kind: "button", label: "Buy", near: "Paper Moons £38.00 Buy" } }] } },
  })!;
  assert.match(code, /not\.toContainText\(\/\\bFee\\s\*\\\(5%\\\)\\s\*£3\\\.04\(\?!/);
  assert.match(code, /process\.env\.SHOP_PASSWORD/);
  assert.match(code, /row\(page, \/\\bPaper/);
  assert.equal(playwrightTest({ title: "x" }), undefined);
});
