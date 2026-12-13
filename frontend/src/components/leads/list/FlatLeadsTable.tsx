"use client";
// The Leads list's flat table, for the lists that are not one stage: Never contacted, Booked / past guests, All people,
// Partners (leadViews.ts). One query across every stage (or the picked stage), with the stage as a column. Moved here from
// the page when the list was rebuilt from the design canvas (Dec 2026); behaviour unchanged.
import { useEffect, useMemo } from "react";
import { useRouter } from "next/navigation";
import { useInfiniteQuery } from "@tanstack/react-query";
import api from "@/lib/api";
import { formatINR } from "@/lib/utils";
import { DataTable, StatusPill, type Column } from "@/components/ui/kit";
import { ValidityBadge } from "@/components/leads/ValidityBadge";
import { CAME_FROM_LABEL, LEAD_TYPE_LABEL, type LeadCard as LeadCardType } from "@/components/leads/LeadCard";
import { ContactProgressTag, VIEW_EMPTY, type LeadView } from "@/components/leads/leadViews";
import type { LeadsFilters } from "@/components/leads/LeadsFilterBar";
import type { PipelineStageRow } from "@/hooks/usePipelineStages";

const LEADS_PAGE_SIZE = 30;

export interface StageMetaEntry { count: number; potential_revenue: number }
export interface LeadsApiPage {
  total: number; page: number; page_size: number;
  stages: Record<string, StageMetaEntry>;
  leads: LeadCardType[];
  /** Whose leads: "team" (owner/manager) or "mine_and_unassigned" (every other role) -- the one visibility rule. */
  scope?: "team" | "mine_and_unassigned";
}

function agoShort(iso?: string): string {
  if (!iso) return "—";
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (m < 60) return `${Math.max(1, m)}m ago`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}h ago` : `${Math.floor(h / 24)}d ago`;
}

function fmtShortDate(iso?: string): string {
  if (!iso) return "—";
  return new Date(iso.length <= 10 ? `${iso}T00:00:00` : iso).toLocaleDateString("en-IN", { day: "numeric", month: "short" });
}

export const LEAD_COLUMNS: Column<LeadCardType>[] = [
  {
    key: "lead", header: "Lead",
    cell: l => (
      <div className="min-w-0">
        <p className="truncate font-semibold text-[var(--haip-fg)]">{l.display_name}</p>
        <p className="truncate text-xs text-[var(--haip-fg-subtle)]">
          {[l.primary_channel, l.occasion].filter(Boolean).join(" · ") || "No details yet"}
        </p>
      </div>
    ),
  },
  { key: "checkin", header: "Check-in", hideBelow: "sm", cell: l => fmtShortDate(l.check_in) },
  {
    key: "budget", header: "Budget", align: "right", hideBelow: "md",
    cell: l => {
      const v = l.quoted_amount || l.budget_estimate;
      return v ? formatINR(v) : <span className="text-[var(--haip-fg-subtle)]">—</span>;
    },
  },
  { key: "owner", header: "Owner", hideBelow: "lg", cell: l => l.assigned_agent_name ?? <span className="text-[var(--haip-fg-subtle)]">Unassigned</span> },
  {
    key: "type", header: "Type", hideBelow: "md",
    cell: l => (
      <span className="grid text-xs">
        <span className="text-[var(--haip-fg)]">{LEAD_TYPE_LABEL[l.lead_type || "guest"] ?? l.lead_type}</span>
        <span className="text-[var(--haip-fg-subtle)]">{CAME_FROM_LABEL[l.came_from || "unknown"]}</span>
        <ValidityBadge validity={l.validity} />
      </span>
    ),
  },
  {
    key: "wait", header: "Reply", hideBelow: "sm",
    cell: l => l.sla_breached
      ? <StatusPill tone="danger">SLA breached</StatusPill>
      : l.response_time_status === "waiting"
        ? <StatusPill tone="warning">Waiting</StatusPill>
        : <span className="text-[var(--haip-fg-subtle)]">—</span>,
  },
  { key: "contact", header: "Contact", hideBelow: "sm", cell: l => <ContactProgressTag progress={l.contact_progress} /> },
  { key: "touch", header: "Last touch", align: "right", cell: l => <span className="text-[var(--haip-fg-subtle)]">{agoShort(l.last_touch_at)}</span> },
];

export function FlatLeadsTable({ view, filters, stageKey, stages, onStagesMeta }: {
  view: LeadView; filters: LeadsFilters; stageKey?: string; stages: PipelineStageRow[];
  onStagesMeta: (meta: Record<string, StageMetaEntry>, scope?: LeadsApiPage["scope"]) => void;
}) {
  const router = useRouter();
  const query = useInfiniteQuery({
    queryKey: ["leads", "view", view, stageKey ?? "", filters],
    queryFn: ({ pageParam }) => api.get("/leads", { params: { page: pageParam, page_size: LEADS_PAGE_SIZE, ...filters, ...(stageKey ? { stage: stageKey } : {}) } })
      .then(r => r.data as LeadsApiPage),
    initialPageParam: 1,
    getNextPageParam: last => (last.page * last.page_size < last.total ? last.page + 1 : undefined),
    refetchInterval: 30_000, refetchOnWindowFocus: true, staleTime: 10_000,
  });
  const rows = query.data?.pages.flatMap(p => p.leads) ?? [];
  const first = query.data?.pages[0];
  const total = first?.total;
  // The stage pills' counts follow this list's filters, as they do on the board.
  useEffect(() => { if (first) onStagesMeta(first.stages, first.scope); }, [first, onStagesMeta]);
  const columns = useMemo<Column<LeadCardType>[]>(() => {
    const byKey = Object.fromEntries(stages.map(s => [s.key, s]));
    const stageCol: Column<LeadCardType> = {
      key: "stage", header: "Stage", hideBelow: "sm",
      cell: l => {
        const st = byKey[l.stage_key ?? ""];
        return st ? (
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-[13px] text-[var(--haip-fg-2)]">
            <span className="size-2 rounded-full" style={{ background: st.color }} aria-hidden />{st.label}
          </span>
        ) : <span className="text-[var(--haip-fg-subtle)]">—</span>;
      },
    };
    return [LEAD_COLUMNS[0], stageCol, ...LEAD_COLUMNS.slice(1)];
  }, [stages]);
  return (
    <div className="flex-1 space-y-2 overflow-y-auto p-4 sm:p-6">
      <DataTable<LeadCardType>
        columns={columns} rows={rows} rowKey={l => l.inquiry_id}
        loading={query.isPending} error={query.isError ? "Could not load this list." : null} onRetry={() => query.refetch()}
        empty={VIEW_EMPTY[view]}
        onRowClick={l => router.push(`/dashboard/leads/${l.inquiry_id}`)}
        maxHeightClass="max-h-[calc(100dvh-240px)]"
      />
      {query.hasNextPage && (
        <button onClick={() => query.fetchNextPage()} disabled={query.isFetchingNextPage} className="haip-btn-secondary !min-h-9 text-[13px]">
          {query.isFetchingNextPage ? "Loading…" : `Load more (${rows.length} of ${total})`}
        </button>
      )}
    </div>
  );
}
