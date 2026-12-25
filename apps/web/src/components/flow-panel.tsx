"use client";

import { useState } from "react";
import { describeStep, flowSecrets, flowVars, secretEnvName, type Flow, type FlowStep } from "@intent-agent/protocol/flow";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { SavedFlow } from "@/lib/store";

type RunFlow = (body: { flowId: string; vars: Record<string, string>; mode?: "qa"; requireApproval: boolean }) => void;

const CLICKS = ["click", "click_text", "press"];

function FlowRunner({ flow, onRun }: { flow: SavedFlow; onRun: RunFlow }) {
  const names = flowVars(flow.definition);
  const secrets = flowSecrets(flow.definition);
  const [vars, setVars] = useState<Record<string, string>>(flow.definition.defaults ?? {});
  const [requireApproval, setRequireApproval] = useState(true);
  const [qa, setQa] = useState(false);

  return (
    <div className="space-y-3">
      {names.length > 0 && (
        <div className="grid gap-2 sm:grid-cols-2">
          {names.map((n) => (
            <label key={n} className="space-y-1 text-sm">
              <span className="text-muted-foreground">{n}</span>
              <Input value={vars[n] ?? ""} onChange={(e) => setVars((v) => ({ ...v, [n]: e.target.value }))} />
            </label>
          ))}
        </div>
      )}
      {secrets.length > 0 && (
        <p className="text-sm text-muted-foreground">
          Passwords are not saved. Set {secrets.map(secretEnvName).join(", ")} in the daemon&apos;s .env.
        </p>
      )}
      <div className="flex flex-wrap items-center gap-4 text-sm">
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={requireApproval} onChange={(e) => setRequireApproval(e.target.checked)} />
          <span>Ask before the final submit</span>
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={qa} onChange={(e) => setQa(e.target.checked)} />
          <span>Report a failure as a QA finding</span>
        </label>
        <Button
          size="sm"
          disabled={names.some((n) => !vars[n])}
          onClick={() => onRun({ flowId: flow.id, vars: Object.fromEntries(names.map((n) => [n, vars[n]])), mode: qa ? "qa" : undefined, requireApproval })}
        >
          Run flow
        </Button>
      </div>
    </div>
  );
}

