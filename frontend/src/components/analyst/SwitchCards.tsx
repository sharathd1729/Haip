"use client";
// Ask HAIP switches: what would happen, the wording, what is missing, and Approve. Nothing changes without the press.
import { useState } from "react";
import api from "@/lib/api";
import { cn } from "@/lib/utils";

export interface SwitchCardData {
  key: string; title: string; on: boolean; current: boolean; what: string; who: string;
  messages: { title: string; text: string; status: string | null }[]; needs: string[]; note: string | null; hours: number | null;
  can_switch: boolean;
}
export interface SwitchItem { key: string; group: string; title: string; on: boolean }

const BTN = "min-h-11 rounded-lg px-4 text-sm font-semibold disabled:opacity-50";

export function SwitchCard({ card }: { card: SwitchCardData }) {
  const [state, setState] = useState<"ask" | "busy" | "done" | "no">("ask");
  const [hours, setHours] = useState(card.hours ? String(card.hours) : "");
  const [result, setResult] = useState<{ done: string[]; needs: string[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const needsHours = card.key === "hold_hours" && card.on;
  // Already as asked: only worth approving when a message still has to go to Meta, or the hours change.
  const nothingToDo = card.current === card.on && !needsHours && card.messages.every(m => m.status === "approved" || m.status === "pending");

  const approve = async () => {
    setState("busy"); setError(null);
    try {
      const { data } = await api.post("/analyst/switches", { key: card.key, on: card.on, ...(needsHours ? { hours: Number(hours) } : {}) });
      setResult(data); setState("done");
    } catch (e) {
      const detail = (e as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail;
      setError(typeof detail === "string" ? detail : "That didn't go through. Try again."); setState("ask");
    }
  };

  return (
    <div className="mt-3 space-y-3 rounded-xl border border-[var(--haip-border)] bg-[var(--haip-card)] p-3">
      <p className="font-semibold text-[var(--haip-fg)]">Switch {card.on ? "on" : "off"}: {card.title}</p>
      {card.on && (
        <>
          <p className="text-[var(--haip-fg-2)]">{card.what}</p>
          <p className="text-xs text-[var(--haip-fg-subtle)]">Goes to: {card.who}</p>
          {card.messages.map(m => (
            <div key={m.title}>
              <p className="mb-1 text-xs font-semibold text-[var(--haip-fg-subtle)]">Message: {m.title}{m.status === "approved" ? " (approved)" : ""}</p>
              <p className="whitespace-pre-wrap rounded-[12px_12px_12px_4px] bg-[var(--haip-status-success-bg)] px-3 py-2 text-[var(--haip-fg)] [overflow-wrap:anywhere]">{m.text}</p>
            </div>
          ))}
        </>
      )}
      {needsHours && state !== "done" && (
        <label className="flex flex-wrap items-center gap-2 text-[var(--haip-fg)]">
          Free the dates if nothing is paid within
          <input inputMode="numeric" maxLength={3} value={hours} onChange={e => setHours(e.target.value.replace(/\D/g, ""))}
            className="min-h-11 w-20 rounded-lg border border-[var(--haip-border)] bg-[var(--haip-card)] px-2 text-base tabular-nums" />
          hours
        </label>
      )}
      {card.note && state !== "done" && <p className="text-xs text-[var(--haip-fg-subtle)]">{card.note}</p>}
      {state !== "done" && card.needs.length > 0 && (
        <ul className="list-disc space-y-1 pl-5 text-[var(--haip-fg-2)]">{card.needs.map(n => <li key={n}>{n}</li>)}</ul>
      )}
      {error && <p role="alert" className="text-[var(--haip-status-danger-fg)]">{error}</p>}
      {state === "done" && result ? (
        <div role="status" className="space-y-1 text-[var(--haip-fg)]">
          {result.done.map(d => <p key={d}>{d}</p>)}
          {result.needs.map(n => <p key={n} className="text-xs text-[var(--haip-fg-subtle)]">{n}</p>)}
        </div>
      ) : state === "no" ? (
        <p className="text-[var(--haip-fg-subtle)]">Left as it was.</p>
      ) : nothingToDo ? (
        <p className="font-semibold text-[var(--haip-fg)]">This is already {card.on ? "on" : "off"}.</p>
      ) : !card.can_switch ? (
        <p className="text-[var(--haip-fg-subtle)]">There is no switch for this one.</p>
      ) : (
        <div className="flex flex-wrap gap-2">
          <button type="button" className={cn(BTN, "bg-primary text-primary-foreground")} onClick={approve}
            disabled={state === "busy" || (needsHours && !(Number(hours) > 0))}>
            {state === "busy" ? "Working…" : "Approve"}
          </button>
          <button type="button" className={cn(BTN, "border border-[var(--haip-border)] text-[var(--haip-fg-2)]")} onClick={() => setState("no")}
            disabled={state === "busy"}>Not now</button>
        </div>
      )}
    </div>
  );
}

export function SwitchList({ items, onPick, busy }: { items: SwitchItem[]; onPick: (question: string) => void; busy: boolean }) {
  const groups = Array.from(new Set(items.map(i => i.group)));
  return (
    <div className="mt-3 space-y-3">
      {groups.map(g => (
        <div key={g}>
          <p className="mb-1 text-xs font-semibold text-[var(--haip-fg-subtle)]">{g}</p>
          <ul className="divide-y divide-[var(--haip-border)] rounded-xl border border-[var(--haip-border)] bg-[var(--haip-card)]">
            {items.filter(i => i.group === g).map(i => (
              <li key={i.key} className="flex items-center gap-2 px-3 py-1.5">
                <span className="min-w-0 flex-1 text-[var(--haip-fg)]">{i.title}
                  <span className={cn("ml-2 text-xs font-semibold", i.on ? "text-primary" : "text-[var(--haip-fg-subtle)]")}>{i.on ? "On" : "Off"}</span>
                </span>
                <button type="button" disabled={busy} onClick={() => onPick(`Turn ${i.on ? "off" : "on"}: ${i.title}`)}
                  className="min-h-11 shrink-0 rounded-lg px-2 text-[13px] font-semibold text-primary hover:underline disabled:opacity-50">
                  {i.on ? "Switch off" : "Switch on"}
                </button>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}
