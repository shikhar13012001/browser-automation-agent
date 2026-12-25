import { test } from "node:test";
import assert from "node:assert/strict";
import type { Flow, FlowStep, RecordEntry, ReplayResult } from "@intent-agent/protocol/flow";
import { replayFindings, runReplay, summarizeReplay, type RepairOutcome, type ReplayDeps } from "./replay.js";

const click = (label: string, extra: Partial<FlowStep> = {}): FlowStep => ({ do: "click", target: { kind: "button", label }, ...extra });
const flow: Flow = { version: 1, checks: [], steps: [{ do: "open", value: "https://x.test" }, click("Next"), click("Submit", { gate: true })] };
const base = { url: "https://x.test", ms: 10 };
const lost = (done: number): ReplayResult => ({ ...base, status: "failed", kind: "target", reason: "not on the page", done });
const passed: ReplayResult = { ...base, status: "passed", done: 3 };

function deps(results: ReplayResult[], repair?: { output: string; steps?: FlowStep[] }) {
  const calls: { from: number; labels: (string | undefined)[] }[] = [];
  let repairs = 0;
  const d: ReplayDeps = {
    onEvent: () => {},
    replay: async (a) => (calls.push({ from: a.from, labels: a.flow.steps.map((s) => s.target?.label) }), results.shift()!),
    repair: repair && (async (): Promise<RepairOutcome> => {
      repairs++;
      return { output: repair.output, model: "m", usage: { inputTokens: 1, outputTokens: 1, cost: 0.001 }, recorded: (repair.steps ?? []).map((step): RecordEntry => ({ type: "step", at: 1, step })) };
    }),
  };
  return { d, calls, count: () => repairs };
}

test("a lost step is repaired and the replay carries on after it", async () => {
  const t = deps([lost(1), passed], { output: "ok\nSTEP_DONE", steps: [click("Menu"), click("Continue")] });
  const r = await runReplay(flow, {}, false, t.d);
  assert.equal(r.report.status, "passed");
  assert.deepEqual(t.calls[1], { from: 3, labels: [undefined, "Menu", "Continue", "Submit"] });
  assert.deepEqual(r.repaired!.steps.map((s) => s.target?.label), [undefined, "Menu", "Continue", "Submit"]);
  assert.equal(r.usage!.cost, 0.001);
});

test("a step that turns out not to be needed becomes optional", async () => {
  const r = await runReplay(flow, {}, false, deps([lost(1), passed], { output: "STEP_DONE" }).d);
  assert.equal(r.repaired!.steps[1].optional, true);
});

test("product failures, irreversible steps and secrets are never repaired", async () => {
  const bug = deps([{ ...lost(1), kind: "product" }], { output: "STEP_DONE" });
  assert.equal((await runReplay(flow, {}, false, bug.d)).report.status, "failed");
  const gate = deps([lost(2)], { output: "STEP_DONE" });
  assert.match((await runReplay(flow, {}, false, gate.d)).report.reason!, /can't be undone/);
  const secret = deps([lost(0)], { output: "STEP_DONE" });
  await runReplay({ ...flow, steps: [{ do: "fill", target: { kind: "textbox", label: "P" }, value: "{{secret:p}}" }] }, {}, false, secret.d);
  assert.deepEqual([bug.count(), gate.count(), secret.count()], [0, 0, 0]);
});

test("a repair that finds the page broken is a product failure, and one that navigates is rejected", async () => {
  const broken = await runReplay(flow, {}, false, deps([lost(1)], { output: "STEP_BROKEN: the form is empty" }).d);
  assert.equal(broken.report.kind, "product");
  assert.match(broken.report.reason!, /the form is empty/);
  const nav = await runReplay(flow, {}, false, deps([lost(1)], { output: "STEP_DONE", steps: [{ do: "open", value: "https://y.test" }] }).d);
  assert.equal(nav.report.status, "failed");
  assert.equal(nav.repaired, undefined);
});

test("only failures that are about the product become findings", () => {
  const report = { ...lost(1), total: 3, repairs: [] };
  assert.equal(replayFindings(flow, {}, { ...report, kind: "product" }).findings.length, 1);
  assert.equal(replayFindings(flow, {}, { ...report, kind: "offtrack" }).findings.length, 0);
  const failedChecks = ["Hi {{a}}", "Bye"].map((value) => ({ check: { type: "text" as const, value }, reason: `the page should say "${value}"` }));
  assert.deepEqual(replayFindings(flow, { a: "x" }, { ...report, kind: "product", failedChecks }).findings.map((f) => f.title), ['Final page does not say "Hi {{a}}"', 'Final page does not say "Bye"']);
  assert.match(summarizeReplay(report, 0), /Failed at step 2 of 3/);
});
