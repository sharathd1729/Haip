"use client";
// Leads on a phone, as approved on the design canvas (Leads 360, Dec 2026). One row on top: the list being shown (a stage
// with its count and how many are late, or a quick list) as one button that opens the sheet, a search button and New lead;
// under it one line: how many are late, due today and not assigned. The list groups a stage's leads Late / Due now / Due
// today / On track; a quick list groups by stage. Each row = where the lead came from (logo), name, dates, the owner's face;
// tapping it opens the lead. The sheet holds the stages, the quick lists, the closed stages and older lists, and the filters
// (no chip row on a phone). Data and counts come from the same hooks as the desktop list (list/useLeadsQueue.ts).
import { useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useSession } from "next-auth/react";
import { useQuery } from "@tanstack/react-query";
import api from "@/lib/api";
import { cn } from "@/lib/utils";
import { ChevronDown, Search, X } from "@/lib/icons";
import { usePhoneTopHide } from "@/hooks/usePhoneTopHide";
import { useCapabilities } from "@/lib/access";
import { useSegment } from "@/lib/segments";
import { Skeleton } from "@/components/ui/skeleton";
import { BottomSheet, EmptyState, FilterSearch } from "@/components/ui/kit";
import { NewLeadAction } from "@/components/phone/QuickAdd";
import { FilterControls, activeFilterCount, type LeadsFilters } from "@/components/leads/LeadsFilterBar";
import { LEAD_VIEWS, VIEW_EMPTY, viewParams, type LeadView } from "@/components/leads/leadViews";
import type { LeadCard } from "@/components/leads/LeadCard";
import type { PipelineStageRow } from "@/hooks/usePipelineStages";
import { BAND_TITLE, PhoneLeadRow, bandLeads, type Attention } from "@/components/leads/list/LeadsQueueParts";
import { PAGE, byStage, useLeadsPages, useLeadsQueue, useQuickRows, useStageRows, type Params, type QuickKey, type QuickList } from "@/components/leads/list/useLeadsQueue";
import { leadsViewKey, useRememberedLeadsView } from "@/components/leads/list/rememberLeadsView";
import { matches } from "./leadRow";

type Sel = { kind: "stage"; key: string | null } | { kind: "quick"; key: QuickKey } | { kind: "view"; view: LeadView };
// "new" is the first quick list now ("New, valid" and "New, needs details"), so it is not repeated here.
const OTHER_VIEWS = LEAD_VIEWS.filter(v => ["booked", "all", "business"].includes(v.value));
const viewName = (v: LeadView) => (v === "new" ? "Never contacted" : LEAD_VIEWS.find(x => x.value === v)?.label ?? "Leads");

