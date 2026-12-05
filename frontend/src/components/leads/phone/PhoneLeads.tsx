"use client";
// Leads on a phone (mobile-first plan, approved mockup 24 Oct 2026): search as the header, the saved view (Leads, New,
// Assigned to me, ...) and the workspace's own stages in the filter sheet, and compact rows (name · trip, the AI note on one
// line, contact progress / stage / owner / waiting). Tapping a row opens its sheet: the full AI note, Call, Move stage, Assign and the full lead page. Stage and owner
// changes reuse the lead page's own sheets (PATCH /inquiries/{id}, the audited path; Lost asks for a reason). No board, bulk
// actions or column settings on the phone. Data: GET /leads with the view's params (leadViews.viewParams) and an optional
// stage; "Any stage" on a pipeline view asks for stage=board (every board stage, not the triage ones).
import { useEffect, useMemo, useRef, useState } from "react";
import { usePhoneTopHide } from "@/hooks/usePhoneTopHide";
import dynamic from "next/dynamic";
import { useSegment } from "@/lib/segments";
import { useSession } from "next-auth/react";
import { useInfiniteQuery } from "@tanstack/react-query";
import api from "@/lib/api";
import { ChevronDown, MessageCircle, Phone, SlidersHorizontal, UserPlus } from "@/lib/icons";
import { Skeleton } from "@/components/ui/skeleton";
import { GuestAvatar } from "@/components/crm/GuestAvatar";
import { CompactRow, EmptyState, Fab, FilterSearch, RowAction, RowList, RowTag } from "@/components/ui/kit";
import { usePipelineStages } from "@/hooks/usePipelineStages";
import type { LeadCard } from "@/components/leads/LeadCard";
import type { LeadsFilters } from "@/components/leads/LeadsFilterBar";
import { useDial } from "@/components/myday/useDial";
import { useContactChoice } from "@/components/contact/ContactChoice";
import { LeadFiltersSheet, LeadRowSheet } from "./LeadRowSheet";
import { NewLeadAction } from "@/components/phone/QuickAdd";
import { HEAT_LABEL, HEAT_ROW, leadHeat, matches, tripText, waitedText, type Heat } from "./leadRow";
import { useCan, useCapabilities } from "@/lib/access";
import { ContactProgressTag, LEAD_VIEWS, VIEW_EMPTY, isBoardView, saveView, savedView, viewParams, type LeadView } from "@/components/leads/leadViews";

const AddLeadModal = dynamic(() => import("@/components/leads/AddLeadModal").then(m => m.AddLeadModal), { ssr: false });

const PAGE = 30;
const ANY_STAGE = "";
interface LeadsPage { total: number; page: number; page_size: number; stages: Record<string, { count: number }>; leads: LeadCard[] }

function Row({ lead, stageLabel, heat, canReveal, onOpen }: { lead: LeadCard; stageLabel?: string; heat: Heat | null; canReveal: boolean; onOpen: () => void }) {
  const dial = useDial(lead.display_name);
  // Call = My phone | Office line (components/contact/ContactChoice)
  const callChoice = useContactChoice({ kind: "call", inquiryId: lead.inquiry_id, name: lead.display_name, canReveal,
    onOffice: () => dial.mutate({ inquiry_id: lead.inquiry_id }) });
  const hasPhone = lead.identity_signals?.includes("phone");
  const trip = tripText(lead);
  const waiting = lead.response_time_status === "waiting";
  const action = hasPhone
    ? <><RowAction icon={Phone} label={`Call ${lead.display_name}`} primary disabled={dial.isPending} onClick={callChoice.start} />{callChoice.sheet}</>
    : lead.pending_draft
      ? <RowAction icon={MessageCircle} label={`Review the AI reply to ${lead.display_name}`} href={`/dashboard/inbox?conversation=${lead.pending_draft.conversation_id}`} />
      : !lead.assigned_agent_id
        ? <RowAction icon={UserPlus} label={`Assign ${lead.display_name}`} onClick={onOpen} />
        : <RowAction icon={MessageCircle} label={`Open ${lead.display_name}`} href={`/dashboard/leads/${lead.inquiry_id}`} />;
  return (
    <CompactRow onClick={onOpen} label={`${lead.display_name}, open details`} avatar={<GuestAvatar name={lead.display_name} />}
      title={trip ? `${lead.display_name} · ${trip}` : lead.display_name}
      subtitle={lead.ai_summary || lead.ai_next_action || "No AI note yet"}
      className={heat ? HEAT_ROW[heat] : undefined}
      extra={<>
        {heat && <RowTag>{HEAT_LABEL[heat]}</RowTag>}
        <ContactProgressTag progress={lead.contact_progress} />
        {stageLabel && <RowTag tone="brand">{stageLabel}</RowTag>}
        {waiting && <RowTag tone={lead.sla_breached ? "danger" : "warning"}>waiting{waitedText(lead.response_time_seconds)}</RowTag>}
        {!lead.assigned_agent_id && <RowTag tone="warning">unassigned</RowTag>}
        {lead.pending_draft && <RowTag tone="info">AI draft</RowTag>}
      </>}
      actions={action} />
  );
}

