"use client";
// The Leads list's data, shared by the desktop list (LeadsQueue) and the phone list (PhoneLeads) so both show the same
// counts, the same quick lists and the same groups. Reads only GET /leads (the one visibility rule) and GET /leads/attention
// (the Late / Due groups, from My day's work queue).
import { useMemo } from "react";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import api from "@/lib/api";
import { useSegment } from "@/lib/segments";
import { usePipelineStages, type PipelineStageRow } from "@/hooks/usePipelineStages";
import type { LeadCard } from "@/components/leads/LeadCard";
import type { LeadsApiPage, StageMetaEntry } from "./FlatLeadsTable";
import type { Attention } from "./LeadsQueueParts";

export type QuickKey = "new" | "new_needs" | "late" | "unassigned" | "soon" | "came_back" | "igads";
/** The two halves of New (owner, 14 Dec 2026): nobody attended yet, split by the workspace's lead rules. */
export const NEW_KEYS: QuickKey[] = ["new", "new_needs"];
export const NEW_PARAMS: Record<"new" | "new_needs", Params> = {
  new: { view: "new", validity: "valid" }, new_needs: { view: "new", validity: "invalid" },
};
export type Params = Record<string, string | undefined>;
export interface QuickList { key: QuickKey; name: string; rule: string; dot: string; count?: number; params: Params; waiting: boolean; keep?: (l: LeadCard) => boolean }

export const PAGE = 30;
const isTriage = (s: PipelineStageRow) => s.category === "invalid" || s.category === "marketing";
export const cap = (w: string) => w.charAt(0).toUpperCase() + w.slice(1);

export function useLeadsPages(key: unknown[], params: Params, enabled = true, pageSize = PAGE) {
  return useInfiniteQuery({
    queryKey: ["leads", "queue", ...key, params],
    queryFn: ({ pageParam }) => api.get("/leads", { params: { ...params, page: pageParam, page_size: pageSize } }).then(r => r.data as LeadsApiPage),
    initialPageParam: 1,
    getNextPageParam: last => (last.page * last.page_size < last.total ? last.page + 1 : undefined),
    enabled, refetchInterval: 30_000, refetchOnWindowFocus: true, staleTime: 10_000,
  });
}

const count = (key: string, params: Params) => ({
  queryKey: ["leads", "queue", key, params],
  queryFn: () => api.get("/leads", { params: { ...params, page: 1, page_size: 1 } }).then(r => r.data as LeadsApiPage),
  staleTime: 30_000,
});