export function PhoneLeads() {
  const router = useRouter();
  const seg = useSegment();
  const { data: session } = useSession();
  const caps = useCapabilities();
  const seesAll = !!caps?.has("leads.scope.all");
  const meId = session?.user?.id;
  const [team, setTeam] = useState(true);
  const [sel, setSel] = useState<Sel>({ kind: "stage", key: null });
  const [filters, setFilters] = useState<LeadsFilters>({});
  const [sheet, setSheet] = useState(false);
  const [searching, setSearching] = useState(false);
  const [q, setQ] = useState("");
  const scroller = useRef<HTMLDivElement>(null);
  usePhoneTopHide(scroller);
  // Coming back from a lead keeps the stage or list and the filters (same memory as the desktop list, rememberLeadsView.ts).
  useRememberedLeadsView<{ sel: Sel; filters: LeadsFilters; team: boolean }>(leadsViewKey(session?.user?.tenantId, meId),
    { sel, filters, team }, v => { if (v.sel) setSel(v.sel); if (v.filters) setFilters(v.filters); if (typeof v.team === "boolean") setTeam(v.team); });

  const mine = seesAll && !team;
  const base = useMemo<Params>(() => ({ ...(filters as Params), ...(mine && meId ? { assigned_to: meId } : {}) }), [filters, mine, meId]);
  const { stages, stagesPending, mainStages, otherStages, stageByKey, att, meta, summary, quick, unassignedCount, stageBase } = useLeadsQueue(base, mine);
  const stageKey = sel.kind === "stage" ? (sel.key ?? mainStages[0]?.key ?? null) : null;
  const stage = stageKey ? stageByKey[stageKey] : undefined;
  const list = sel.kind === "quick" ? quick.find(x => x.key === sel.key) : undefined;
  const nFilters = activeFilterCount(filters);
  const openLead = (id: string) => router.push(`/dashboard/leads/${id}`);
  const pick = (s: Sel) => { setSel(s); setSheet(false); if (scroller.current) scroller.current.scrollTop = 0; };

  const totals = att?.totals;
  const line = [
    totals ? `${totals.late} late` : null,
    totals ? `${totals.due_now + totals.due_today} due today` : null,
    unassignedCount != null ? `${unassignedCount} not assigned` : null,
  ].filter(Boolean) as string[];

  // What the one button says: the stage (count, late), the quick list (count) or the older list.
  const current = sel.kind === "view"
    ? { name: viewName(sel.view), dot: undefined, count: undefined as number | undefined, late: 0 }
    : list ? { name: list.name, dot: list.dot, count: list.count, late: 0 }
      : { name: stage?.label ?? (stagesPending ? "Loading…" : "Leads"), dot: stage?.color, count: stage ? meta[stage.key]?.count : undefined, late: stage ? att?.by_stage[stage.key]?.late ?? 0 : 0 };
  const shownCount = current.count;

  return (
    <div ref={scroller} className="h-full overflow-y-auto overscroll-contain bg-[var(--haip-app-bg)]">
      <div className="grid grid-cols-[minmax(0,1fr)] gap-3 px-4 pb-24">
        {/* ONE row on top (owner, 28 Nov 2026), hidden while scrolling down (usePhoneTopHide). */}
        <div className="haip-phone-row -mx-4 grid grid-cols-[minmax(0,1fr)] gap-1.5 bg-[var(--haip-app-bg)] px-4 pb-1 pt-3">
          {searching ? (
            <div className="flex items-center gap-2">
              <FilterSearch value={q} onChange={setQ} placeholder={`Name or ${seg.booking.one}`} label="Search leads" className="min-w-0 max-w-none" />
              <button type="button" onClick={() => { setSearching(false); setQ(""); }} aria-label="Close search"
                className="grid size-11 shrink-0 place-items-center rounded-xl text-[var(--haip-fg-2)] active:bg-[var(--haip-surface)]"><X size={20} aria-hidden /></button>
            </div>
          ) : (
            <div className="flex items-center gap-1.5">
              <button type="button" onClick={() => setSheet(true)} aria-haspopup="dialog"
                aria-label={`Showing ${current.name}${current.count != null ? `, ${current.count}` : ""}${current.late ? `, ${current.late} late` : ""}${nFilters ? `, ${nFilters} filters on` : ""}. Change`}
                className="flex min-h-12 min-w-0 flex-1 items-center gap-2 rounded-xl border border-[var(--haip-border)] bg-[var(--haip-card)] px-2.5 py-1 text-left active:scale-[0.99]">
                {/* A stage's colour is tenant data (pipeline settings), so it stays a runtime value. */}
                {current.dot && <span aria-hidden className="size-2 shrink-0 rounded-full" style={{ background: current.dot }} />}
                <span className="flex min-w-0 flex-1 flex-col leading-tight">
                  <span className="truncate text-[14.5px] font-semibold text-[var(--haip-fg)]">{current.name}</span>
                  <span className="flex min-w-0 items-center gap-1.5 truncate text-[12.5px] text-[var(--haip-fg-subtle)]">
                    {current.count != null && <span className="tabular-nums">{current.count.toLocaleString("en-IN")} {current.count === 1 ? "lead" : "leads"}</span>}
                    {current.late > 0 && <span className="font-bold text-[var(--haip-accent-ink)]">· {current.late} late</span>}
                    {nFilters > 0 && <span className="font-semibold text-primary">· {nFilters} {nFilters === 1 ? "filter" : "filters"}</span>}
                    {current.count == null && !current.late && !nFilters && <span>Change list</span>}
                  </span>
                </span>
                <ChevronDown size={16} aria-hidden className="shrink-0 text-[var(--haip-fg-subtle)]" />
              </button>
              <button type="button" onClick={() => setSearching(true)} aria-label="Search leads"
                className="grid size-11 shrink-0 place-items-center rounded-xl border border-[var(--haip-border)] bg-[var(--haip-card)] text-[var(--haip-fg-2)]"><Search size={18} aria-hidden /></button>
              <NewLeadAction primary className="!gap-1 !px-3" />
            </div>
          )}
          {line.length > 0 && (
            <p className="text-[13px] text-[var(--haip-fg-2)]">
              {totals && <strong className="font-bold text-[var(--haip-accent-ink)]">{line[0]}</strong>}
              {(totals ? line.slice(1) : line).map(t => <span key={t}> · {t}</span>)}
            </p>
          )}
        </div>

        {list && (
          <p className="flex flex-wrap items-baseline gap-x-2 text-[13px] text-[var(--haip-fg-2)]">
            <span>{list.rule}</span>
            <button type="button" onClick={() => pick({ kind: "stage", key: null })} className="min-h-8 font-semibold text-primary">Show all</button>
          </p>
        )}
        {q && <p className="text-[12.5px] text-[var(--haip-fg-subtle)]">Searching the leads loaded below.</p>}

        {sel.kind === "view" ? <ViewRows view={sel.view} base={base} meId={meId} q={q} att={att} onOpen={openLead} />
          : list ? <QuickRows list={list} stages={stages} q={q} att={att} onOpen={openLead} />
            : stage ? <StageRows stage={stage} base={stageBase} q={q} att={att} mine={mine} onOpen={openLead} />
              : stagesPending ? <Loading />
                : <EmptyState title="No stages yet" hint="Set up your pipeline stages to see leads here." />}
      </div>

      <BottomSheet open={sheet} onOpenChange={setSheet} title="Show leads" description="Stages, quick lists and filters."
        footer={<button type="button" onClick={() => setSheet(false)} className="haip-btn-primary min-h-11 w-full">
          {shownCount == null ? "Show leads" : `Show ${shownCount.toLocaleString("en-IN")} ${shownCount === 1 ? "lead" : "leads"}`}</button>}>
        <div className="grid gap-4">
          {seesAll && (
            <div role="group" aria-label="Whose leads" className="grid grid-cols-2 rounded-xl bg-[var(--haip-tabs-track)] p-[3px]">
              {([["mine", "Mine"], ["team", "Whole team"]] as const).map(([k, label]) => (
                <button key={k} type="button" aria-pressed={(k === "team") === team} onClick={() => setTeam(k === "team")}
                  className={cn("min-h-10 rounded-[10px] text-[14px] font-semibold", (k === "team") === team ? "bg-[var(--haip-card)] text-[var(--haip-fg)] shadow-[var(--haip-shadow-sm)]" : "text-[var(--haip-fg-2)]")}>{label}</button>
              ))}
            </div>
          )}
          <SheetGroup title="Your stages">
            {mainStages.map(s => <SheetItem key={s.key} on={sel.kind === "stage" && stageKey === s.key} dot={s.color} name={s.label}
              count={summary.data ? meta[s.key]?.count ?? 0 : undefined} late={att?.by_stage[s.key]?.late} onClick={() => pick({ kind: "stage", key: s.key })} />)}
          </SheetGroup>
          <SheetGroup title="Quick lists">
            {quick.map(x => <SheetItem key={x.key} on={sel.kind === "quick" && sel.key === x.key} dot={x.dot} name={x.name} count={x.count}
              onClick={() => pick({ kind: "quick", key: x.key })} />)}
          </SheetGroup>
          <SheetGroup title="More lists">
            {otherStages.map(s => <SheetItem key={s.key} on={sel.kind === "stage" && stageKey === s.key} dot={s.color} name={s.label}
              count={meta[s.key]?.count} onClick={() => pick({ kind: "stage", key: s.key })} />)}
            {OTHER_VIEWS.map(v => <SheetItem key={v.value} on={sel.kind === "view" && sel.view === v.value} name={viewName(v.value)}
              onClick={() => pick({ kind: "view", view: v.value })} />)}
          </SheetGroup>
          <SheetFilters filters={filters} onChange={setFilters} open={sheet} />
        </div>
      </BottomSheet>
    </div>
  );
}

