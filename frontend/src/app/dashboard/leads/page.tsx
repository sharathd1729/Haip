"use client";
import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { ValidityBadge } from "@/components/leads/ValidityBadge";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useSession } from "next-auth/react";
import { useInfiniteQuery, useIsFetching, useQueryClient } from "@tanstack/react-query";
import { RefreshCw, Settings2, ChevronDown, Plus, Filter } from "@/lib/icons";
import api from "@/lib/api";
import { CAME_FROM_LABEL, LEAD_TYPE_LABEL, LeadCard, type LeadCard as LeadCardType } from "@/components/leads/LeadCard";
import { groupLeads, LEAD_GROUP_LABEL } from "@/components/leads/leadGroups";
import { SkeletonCard } from "@/components/ui/SkeletonCard";
import { cn, formatINR } from "@/lib/utils";
import { DataTable, PageHeader, StatusPill, Tabs, type Column } from "@/components/ui/kit";
import { usePipelineStages, type PipelineStageRow } from "@/hooks/usePipelineStages";
import { LeadsFilterBar, activeFilterCount, type LeadsFilters } from "@/components/leads/LeadsFilterBar";
import { ContactProgressTag, LEAD_VIEWS, VIEW_EMPTY, isBoardView, saveView, savedView, viewParams, type LeadView } from "@/components/leads/leadViews";
import { useIsPhone } from "@/lib/useIsPhone";
import { PhoneLeads } from "@/components/leads/phone/PhoneLeads";
import { useCapabilities } from "@/lib/access";

// B5: only needed once the user opens pipeline settings -- keep it out of
// this route's initial chunk.
const PipelineSettingsModal = dynamic(
  () => import("@/components/leads/PipelineSettingsModal").then(m => m.PipelineSettingsModal),
  { ssr: false }
);
const AddLeadModal = dynamic(
  () => import("@/components/leads/AddLeadModal").then(m => m.AddLeadModal),
  { ssr: false }
);

const ALL_STAGES_ID = "__all__";
const LEADS_PAGE_SIZE = 30;

interface StageMetaEntry {
  count: number;
  potential_revenue: number;
}

interface LeadsApiPage {
  total: number;
  page: number;
  page_size: number;
  stages: Record<string, StageMetaEntry>;
  leads: LeadCardType[];
  /** Whose leads: "team" (owner/manager) or "mine_and_unassigned" (every other role) -- the one visibility rule. */
  scope?: "team" | "mine_and_unassigned";
}

// Filter chips (stage, triage, "assigned to me"): white with a green border, solid green when chosen. A stage's own colour
// is tenant data, so it shows only as a dot.
const PILL = "lx-stage-pill inline-flex min-h-10 flex-shrink-0 items-center gap-2 border px-3.5 text-[13px] transition-colors duration-150";
const PILL_ON = "border-[var(--haip-tab-active-bg)] bg-[var(--haip-tab-active-bg)] text-[var(--haip-tab-active-fg)]";
const PILL_OFF = "border-[var(--haip-btn-secondary-border)] bg-[var(--haip-card)] text-[var(--accent-foreground)] hover:bg-[var(--haip-btn-secondary-hover)]";
const ICON_BTN = "haip-btn-secondary order-3 size-10 !min-h-0 !p-0 sm:order-none";

const SCOPE_LABEL = { team: "Showing: whole team", mine_and_unassigned: "Showing: your leads + unassigned" } as const;

// ─── Fetch ────────────────────────────────────────────────────────────────────
// One bounded query PER stage column, not one big fetch for the whole board.
// The Kanban needs every visible column populated at once (client-side
// bucketing by stage_key doesn't work with a single flat page), which is why
// this used to request page_size=1000 in a single call -- against Ratha's
// real 683 inquiries that made the endpoint take >30s (see B8/leads_service's
// N+1 fix). Fetching each column separately, bounded and independently
// paginated, keeps every request small regardless of total pipeline size.
//
// The `stages` field in the response is a full count+revenue summary across
// ALL stages (see leads_service._build_stage_summary), not just the one this
// call filtered to -- so any one column's response carries everything the
// header/badges need; no separate aggregate endpoint required.

