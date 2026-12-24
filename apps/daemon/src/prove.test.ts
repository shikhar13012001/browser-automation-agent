import assert from "node:assert/strict";
import { test } from "node:test";
import type { FlowStep } from "@intent-agent/protocol/flow";
import { buildPrompt } from "./markers.js";
import { shorten } from "./prove.js";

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