function SheetGroup({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section aria-label={title} className="grid gap-0.5">
      <h3 className="px-1 pb-1 text-[11.5px] font-bold uppercase tracking-[0.06em] text-[var(--haip-fg-subtle)]">{title}</h3>
      {children}
    </section>
  );
}

function SheetItem({ on, dot, name, count, late, onClick }: { on: boolean; dot?: string; name: string; count?: number; late?: number; onClick: () => void }) {
  return (
    <button type="button" aria-pressed={on} onClick={onClick}
      className={cn("flex min-h-11 items-center gap-2.5 rounded-xl px-3 text-left text-[15px]", on ? "bg-[var(--haip-primary-tint)] font-semibold text-[var(--haip-fg)]" : "text-[var(--haip-fg)] active:bg-[var(--haip-surface)]")}>
      <span aria-hidden className="size-2 shrink-0 rounded-full" style={dot ? { background: dot } : undefined} />
      <span className="min-w-0 truncate">{name}</span>
      {count != null && <span className="tabular-nums text-[14px] text-[var(--haip-fg-subtle)]">{count.toLocaleString("en-IN")}</span>}
      {!!late && <span className="ml-auto rounded-full bg-[var(--haip-accent-light)] px-1.5 text-[11.5px] font-bold leading-5 text-[var(--haip-accent-ink)]">{late} late</span>}
    </button>
  );
}

