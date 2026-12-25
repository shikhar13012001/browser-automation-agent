import type { FlowStep } from "../../packages/protocol/src/flow.js";

// "click button|Remove @the text of its row", "fill textbox|Email=ana@example.com"
export function stepOf(s: string): FlowStep {
  const [, verb, kind, label, value, near] = /^(\w+) ([\w:]+)\|([^=@]+?)(?:=(.*?))?(?: @(.+))?$/.exec(s)!;
  return { do: verb, target: { kind, label, ...(near ? { near } : {}) }, ...(value !== undefined ? { value } : {}) };
}
