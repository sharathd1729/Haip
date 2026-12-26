"use client";
// "2 of 3 in Quote sent" with previous / next, as on the design canvas (Dec 2026): where this lead sits in its stage, in the
// order the Leads list shows that stage (Late, Due now, Due today, then On track, from GET /leads/attention), so a person can
// work through a stage without going back to the list. Reads the first 200 lead ids of the stage (GET /leads/stage-ids: ids
// only, the list's own visibility rule); a lead past that shows no position.
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import api from "@/lib/api";
import { ChevronLeft, ChevronRight } from "@/lib/icons";
import { BAND_ORDER, type Attention } from "@/components/leads/list/LeadsQueueParts";

export function leadPosition(ids: string[], id: string): { index: number; prev?: string; next?: string } | null {
  const i = ids.indexOf(id);
  if (i < 0) return null;
  return { index: i, prev: ids[i - 1], next: ids[i + 1] };
}

export function LeadPosition({ inquiryId, stageKey, stageLabel }: { inquiryId: string; stageKey?: string | null; stageLabel: string }) {
  const att = useQuery<Attention>({
    queryKey: ["lead-attention", "team"],
    queryFn: () => api.get("/leads/attention").then(r => r.data),
    staleTime: 30_000, enabled: !!stageKey,
  }).data;
  const page = useQuery<{ total: number; ids: string[] }>({
    queryKey: ["leads", "position", stageKey],
    queryFn: () => api.get("/leads/stage-ids", { params: { stage: stageKey, limit: 200 } }).then(r => r.data),
    staleTime: 30_000, enabled: !!stageKey,
  }).data;
  if (!stageKey || !Array.isArray(page?.ids)) return null;
  const band = (id: string) => att?.leads[id]?.band ?? "ok";
  const ids = BAND_ORDER.flatMap(b => page.ids.filter(id => band(id) === b));
  const pos = leadPosition(ids, inquiryId);
  if (!pos) return null;
  const arrow = "grid size-10 place-items-center rounded-[10px] border border-[var(--haip-border)] bg-[var(--haip-card)] text-[var(--haip-fg-2)]";
  return (
    <nav aria-label="Leads in this stage" className="ml-auto flex items-center gap-1.5">
      <span className="mr-1 text-[13px] text-[var(--haip-fg-2)] tabular-nums">{pos.index + 1} of {page.total} in {stageLabel}</span>
      {pos.prev ? <Link href={`/dashboard/leads/${pos.prev}`} aria-label="Previous lead" className={`${arrow} hover:bg-[var(--haip-surface)]`}><ChevronLeft size={18} aria-hidden /></Link>
        : <span aria-hidden className={`${arrow} opacity-40`}><ChevronLeft size={18} /></span>}
      {pos.next ? <Link href={`/dashboard/leads/${pos.next}`} aria-label="Next lead" className={`${arrow} hover:bg-[var(--haip-surface)]`}><ChevronRight size={18} aria-hidden /></Link>
        : <span aria-hidden className={`${arrow} opacity-40`}><ChevronRight size={18} /></span>}
    </nav>
  );
}