async function fetchStageLeads(stageKey: string, filters: LeadsFilters, page: number) {
  const params: Record<string, string | number> = {
    page, page_size: LEADS_PAGE_SIZE, stage: stageKey, ...filters,
  };
  const res = await api.get("/leads", { params });
  return res.data as LeadsApiPage;
}

function useStageLeads(stageKey: string, filters: LeadsFilters, onStagesMeta: (meta: Record<string, StageMetaEntry>, scope?: LeadsApiPage["scope"]) => void) {
  const query = useInfiniteQuery({
    queryKey: ["leads", "stage", stageKey, filters],
    queryFn: ({ pageParam }) => fetchStageLeads(stageKey, filters, pageParam),
    initialPageParam: 1,
    getNextPageParam: (lastPage) => {
      const loaded = lastPage.page * lastPage.page_size;
      return loaded < lastPage.total ? lastPage.page + 1 : undefined;
    },
    refetchInterval: 30_000,
    // Changes made on another device (a stage, an owner, a source) must show up when this one is picked up again: the app-wide
    // default turns these off, which left a phone showing an old board after returning to the tab.
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
    staleTime: 10_000,
  });

  const lastPage = query.data?.pages[query.data.pages.length - 1];

  // Bubble the stage summary up to the parent (header total, badge counts on
  // the other pills) in an effect, not during render -- calling a parent's
  // setState directly from a child's render body trips React's "Cannot
  // update a component while rendering a different component" warning.
  useEffect(() => {
    if (lastPage) onStagesMeta(lastPage.stages, lastPage.scope);
  }, [lastPage, onStagesMeta]);

  const leads = query.data?.pages.flatMap(p => p.leads) ?? [];
  // isPending, not isLoading: on the server a query never fetches, so isLoading was false there and the empty "0" column
  // painted until the browser's fetch began. isPending is true until data exists, on both sides.
  return { leads, ...query, isLoading: query.isPending };
}

// ─── Stage column ─────────────────────────────────────────────────────────────

