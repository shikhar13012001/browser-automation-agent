import { test } from "node:test";
import assert from "node:assert/strict";
import { strictOptionIndex } from "./format.js";
import { findTarget } from "./replay.js";
import type { ItemKey } from "./browser.js";

const items = (...list: Partial<ItemKey>[]) => list.map((i, n): [number, ItemKey] => [n + 1, { kind: "button", label: "Delete", section: "", ...i }]);
const idOf = (r: ReturnType<typeof findTarget>) => ("id" in r ? r.id : undefined);

test("strictOptionIndex never settles for a near miss", () => {
  const years = ["Less than 1 year", "1-2 years", "3-5 years"].map((label) => ({ label }));
  assert.equal(strictOptionIndex(years, "6+ years"), -1);
  assert.equal(strictOptionIndex(years, "3-5 years"), 2);
  const countries = ["+1 United States", "+44 United Kingdom", "+91 India"].map((label) => ({ label }));
  assert.equal(strictOptionIndex(countries, "United Arab Emirates"), -1);
  assert.equal(strictOptionIndex(countries, "United"), -1);
  assert.equal(strictOptionIndex(countries, "India"), 2);
  assert.equal(strictOptionIndex([{ label: "2:00 PM" }, { label: "12:00 PM" }], "14:00"), 0);
});

test("findTarget needs the recorded row, even when only one candidate is left", () => {
  const t = { kind: "button", label: "Delete", near: "Asha Delete" };
  assert.equal(idOf(findTarget(items({ near: "Bo Delete" }, { near: "Asha Delete" }), t)), 2);
  assert.equal(idOf(findTarget(items({ near: "Bo Delete" }), t)), undefined);
  assert.equal(idOf(findTarget(items({}), t)), undefined);
});

test("findTarget knows nameless controls by icon and place, never by guess", () => {
  const bare = { label: "" };
  const second = { kind: "button", label: "", nth: "2 of 2" };
  assert.equal(idOf(findTarget(items({ ...bare, nth: "1 of 2" }, { ...bare, nth: "2 of 2" }), second)), 2);
  assert.equal(idOf(findTarget(items({ ...bare, nth: "1 of 3" }, { ...bare, nth: "2 of 3" }, { ...bare, nth: "3 of 3" }), second)), undefined);
  assert.equal(idOf(findTarget(items(bare), second)), undefined);
  assert.equal(idOf(findTarget(items({ ...bare, icon: "plus" }, { ...bare, icon: "minus" }), { kind: "button", label: "", icon: "minus" })), 2);
  assert.equal(idOf(findTarget(items({ ...bare, icon: "plus" }), { kind: "button", label: "", icon: "minus" })), undefined);
});

test("findTarget tells kinds, questions and sections apart", () => {
  assert.equal(idOf(findTarget(items({ kind: "checkbox", label: "Python *" }, { label: "Python" }), { kind: "checkbox", label: "python" })), 1);
  const yes = { kind: "radio", label: "Yes" };
  assert.equal(idOf(findTarget(items({ ...yes, group: "Need a visa?" }), { ...yes, group: "Based in India?" })), undefined);
  // A generated name attribute may change; it must not lose an otherwise unique match.
  assert.equal(idOf(findTarget(items({ ...yes, group: "r7" }), { ...yes, group: "r3" })), 1);
  assert.equal(idOf(findTarget(items({ section: "Billing" }, { section: "Shipping" }), { kind: "button", label: "Delete", section: "Shipping" })), 2);
  assert.deepEqual(findTarget(items({}, {}), { kind: "button", label: "Delete" }), { count: 2 });
});
