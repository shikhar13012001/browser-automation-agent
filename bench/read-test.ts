// Reading test: small pages that each hide one thing a person would see at a glance, and a check that
// the page state the model gets says it too. No model involved. Needs debug Chrome on 9222.
//   npx tsx bench/read-test.ts          # everything
//   npx tsx bench/read-test.ts --cases | --cost   # one half; give each its own INTENT_BROWSER_WORKER to run both at once
const { act } = await import("../packages/browser-mcp/src/actions.js");
const { getPage, readState } = await import("../packages/browser-mcp/src/browser.js");
const { bestOptionIndex } = await import("../packages/browser-mcp/src/format.js");

const FIELDS = ["Name", "Street", "City", "Postcode", "Phone"].map((n) => `<label>${n} <input name="${n}"></label>`).join("");
const page = await getPage();

async function show(html: string, opts: { all?: boolean; text?: boolean } = {}): Promise<string> {
  await page.goto("about:blank");
  await page.setContent(`<!doctype html><title>t</title>${html}`, { waitUntil: "load" });
  return readState(opts);
}
// The line a control is on, and the line of text it belongs to (the nearest one above it).
function around(state: string, re: RegExp, nth = 0): string {
  const lines = state.split("\n");
  const at = lines.map((l, i) => (re.test(l) ? i : -1)).filter((i) => i >= 0)[nth];
  if (at === undefined) return "";
  let from = at;
  while (from > 0 && !/^\s*- |^## /.test(lines[from])) from--;
  return lines.slice(from, at + 1).join("\n");
}

const flights = [["Air India", "06:40", "£212"], ["Vistara", "09:15", "£89"], ["IndiGo", "13:30", "£143"]];
const users = ["Asha Test", "Bo Lee", "Cy Fox"];

// known: a gap we have not closed. It is reported but does not fail the run.
type Case = { name: string; known?: string; run: () => Promise<boolean> };
const cases: Case[] = [
  { name: "price next to each identical Select button", run: async () => {
    const s = await show(`<h1>Flights</h1>${flights.map(([a, t, p]) => `<div class=card><div>${a}</div><div>${t}</div><button>Select</button><b>${p}</b></div>`).join("")}${FIELDS}`);
    return around(s, /button "Select"/, 1).includes("£89") && !around(s, /button "Select"/, 1).includes("£212");
  } },
  { name: "which row a Delete button belongs to", run: async () => {
    const s = await show(`<h1>Users</h1><table>${users.map((u) => `<tr><td>${u}</td><td>Admin</td><td><button>Edit</button> <button>Delete</button></td></tr>`).join("")}</table>`);
    return around(s, /button "Delete"/, 1).includes("Bo Lee") && !around(s, /button "Delete"/, 1).includes("Asha");
  } },
  { name: "icon buttons without a name say what they show", run: async () => {
    const icon = (n: string) => `<button><svg class="lucide lucide-${n} h-4 w-4" width=16 height=16></svg></button>`;
    const s = await show(`<h1>Basket</h1>${icon("minus")}<span>1</span>${icon("plus")}${icon("trash-2")}${FIELDS}`);
    return /minus icon/.test(s) && /plus icon/.test(s) && /trash-2 icon/.test(s);
  } },
  { name: "a dropdown is not named after the one beside it", run: async () => {
    const box = (v: string) => `<button role=combobox aria-expanded=false>${v}</button>`;
    return !/"Industry" = "Location"/.test(await show(`<h1>Jobs</h1><div>${box("Industry")}${box("Location")}</div>${FIELDS}`));
  } },
  { name: "an error shown as plain text", run: async () => (await show(`<h1>Pay</h1><div class=msg>Your card was declined</div>${FIELDS}<button>Pay</button>`)).includes("card was declined") },
  { name: "a status table without controls", run: async () => /1187.*Shipped/.test(await show(`<h1>Orders</h1><table><tr><td>1187</td><td>Shipped 12 Dec</td></tr><tr><td>1188</td><td>On hold</td></tr></table>${FIELDS}`)) },
  { name: "Save button in a dialog's <footer>", run: async () => /button "Save changes"/.test(await show(`${FIELDS}<div role=dialog aria-modal=true aria-label=Edit><header><button>Close</button></header><input aria-label=Title><footer><button>Save changes</button></footer></div>`)) },
  { name: "pagination inside <nav>", run: async () => /"Next page"/.test(await show(`<nav><a href=/>Home</a></nav><main><h1>Results</h1>${FIELDS}<nav aria-label=pagination><a href="?p=2">Next page</a></nav></main>`)) },
  { name: "names of the hidden header links", run: async () => /Sign in/.test(await show(`<header><a href=/>Home</a><a href=/in>Sign in</a></header><main><h1>Hi</h1>${FIELDS}</main>`)) },
  { name: "a dialog at the end of a 450-item page", run: async () => /button "Accept terms"/.test(await show(`${Array.from({ length: 450 }, (_, i) => `<button>Item ${i}</button>`).join("")}<div role=dialog aria-modal=true aria-label=Terms style="position:fixed;inset:0;background:#fff"><button>Accept terms</button></div>`)) },
  { name: "says so when a long list is cut off", run: async () => /not listed|cut off/.test(await show(Array.from({ length: 450 }, (_, i) => `<button>Item ${i}</button>`).join(""))) },
  { name: "web components inside a dialog", run: async () => {
    const s = await show(`<script>customElements.define("x-in",class extends HTMLElement{constructor(){super();this.attachShadow({mode:"open"}).innerHTML='<input aria-label="Coupon code">'}})</script>${FIELDS}<div role=dialog aria-modal=true aria-label=Offer><x-in></x-in><button>Apply</button></div>`);
    return /"Coupon code"/.test(s);
  } },
  { name: "click handler without a pointer cursor", run: async () => /"Show details"/.test(await show(`${FIELDS}<div id=d>Show details</div><script>document.getElementById("d").addEventListener("click",()=>{})</script>`)) },
  { name: "a list that has more when scrolled", run: async () => /scroll/i.test(await show(`${FIELDS}<div aria-label=Results style="height:200px;overflow:auto"><div style="height:3000px"><button>Row 1</button></div></div>`)) },
  { name: "a page drawn on a canvas", run: async () => /canvas/i.test(await show(`${FIELDS}<canvas width=900 height=600></canvas>`)) },
  { name: "invisible text is not reported", run: async () => !(await show(`<h1>Pay</h1><p style="opacity:0">Payment complete</p>${FIELDS}`)).includes("Payment complete") },
  { name: "text=true keeps table rows apart", run: async () => /\n.*1188/.test((await show(`<main><table><tr><td>1187</td><td>Shipped</td></tr><tr><td>1188</td><td>On hold</td></tr></table></main>`, { text: true })).split("TEXT:").pop() ?? "") },
  { name: "text=true says when the text is cut", run: async () => /of \d+ characters/.test(await show(`<main>${"<p>Lorem ipsum dolor sit amet.</p>".repeat(600)}</main>`, { text: true })) },
  { name: "waits until the page stops changing", run: async () => {
    await show(`<button onclick="let n=0;const t=setInterval(()=>{if(++n>15){clearInterval(t);document.querySelector('p').textContent='Finished'}else document.querySelector('p').append('.')},60)">Go</button><p>Working</p>${FIELDS}`);
    await act([{ do: "click", label: "Go" }]);
    return (await readState()).includes("Finished");
  } },
  { name: "a missing option is an error, not a near miss", run: async () => {
    const pick = (opts: string[], w: string) => bestOptionIndex(opts.map((label) => ({ label })), w);
    return pick(["Less than 1 year", "1-2 years", "3-5 years"], "6+ years") < 0 && pick(["United States", "United Kingdom"], "United Arab Emirates") < 0 && pick(["Send to all customers", "Save draft"], "Send to me") < 0 && pick(["+1 United States", "+91 India"], "India") === 1 && pick(["Bengaluru, Karnataka", "Bidar, Karnataka"], "Bengaluru Karnataka") === 0;
  } },
  { name: "a button inside a closed shadow root", known: "scripts in the page cannot see in; look + click_at still works", run: async () => /"Pay now"/.test(await show(`${FIELDS}<div id=h></div><script>document.getElementById("h").attachShadow({mode:"closed"}).innerHTML="<button>Pay now</button>"</script>`)) },
];

let failed = 0;
let passed = 0;
if (!process.argv.includes("--cost")) {
  for (const c of cases) {
    const ok = await c.run().catch((e) => (console.log(e), false));
    if (ok) passed++;
    else if (!c.known) failed++;
    console.log(`${ok ? "PASS" : c.known ? "GAP " : "FAIL"}  ${c.name}${!ok && c.known ? ` (${c.known})` : ""}`);
  }
  console.log(`\n${passed}/${cases.length} read correctly\n`);
}

// Cost: characters / 4 is the usual rough token count.
const median = (xs: number[]) => xs.sort((a, b) => a - b)[Math.floor(xs.length / 2)];
async function cost(name: string, load: () => Promise<unknown>): Promise<void> {
  await load();
  const ms: number[] = [];
  let s = "";
  for (let i = 0; i < 7; i++) {
    const t = performance.now();
    s = await readState();
    ms.push(performance.now() - t);
  }
  console.log(`${name.padEnd(34)} ~${String(Math.round(s.length / 4)).padStart(5)} tokens  ${median(ms).toFixed(0).padStart(4)}ms`);
}
if (!process.argv.includes("--cases")) {
  const BASE = process.env.BENCH_URL ?? "http://localhost:4545";
  await cost("job page", () => page.goto(`${BASE}/jobs/sde1`));
  await cost("application form", () => page.goto(`${BASE}/apply/sde1/form`));
  await cost("widget zoo", () => page.goto(`${BASE}/zoo`));
  await cost("table, 300 rows with 2 buttons", () => show(`<h1>Users</h1><table>${Array.from({ length: 300 }, (_, i) => `<tr><td>User ${i}</td><td>user${i}@example.test</td><td>Admin</td><td><button>Edit</button><button>Delete</button></td></tr>`).join("")}</table>`));
  await cost("article, 400 paragraphs", () => show(`<main><h1>Long read</h1>${"<p>Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor.</p>".repeat(400)}${FIELDS}</main>`));
  await cost("20,000 elements", () => show(`<main><h1>Big</h1>${"<div><span>a</span><span>b</span><i>c</i></div>".repeat(5000)}${FIELDS}</main>`));

  async function clickTime(name: string, html: string): Promise<void> {
    const ms: number[] = [];
    for (let i = 0; i < 3; i++) {
      await show(html);
      const t = performance.now();
      await act([{ do: "click", label: "Go" }]);
      ms.push(performance.now() - t);
    }
    console.log(`${name.padEnd(34)} ${median(ms).toFixed(0).padStart(16)}ms`);
  }
  await clickTime("click on a still page", `<button>Go</button>${FIELDS}`);
  await clickTime("click while something animates", `<button>Go</button>${FIELDS}<div id=a>x</div><script>let n=0;(function f(){document.getElementById("a").style.transform="translateX("+(n++%90)+"px)";setTimeout(f,16)})()</script>`);
}
process.exit(failed ? 1 : 0);