function StageColumn({
  stage,
  filters,
  onStagesMeta,
}: {
  stage: PipelineStageRow;
  filters: LeadsFilters;
  onStagesMeta: (meta: Record<string, StageMetaEntry>) => void;
}) {
  const { leads, isLoading, isFetchingNextPage, hasNextPage, fetchNextPage, data } =
    useStageLeads(stage.key, filters, onStagesMeta);

  const meta = data?.pages[0]?.stages[stage.key];
  const count: number | string = isLoading ? "…" : meta?.count ?? leads.length;
  const revenue = meta?.potential_revenue ?? 0;

  return (
    <div className="lx-col flex w-[288px] flex-shrink-0 flex-col">
      {/* Column header: the stage's own colour (tenant data) as a dot, its name, how many, what they could be worth. */}
      <div className="flex-shrink-0 px-3 pb-2.5 pt-3">
        <div className="flex items-center gap-2">
          <span className="size-2.5 flex-shrink-0 rounded-full" style={{ background: stage.color }} aria-hidden />
          <span className="min-w-0 flex-1 truncate text-[14px] font-semibold text-[var(--haip-fg)]">{stage.label}</span>
          <span className="num flex-shrink-0 rounded-full bg-[var(--haip-card)] px-2 text-[12px] font-semibold leading-[22px] text-[var(--haip-fg-2)]">{count}</span>
        </div>
        {revenue > 0 && (
          <p className="num mt-1 pl-[18px] text-[12px] text-[var(--haip-fg-subtle)]">₹{Number(revenue).toLocaleString("en-IN")} possible</p>
        )}
      </div>

      {/* Cards scroll area */}
      <div className="haip-scrollbar max-h-[calc(100dvh-200px)] flex-1 space-y-2 overflow-y-auto px-2 pb-2">
        {isLoading ? (
          <SkeletonCard />
        ) : leads.length === 0 ? (
          <div className="flex items-center justify-center py-10 text-[13px] text-[var(--haip-fg-subtle)]">No leads here</div>
        ) : (
          <>
            {leads.map(lead => <LeadCard key={lead.inquiry_id} lead={lead} />)}
            {hasNextPage && (
              <button
                onClick={() => fetchNextPage()}
                disabled={isFetchingNextPage}
                className="haip-btn-secondary w-full !min-h-9 text-[12.5px]"
              >
                <ChevronDown size={14} className={isFetchingNextPage ? "animate-spin" : ""} />
                {isFetchingNextPage ? "Loading…" : `Load more (${Number(count) - leads.length} left)`}
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
}

// ─── Mobile stage section ──────────────────────────────────────────────────────

function MobileStageSection({
  stage,
  filters,
  onStagesMeta,
}: {
  stage: PipelineStageRow;
  filters: LeadsFilters;
  onStagesMeta: (meta: Record<string, StageMetaEntry>) => void;
}) {
  const { leads, isLoading, isFetchingNextPage, hasNextPage, fetchNextPage, data } =
    useStageLeads(stage.key, filters, onStagesMeta);

  const meta = data?.pages[0]?.stages[stage.key];
  const count: number | string = isLoading ? "…" : meta?.count ?? leads.length;
  const revenue = meta?.potential_revenue ?? 0;

  return (
    <div>
      <div className="mb-3 flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          {/* The stage's own colour is tenant data (pipeline settings), so it stays a runtime value. */}
          <span className="size-2.5 flex-shrink-0 rounded-full" style={{ background: stage.color }} />
          <span className="truncate font-[family-name:var(--font-display)] text-[17px] font-semibold text-[var(--haip-fg)]">{stage.label}</span>
          <span className="num flex-shrink-0 rounded-full bg-[var(--haip-status-neutral-bg)] px-2 py-0.5 text-[12px] font-semibold text-[var(--haip-fg-muted)]">{count}</span>
        </div>
        {revenue > 0 && (
          <p className="num flex-shrink-0 text-[12.5px] text-[var(--haip-fg-subtle)]">₹{Number(revenue).toLocaleString("en-IN")}</p>
        )}
      </div>
      {isLoading ? (
        <SkeletonCard />
      ) : leads.length === 0 ? (
        <div className="flex items-center justify-center rounded-2xl bg-[var(--haip-status-neutral-bg)] py-8 text-[13.5px] text-[var(--haip-fg-subtle)]">
          No leads in this stage
        </div>
      ) : (
        <div className="space-y-4">
          {/* Grouped by what to do next (Act now / Today / Later); within a group the server's order stands. */}
          {groupLeads(leads).map(group => (
            <section key={group.key} aria-label={`${LEAD_GROUP_LABEL[group.key]}, ${group.leads.length}`}>
              <h3 className={cn("mb-2 flex items-center gap-2 px-0.5 text-[13px] font-semibold",
                group.key === "now" ? "text-[var(--haip-status-danger-fg)]" : "text-[var(--haip-fg-muted)]")}>
                {group.key === "now" && <span className="size-2 rounded-full bg-[var(--haip-status-danger-fg)]" aria-hidden />}
                {LEAD_GROUP_LABEL[group.key]}
                <span className="num font-medium text-[var(--haip-fg-subtle)]">{group.leads.length}</span>
              </h3>
              <div className="space-y-2">{group.leads.map(lead => <LeadCard key={lead.inquiry_id} lead={lead} />)}</div>
            </section>
          ))}
          {hasNextPage && (
            <button
              onClick={() => fetchNextPage()}
              disabled={isFetchingNextPage}
              className="flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl border border-[var(--haip-border)] bg-[var(--haip-card)] text-[13.5px] font-semibold text-[var(--haip-fg-muted)] transition-colors duration-150 disabled:opacity-50"
            >
              <ChevronDown size={14} className={isFetchingNextPage ? "animate-spin" : ""} />
              {isFetchingNextPage ? "Loading…" : `Load more (${Number(count) - leads.length} left)`}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

// ─── Table layout ─────────────────────────────────────────────────────────────
// Same per-stage queries as the board, shown as one table per stage. Rows open the lead.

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

const LEAD_COLUMNS: Column<LeadCardType>[] = [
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

function StageTable({
  stage, filters, onStagesMeta,
}: {
  stage: PipelineStageRow; filters: LeadsFilters;
  onStagesMeta: (meta: Record<string, StageMetaEntry>) => void;
}) {
  const router = useRouter();
  const { leads, isLoading, isError, refetch, isFetchingNextPage, hasNextPage, fetchNextPage, data } =
    useStageLeads(stage.key, filters, onStagesMeta);
  const count = data?.pages[0]?.stages[stage.key]?.count ?? leads.length;

  return (
    <section className="space-y-2">
      <h2 className="flex items-center gap-2 text-[15px] font-semibold text-[var(--haip-fg)]">
        <span className="size-2.5 rounded-full" style={{ background: stage.color }} aria-hidden />
        {stage.label}
        <span className="num text-[13px] font-medium text-[var(--haip-fg-subtle)]">{count}</span>
      </h2>
      <DataTable<LeadCardType>
        columns={LEAD_COLUMNS} rows={leads} rowKey={l => l.inquiry_id}
        loading={isLoading} error={isError ? "Could not load this stage." : null} onRetry={() => refetch()}
        empty={{ title: `Nothing in ${stage.label}`, hint: "Leads that reach this stage appear here." }}
        onRowClick={l => router.push(`/dashboard/leads/${l.inquiry_id}`)}
        maxHeightClass="max-h-[60vh]"
      />
      {hasNextPage && (
        <button onClick={() => fetchNextPage()} disabled={isFetchingNextPage}
          className="haip-btn-secondary !min-h-9 text-[13px]">
          {isFetchingNextPage ? "Loading…" : "Load more"}
        </button>
      )}
    </section>
  );
}

// ─── Flat list (New, Booked, All people, Partners & vendors) ─────────────────
// One query across every stage (or the picked stage pill), with the stage as a column.

function FlatLeadsTable({ view, filters, stageKey, stages, onStagesMeta }: {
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

// ─── Page ─────────────────────────────────────────────────────────────────────

/** Phones get the compact Leads list (components/leads/phone/PhoneLeads.tsx); tablets and desktops keep this page. */
export default function Leads360Page() {
  return useIsPhone() ? <PhoneLeads /> : <DesktopLeads />;
}

function DesktopLeads() {
  // Saved views (spec 3.3): whoever sees all leads starts on Leads, everyone else on Assigned to me. The last choice is
  // remembered on this device; it is read once capabilities load so the first render matches the server.
  const { data: session } = useSession();
  const caps = useCapabilities();
  const seesAll = caps === null ? null : caps.has("leads.scope.all");
  const [view, setViewState] = useState<LeadView>("leads");
  useEffect(() => {
    if (seesAll === null) return;
    // A Reports link counts the whole team's leads, so it opens on Leads whatever was saved.
    const fromReports = ["from", "to", "owner", "stage"].some(k => new URLSearchParams(window.location.search).has(k));
    setViewState(fromReports ? "leads" : savedView(seesAll));
  }, [seesAll]);
  const setView = (v: LeadView) => { setViewState(v); saveView(v); };
  const board = isBoardView(view);
  const [stageFilter, setStageFilter] = useState(ALL_STAGES_ID);
  // Board (columns) or Table (rows grouped by stage). Remembered on this device.
  const [layout, setLayout] = useState<"board" | "table">("board");
  useEffect(() => {
    try { if (localStorage.getItem("haip_leads_layout") === "table") setLayout("table"); } catch { /* storage unavailable */ }
  }, []);
  const chooseLayout = (l: "board" | "table") => {
    setLayout(l);
    try { localStorage.setItem("haip_leads_layout", l); } catch { /* ignore */ }
  };
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [addLeadOpen, setAddLeadOpen] = useState(false);
  const [filters, setFilters] = useState<LeadsFilters>({});
  const [filtersOpen, setFiltersOpen] = useState(false);
  const filterCount = activeFilterCount(filters);
  // Links from elsewhere: a segment (Leads > Segments) opens one AI tag (?tag=anniversary); a Reports number opens
  // ?from=&to=&stage=&owner= on the whole pipeline. `source` there is a first-touch channel, not an enquiry source, so
  // it is not applied here.
  useEffect(() => {
    const sp = new URLSearchParams(window.location.search);
    const tag = sp.get("tag"), from = sp.get("from"), to = sp.get("to"), owner = sp.get("owner"), stage = sp.get("stage");
    if (tag || from || to || owner) setFilters(f => ({
      ...f, ...(tag ? { tag } : {}), ...(owner ? { assigned_to: owner } : {}),
      ...(from || to ? { enquiry_date_preset: "custom", date_from: from ?? undefined, date_to: to ?? undefined } : {}),
    }));
    if (stage) setStageFilter(stage);
  }, []);
  const [stageMeta, setStageMeta] = useState<Record<string, StageMetaEntry>>({});
  const [scope, setScope] = useState<LeadsApiPage["scope"]>(undefined);
  const queryClient = useQueryClient();
  const currentUserId = session?.user?.id;
  // The view decides owner and people; the Filters panel adds to it.
  const queryFilters = useMemo<LeadsFilters>(() => ({ ...filters, ...viewParams(view, currentUserId) }), [filters, view, currentUserId]);

  const { data: pipelineStages = [] } = usePipelineStages();

  // A specific stage pill narrows which column(s) render (and therefore
  // fetch) at all, on both desktop and mobile -- previously desktop always
  // rendered every column regardless of the pill (only mobile narrowed),
  // which meant picking a stage silently emptied every other desktop column
  // instead of hiding them.
  // Triage: stages the tenant itself marked as not-a-real-lead (category
  // "invalid" or "marketing" -- the same rule dashboards use for lead
  // counts) stay off the board. On Ratha that's Unqualified / RNR /
  // Collaboration, ~1,300 enquiries that buried the few dozen real leads.
  // Still one click away: a triage chip opens that stage as its own column.
  const isTriage = (s: PipelineStageRow) => s.category === "invalid" || s.category === "marketing";
  const boardStages = pipelineStages.filter(s => !isTriage(s));
  const triageStages = pipelineStages.filter(isTriage);

  const columnsToRender = stageFilter === ALL_STAGES_ID
    ? boardStages
    : pipelineStages.filter(s => s.key === stageFilter);

  // Every column's response carries the same full per-stage summary
  // (leads_service._build_stage_summary isn't scoped to the `stage` filter),
  // so any one of them keeps this accurate -- merged rather than replaced
  // since columns resolve at different times.
  const handleStagesMeta = useCallback((meta: Record<string, StageMetaEntry>, s?: LeadsApiPage["scope"]) => {
    if (s) setScope(s);
    setStageMeta(prev => {
      // Skip the update if nothing actually changed, to avoid a render loop
      // (this runs on every render of every column while its query is warm).
      const same = Object.keys(meta).every(k =>
        prev[k]?.count === meta[k].count && prev[k]?.potential_revenue === meta[k].potential_revenue
      ) && Object.keys(prev).length === Object.keys(meta).length;
      return same ? prev : { ...prev, ...meta };
    });
  }, []);

  const total = !board && stageFilter === ALL_STAGES_ID
    ? pipelineStages.reduce((sum, st) => sum + (stageMeta[st.key]?.count ?? 0), 0)
    : stageFilter === ALL_STAGES_ID
    ? boardStages.reduce((sum, st) => sum + (stageMeta[st.key]?.count ?? 0), 0)
    : stageMeta[stageFilter]?.count ?? 0;

  const isFetching = useIsFetching({ queryKey: ["leads"] }) > 0;
  const refetchAll = () => queryClient.invalidateQueries({ queryKey: ["leads"] });

  return (
    <div className="haip-leads-v2 flex flex-col h-full overflow-hidden">

      {/* ── Page header ─────────────────────────────────────────────────── */}
      {/* Title and controls (stage pills + Add Lead/Settings/Refresh) stack
          on mobile -- forced onto one row, the stage-pill scroller crowded
          the title with almost no breathing room at 375px. */}
      <div
        className="flex-shrink-0 flex flex-col gap-1.5 sm:gap-2 sm:flex-row sm:items-center sm:justify-between px-3 py-2 sm:px-5 sm:py-2.5"
        style={{
          background: "var(--haip-card)",
          borderBottom: "1px solid var(--haip-border)",
        }}
      >
        {/* Title */}
        {/* On a phone the top bar already names the page, so the title (and its description) only show from sm up */}
        <PageHeader className="hidden sm:flex" title="Leads360"
          subtitle={!board ? `${Object.keys(stageMeta).length ? `${total} · ` : ""}${LEAD_VIEWS.find(v => v.value === view)?.label}${scope ? ` · ${SCOPE_LABEL[scope]}` : ""}` : Object.keys(stageMeta).length === 0 ? "Loading…" : `${total} lead${total === 1 ? "" : "s"} on the board${stageFilter === ALL_STAGES_ID ? "" : " in this stage"}${scope ? ` · ${SCOPE_LABEL[scope]}` : ""}`} />

        {/* Controls: wrap on narrow screens instead of running off the edge */}
        <div className="flex min-w-0 flex-wrap items-center gap-2 sm:flex-1 sm:justify-end">
          <Tabs label="Leads view" className="order-1 sm:order-none" value={view} onChange={v => setView(v as LeadView)}
            items={LEAD_VIEWS} />

          <>
          {board && <Tabs label="Layout" className={cn("order-5 sm:order-none", layout === "board" && "max-md:hidden")} value={layout}
            onChange={v => chooseLayout(v as "board" | "table")}
            items={[{ value: "board", label: "Board" }, { value: "table", label: "Table" }]} />}
          {/* Stage filter pills — scrollable on mobile */}
          <div role="group" aria-label="Stage" className="order-6 flex w-full items-center gap-2 overflow-x-auto haip-scrollbar-x pb-0.5">
            <button aria-pressed={stageFilter === ALL_STAGES_ID} onClick={() => setStageFilter(ALL_STAGES_ID)}
              className={cn(PILL, stageFilter === ALL_STAGES_ID ? PILL_ON : PILL_OFF)}>
              All stages
            </button>
            {/* Board stages, then the triage stages (not on the board) behind a label: one row instead of a second
                "Triage" strip that repeated them. */}
            {[...boardStages, ...triageStages].map((s, i) => {
              const active = stageFilter === s.key;
              const cnt = stageMeta[s.key]?.count;
              return (
                <Fragment key={s.key}>
                  {i === boardStages.length && (
                    <span className="flex-shrink-0 pl-1 text-[12px] font-semibold text-[var(--haip-fg-subtle)]" title="Stages that are not on the board">
                      Triage
                    </span>
                  )}
                  <button aria-pressed={active} onClick={() => setStageFilter(s.key)} className={cn(PILL, active ? PILL_ON : PILL_OFF)}>
                    <span className="size-2 rounded-full" style={{ background: s.color }} aria-hidden />
                    {s.label}{cnt ? <span className="num font-medium opacity-80">{cnt.toLocaleString("en-IN")}</span> : null}
                  </button>
                </Fragment>
              );
            })}
          <button aria-pressed={filtersOpen} aria-expanded={filtersOpen} onClick={() => setFiltersOpen(v => !v)}
            className={cn(PILL, "max-md:hidden", filtersOpen || filterCount ? PILL_ON : PILL_OFF)}>
            <Filter size={15} />
            Filters{filterCount ? ` (${filterCount})` : ""}
          </button>
          </div>

          </>

          {/* Add lead manually */}
          <button
            onClick={() => setAddLeadOpen(true)}
            className="haip-btn-primary order-2 sm:order-none"
            title="Add a lead manually"
          >
            <Plus size={16} />
            <span className="hidden sm:inline">Add lead</span>
          </button>

          {/* Pipeline settings */}
          <button
            onClick={() => setSettingsOpen(true)}
            className={ICON_BTN} aria-label="Pipeline settings"
            title="Configure pipeline stages"
          >
            <Settings2 size={17} />
          </button>

          {/* Refresh */}
          <button
            onClick={refetchAll}
            className={ICON_BTN} aria-label="Refresh"
            title="Refresh"
          >
            <RefreshCw size={17} className={isFetching ? "animate-spin" : ""} />
          </button>
        </div>
      </div>

      <LeadsFilterBar filters={filters} onChange={setFilters} desktopOpen={filtersOpen} />

      {!board && (
        <FlatLeadsTable view={view} filters={queryFilters} stages={pipelineStages} onStagesMeta={handleStagesMeta}
          stageKey={stageFilter === ALL_STAGES_ID ? undefined : stageFilter} />
      )}

      {board && (<>

      {/* ── Table layout ────────────────────────────────────────────────── */}
      {layout === "table" && (
        <div className="flex-1 space-y-6 overflow-y-auto p-4 sm:p-6">
          {columnsToRender.map(stage => (
            <StageTable key={stage.key} stage={stage} filters={queryFilters} onStagesMeta={handleStagesMeta} />
          ))}
        </div>
      )}

      {/* ── Kanban board (desktop) ──────────────────────────────────────── */}
      <div className={cn("hidden flex-1 overflow-x-auto overflow-y-hidden", layout === "board" && "md:block")}>
        <div className="flex h-full min-w-max gap-3 p-4">
          {columnsToRender.map(stage => (
            <StageColumn
              key={stage.key}
              stage={stage}
              filters={queryFilters}
              onStagesMeta={handleStagesMeta}
            />
          ))}
        </div>
      </div>

      {/* ── Stage slider (mobile) — sideways-scrolling sub-300px Kanban
          columns are unusable on a phone, but stacking every stage
          vertically (the previous approach) meant scrolling through the
          entire pipeline just to see "Sold". This is a real swipeable
          slider instead: one stage fills the screen at a time, snap-
          scrolling horizontally between them. The stage-filter pills
          above still work exactly as before (narrow columnsToRender to
          one stage, which just makes this a single-slide view). ─────── */}
      <div className={cn("flex-1 flex overflow-x-auto overflow-y-hidden snap-x snap-mandatory haip-scrollbar-x md:hidden", layout === "table" && "!hidden")}>
        {columnsToRender.map(stage => (
          <div
            key={stage.key}
            className="w-full flex-shrink-0 snap-center overflow-y-auto haip-scrollbar px-3 py-3"
          >
            <MobileStageSection
              stage={stage}
              filters={queryFilters}
              onStagesMeta={handleStagesMeta}
            />
          </div>
        ))}
      </div>

      </>)}

      {/* ── Pipeline settings modal ──────────────────────────────────────── */}
      {settingsOpen && (
        <PipelineSettingsModal
          stages={pipelineStages}
          onClose={() => setSettingsOpen(false)}
        />
      )}

      {/* ── Add lead modal ──────────────────────────────────────────────── */}
      {addLeadOpen && (
        <AddLeadModal
          onClose={() => setAddLeadOpen(false)}
          onCreated={() => setAddLeadOpen(false)}
        />
      )}
    </div>
  );
}