function FlowEditor({ flow, onChanged }: { flow: SavedFlow; onChanged: () => void }) {
  const [draft, setDraft] = useState<Flow>(flow.definition);
  const [note, setNote] = useState<string | null>(null);
  const dirty = JSON.stringify(draft) !== JSON.stringify(flow.definition);

  const change = (i: number, patch: Partial<FlowStep>) => setDraft((d) => ({ ...d, steps: d.steps.map((s, n) => (n === i ? { ...s, ...patch } : s)) }));

  async function save() {
    const res = await fetch(`/api/flows/${flow.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ definition: draft }),
    });
    const data = await res.json().catch(() => ({}));
    setNote(res.ok ? "Saved." : (data.error ?? "Could not save"));
    if (res.ok) onChanged();
  }

  return (
    <div className="space-y-3 text-sm">
      <ol className="divide-y divide-border rounded-md border border-border">
        {draft.steps.map((s, i) => (
          <li key={i} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-3 py-2">
            <span className="w-5 shrink-0 text-right text-xs text-muted-foreground">{i + 1}</span>
            <span className="min-w-0 flex-1 basis-40 break-words">
              {s.value === undefined || s.unsupported ? (
                describeStep(s)
              ) : (
                <>
                  {s.do} {s.target && `"${s.target.label || s.target.kind}"`}
                </>
              )}
              {s.unsupported && <Badge variant="destructive" className="ml-2">will stop here</Badge>}
            </span>
            {s.value !== undefined && !s.unsupported && (
              <Input aria-label={`Value of step ${i + 1}`} value={s.value} onChange={(e) => change(i, { value: e.target.value })} className={s.do === "open" ? "w-full sm:w-96" : "w-full sm:w-44"} />
            )}
            {CLICKS.includes(s.do) && (
              <label className="flex items-center gap-1.5 text-xs" title="An approval run stops before this step, and a model never repairs it">
                <input type="checkbox" checked={!!s.gate} onChange={(e) => change(i, { gate: e.target.checked || undefined })} />
                Final step
              </label>
            )}
            {s.do !== "open" && (
              <label className="flex items-center gap-1.5 text-xs" title="Skip this step when its element is not on the page">
                <input type="checkbox" checked={!!s.optional} onChange={(e) => change(i, { optional: e.target.checked || undefined })} />
                Optional
              </label>
            )}
            <Button size="sm" variant="ghost" aria-label={`Remove step ${i + 1}`} onClick={() => setDraft((d) => ({ ...d, steps: d.steps.filter((_, n) => n !== i) }))}>
              Remove
            </Button>
          </li>
        ))}
      </ol>

      <div className="space-y-2">
        <p className="font-medium">At the end, check that</p>
        {draft.checks.map((c, i) => (
          <div key={i} className="flex items-center gap-2">
            <span className="w-28 shrink-0 text-muted-foreground">{c.type === "url" ? "the address is" : "the page says"}</span>
            <Input
              aria-label={`Check ${i + 1}`}
              value={c.value}
              onChange={(e) => setDraft((d) => ({ ...d, checks: d.checks.map((x, n) => (n === i ? { ...x, value: e.target.value } : x)) }))}
            />
            <Button size="sm" variant="ghost" aria-label={`Remove check ${i + 1}`} onClick={() => setDraft((d) => ({ ...d, checks: d.checks.filter((_, n) => n !== i) }))}>
              Remove
            </Button>
          </div>
        ))}
        <Button size="sm" variant="outline" onClick={() => setDraft((d) => ({ ...d, checks: [...d.checks, { type: "text", value: "" }] }))}>
          Add a text check
        </Button>
        <p className="text-xs text-muted-foreground">
          <code className="rounded bg-muted px-1">{"{{name}}"}</code> is replaced by the run&apos;s value, <code className="rounded bg-muted px-1">*</code> matches anything.
        </p>
      </div>

      <div className="flex items-center gap-3">
        <Button size="sm" onClick={save} disabled={!dirty}>
          Save changes
        </Button>
        {note && !dirty && <span className="text-muted-foreground">{note}</span>}
        {note && dirty && note !== "Saved." && <span className="text-destructive">{note}</span>}
      </div>
    </div>
  );
}

export function FlowPanel({ flows, onChanged, onRun }: { flows: SavedFlow[]; onChanged: () => void; onRun: RunFlow }) {
  const [open, setOpen] = useState<{ id: string; view: "run" | "steps" } | null>(null);
  if (flows.length === 0) return null;

  const toggle = (id: string, view: "run" | "steps") => setOpen((o) => (o?.id === id && o.view === view ? null : { id, view }));

  async function remove(flow: SavedFlow) {
    if (!window.confirm(`Delete the flow "${flow.name}"?`)) return;
    await fetch(`/api/flows/${flow.id}`, { method: "DELETE" });
    onChanged();
  }

  return (
    <div className="space-y-1">
      <h2 className="text-sm font-medium text-muted-foreground">Saved flows</h2>
      <div className="divide-y divide-border rounded-lg border border-border">
        {flows.map((f) => {
          const view = open?.id === f.id ? open.view : null;
          return (
            <div key={f.id}>
              <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
                <span className="min-w-0 truncate">
                  {f.name} <span className="text-muted-foreground">· {f.definition.steps.length} steps</span>
                </span>
                <span className="flex items-center gap-1">
                  <Button size="sm" variant={view === "run" ? "secondary" : "outline"} onClick={() => toggle(f.id, "run")}>
                    Run
                  </Button>
                  <Button size="sm" variant={view === "steps" ? "secondary" : "ghost"} onClick={() => toggle(f.id, "steps")}>
                    Steps
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => remove(f)}>
                    Delete
                  </Button>
                </span>
              </div>
              {view && (
                <div className="px-3 pb-3">
                  {/* Keyed by version, so an accepted repair replaces what the editor shows. */}
                  {view === "run" ? <FlowRunner key={f.updatedAt} flow={f} onRun={onRun} /> : <FlowEditor key={f.updatedAt} flow={f} onChanged={onChanged} />}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