/** Stages, counts, how many are late, and the six quick lists, for whoever is looking (`mine` = only their own leads). */
export function useLeadsQueue(base: Params, mine: boolean) {
  const seg = useSegment();
  const { data: stages = [], isPending: stagesPending } = usePipelineStages();
  const mainStages = useMemo(() => stages.filter(s => !isTriage(s) && !s.is_closed_lost), [stages]);
  const otherStages = useMemo(() => stages.filter(s => isTriage(s) || s.is_closed_lost), [stages]);
  const stageByKey = useMemo(() => Object.fromEntries(stages.map(s => [s.key, s])), [stages]);

  const att = useQuery<Attention>({
    queryKey: ["lead-attention", mine ? "mine" : "team"],
    queryFn: () => api.get("/leads/attention", { params: mine ? { mine: true } : {} }).then(r => r.data),
    refetchInterval: 30_000, staleTime: 10_000,
  }).data;
  // A lead nobody has attended yet shows once, under New, and joins its stage once a person replies or calls (owner,
  // 14 Dec 2026): every stage count, list and board column asks for view "attended" = everyone else.
  const stageBase = useMemo<Params>(() => ({ ...base, view: "attended" }), [base]);
  const summary = useQuery({ ...count("summary", stageBase), refetchInterval: 30_000, staleTime: 10_000 });
  // Not attended (owner rule, 14 Dec 2026): nobody from the team has replied or called yet. An agent's call that the guest did
  // not pick up counts as attended; a guest who called and got no answer is still here (backend new_lead_inquiry_ids).
  // Split by the workspace's lead rules (owner, 14 Dec 2026): valid first, then the ones still missing something the rules
  // ask for (for Rathaa the travel date), which the first call should find out.
  const freshValid = useQuery({ ...count("count-new", { ...base, ...NEW_PARAMS.new }), refetchInterval: 30_000 });
  const freshNeeds = useQuery({ ...count("count-new-needs", { ...base, ...NEW_PARAMS.new_needs }), refetchInterval: 30_000 });
  const unassigned = useQuery(count("count-unassigned", { ...base, assigned_to: "unassigned" }));
  const igads = useQuery(count("count-ig", { ...base, source: "meta_ig", came_from: "paid" }));
  const soon = useQuery({
    queryKey: ["leads", "queue", "soon", base],
    queryFn: () => api.get("/leads", { params: { ...base, checkin_date_preset: "next_14d", page: 1, page_size: 200 } }).then(r => r.data as LeadsApiPage),
    staleTime: 30_000,
  });
  const notBooked = (l: LeadCard) => !stageByKey[l.stage_key ?? ""]?.is_closed_won;
  const meta: Record<string, StageMetaEntry> = summary.data?.stages ?? {};

  const quick: QuickList[] = [
    { key: "new", name: "New, valid", rule: "Nobody from the team has replied or called yet, and they meet your lead rules. A guest who called and got no answer is here too.",
      dot: "var(--haip-accent-ink)", count: freshValid.data?.total, params: { ...base, ...NEW_PARAMS.new }, waiting: false },
    { key: "new_needs", name: "New, needs details", rule: "Nobody from the team has replied or called yet, and something your lead rules ask for is missing, like the travel date. Ask for it on the first call.",
      dot: "var(--haip-status-warning-fg)", count: freshNeeds.data?.total, params: { ...base, ...NEW_PARAMS.new_needs }, waiting: false },
    { key: "late", name: "Late now", rule: "Past the time you promise to reply or call.", dot: "var(--haip-accent-ink)",
      count: att?.lists.late.length, params: { ...base, ids: (att?.lists.late ?? []).join(",") }, waiting: !att },
    { key: "unassigned", name: "Not assigned", rule: "Nobody owns these yet.", dot: "var(--haip-accent-ink)",
      count: unassigned.data?.total, params: { ...base, assigned_to: "unassigned" }, waiting: false },
    { key: "soon", name: `${cap(seg.start)} in 2 weeks`, rule: `Their ${seg.start} is within 14 days and they have not booked.`, dot: "var(--haip-status-warning-fg)",
      count: soon.data ? soon.data.leads.filter(notBooked).length : undefined, params: { ...base, checkin_date_preset: "next_14d" }, waiting: false, keep: notBooked },
    { key: "came_back", name: "Came back", rule: "Lost before, then wrote to you again.", dot: "var(--primary)",
      count: att?.lists.came_back.length, params: { ...base, ids: (att?.lists.came_back ?? []).join(",") }, waiting: !att },
    { key: "igads", name: "From Instagram ads", rule: "First reached you through an Instagram ad.", dot: "var(--haip-fg-subtle)",
      count: igads.data?.total, params: { ...base, source: "meta_ig", came_from: "paid" }, waiting: false },
  ];
  const open = summary.data && freshValid.data && freshNeeds.data
    ? mainStages.filter(s => !s.is_closed_won).reduce((n, s) => n + (meta[s.key]?.count ?? 0), freshValid.data.total + freshNeeds.data.total)
    : undefined;
  return { stages, stagesPending, mainStages, otherStages, stageByKey, att, meta, summary, quick, open, stageBase,
    unassignedCount: unassigned.data?.total };
}

/** One stage's leads: the ones the work queue says need a person first (whatever page they are on), then the rest. */
export function useStageRows(stageKey: string, base: Params, att?: Attention) {
  const urgentIds = useMemo(() => Object.entries(att?.leads ?? {}).filter(([, v]) => v.stage_key === stageKey).map(([id]) => id).slice(0, 200), [att, stageKey]);
  const urgent = useQuery<LeadsApiPage>({
    queryKey: ["leads", "queue", "urgent", stageKey, base, urgentIds],
    queryFn: () => api.get("/leads", { params: { ...base, ids: urgentIds.join(","), page: 1, page_size: 200 } }).then(r => r.data),
    enabled: !!stageKey && urgentIds.length > 0, staleTime: 10_000,
  });
  const rest = useLeadsPages(["stage", stageKey], { ...base, stage: stageKey }, !!stageKey);
  const rows = useMemo(() => {
    const seen = new Set<string>();
    const out: LeadCard[] = [];
    for (const l of [...(urgent.data?.leads ?? []), ...(rest.data?.pages.flatMap(p => p.leads) ?? [])]) {
      if (seen.has(l.inquiry_id)) continue;
      seen.add(l.inquiry_id); out.push(l);
    }
    return out;
  }, [urgent.data, rest.data]);
  const total = rest.data?.pages[0]?.total ?? 0;
  const loaded = rest.data?.pages.flatMap(p => p.leads).length ?? 0;
  return { rows, query: rest, total, more: Math.min(PAGE, Math.max(0, total - loaded)) };
}

/** A quick list's leads (all of them, 50 at a time), with the list's own extra rule applied. */
export function useQuickRows(q: QuickList) {
  const query = useLeadsPages(["quick", q.key], q.params, !q.waiting, 50);
  const rows = (query.data?.pages.flatMap(p => p.leads) ?? []).filter(q.keep ?? (() => true));
  return { rows, query };
}

/** Rows grouped by stage, in pipeline order (a quick list mixes stages). */
export function byStage(rows: LeadCard[], stages: PipelineStageRow[]): { title: string; leads: LeadCard[] }[] {
  const groups = stages.map(s => ({ title: s.label, leads: rows.filter(l => l.stage_key === s.key) })).filter(g => g.leads.length);
  const unstaged = rows.filter(l => !stages.some(s => s.key === l.stage_key));
  return unstaged.length ? [...groups, { title: "No stage", leads: unstaged }] : groups;
}