function SheetFilters({ filters, onChange, open }: { filters: LeadsFilters; onChange: (f: LeadsFilters) => void; open: boolean }) {
  const [shown, setShown] = useState(false);
  const active = activeFilterCount(filters);
  const { data: users = [] } = useQuery<{ id: string; name: string }[]>({
    queryKey: ["users-lite"], queryFn: () => api.get("/users/lite").then(r => r.data), staleTime: 5 * 60_000, enabled: open && shown,
  });
  const { data: properties = [] } = useQuery<{ id: string; name: string }[]>({
    queryKey: ["properties-lite"], queryFn: () => api.get("/properties").then(r => r.data), staleTime: 5 * 60_000, enabled: open && shown,
  });
  return (
    <section aria-label="Filters" className="grid gap-2 border-t border-[var(--haip-border)] pt-3">
      <button type="button" onClick={() => setShown(v => !v)} aria-expanded={shown}
        className="flex min-h-11 items-center gap-2 rounded-xl px-1 text-left text-[15px] font-semibold text-[var(--haip-fg)]">
        Filters{active > 0 && <span className="rounded-full bg-[var(--haip-primary-tint)] px-1.5 text-[12px] font-bold leading-5 text-primary">{active} on</span>}
        <span className="ml-auto text-[13px] font-normal text-[var(--haip-fg-subtle)]">Owner, source, dates and more</span>
        <ChevronDown size={16} aria-hidden className={cn("shrink-0 text-[var(--haip-fg-subtle)] transition-transform", shown && "rotate-180")} />
      </button>
      {shown && <FilterControls filters={filters} set={patch => onChange({ ...filters, ...patch })} clearAll={() => onChange({})}
        activeCount={active} users={users} properties={properties} layout="column" />}
    </section>
  );
}

function Loading() {
  return <div className="grid gap-1.5" aria-busy="true" aria-label="Loading leads">{[0, 1, 2, 3, 4].map(i => <Skeleton key={i} className="h-16 rounded-xl" />)}</div>;
}

function Failed({ onRetry }: { onRetry: () => void }) {
  return <div className="haip-card"><EmptyState title="Couldn't load the leads" hint="Check your connection and try again."
    action={<button type="button" onClick={onRetry} className="haip-btn-secondary min-h-11">Try again</button>} /></div>;
}

function Group({ title, count, late, children }: { title: string; count: number; late?: boolean; children: React.ReactNode }) {
  return (
    <section aria-label={`${title}, ${count}`} className="grid gap-1.5">
      <h2 className={cn("flex items-center gap-1.5 px-1 text-[12px] font-bold uppercase tracking-[0.06em]", late ? "text-[var(--haip-accent-ink)]" : "text-[var(--haip-fg-2)]")}>
        {title}<span className="tabular-nums">{count}</span>
      </h2>
      <div className="overflow-hidden rounded-2xl border border-[var(--haip-border)] bg-[var(--haip-card)]">{children}</div>
    </section>
  );
}

