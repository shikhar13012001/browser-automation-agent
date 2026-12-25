import type { Finding } from "@intent-agent/protocol/finding";
import type { RecordEntry } from "@intent-agent/protocol/flow";
import { runTask, type OnEvent, type Usage } from "./agent.js";
import { buildPrompt, extractJson, notFiled } from "./markers.js";
import { clearRecording, readFindings, readRecording } from "./recording.js";
import { proveFindings, type ProveOptions } from "./prove.js";

export type Persona = { name: string; about: string };

// Different people find different bugs because they do different things, not because they are described
// differently, so each of these says what to do.
export const PERSONAS: Record<string, Persona> = {
  newcomer: { name: "newcomer", about: "You do the journey once, start to finish, exactly as a first-time user would, reading every line the product shows and checking every number and name on it." },
  editor: { name: "editor", about: "You change your mind. Edit what you entered, go back, cancel, reschedule, remove one of several things, and check that only what you touched has changed and that nothing you typed was lost." },
  breaker: { name: "breaker", about: "You try the edges: empty and awkward input, the same action twice, codes used again, and every filter, sort, search and export on every page." },
};

export type Exploration = { persona: string; findings: Finding[]; entries: RecordEntry[]; summary: string; usage: Usage; seconds: number; error?: string };

type Remarks = { summary?: string; findings?: Finding[] };

// One tester in its own browser session. It files bugs as it sees them; remarks come at the end.
export async function explore(o: { url: string; goal: string; about?: string; persona?: Persona; worker: string; model: string; plain?: boolean; onEvent?: OnEvent }): Promise<Exploration> {
  const started = Date.now();
  await clearRecording(o.worker);
  const task = [`Open ${o.url}`, o.about && `The product: ${o.about}`, `The journey: ${o.goal}`, o.persona && `How you test: ${o.persona.about}`, process.env.INTENT_BROWSER_SESSION && "You are already signed in, with an account that other testers use at this moment too. Do not sign out, and do not change its password or email.", "This is a test copy: sending forms, placing orders and deleting things in it is fine."].filter(Boolean).join("\n");
  const none: Usage = { inputTokens: 0, outputTokens: 0, cost: 0 };
  let output = "";
  let usage = none;
  let error: string | undefined;
  try {
    const r = await runTask(buildPrompt(task, { mode: "qa", plain: o.plain }), undefined, o.onEvent ?? (() => {}), [], { models: [o.model], engine: "direct", includeContext: false, worker: o.worker, testing: !o.plain });
    output = r.output;
    usage = r.usage;
  } catch (err) {
    // What it filed before it failed still counts.
    error = err instanceof Error ? err.message : String(err);
  }
  const remarks = (extractJson(output) ?? {}) as Remarks;
  const filed = await readFindings(o.worker);
  const findings = [...filed, ...notFiled(remarks.findings, filed.map((f) => f.title))];
  const entries = await readRecording(o.worker);
  await clearRecording(o.worker);
  return { persona: o.persona?.name ?? "tester", findings, entries, summary: remarks.summary ?? "", usage, seconds: Math.round((Date.now() - started) / 1000), ...(error ? { error } : {}) };
}

export type RunEvent = { who: string; at: number; kind: string; message: string };
export type TestRun = { url: string; goal: string; explorations: Exploration[]; findings: (Finding & { persona: string })[]; usage: Usage; replays: number; seconds: number; events: RunEvent[] };

// Every persona explores at the same time, each alone in its own session; they share nothing, so one
// tester's mistake can't become another's. Then each report has to survive being repeated.
export async function testProduct(o: { url: string; goal: string; about?: string; personas: Persona[]; model: string; onEvent?: (who: string, kind: string, message: string) => void } & Pick<ProveOptions, "reset" | "shotFile">): Promise<TestRun> {
  const started = Date.now();
  const events: RunEvent[] = [];
  const usage: Usage = { inputTokens: 0, outputTokens: 0, cost: 0 };
  const add = (u: Usage) => {
    usage.inputTokens += u.inputTokens;
    usage.outputTokens += u.outputTokens;
    usage.cost += u.cost;
  };
  const tell = (who: string): OnEvent => (kind, message) => {
    events.push({ who, at: Math.round((Date.now() - started) / 100) / 10, kind, message });
    o.onEvent?.(who, kind, message);
  };
  const explorations = await Promise.all(o.personas.map((persona) => explore({ ...o, persona, worker: `qa-${persona.name}`, onEvent: tell(persona.name) })));
  let replays = 0;
  let shots = 0;
  // Resetting a shared database under another tester's replay would spoil it, so then one at a time.
  const proveOne = async (e: Exploration) => {
    const base = shots;
    shots += e.findings.length;
    const workers = o.reset ? [`qa-${e.persona}`] : [`qa-${e.persona}`, `qa-${e.persona}-2`];
    const r = await proveFindings(e.findings, { workers, model: o.model, entries: e.entries, about: o.about, goal: o.goal, reset: o.reset, shotFile: o.shotFile && ((n) => o.shotFile!(base + n)), onEvent: tell(e.persona) });
    replays += r.replays;
    add(r.usage);
    return r.findings.map((f) => ({ ...f, persona: e.persona }));
  };
  explorations.forEach((e) => add(e.usage));
  const findings: TestRun["findings"] = [];
  if (o.reset) for (const e of explorations) findings.push(...(await proveOne(e)));
  else findings.push(...(await Promise.all(explorations.map(proveOne))).flat());
  return { url: o.url, goal: o.goal, explorations, findings, usage, replays, events, seconds: Math.round((Date.now() - started) / 1000) };
}
