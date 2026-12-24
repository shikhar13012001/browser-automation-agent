import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// The agent's prompt, step limit and per-model options live in opencode.jsonc. The direct engine
// reads them from the same file, so both engines behave the same and there is one place to edit.
const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const CONFIG_FILE = process.env.INTENT_AGENT_CONFIG ?? join(process.env.INTENT_AGENT_PROJECT_DIR ?? REPO_ROOT, "opencode.jsonc");

type Json = Record<string, unknown>;

let fileConfig: Json | undefined;
let override: Json | undefined;

function readFile(): Json {
  if (!fileConfig) {
    try {
      // JSONC: only whole-line comments are used in this file.
      fileConfig = JSON.parse(readFileSync(CONFIG_FILE, "utf8").replace(/^\s*\/\/.*$/gm, "")) as Json;
    } catch (err) {
      console.error(`[config] could not read ${CONFIG_FILE}`, err);
      fileConfig = {};
    }
  }
  return fileConfig;
}

function dig(root: Json | undefined, path: string[]): unknown {
  let cur: unknown = root;
  for (const key of path) {
    if (!cur || typeof cur !== "object") return undefined;
    cur = (cur as Json)[key];
  }
  return cur;
}

// Benchmarks layer extra config over the file (e.g. a different reasoning effort).
export function setConfigLayer(config: Json | undefined): void {
  override = config;
}

export function getConfigLayer(): Json | undefined {
  return override;
}

function get(path: string[]): unknown {
  return dig(override, path) ?? dig(readFile(), path);
}

export function agentPrompt(): string {
  return String(get(["agent", "browser", "prompt"]) ?? "");
}

export function maxSteps(): number {
  return Number(get(["agent", "browser", "maxSteps"]) ?? 60);
}

// Model names can contain slashes themselves: "nvidia/nvidia/nemotron-3.5-super-vl-120b-a12b" is the
// provider "nvidia" and the model "nvidia/nemotron-...".
export function splitModel(model: string): [provider: string, model: string] {
  const at = model.indexOf("/");
  return at < 0 ? [model, ""] : [model.slice(0, at), model.slice(at + 1)];
}

export type Provider = { api: "responses" | "chat"; url: string; key: string; keyName: string };

// Where the direct engine sends a provider's requests; undefined if it has to go through OpenCode.
// Providers with an OpenAI-compatible API opt in with "directEngine": true in opencode.jsonc.
export function directProvider(providerID: string): Provider | undefined {
  if (providerID === "openai") return { api: "responses", url: "https://api.openai.com/v1/responses", key: process.env.OPENAI_API_KEY ?? "", keyName: "OPENAI_API_KEY" };
  // Any other OpenAI-compatible server: a local model, a gateway, or the demo's recorded one.
  if (providerID === "custom") return process.env.INTENT_MODEL_URL ? { api: "chat", url: `${process.env.INTENT_MODEL_URL.replace(/\/$/, "")}/chat/completions`, key: process.env.INTENT_MODEL_KEY ?? "none", keyName: "INTENT_MODEL_KEY" } : undefined;
  const o = get(["provider", providerID, "options"]) as { baseURL?: string; apiKey?: string; directEngine?: boolean } | undefined;
  if (!o?.directEngine || !o.baseURL) return undefined;
  const keyName = /^\{env:(.+)\}$/.exec(o.apiKey ?? "")?.[1] ?? "";
  return { api: "chat", url: `${o.baseURL.replace(/\/$/, "")}/chat/completions`, key: keyName ? (process.env[keyName] ?? "") : (o.apiKey ?? ""), keyName };
}

// e.g. "low" for gpt-6-luna; undefined for models with no reasoning setting.
export function reasoningEffort(providerID: string, modelID: string): string | undefined {
  const v = get(["provider", providerID, "models", modelID, "options", "reasoningEffort"]);
  return typeof v === "string" ? v : undefined;
}