function More({ onClick, busy, label }: { onClick: () => void; busy: boolean; label: string }) {
  return <button type="button" onClick={onClick} disabled={busy} className="haip-btn-secondary min-h-11">{busy ? "Loading…" : label}</button>;
}

function StageRows({ stage, base, q, att, mine, onOpen }: { stage: PipelineStageRow; base: Params; q: string; att?: Attention; mine: boolean; onOpen: (id: string) => void }) {
  const { rows, query, more } = useStageRows(stage.key, base, att);
  if (query.isPending) return <Loading />;
  if (query.isError) return <Failed onRetry={() => query.refetch()} />;
  const shown = rows.filter(l => matches(l, q));
  if (!shown.length) return <div className="haip-card"><EmptyState title={q ? "No leads match" : `No leads in ${stage.label} right now`}
    hint={q ? "Try another name." : mine ? "None of your own leads are here. Pick Whole team to see everyone's." : "Leads that reach this stage show here."} /></div>;
  return (
    <>
      {bandLeads(shown, att).map(g => (
        <Group key={g.band} title={BAND_TITLE[g.band]} count={g.leads.length} late={g.band === "late"}>
          {g.leads.map(l => <PhoneLeadRow key={l.inquiry_id} lead={l} att={att} onOpen={() => onOpen(l.inquiry_id)} />)}
        </Group>
      ))}
      {query.hasNextPage && <More onClick={() => query.fetchNextPage()} busy={query.isFetchingNextPage} label={`Show ${more || PAGE} more`} />}
    </>
  );
}

function QuickRows({ list, stages, q, att, onOpen }: { list: QuickList; stages: PipelineStageRow[]; q: string; att?: Attention; onOpen: (id: string) => void }) {
  const { rows, query } = useQuickRows(list);
  if (list.waiting || query.isPending) return <Loading />;
  if (query.isError) return <Failed onRetry={() => query.refetch()} />;
  const shown = rows.filter(l => matches(l, q));
  if (!shown.length) return <div className="haip-card"><EmptyState title={q ? "No leads match" : "Nothing in this list right now"} hint={q ? "Try another name." : "Leads show here as soon as one fits."} /></div>;
  return (
    <>
      {byStage(shown, stages).map(g => (
        <Group key={g.title} title={g.title} count={g.leads.length}>
          {g.leads.map(l => <PhoneLeadRow key={l.inquiry_id} lead={l} att={att} onOpen={() => onOpen(l.inquiry_id)} />)}
        </Group>
      ))}
      {query.hasNextPage && <More onClick={() => query.fetchNextPage()} busy={query.isFetchingNextPage} label="Show more" />}
    </>
  );
}

function ViewRows({ view, base, meId, q, att, onOpen }: { view: LeadView; base: Params; meId?: string; q: string; att?: Attention; onOpen: (id: string) => void }) {
  const query = useLeadsPages(["view", view], { ...base, ...(viewParams(view, meId) as Params) });
  if (query.isPending) return <Loading />;
  if (query.isError) return <Failed onRetry={() => query.refetch()} />;
  const rows: LeadCard[] = (query.data?.pages.flatMap(p => p.leads) ?? []).filter(l => matches(l, q));
  if (!rows.length) return <div className="haip-card"><EmptyState title={q ? "No leads match" : VIEW_EMPTY[view].title} hint={q ? "Try another name." : VIEW_EMPTY[view].hint} /></div>;
  return (
    <>
      <div className="overflow-hidden rounded-2xl border border-[var(--haip-border)] bg-[var(--haip-card)]">
        {rows.map(l => <PhoneLeadRow key={l.inquiry_id} lead={l} att={att} onOpen={() => onOpen(l.inquiry_id)} />)}
      </div>
      {query.hasNextPage && <More onClick={() => query.fetchNextPage()} busy={query.isFetchingNextPage} label="Show more" />}
    </>
  );
}
