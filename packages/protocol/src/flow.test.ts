import { test } from "node:test";
import assert from "node:assert/strict";
import { buildFlow, fillVars, flowSecrets, flowVars, isIrreversible, matches, mergeFlows, parameterize, parseFlow, samePage, secretEnvName, withStart, type RecordEntry } from "./flow.js";

const step = (s: Extract<RecordEntry, { type: "step" }>["step"], raw?: string): RecordEntry => ({ type: "step", at: 1, step: s, raw });
const field = (label: string) => ({ kind: "textbox", label });

test("parameterize puts variables back, and leaves short accidental matches alone", () => {
  const vars = { city: "Pune", remote: "Yes", company: "Acme", parent: "Acme Holdings" };
  assert.equal(parameterize("pune", vars), "{{city}}");
  assert.equal(parameterize("Why Acme Holdings, not Acme?", vars), "Why {{parent}}, not {{company}}?");
  assert.equal(parameterize("Yes, I agree", vars), "Yes, I agree");
  assert.equal(parameterize("Acmeville", vars), "Acmeville");
  // The same value twice: the field's label decides.
  assert.equal(parameterize("2", { adults: "2", rooms: "2" }, "Number of rooms"), "{{rooms}}");
  // A variable called like another one's value is not replaced twice.
  assert.equal(parameterize("Pune city", { city: "Pune", place: "city" }), "{{city}} {{place}}");
});

test("fillVars refuses to leave a gap", () => {
  assert.equal(fillVars("{{a}} and {{ b }}", { a: "1", b: "$&" }), "1 and $&");
  assert.throws(() => fillVars("{{a}}", {}), /no value/);
  assert.throws(() => fillVars("{{constructor}}", {}), /no value/);
  assert.throws(() => fillVars("{{secret:my shop}}", {}), /INTENT_SECRET_MY_SHOP/);
  assert.equal(secretEnvName("acme.com Password"), "INTENT_SECRET_ACME_COM_PASSWORD");
});

test("matches treats * as a wildcard and everything else literally", () => {
  assert.ok(matches("Order *.", "Your order  NW-1 (new)."));
  assert.ok(!matches("a.c", "abc"));
  assert.ok(matches("/orders/*", "/orders/12", true));
  assert.ok(!matches("/orders/*", "/x/orders/12", true));
});

test("samePage ignores ids in the path but not the path itself", () => {
  assert.ok(samePage("https://a.com/orders/1041?x=1", "https://a.com/orders/1187"));
  assert.ok(!samePage("https://a.com/account", "https://a.com/login"));
  assert.ok(!samePage("https://a.com/x", "https://b.com/x"));
});

test("isIrreversible flags committing buttons, not links or neighbours", () => {
  for (const l of ["Submit application", "Pay now", "Delete", "Place your order", "Cancel subscription"]) assert.ok(isIrreversible("button", l), l);
  for (const l of ["Next", "Cancel", "Apply filters", "Postcode lookup", "Sender"]) assert.ok(!isIrreversible("button", l), l);
  assert.ok(!isIrreversible("link", "Book a demo"));
});

test("buildFlow collapses corrections, marks steps and derives checks", () => {
  const f = buildFlow(
    [
      step({ do: "open", value: "https://shop.test/start" }),
      step({ do: "click", target: { kind: "button", label: "Accept all cookies" } }),
      step({ do: "fill", target: field("Name"), value: "Ash" }),
      step({ do: "fill", target: field("Name"), value: "Asha" }),
      // The model asked for "India"; the row said so too, so the variable wins over the option's wording.
      step({ do: "select", target: { kind: "select", label: "Country" }, value: "+91 India" }, "India"),
      step({ do: "click", target: { kind: "button", label: "Submit" }, changed: true }),
      { type: "page", at: 2, page: { url: "https://shop.test/orders/88123", heading: "Order NW-ABCDEF received", text: "Order NW-ABCDEF received\nThank you, Asha.\nOther text", errors: ["Please fix 2 fields"] } },
    ],
    { name: "Asha", country: "India" },
  )!;
  assert.deepEqual(f.steps.map((s) => s.value), ["https://shop.test/start", undefined, "{{name}}", "{{country}}", undefined]);
  assert.ok(f.steps[1].optional && f.steps[4].gate);
  assert.deepEqual(f.checks, [
    { type: "url", value: "/orders/*" },
    { type: "text", value: "Order * received" },
    { type: "text", value: "Thank you, {{name}}." },
  ]);
  assert.deepEqual(f.errors, ["Please fix * fields"]);
  assert.deepEqual(f.defaults, { name: "Asha", country: "India" });
  assert.deepEqual(flowVars(f).sort(), ["country", "name"]);
  assert.equal(buildFlow([]), undefined);
});

test("withStart and mergeFlows make one flow out of a task and its continuation", () => {
  const a = { version: 1 as const, steps: [{ do: "fill", target: field("A"), value: "1", at: "https://x.test/f" }], checks: [], dialogs: ["Sure?"] };
  const b = { version: 1 as const, steps: [{ do: "click", target: { kind: "button", label: "Submit" } }], checks: [{ type: "text" as const, value: "Done" }] };
  const m = withStart(mergeFlows(a, b));
  assert.deepEqual(m.steps.map((s) => s.do), ["open", "fill", "click"]);
  assert.deepEqual([m.checks, m.dialogs], [b.checks, ["Sure?"]]);
});

test("parseFlow rejects malformed input and drops unknown fields", () => {
  assert.throws(() => parseFlow({ steps: [] }), /at least one/);
  assert.throws(() => parseFlow({ steps: [{ do: "eval" }] }), /unknown action/);
  assert.throws(() => parseFlow({ steps: [{ do: "click" }] }), /target/);
  assert.throws(() => parseFlow({ steps: [{ do: "back" }], checks: [{ type: "js", value: "1" }] }), /check/);
  const f = parseFlow({ steps: [{ do: "fill", target: { kind: "textbox", label: "P" }, value: "{{secret:x}}", evil: 1 }], checks: [] });
  assert.ok(!("evil" in f.steps[0]));
  assert.deepEqual(flowSecrets(f), ["x"]);
});
