import { failures, PROMPT as ZOO_PROMPT } from "../zoo-task.js";
import type { Entry } from "./site.js";

// `check` returns what went wrong, or "" for a pass. It sees what the server logged and, for
// questions, the final answer.
export type Task = { name: string; unseen?: boolean; start: string; prompt: string; steps: number; check: (log: Entry[], answer: string) => string };

const only = (log: Entry[], type: string): Record<string, unknown> | string => {
  const hits = log.filter((e) => e.type === type);
  return hits.length === 1 && log.length === 1 ? hits[0].data : hits.length ? `did it ${hits.length} times, or something else too` : "never done";
};
const same = (got: Record<string, unknown> | string, want: Record<string, unknown>): string => {
  if (typeof got === "string") return got;
  const norm = (v: unknown) => JSON.stringify(v).toLowerCase().replace(/\s+/g, " ");
  return Object.entries(want).filter(([k, v]) => norm(got[k]) !== norm(v)).map(([k]) => `${k}=${JSON.stringify(got[k])}`).join(", ");
};

export const TASKS: Task[] = [
  { name: "flight", start: "flights", steps: 25, prompt: "Book the cheapest nonstop flight that arrives before 18:00. The passenger is Maya Rao. Confirm the booking.", check: (l) => same(only(l, "book"), { flight: 4, name: "Maya Rao" }) },
  { name: "remove user", start: "users", steps: 25, prompt: "Remove the Sam Carter who is only a Viewer from the team. Leave everyone else.", check: (l) => same(only(l, "remove"), { id: 28 }) },
  { name: "find order", start: "orders", steps: 25, prompt: "Find order #10425. Answer with its number of items, its carrier and its status.", check: (_, a) => (/\b3\b/.test(a) && /DHL|UPS|FedEx|DPD/.exec(a)?.[0] === ORDER.carrier && a.includes(ORDER.status) ? "" : `answered: ${a.slice(0, 120)}`) },
  { name: "delivery", start: "delivery", steps: 25, prompt: "Book a delivery to 14 Harbour Road, postcode EH6 6JJ, for the morning of 11 January 2027. If that time is not available, take the next free time the site offers.", check: (l) => same(only(l, "delivery"), { address: "14 Harbour Road", postcode: "EH6 6JJ", date: "2027-01-12", time: "Afternoon" }) },
  { name: "change plan", start: "billing", steps: 25, prompt: "Change the workspace to the Team plan with yearly billing and save it.", check: (l) => same(only(l, "plan"), { plan: "Team", cycle: "Yearly" }) },
  { name: "profile", start: "profile", steps: 25, prompt: "Fill in and save the candidate profile: Omar Haddad, 8 years of Python, 4 years of SQL, can start in one month.", check: (l) => same(only(l, "profile"), { name: "Omar Haddad", py: "More than 5 years", sql: "3-5 years", np: "1 month" }) },
  { name: "shop", start: "shop", steps: 30, prompt: "Order 2 desk lamps and 1 webcam. Ship to Lena Vogt, lena@example.test, Hauptstrasse 5, Berlin, Germany. Accept the terms and place the order.", check: (l) => same(only(l, "order"), { items: { 0: 2, 6: 1 }, name: "Lena Vogt", email: "lena@example.test", street: "Hauptstrasse 5", city: "Berlin", country: "Germany" }) },
  { name: "policy", start: "help", steps: 25, prompt: "Within how many days can a personalised item be refunded, and under what condition?", check: (_, a) => (/\b(9|nine)\b/i.test(a) && /engrav/i.test(a) ? "" : `answered: ${a.slice(0, 120)}`) },
  { name: "compare plans", start: "plans", steps: 25, prompt: "Compare the plans and start a trial of the cheapest one that keeps the audit log for at least 60 days and has at least 100 GB of storage.", check: (l) => same(only(l, "signup"), { plan: "plus" }) },
  // New to the agent: written after its code was frozen, and never used to tune it.
  { name: "inbox", unseen: true, start: "inbox", steps: 25, prompt: "Reply to Tom Hale's message about the site visit: say that 5 March works for me. Send it.", check: (l) => { const r = only(l, "reply"); return typeof r === "string" ? r : r.mail === 3 && /5(th)?( of)? march|march 5/i.test(String(r.text)) ? "" : JSON.stringify(r); } },
  { name: "wishlist", unseen: true, start: "kettles", steps: 25, prompt: "Save the best-rated steel kettle that costs less than €50 to the wishlist.", check: (l) => same(only(l, "wish"), { item: "Dovo" }) },
  { name: "expenses", unseen: true, start: "expenses", steps: 25, prompt: "What is the total of the approved expenses in November? Give the amount.", check: (_, a) => (/\b321\b/.test(a) ? "" : `answered: ${a.slice(0, 120)}`) },
  { name: "reschedule", unseen: true, start: "calendar", steps: 25, prompt: "Move the Design review to Thursday at 15:00 and notify the attendees.", check: (l) => same(only(l, "meeting"), { meeting: 0, day: "Thursday", time: "15:00", notify: true }) },
  { name: "register", unseen: true, start: "register", steps: 30, prompt: "Create a business account for North Lab, VAT number GB123456789, email ops@northlab.test, team of 60 people, username northlab. If the username is taken, use the one the site suggests. Agree to the terms, no product news.", check: (l) => same(only(l, "register"), { type: "Business", company: "North Lab", vat: "GB123456789", email: "ops@northlab.test", size: "50-249", user: "northlab-hq", news: false }) },
  // Built earlier to harden our own tool, so it favours us. Reported apart from the others.
  { name: "widgets", start: "zoo", steps: 60, prompt: ZOO_PROMPT.replace(/^Go to \S+ and complete/, "Complete"), check: (l) => failures(l.filter((e) => e.type === "zoo").pop()?.data ?? {}).join(", ") },
];
import { orders } from "./site.js";
const ORDER = orders.find((o) => o.id === 10425)!;
