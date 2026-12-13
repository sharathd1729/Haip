"use client";
// Settings > Calls app phones: team & office numbers. Calls with these numbers are not leads, so the Calls app's calls
// with them are never saved. Staff phones come from each person's HAIP account (read-only here); the rest are added.
// Backend: GET/POST/DELETE /calls-app/team-numbers (owner / manager).
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import api from "@/lib/api";
import { Building2, Loader2, Plus, Trash2, Truck, Users } from "@/lib/icons";
import { Card, CardBody, CardHeader, EmptyState } from "@/components/ui/kit";
import { useToast } from "@/components/ui/toast";

interface TeamNumber { number: string; label: "colleague" | "office" | "supplier"; name: string | null; staff: boolean; ivr?: boolean; ops?: boolean }

const INPUT = "min-h-11 w-full rounded-xl border border-[var(--haip-border)] bg-[var(--haip-card)] px-3 text-[16px] focus:outline-none focus:ring-2 focus:ring-primary/30";

const LABEL = { colleague: { text: "Colleague", icon: Users }, office: { text: "Office line", icon: Building2 },
  supplier: { text: "Supplier or driver", icon: Truck } } as const;

function detail(e: unknown, fallback: string): string {
  const d = (e as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail;
  return typeof d === "string" ? d : fallback;
}

export function TeamNumbersCard() {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [number, setNumber] = useState("");
  const [label, setLabel] = useState<TeamNumber["label"]>("colleague");
  const list = useQuery<TeamNumber[]>({
    queryKey: ["team-numbers"],
    queryFn: () => api.get("/calls-app/team-numbers").then(r => r.data.numbers),
  });
  const done = () => qc.invalidateQueries({ queryKey: ["team-numbers"] });
  const add = useMutation({
    mutationFn: () => api.post("/calls-app/team-numbers", { number, label }),
    onSuccess: () => { setNumber(""); done(); toast({ variant: "success", title: "Added · logged" }); },
    onError: e => toast({ variant: "error", title: "Not added", description: detail(e, "Check your connection and try again.") }),
  });
  const remove = useMutation({
    mutationFn: (n: string) => api.delete("/calls-app/team-numbers", { params: { number: n } }),
    onSuccess: () => { done(); toast({ variant: "success", title: "Removed · logged" }); },
    onError: e => toast({ variant: "error", title: "Not removed", description: detail(e, "Check your connection and try again.") }),
  });

  return (
    <Card>
      <CardHeader title="Team & office numbers"
        description="Calls with these numbers are not leads. Staff phones skip them, so they are never saved in HAIP." />
      <CardBody className="grid gap-3">
        {list.isPending ? (
          <p className="flex items-center gap-2 text-sm text-[var(--haip-fg-muted)]"><Loader2 size={14} className="animate-spin" aria-hidden /> Loading…</p>
        ) : list.isError ? (
          <EmptyState title="Couldn't load the numbers" hint={detail(list.error, "Check your connection and try again.")}
            action={<button type="button" onClick={() => list.refetch()} className="haip-btn-primary min-h-11">Try again</button>} />
        ) : list.data.length === 0 ? (
          <p className="text-[14px] text-[var(--haip-fg-subtle)]">No numbers yet. Add the office line, drivers and suppliers below. Staff phones show here once they are saved on each person&apos;s account.</p>
        ) : (
          <ul className="grid gap-1.5">
            {list.data.map(t => {
              const L = LABEL[t.label] ?? LABEL.colleague;
              return (
                <li key={t.number} className="flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-[var(--haip-border)] px-3 py-1.5">
                  <L.icon size={16} className="shrink-0 text-[var(--haip-fg-muted)]" aria-label={L.text} />
                  <span className="text-[15px] font-semibold tabular-nums">{t.number}</span>
                  <span className="min-w-0 flex-1 truncate text-[13px] text-[var(--haip-fg-subtle)]">
                    {t.staff ? `${t.name || "Staff"} · ${t.ops ? "from Ops staff" : "from their account"}` : t.ivr ? "Office line · from your IVR" : L.text}
                  </span>
                  {!t.staff && !t.ivr && (
                    <button type="button" aria-label={`Remove ${t.number}`} disabled={remove.isPending}
                      onClick={() => remove.mutate(t.number)}
                      className="inline-flex size-11 items-center justify-center rounded-lg text-[var(--haip-fg-muted)] hover:bg-[var(--haip-status-danger-bg)] hover:text-[var(--haip-status-danger-fg)]">
                      <Trash2 size={16} aria-hidden />
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        <form className="flex flex-wrap items-end gap-2" onSubmit={e => { e.preventDefault(); if (number.trim()) add.mutate(); }}>
          <label className="grid min-w-[12rem] flex-1 gap-1 text-[13px] font-semibold text-[var(--haip-fg-muted)]">
            Phone number
            <input type="tel" inputMode="tel" autoComplete="off" value={number} onChange={e => setNumber(e.target.value)}
              placeholder="+91 98xxx xxxxx" className={INPUT} />
          </label>
          <label className="grid gap-1 text-[13px] font-semibold text-[var(--haip-fg-muted)]">
            Who
            <select value={label} onChange={e => setLabel(e.target.value as TeamNumber["label"])} className={INPUT}>
              {Object.entries(LABEL).map(([v, l]) => <option key={v} value={v}>{l.text}</option>)}
            </select>
          </label>
          <button type="submit" disabled={add.isPending || !number.trim()} className="haip-btn-primary inline-flex min-h-11 items-center gap-1.5">
            <Plus size={16} aria-hidden /> {add.isPending ? "Adding…" : "Add"}
          </button>
        </form>
      </CardBody>
    </Card>
  );
}
