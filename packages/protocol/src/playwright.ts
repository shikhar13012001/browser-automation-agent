import { linesOf, type Finding } from "./finding.js";
import { describeStep, hasSecret, type FlowStep, type Locator } from "./flow.js";

// Writes a proven bug as a Playwright test that asserts the correct behaviour: it fails while the bug is
// there and passes once it is fixed.

const js = (s: string) => JSON.stringify(s);
// The same rule as quoteRegex (whole words and numbers, any spacing), written the way a person would.
const rx = (quote: string) => `/${linesOf(quote).map(words).join("[\\s\\S]*")}/i`;
const words = (q: string) => {
  const body = q.split(/[\s|·•]+/).filter(Boolean).map((w) => w.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")).join("\\s*");
  return `${/^\w/.test(q) ? "\\b" : ""}${body}${/\d$/.test(q) ? "(?![\\d\\w]|[.,]\\d)" : /\w$/.test(q) ? "\\b" : ""}`;
};
const ROLE: Record<string, string> = { textarea: "textbox", select: "combobox", file: "", code: "textbox" };

function control(t: Locator): string {
  const role = ROLE[t.kind] ?? t.kind;
  const scope = t.near ? `row(page, ${rx(t.near)}, ${js(t.label)})` : t.group && /\s/.test(t.group) ? `group(page, ${js(t.group)})` : "page";
  return `control(${scope}, ${js(role)}, ${js(t.label)})`;
}

function value(s: FlowStep): string {
  const v = s.value ?? "";
  // {{secret:shop password}} -> the environment, never the file.
  return hasSecret(v) ? `process.env.${v.replace(/[{}]|secret:/g, "").trim().toUpperCase().replace(/[^A-Z0-9]+/g, "_")} ?? ""` : js(v);
}

function line(s: FlowStep, last: boolean): string {
  const c = s.target ? control(s.target) : "";
  const code = (() => {
    switch (s.do) {
      case "open": return `await page.goto(${value(s)});`;
      case "back": return "await page.goBack();";
      case "click": return `await ${c}.click();`;
      case "click_text": return `await page.getByText(${value(s)}).first().click();`;
      case "fill": return `await ${c}.fill(${value(s)});${last ? `\nawait ${c}.blur(); // leaving the field makes the page react` : ""}`;
      case "select": return `await choose(page, ${c}, ${value(s)});`;
      case "check": return `await ${c}.check();`;
      case "uncheck": return `await ${c}.uncheck();`;
      case "upload": return `await ${c}.setInputFiles(${value(s)});`;
      case "press": return c ? `await ${c}.press(${js(s.value || "Enter")});` : `await page.keyboard.press(${js(s.value || "Enter")});`;
      case "wait_for": return `await expect(page.getByText(${value(s)}).first()).toBeVisible();`;
      case "wait": return `await page.waitForTimeout(${Number(s.value) || 500});`;
      case "scroll": return "";
      default: return `test.skip(true, ${js(`"${s.do}" has no Playwright equivalent here`)});`;
    }
  })();
  return code && (s.optional ? `${code.replace(/;$/, "")}.catch(() => {}); // only shown sometimes` : code);
}

const HELPERS: Record<string, string> = {
  control: `// Finds a control by the name a person would use for it.
const control = (at: Page | Locator, role: string, name: string) =>
  (role ? [role] : ["textbox", "combobox", "spinbutton", "searchbox"])
    .map((r) => at.getByRole(r as "button", { name, exact: true }))
    .reduce((a, b) => a.or(b))
    .or(at.getByLabel(name, { exact: true }))
    .or(at.getByText(name, { exact: true }))
    .filter({ visible: true })
    .first();`,
  row: `// The smallest box that holds both the row's text and the control.
const row = (page: Page, text: RegExp, name: string) =>
  page.locator("tr, li, article, section, div").filter({ hasText: text }).filter({ has: page.getByText(name, { exact: true }).or(page.getByLabel(name, { exact: true })) }).last();`,
  group: `const group = (page: Page, name: string) => page.getByRole("group", { name }).or(page.getByRole("radiogroup", { name })).first();`,
  choose: `const choose = async (page: Page, list: Locator, option: string) => {
  if (await list.evaluate((el) => el instanceof HTMLSelectElement)) return void (await list.selectOption({ label: option }));
  await list.click();
  await page.getByRole("option", { name: option }).first().click();
};`,
};

// signedIn: the steps were recorded with a saved session. The test takes it from QA_SESSION and never holds it.
export function playwrightTest(f: Finding, signedIn = false): string | undefined {
  const flow = f.proof?.flow;
  const e = f.evidence;
  if (!flow || !e) return undefined;
  // Playwright finds controls by name. A test that presses some nameless button would prove nothing.
  if (flow.steps.some((s) => s.target && !s.target.label.trim())) return undefined;
  const steps = flow.steps.map((s, i, all) => ({ note: describeStep(s), code: line(s, i === all.length - 1) })).filter((s) => s.code);
  const out: string[] = [];
  steps.forEach((s, i) => {
    if (e.noEffect && i === steps.length - 1) out.push("const before = await snapshot(page);");
    out.push(s.code);
  });
  if (e.noEffect) out.push("await expect.poll(() => snapshot(page), { message: \"the last click should do something\" }).not.toBe(before);");
  // A "should not" check passes at once on a page that is still loading, so wait for the page first.
  else if (f.heading) out.push(`await expect(page.getByRole("heading", { name: ${js(f.heading)} }).first()).toBeVisible();`, "await page.waitForTimeout(500);");
  else out.push('await page.waitForLoadState("load");', "await page.waitForTimeout(500);");
  const body = 'page.locator("body")';
  if (e.missing) out.push(`await expect(${body}).toContainText(${rx(e.missing)}, { useInnerText: true });`);
  if (e.shows) out.push(`await expect(${body}).not.toContainText(${rx(e.shows)}, { useInnerText: true });`);
  if (e.field && e.holds !== undefined) out.push(`await expect(control(page, "", ${js(e.field)})).not.toHaveValue(${js(e.holds)});`);

  const code = out.join("\n");
  const used = Object.entries(HELPERS).filter(([name]) => new RegExp(`\\b${name}\\(`).test(code)).map(([, src]) => src);
  if (e.noEffect) used.push('const snapshot = async (page: Page) => page.url() + (await page.locator("body").innerText());');
  const types = ["test", "expect", ...(used.length ? ["type Page"] : []), ...(used.some((u) => u.includes("Locator")) ? ["type Locator"] : [])];
  const comment = (label: string, s?: string) => (s ? `// ${label}: ${s.replace(/\s+/g, " ")}\n` : "");
  return `import { ${types.join(", ")} } from "@playwright/test";

${used.length ? `${used.join("\n\n")}\n\n` : ""}${signedIn ? "// Needs a signed-in state: QA_SESSION is the path of a Playwright storageState file.\ntest.use({ storageState: process.env.QA_SESSION });\n\n" : ""}${comment("Expected", f.expected)}${comment("Actual", f.actual)}test(${js(f.title ?? "bug")}, async ({ page }) => {
${code.split("\n").map((l) => `  ${l}`).join("\n")}
});
`;
}
