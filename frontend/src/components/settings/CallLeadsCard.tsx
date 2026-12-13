"use client";
// Settings > Lead rules: which phone lines make leads (call_lead_lines; owner 13 Dec 2026: the client chooses, nothing is
// fixed). Off = a call on that line is saved only when the person is already a lead; anyone else's call is not saved.
// The team & office number list (Settings > Calls app phones) is never leads, whatever these say. Both on until the client
// saves. Backend: GET/PUT /call-leads/settings (owner/manager, audited).
import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import api from "@/lib/api";
import { Loader2 } from "@/lib/icons";
import { useToast } from "@/components/ui/toast";
import { Card, CardBody, CardHeader } from "@/components/ui/kit";
import { cn } from "@/lib/utils";

interface Cfg { office_line: boolean; team_phones: boolean; chosen: boolean }

const LINES: { key: "office_line" | "team_phones"; label: string; hint: string }[] = [
  { key: "office_line", label: "Calls on the office line (IVR) count as leads",
    hint: "Off: only callers who are already leads get the call on their record. Other office-line calls are not saved." },
  { key: "team_phones", label: "Calls on team members' own phones (Calls app) count as leads",
    hint: "Off: only calls with people who are already leads are saved. Other calls on staff phones are not saved." },
];

export function CallLeadsCard() {
  const qc = useQueryClient();
  const { toast } = useToast();
  const q = useQuery<Cfg>({ queryKey: ["call-leads-settings"], queryFn: () => api.get("/call-leads/settings").then(r => r.data) });
  const [cfg, setCfg] = useState<Cfg | null>(null);
  useEffect(() => { if (q.data) setCfg(q.data); }, [q.data]);
  const save = useMutation({
    mutationFn: () => api.put("/call-leads/settings", { office_line: cfg!.office_line, team_phones: cfg!.team_phones }).then(r => r.data as Cfg),
    onSuccess: d => { qc.setQueryData(["call-leads-settings"], d); toast({ variant: "success", title: "Saved · logged" }); },
    onError: () => toast({ variant: "error", title: "Not saved", description: "Try again." }),
  });
  return (
    <Card>
      <CardHeader title="Which calls make leads" description="Choose whether calls on each line can bring in new leads. Numbers on your team & office list are never leads." />
      <CardBody className="grid gap-3">
        {q.isPending ? (
          <p className="flex items-center gap-2 text-sm text-[var(--haip-fg-muted)]"><Loader2 size={14} className="animate-spin" aria-hidden /> Loading…</p>
        ) : q.isError || !cfg ? (
          <p className="text-sm text-[var(--haip-fg-muted)]">Couldn&apos;t load this. <button type="button" className="font-semibold text-primary" onClick={() => q.refetch()}>Try again</button></p>
        ) : (
          <>
            {!cfg.chosen && (
              <p className="rounded-xl bg-[var(--haip-status-info-bg)] px-3 py-2 text-[13px] text-[var(--haip-status-info-fg)]">
                You haven&apos;t chosen yet, so calls on both lines count as leads.
              </p>
            )}
            {LINES.map((l, i) => (
              <label key={l.key} className={cn("flex min-h-11 items-start gap-2.5 text-[14px] text-[var(--haip-fg)]", i > 0 && "border-t border-[var(--haip-border)] pt-3")}>
                <input type="checkbox" className="mt-0.5 size-5 shrink-0 accent-[var(--primary)]" checked={cfg[l.key]}
                  onChange={e => setCfg({ ...cfg, [l.key]: e.target.checked })} />
                <span><span className="block font-semibold">{l.label}</span><span className="block text-[12.5px] text-[var(--haip-fg-subtle)]">{l.hint}</span></span>
              </label>
            ))}
            <button type="button" disabled={save.isPending} onClick={() => save.mutate()}
              className="inline-flex min-h-11 items-center justify-center justify-self-start gap-1.5 rounded-xl bg-primary px-4 text-[14px] font-semibold text-primary-foreground disabled:opacity-60">
              {save.isPending && <Loader2 size={14} className="animate-spin" aria-hidden />} Save
            </button>
          </>
        )}
      </CardBody>
    </Card>
  );
}
