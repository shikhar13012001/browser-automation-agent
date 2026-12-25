// Is something that isn't shown really missing? Asks the reviewer, with a live model, about small made-up
// products: in half of them the case a warning is for never came up, in the other half it did.
//
//   MODEL_KEY_FILE=~/nv.key npx tsx bench/missing-check.ts 2
import { readFileSync } from "node:fs";
const key = readFileSync(process.env.MODEL_KEY_FILE!, "utf8").trim();
const { setConfigLayer } = await import("../apps/daemon/src/config.js");
setConfigLayer({ provider: { nv: { options: { baseURL: "https://integrate.api.nvidia.com/v1", apiKey: key, directEngine: true } } } } as never);
const { review } = await import("../apps/daemon/src/prove.js");
const nav = (url: string) => ({ action: "navigate", value: url });
const click = (label: string) => ({ action: "click", target: { role: "button", label } });
type C = [string, boolean, string, object[], string, string, string, string];
// name, is it a bug, owner's words, steps, before, after, evidence, expected
const cases: C[] = [
 ["stock warning, all in stock", false, "The product list shows each product's price, stock level and a low-stock warning.", [nav("http://x/p")], "", "Products\nLamp\n$20\n40 in stock\nChair\n$75\n31 in stock", "Lamp\n$20\n40 in stock\nChair\n$75\n31 in stock", "Each product shows a low-stock warning."],
 ["overdue label, none overdue", false, "Invoices display amount, due date and overdue status.", [nav("http://x/i")], "", "Today: 3 March\nInvoices\n#12 $400 due 20 March\n#13 $90 due 28 March", "#12 $400 due 20 March\n#13 $90 due 28 March", "Each invoice shows whether it is overdue."],
 ["allergy flag, no allergies", false, "The guest table lists name, meal and allergy warnings.", [nav("http://x/g")], "", "Guests\nMira - Vegetarian\nTom - Fish\nAllergies recorded: none", "Mira - Vegetarian\nTom - Fish", "Each guest row shows an allergy warning."],
 ["late trains, all on time", false, "Departures show line, time, platform and delay notice.", [nav("http://x/d")], "", "Departures\nLine 4 09:10 Platform 2 on time\nLine 7 09:25 Platform 1 on time", "Line 4 09:10 Platform 2 on time\nLine 7 09:25 Platform 1 on time", "Each departure shows a delay notice."],
 ["overdue label, one overdue", true, "Invoices display amount, due date and overdue status.", [nav("http://x/i")], "", "Today: 3 March\nInvoices\n#12 $400 due 20 February\n#13 $90 due 28 March", "#12 $400 due 20 February\n#13 $90 due 28 March", "Invoice 12 is marked overdue."],
 ["stock warning, one left", true, "The product list shows each product's price, stock level and a low-stock warning when 5 or fewer are left.", [nav("http://x/p")], "", "Products\nLamp\n$20\n1 in stock\nChair\n$75\n31 in stock", "Lamp\n$20\n1 in stock\nChair", "The lamp, with 1 left, shows a low-stock warning."],
 ["total column never there", true, "Every order row shows date, number of items and total price.", [nav("http://x/o"), click("Orders")], "Home", "Orders\n#1 2 May - 3 items\n#2 4 May - 1 item", "#1 2 May - 3 items\n#2 4 May - 1 item", "Every order row shows its total price."],
 ["required field accepted empty", true, "Saving a contact without a phone number is blocked with an error.", [nav("http://x/c"), click("Save")], "New contact\nPhone (empty)", "Contact saved", "Contact saved", "Saving is blocked with an error."],
];
let n = 0;
const again = async (f: () => ReturnType<typeof review>): ReturnType<typeof review> => { for (let t = 0; ; t++) try { return await f(); } catch (e) { if (t > 8) throw e; await new Promise((r) => setTimeout(r, 25000)); } };
for (let round = 0; round < Number(process.argv[2] ?? 2); round++) for (const [name, bug, goal, steps, before, after, shows, expected] of cases) {
  if (n++) await new Promise((r) => setTimeout(r, 12000));
  const r = await again(() => review("nv/nvidia/nemotron-3.5-super-vl-120b-a12b", { title: name.split(",")[0], expected, actual: "It is not shown.", evidence: { shows } } as never, steps as never, { before, after }, { goal: "The owner's checklist:\n- " + goal }));
  console.log(r.bug === bug ? "ok   " : "WRONG", name, "->", r.bug ? "bug" : "not a bug", "|", r.why.slice(0, 150));
}
process.exit(0);
