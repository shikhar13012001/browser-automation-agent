import { test } from "node:test";
import assert from "node:assert/strict";
import { buildBatchReport, findingsOf } from "./report.js";

test("findings from different runs describing the same bug are merged", () => {
  const report = buildBatchReport([
    { id: "1", label: "Dev", status: "completed", cost: 0.01, findings: [{ severity: "major", title: "City field is cleared after going Back" }] },
    { id: "2", label: "Neha", status: "completed", cost: 0.02, findings: [{ severity: "critical", title: "Going back clears the City field" }, { severity: "minor", title: "Privacy policy link returns 404" }] },
    { id: "3", label: "Ravi", status: "failed", findings: [] },
  ]);
  assert.equal(report.runs, 3);
  assert.equal(report.findings, 3);
  assert.equal(report.issues.length, 2);
  assert.equal(report.issues[0].hits, 2);
  assert.equal(report.issues[0].severity, "critical", "keeps the worst severity");
  assert.deepEqual(report.byStatus, { completed: 2, failed: 1 });
  assert.equal(Number(report.cost.toFixed(2)), 0.03);
});

test("unrelated findings stay separate", () => {
  const report = buildBatchReport([
    { id: "1", label: "A", status: "completed", findings: [{ title: "Plus-addressed email rejected" }, { title: "Next button unresponsive for 6+ years" }] },
  ]);
  assert.equal(report.issues.length, 2);
});

test("findingsOf tolerates missing or malformed result JSON", () => {
  assert.deepEqual(findingsOf(undefined), []);
  assert.deepEqual(findingsOf({ findings: "nope" }), []);
  assert.equal(findingsOf({ findings: [{ title: "x" }, null] }).length, 1);
});

test("findings with an id merge only with the same id, however alike they read", () => {
  const f = (id: string, title: string) => ({ id, title, severity: "major", category: "bug" });
  const run = (label: string, findings: ReturnType<typeof f>[]) => ({ label, status: "failed", cost: 0, findings });
  const r = buildBatchReport([
    run("a", [f("1", "Final page does not say first name"), f("2", "Final page does not say first name, last name")]),
    run("b", [f("1", "Final page does not say first name")]),
  ] as Parameters<typeof buildBatchReport>[0]);
  assert.deepEqual(r.issues.map((i) => i.hits).sort(), [1, 2]);
});

test("a disputed claim never borrows the verdict of another bug", () => {
  const at = (title: string, shows: string, verdict: "proven" | "disputed") => ({
    title, severity: "major", category: "bug", evidence: { shows },
    proof: { verdict, why: "", replays: { seen: 2, tried: 2 }, flow: { version: 1 as const, steps: [{ do: "select" as const, target: { kind: "select", label: "Sort by" }, value: "Price" }], checks: [] } },
  });
  const city = at("City filter does not filter events by city", "Paper Moons · York", "disputed");
  const price = at("Price sort does not order events by price", "Harbour Songs · Paper Moons", "proven");
  const one = buildBatchReport([{ id: "1", label: "newcomer", status: "completed", findings: [city, price] }]);
  assert.deepEqual(one.issues.map((i) => [i.title, i.verdict]), [[price.title, "proven"], [city.title, "disputed"]]);
  const two = buildBatchReport([
    { id: "1", label: "newcomer", status: "completed", findings: [{ ...price, title: "Sort by price is wrong", proof: { ...price.proof, verdict: "disputed" } }] },
    { id: "2", label: "editor", status: "completed", findings: [{ ...price, title: "Events are not in price order" }] },
  ]);
  assert.deepEqual(two.issues.map((i) => [i.title, i.verdict, i.hits]), [["Events are not in price order", "proven", 2]]);
});