export function PhoneLeads() {
  const booking = useSegment().booking.one;
  const { data: session } = useSession();
  const role = session?.user?.role;
  const can = useCan();
  const { data: stages = [] } = usePipelineStages();
  const userId = session?.user?.id;
  // Saved view (whoever sees all leads starts on Leads, everyone else on Assigned to me), remembered on this device.
  const [view, setViewState] = useState<LeadView>("leads");
  const caps = useCapabilities();
  const seesAll = caps === null ? null : caps.has("leads.scope.all");
  useEffect(() => { if (seesAll !== null) setViewState(savedView(seesAll)); }, [seesAll]);
  const setView = (v: LeadView) => { setViewState(v); saveView(v); };
  const [stage, setStage] = useState(ANY_STAGE);
  const [q, setQ] = useState("");
  const [filters, setFilters] = useState<LeadsFilters>({});
  const [showFilters, setShowFilters] = useState(false);
  const [picked, setPicked] = useState<LeadCard | null>(null);
  const [adding, setAdding] = useState(false);
  const label = useMemo(() => Object.fromEntries(stages.map(s => [s.key, s.label])), [stages]);
  const nFilters = Object.values(filters).filter(Boolean).length;
  const nOn = nFilters + (stage ? 1 : 0);            // the filter button's badge: a picked stage counts as one
  const params = useMemo(() => ({ ...filters, ...viewParams(view, userId) }), [filters, view, userId]);
  const stageParam = stage || (isBoardView(view) ? "board" : undefined);
  const viewLabel = LEAD_VIEWS.find(v => v.value === view)?.label ?? "Leads";
  const scroller = useRef<HTMLDivElement>(null);
  usePhoneTopHide(scroller);

  const list = useInfiniteQuery<LeadsPage>({
    queryKey: ["leads", "phone", view, stageParam ?? "", params],
    queryFn: ({ pageParam }) => api.get("/leads", { params: { page: pageParam, page_size: PAGE, ...params, ...(stageParam ? { stage: stageParam } : {}) } }).then(r => r.data),
    initialPageParam: 1,
    getNextPageParam: last => (last.page * last.page_size < last.total ? last.page + 1 : undefined),
    staleTime: 10_000, refetchInterval: 30_000, refetchOnWindowFocus: true,
  });

  const loaded = list.data?.pages.flatMap(p => p.leads) ?? [];
  const rows = loaded.filter(l => matches(l, q));
  const total = list.data?.pages[0]?.total;
  // Stage counts for the sheet: every /leads answer carries the per-stage summary for this view and these filters.
  const counts = list.data?.pages[0]?.stages;
  const stageItems = [
    { value: ANY_STAGE, label: "Any stage" },
    ...stages.map(s => ({ value: s.key, label: s.label, count: counts?.[s.key]?.count })),
  ];

  return (
    <div ref={scroller} className="h-full overflow-y-auto bg-[var(--haip-bg,var(--background))]">
      <div className="grid gap-3 px-4 pb-24">
        {/* "New lead" in words next to search: the floating "+" alone was missed on phones (owner feedback, Oct 2026). */}
        {/* ONE row on top (owner, 28 Nov 2026): the search bar is the header, with one filter button (its badge counts what is
            on) and one action. Stage and every other filter live in the sheet; no chip row. It hides while the list is
            scrolled down and returns on scroll up (usePhoneTopHide). */}
        <div className="haip-phone-row -mx-4 grid gap-1 bg-[var(--haip-bg,var(--background))] px-4 pb-1 pt-3">
        <div className="flex items-center gap-2">
          <FilterSearch value={q} onChange={setQ} placeholder={`Name or ${booking}`} label="Search leads" className="min-w-0 max-w-none" />
          <button type="button" onClick={() => setShowFilters(true)} aria-label={nOn ? `Filters, ${nOn} on` : "Filters"}
            className="relative flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-[var(--haip-border)] bg-[var(--haip-card)] text-[var(--haip-fg-2)] active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50">
            <SlidersHorizontal size={18} aria-hidden />
            {nOn > 0 && <span aria-hidden className="absolute -right-1 -top-1 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-primary px-1 text-[11px] font-bold tabular-nums text-primary-foreground">{nOn}</span>}
          </button>
          <NewLeadAction primary />
        </div>
        {/* one thin line: what is shown and how many; tapping it opens the same sheet */}
        <button type="button" onClick={() => setShowFilters(true)}
          className="flex min-h-8 cursor-pointer items-center gap-1 self-start rounded-lg text-left text-[13px] font-semibold text-[var(--haip-fg-2)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50">
          <span>{viewLabel}{stage ? ` · ${label[stage] ?? "Stage"}` : ""}</span>
          {total != null && <span className="tabular-nums text-[var(--haip-fg-subtle)]">· {total}</span>}
          <ChevronDown size={14} aria-hidden className="text-[var(--haip-fg-subtle)]" />
        </button>
        </div>
        {q && <p className="text-[12.5px] text-[var(--haip-fg-subtle)]">Searching the {loaded.length} leads loaded here{list.hasNextPage ? " · load more to search further" : ""}.</p>}

        {list.isPending ? (
          <div className="grid gap-1.5" aria-busy="true">{[0, 1, 2, 3, 4].map(i => <Skeleton key={i} className="h-[72px] rounded-xl" />)}</div>
        ) : list.isError ? (
          <div className="haip-card"><EmptyState title="Couldn't load the leads" hint="Check your connection and try again."
            action={<button type="button" onClick={() => list.refetch()} className="haip-btn-secondary min-h-11">Try again</button>} /></div>
        ) : rows.length === 0 ? (
          <div className="haip-card"><EmptyState title={q ? "No leads match" : stage ? `Nothing in ${label[stage] ?? "this stage"}` : VIEW_EMPTY[view].title}
            hint={q ? `Try another name or ${booking}.` : stage ? "Pick Any stage in the filters to see the whole list." : VIEW_EMPTY[view].hint} /></div>
        ) : (
          <>
            <RowList label={viewLabel}>
              {rows.map(l => <Row key={l.inquiry_id} lead={l} stageLabel={stage ? undefined : label[l.stage_key ?? ""]}
                heat={leadHeat(l, stages.find(s => s.key === l.stage_key))} canReveal={can("guests.pii.reveal")} onOpen={() => setPicked(l)} />)}
            </RowList>
            {list.hasNextPage && (
              <button type="button" onClick={() => list.fetchNextPage()} disabled={list.isFetchingNextPage} className="haip-btn-secondary min-h-11">
                {list.isFetchingNextPage ? "Loading…" : `Show more (${loaded.length} of ${total})`}
              </button>
            )}
          </>
        )}
      </div>

      <Fab label="New lead" onClick={() => setAdding(true)} />
      {adding && <AddLeadModal onClose={() => setAdding(false)} onCreated={() => setAdding(false)} />}
      <LeadRowSheet lead={picked} onClose={() => setPicked(null)} stages={stages} canReverse={role === "owner" || role === "manager"} />
      <LeadFiltersSheet open={showFilters} onClose={() => setShowFilters(false)} filters={filters} onChange={setFilters}
        views={LEAD_VIEWS} view={view} onView={v => setView(v as LeadView)}
        stages={stageItems} stage={stage} onStage={setStage} shown={total} />
    </div>
  );
}
