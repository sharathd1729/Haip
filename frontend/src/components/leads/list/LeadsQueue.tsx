"use client";
// The Leads list on tablets and desktops, as approved on the design canvas (Leads 360, Dec 2026). Header: whose leads
// ("Team leads" / "Your leads"), how many are late, due today and open, Mine / Whole team (owners and managers), List /
// Board, Add lead. One strip: the open stages with their counts and how many are late, then quick lists (New, not attended, Late now, Not
// assigned, Check-in in 2 weeks, Came back, From Instagram ads), then More lists (closed and triage stages, the older saved
// views). The list groups a stage's leads Late / Due now / Due today / On track; a quick list groups by stage. Owners and
// managers tick leads to assign them or move their stage in one go.
//
// Same endpoints and rules as before: GET /leads (one visibility rule), GET /leads/attention (the bands, read from My
// day's work queue), PATCH /inquiries/{id} for owner and stage (a Sold or Lost move needs its own sheet, so bulk moves
// offer open stages only, and the backend still refuses a move back without an owner / manager and a reason).
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useSession } from "next-auth/react";
import { useIsFetching, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import api from "@/lib/api";
import { cn } from "@/lib/utils";
import { ChevronDown, Filter, LayoutGrid, List, Plus, RefreshCw, Settings2 } from "@/lib/icons";
import { useCapabilities } from "@/lib/access";
import { useSegment } from "@/lib/segments";
import type { PipelineStageRow } from "@/hooks/usePipelineStages";
import { useToast } from "@/components/ui/toast";
import { EmptyState } from "@/components/ui/kit";
import { LeadsFilterBar, activeFilterCount, type LeadsFilters } from "@/components/leads/LeadsFilterBar";
import { leadsViewKey, useRememberedLeadsView } from "./rememberLeadsView";
import { LEAD_VIEWS, viewParams, type LeadView } from "@/components/leads/leadViews";
import { stageErrorText } from "@/lib/stageMove";
import { FlatLeadsTable } from "./FlatLeadsTable";
import { BAND_TITLE, LeadDates, LeadRow, OwnerCell, SourceLogo, StripChip, bandLeads, type Attention } from "./LeadsQueueParts";
import { NEW_KEYS, NEW_PARAMS, PAGE, byStage, cap, useLeadsPages, useLeadsQueue, useQuickRows, useStageRows, type Params, type QuickKey, type QuickList } from "./useLeadsQueue";

const PipelineSettingsModal = dynamic(() => import("@/components/leads/PipelineSettingsModal").then(m => m.PipelineSettingsModal), { ssr: false });
const AddLeadModal = dynamic(() => import("@/components/leads/AddLeadModal").then(m => m.AddLeadModal), { ssr: false });

type Sel = { kind: "stage"; key: string | null } | { kind: "quick"; key: QuickKey } | { kind: "view"; view: LeadView };

const COLUMNS = "grid-cols-[minmax(220px,1.3fr)_minmax(250px,1.4fr)_minmax(140px,0.85fr)_20px]";
// "new" is the first quick list now ("New, valid" and "New, needs details"), so it is not repeated here.
const OTHER_VIEWS = LEAD_VIEWS.filter(v => ["booked", "all", "business"].includes(v.value));

export function LeadsQueue() {
  const router = useRouter();
  const qc = useQueryClient();
  const { toast } = useToast();
  const seg = useSegment();
  const { data: session } = useSession();
  const caps = useCapabilities();
  const seesAll = !!caps?.has("leads.scope.all");
  const meId = session?.user?.id;

  const [team, setTeam] = useState(true);
  const [layout, setLayout] = useState<"list" | "board">("list");
  useEffect(() => {
    try { if (localStorage.getItem("haip_leads_layout") === "board") setLayout("board"); } catch { /* storage unavailable */ }
  }, []);
  const chooseLayout = (l: "list" | "board") => { setLayout(l); try { localStorage.setItem("haip_leads_layout", l); } catch { /* ignore */ } };
  const [sel, setSel] = useState<Sel>({ kind: "stage", key: null });
  const [filters, setFilters] = useState<LeadsFilters>({});
  const [filtersOpen, setFiltersOpen] = useState(false);
  const closeFilters = useCallback(() => setFiltersOpen(false), []);
  const [moreOpen, setMoreOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());

  // Coming back from a lead keeps what you were looking at (rememberLeadsView.ts); a narrowing link below wins.
  const linked = () => /[?&](tag|from|to|owner|stage)=/.test(window.location.search);
  useRememberedLeadsView(leadsViewKey(session?.user?.tenantId, meId), { sel, filters, team },
    v => { if (v.sel) setSel(v.sel); if (v.filters) setFilters(v.filters); if (typeof v.team === "boolean") setTeam(v.team); }, linked);

  // Links from elsewhere (Segments, Reports): ?tag= / ?from=&to= / ?owner= / ?stage= open the list already narrowed.
  useEffect(() => {
    const sp = new URLSearchParams(window.location.search);
    const tag = sp.get("tag"), from = sp.get("from"), to = sp.get("to"), owner = sp.get("owner"), stage = sp.get("stage");
    if (tag || from || to || owner) setFilters(f => ({
      ...f, ...(tag ? { tag } : {}), ...(owner ? { assigned_to: owner } : {}),
      ...(from || to ? { enquiry_date_preset: "custom", date_from: from ?? undefined, date_to: to ?? undefined } : {}),
    }));
    if (stage) setSel({ kind: "stage", key: stage });
  }, []);

  const mine = seesAll && !team;
  const base = useMemo<Params>(() => ({
    ...(filters as Params), ...(mine && meId ? { assigned_to: meId } : {}),
  }), [filters, mine, meId]);
  const { stages, stagesPending, mainStages, otherStages, stageByKey, att, meta, summary, quick: QUICK, open, stageBase } = useLeadsQueue(base, mine);
  // New comes first, before the stages: those leads are in no stage column until someone attends them.
  const NEWS = QUICK.filter(q => NEW_KEYS.includes(q.key));
  const LISTS = QUICK.filter(q => !NEW_KEYS.includes(q.key));

  const stageKey = sel.kind === "stage" ? (sel.key ?? mainStages[0]?.key ?? null) : null;
  const quick = sel.kind === "quick" ? QUICK.find(q => q.key === sel.key) : undefined;

  const totals = att?.totals;
  const filterCount = activeFilterCount(filters);
  const fetching = useIsFetching({ queryKey: ["leads"] }) > 0;
  const refetchAll = () => { qc.invalidateQueries({ queryKey: ["leads"] }); qc.invalidateQueries({ queryKey: ["lead-attention"] }); };
  const pick = (s: Sel) => { setSel(s); setPicked(new Set()); setMoreOpen(false); if (s.kind !== "stage") setLayout(l => (l === "board" ? "list" : l)); };
  const openLead = (id: string) => router.push(`/dashboard/leads/${id}`);
  const togglePick = (id: string) => setPicked(p => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  // Board view: the board is its own scroll area under the header, tabs and filters, so each column's heading stays pinned
  // while its cards scroll (owner, 14 Dec 2026). A sideways-scrolling box can't pin to the page's scroll, so the board
  // scrolls both ways itself; the page still scrolls if the window is too short for a 360px board.
  const boardOn = layout === "board" && sel.kind === "stage";
  return (
    <div className={cn("@container h-full overflow-y-auto overscroll-contain bg-[var(--haip-app-bg)]", boardOn && "flex flex-col")}>
      {/* One short line (owner, 14 Dec 2026: the heading took two lines and pushed the leads down): the counts give way
          first, then the line wraps only on narrow screens. */}
      <div className="mx-auto flex w-full max-w-[1400px] flex-wrap items-center gap-x-2 gap-y-2 px-4 pt-3 md:px-6">
        <h1 className="haip-page-title shrink-0 pr-1 font-[family-name:var(--font-display)] text-[21px] font-semibold leading-tight text-[var(--haip-fg)]">
          {seesAll && team ? "Team leads" : "Your leads"}
        </h1>
        <span className="min-w-0 flex-1 basis-0 truncate text-[13px] text-[var(--haip-fg-2)]">
          {totals ? <><strong className="font-bold text-[var(--haip-accent-ink)]">{totals.late} late</strong> · {totals.due_now + totals.due_today} due today · </> : null}
          {open != null ? `${open.toLocaleString("en-IN")} open` : ""}
        </span>
        {seesAll && (
          <div role="group" aria-label="Whose leads" className="inline-flex rounded-xl bg-[var(--haip-tabs-track)] p-[3px]">
            {([["mine", "Mine"], ["team", "Whole team"]] as const).map(([k, label]) => (
              <button key={k} type="button" aria-pressed={(k === "team") === team} onClick={() => { setTeam(k === "team"); setPicked(new Set()); }}
                className={cn("min-h-9 rounded-[10px] px-3 text-[13px] font-semibold", (k === "team") === team ? "bg-[var(--haip-card)] text-[var(--haip-fg)] shadow-[var(--haip-shadow-sm)]" : "text-[var(--haip-fg-2)]")}>{label}</button>
            ))}
          </div>
        )}
        <div role="group" aria-label="View" className="inline-flex rounded-xl border border-[var(--haip-border)] bg-[var(--haip-card)] p-[3px]">
          {([["list", "List", List], ["board", "Board", LayoutGrid]] as const).map(([k, label, Icon]) => (
            <button key={k} type="button" aria-pressed={layout === k} onClick={() => { chooseLayout(k); if (k === "board") setSel({ kind: "stage", key: stageKey }); }}
              className={cn("inline-flex min-h-9 items-center gap-1.5 rounded-[10px] px-3 text-[13px] font-semibold", layout === k ? "bg-[var(--haip-surface)] text-[var(--haip-fg)]" : "text-[var(--haip-fg-2)]")}>
              <Icon size={15} aria-hidden />{label}
            </button>
          ))}
        </div>
        <button type="button" data-filters-trigger onClick={() => setFiltersOpen(v => !v)} aria-expanded={filtersOpen} aria-label={`Filters${filterCount ? `, ${filterCount} on` : ""}`}
          className={cn("haip-btn-secondary !min-h-10 !px-3", (filtersOpen || filterCount) && "!border-primary !text-primary")}>
          <Filter size={15} aria-hidden />{filterCount ? <span className="tabular-nums">{filterCount}</span> : null}
        </button>
        <button type="button" onClick={() => setSettingsOpen(true)} aria-label="Pipeline settings" className="haip-btn-secondary !min-h-10 !px-3"><Settings2 size={16} aria-hidden /></button>
        <button type="button" onClick={refetchAll} aria-label="Refresh" className="haip-btn-secondary !min-h-10 !px-3"><RefreshCw size={16} className={fetching ? "animate-spin" : ""} aria-hidden /></button>
        <button type="button" onClick={() => setAddOpen(true)} className="haip-btn-primary !min-h-10"><Plus size={16} aria-hidden />Add lead</button>
      </div>

      <div className="mx-auto mt-2 flex w-full max-w-[1400px] items-center gap-2 border-b border-[var(--haip-border)] px-4 pb-2 md:px-6">
        <div role="tablist" aria-label="Stages and quick lists" className="haip-scrollbar-x flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto py-px">
          {stagesPending && <span className="text-[13px] text-[var(--haip-fg-subtle)]">Loading stages…</span>}
          {NEWS.map(q => (
            <StripChip key={q.key} on={sel.kind === "quick" && sel.key === q.key} label={q.name} dot={q.dot} title={q.rule}
              count={q.count ?? null} late={(q.key === "new" ? att?.new_valid : att?.new_needs)?.late}
              onClick={() => pick({ kind: "quick", key: q.key })} />
          ))}
          {mainStages.map(s => (
            <StripChip key={s.key} on={sel.kind === "stage" && stageKey === s.key} label={s.label} dot={s.color}
              count={summary.data ? meta[s.key]?.count ?? 0 : null} late={att?.by_stage[s.key]?.late}
              onClick={() => pick({ kind: "stage", key: s.key })} />
          ))}
          <span aria-hidden className="mx-1 h-6 w-px shrink-0 bg-[var(--haip-border)]" />
          {LISTS.map(q => (
            <StripChip key={q.key} on={sel.kind === "quick" && sel.key === q.key} label={q.name} dot={q.dot} title={q.rule}
              count={q.count ?? null} onClick={() => pick({ kind: "quick", key: q.key })} />
          ))}
        </div>
        <div className="relative shrink-0">
          <button type="button" onClick={() => setMoreOpen(v => !v)} aria-haspopup="menu" aria-expanded={moreOpen}
            className={cn("inline-flex min-h-10 items-center gap-1.5 whitespace-nowrap rounded-full border px-3.5 text-[13.5px] font-semibold",
              sel.kind === "view" || (sel.kind === "stage" && otherStages.some(s => s.key === stageKey)) ? "border-primary bg-primary text-primary-foreground" : "border-[var(--haip-border)] bg-[var(--haip-card)] text-[var(--haip-fg)]")}>
            More lists<ChevronDown size={14} aria-hidden />
          </button>
          {moreOpen && (
            <div role="menu" aria-label="More lists" className="absolute right-0 top-[calc(100%+6px)] z-20 w-64 rounded-xl border border-[var(--haip-border)] bg-[var(--haip-card)] p-1.5 shadow-[var(--haip-shadow-lg)]">
              {otherStages.length > 0 && <p className="px-2.5 pb-1 pt-1.5 text-[11.5px] font-bold uppercase tracking-[0.06em] text-[var(--haip-fg-subtle)]">Closed and other stages</p>}
              {otherStages.map(s => (
                <button key={s.key} type="button" role="menuitem" onClick={() => pick({ kind: "stage", key: s.key })}
                  className="flex min-h-10 w-full items-center gap-2 rounded-lg px-2.5 text-left text-[13.5px] text-[var(--haip-fg)] hover:bg-[var(--haip-surface)]">
                  <span aria-hidden className="size-2 rounded-full" style={{ background: s.color }} />{s.label}
                  <span className="ml-auto tabular-nums text-[var(--haip-fg-subtle)]">{meta[s.key]?.count ?? ""}</span>
                </button>
              ))}
              <p className="px-2.5 pb-1 pt-2 text-[11.5px] font-bold uppercase tracking-[0.06em] text-[var(--haip-fg-subtle)]">Other lists</p>
              {OTHER_VIEWS.map(v => (
                <button key={v.value} type="button" role="menuitem" onClick={() => pick({ kind: "view", view: v.value })}
                  className="flex min-h-10 w-full items-center rounded-lg px-2.5 text-left text-[13.5px] text-[var(--haip-fg)] hover:bg-[var(--haip-surface)]">
                  {v.value === "new" ? "Never contacted" : v.label}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="relative mx-auto w-full max-w-[1400px]">
        <LeadsFilterBar filters={filters} onChange={setFilters} desktopOpen={filtersOpen} onClose={closeFilters} />
      </div>

      {quick && (
        <p className="mx-auto mt-2.5 flex w-full max-w-[1400px] flex-wrap items-baseline gap-x-2.5 px-4 text-[13px] text-[var(--haip-fg-2)] md:px-6">
          <span>{quick.rule}</span>
          <button type="button" onClick={() => pick({ kind: "stage", key: null })} className="min-h-8 font-semibold text-primary">Show all leads</button>
        </p>
      )}

      <div className={cn("mx-auto w-full max-w-[1400px] px-4 pt-3 md:px-6", boardOn ? "flex min-h-[360px] flex-1 flex-col pb-3" : "pb-24")}>
        {sel.kind === "view" ? (
          <FlatLeadsTable view={sel.view} filters={{ ...filters, ...viewParams(sel.view, meId) }} stages={stages} onStagesMeta={() => {}} />
        ) : layout === "board" && sel.kind === "stage" ? (
          <Board stages={mainStages} base={base} stageBase={stageBase} att={att} onOpen={openLead} />
        ) : sel.kind === "quick" && quick ? (
          <QuickRows list={quick} att={att} stages={stages}
            canPick={seesAll} picked={picked} onPick={togglePick} onOpen={openLead} startEnd={`${cap(seg.start)} → ${seg.end}`} />
        ) : stageKey ? (
          <StageList stage={stageByKey[stageKey]} base={stageBase} att={att} canPick={seesAll} picked={picked} onPick={togglePick} onOpen={openLead}
            startEnd={`${cap(seg.start)} → ${seg.end}`} mine={mine} />
        ) : !stagesPending ? (
          <EmptyState title="No stages yet" hint="Set up your pipeline stages to see leads here." />
        ) : null}
      </div>

      {picked.size > 0 && seesAll && (
        <BulkBar ids={[...picked]} stages={mainStages.filter(s => !s.is_closed_won)} onDone={() => { setPicked(new Set()); refetchAll(); }}
          onClear={() => setPicked(new Set())} toast={toast} />
      )}
      {settingsOpen && <PipelineSettingsModal stages={stages} onClose={() => setSettingsOpen(false)} />}
      {addOpen && <AddLeadModal onClose={() => setAddOpen(false)} onCreated={() => setAddOpen(false)} />}
    </div>
  );
}

function ListFrame({ startEnd, canPick, children }: { startEnd: string; canPick: boolean; children: React.ReactNode }) {
  return (
    <div className="grid gap-4">
      <div aria-hidden className={cn("grid items-center gap-x-4 pr-4 text-[11.5px] font-bold uppercase tracking-[0.06em] text-[var(--haip-fg-subtle)] @max-[760px]:hidden", canPick ? "pl-11" : "pl-4", COLUMNS)}>
        <span>Guest</span><span>{startEnd}</span><span>Owner</span><span />
      </div>
      {children}
    </div>
  );
}

function Group({ title, count, late, children }: { title: string; count: number; late?: boolean; children: React.ReactNode }) {
  return (
    <section aria-label={`${title}, ${count}`} className="grid gap-2">
      <h2 className={cn("flex items-center gap-2 px-1 text-[12px] font-bold uppercase tracking-[0.06em]", late ? "text-[var(--haip-accent-ink)]" : "text-[var(--haip-fg-2)]")}>
        {title}<span className="tabular-nums">{count}</span>
      </h2>
      <div className="overflow-hidden rounded-2xl border border-[var(--haip-border)] bg-[var(--haip-card)]">{children}</div>
    </section>
  );
}

function Loading() {
  return (
    <div aria-label="Loading leads" className="grid gap-2">
      {[0, 1, 2].map(i => <div key={i} className="h-[60px] animate-pulse rounded-2xl bg-[var(--haip-surface)]" />)}
    </div>
  );
}

function Failed({ onRetry }: { onRetry: () => void }) {
  return <EmptyState title="Couldn't load these leads" hint="Check your connection and try again."
    action={<button type="button" onClick={onRetry} className="haip-btn-primary">Try again</button>} />;
}

/** One stage: the leads that need a person first (from the work queue, whatever page they are on), then the rest. */
function StageList({ stage, base, att, canPick, picked, onPick, onOpen, startEnd, mine }: {
  stage?: PipelineStageRow; base: Params; att?: Attention; canPick: boolean; picked: Set<string>;
  onPick: (id: string) => void; onOpen: (id: string) => void; startEnd: string; mine: boolean;
}) {
  const { rows, query: rest, more } = useStageRows(stage?.key ?? "", base, att);
  if (!stage) return null;
  if (rest.isPending) return <Loading />;
  if (rest.isError) return <Failed onRetry={() => rest.refetch()} />;
  if (!rows.length) return <EmptyState title={`No leads in ${stage.label} right now`}
    hint={mine ? "None of your own leads are here. Switch to Whole team to see everyone's." : "Leads that reach this stage show here."} />;
  return (
    <ListFrame startEnd={startEnd} canPick={canPick}>
      {bandLeads(rows, att).map(g => (
        <Group key={g.band} title={BAND_TITLE[g.band]} count={g.leads.length} late={g.band === "late"}>
          {g.leads.map(l => <LeadRow key={l.inquiry_id} lead={l} att={att} canPick={canPick} picked={picked.has(l.inquiry_id)}
            onPick={() => onPick(l.inquiry_id)} onOpen={() => onOpen(l.inquiry_id)} columns={COLUMNS} />)}
        </Group>
      ))}
      {rest.hasNextPage && (
        <button type="button" onClick={() => rest.fetchNextPage()} disabled={rest.isFetchingNextPage} className="haip-btn-secondary justify-self-start">
          {rest.isFetchingNextPage ? "Loading…" : `Show ${more || PAGE} more in ${stage.label}`}
        </button>
      )}
    </ListFrame>
  );
}

/** A quick list, grouped by stage in pipeline order. */
function QuickRows({ list, att, stages, canPick, picked, onPick, onOpen, startEnd }: {
  list: QuickList; att?: Attention; stages: PipelineStageRow[];
  canPick: boolean; picked: Set<string>; onPick: (id: string) => void; onOpen: (id: string) => void; startEnd: string;
}) {
  const { rows, query: q } = useQuickRows(list);
  if (list.waiting || q.isPending) return <Loading />;
  if (q.isError) return <Failed onRetry={() => q.refetch()} />;
  if (!rows.length) return <EmptyState title="Nothing in this list right now" hint="Leads show here as soon as one fits." />;
  return (
    <ListFrame startEnd={startEnd} canPick={canPick}>
      {byStage(rows, stages).map(g => (
        <Group key={g.title} title={g.title} count={g.leads.length}>
          {g.leads.map(l => <LeadRow key={l.inquiry_id} lead={l} att={att} canPick={canPick} picked={picked.has(l.inquiry_id)}
            onPick={() => onPick(l.inquiry_id)} onOpen={() => onOpen(l.inquiry_id)} columns={COLUMNS} />)}
        </Group>
      ))}
      {q.hasNextPage && (
        <button type="button" onClick={() => q.fetchNextPage()} disabled={q.isFetchingNextPage} className="haip-btn-secondary justify-self-start">
          {q.isFetchingNextPage ? "Loading…" : "Show more"}
        </button>
      )}
    </ListFrame>
  );
}

function Board({ stages, base, stageBase, att, onOpen }: { stages: PipelineStageRow[]; base: Params; stageBase: Params; att?: Attention; onOpen: (id: string) => void }) {
  return (
    <div className="haip-scrollbar-x -mx-4 min-h-0 flex-1 overflow-x-auto overflow-y-hidden overscroll-contain px-4 pb-2 md:-mx-6 md:px-6">
      {/* The board slides sideways; each column scrolls up and down on its own (owner, 14 Dec 2026), heading fixed on top. */}
      <div className="flex h-full w-max gap-3">
        {/* New first, in two: nobody has replied or called yet, split by the lead rules (owner, 14 Dec 2026). */}
        <BoardColumn id="new" label="New, valid" color="var(--haip-accent-ink)" params={{ ...base, ...NEW_PARAMS.new }}
          late={att?.new_valid?.late ?? 0} att={att} onOpen={onOpen} />
        <BoardColumn id="new_needs" label="New, needs details" color="var(--haip-status-warning-fg)" params={{ ...base, ...NEW_PARAMS.new_needs }}
          late={att?.new_needs?.late ?? 0} att={att} onOpen={onOpen} />
        {stages.map(s => <BoardColumn key={s.key} id={s.key} label={s.label} color={s.color} params={{ ...stageBase, stage: s.key }}
          late={att?.by_stage[s.key]?.late ?? 0} att={att} onOpen={onOpen} />)}
      </div>
    </div>
  );
}

function BoardColumn({ id, label, color, params, late, att, onOpen }: {
  id: string; label: string; color?: string | null; params: Params; late: number; att?: Attention; onOpen: (id: string) => void;
}) {
  // Newest lead on top (owner, 14 Dec 2026); a late lead keeps its red edge.
  const q = useLeadsPages(["board", id], { ...params, sort: "newest" });
  const sorted = q.data?.pages.flatMap(p => p.leads) ?? [];
  const total = q.data?.pages[0]?.total;
  return (
    <section aria-label={label} className="flex h-full w-[272px] shrink-0 flex-col rounded-2xl bg-[var(--haip-surface)]">
      <div className="flex shrink-0 items-center gap-2 px-3.5 pb-1.5 pt-3">
        <span aria-hidden className="size-2 rounded-full" style={{ background: color ?? undefined }} />
        <h2 className="min-w-0 truncate text-[14px] font-bold text-[var(--haip-fg)]">{label}</h2>
        <span className="tabular-nums text-[13px] text-[var(--haip-fg-subtle)]">{total ?? ""}</span>
        {late > 0 && <span className="ml-auto rounded-full bg-[var(--haip-accent-light)] px-1.5 text-[11.5px] font-bold leading-5 text-[var(--haip-accent-ink)]">{late} late</span>}
      </div>
      <div className="haip-scrollbar flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto overscroll-contain px-2 pb-2" data-board-cards>
      {q.isPending ? <div className="h-24 animate-pulse rounded-xl bg-[var(--haip-card)]" />
        : q.isError ? <button type="button" onClick={() => q.refetch()} className="min-h-11 text-[13px] font-semibold text-primary">Couldn&apos;t load. Try again</button>
          : sorted.length === 0 ? <p className="px-2 py-6 text-center text-[13px] text-[var(--haip-fg-subtle)]">No leads here</p>
            : sorted.map(l => {
              const band = att?.leads[l.inquiry_id]?.band;
              return (
                <button key={l.inquiry_id} type="button" onClick={() => onOpen(l.inquiry_id)}
                  className={cn("grid gap-2 rounded-xl border bg-[var(--haip-card)] p-3 text-left hover:border-[var(--haip-border-strong)]",
                    band === "late" ? "border-[var(--haip-accent-line)]" : "border-[var(--haip-border)]")}>
                  <span className="flex min-w-0 items-center gap-2"><SourceLogo lead={l} /><span className="truncate text-[14px] font-semibold text-[var(--haip-fg)]">{l.display_name}</span></span>
                  <LeadDates lead={l} compact />
                  <OwnerCell name={l.assigned_agent_name} compact />
                </button>
              );
            })}
      {q.hasNextPage && (
        <button type="button" onClick={() => q.fetchNextPage()} disabled={q.isFetchingNextPage} className="min-h-10 rounded-xl text-[13px] font-semibold text-primary hover:bg-[var(--haip-card)]">
          {q.isFetchingNextPage ? "Loading…" : "Show more"}
        </button>
      )}
      </div>
    </section>
  );
}

/** Owners and managers: assign the ticked leads, or move them to an open stage, one PATCH per lead (the same calls the lead
 *  page makes). Sold and Lost are not offered: each needs its own sheet and reason. */
function BulkBar({ ids, stages, onDone, onClear, toast }: {
  ids: string[]; stages: PipelineStageRow[]; onDone: () => void; onClear: () => void; toast: ReturnType<typeof useToast>["toast"];
}) {
  const [menu, setMenu] = useState<"assign" | "stage" | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!menu) return;
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setMenu(null); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [menu]);
  const users = useQuery<{ id: string; name: string }[]>({
    queryKey: ["users-lite"], queryFn: () => api.get("/users/lite").then(r => r.data), enabled: menu === "assign", staleTime: 60_000,
  });
  const run = useMutation({
    mutationFn: async ({ body, what }: { body: Record<string, unknown>; what: string }) => {
      let ok = 0; const failed: string[] = [];
      for (const id of ids) {
        try { await api.patch(`/inquiries/${id}`, body); ok++; } catch (e) { failed.push(stageErrorText(e, "Not changed")); }
      }
      return { ok, failed, what };
    },
    onSuccess: ({ ok, failed, what }) => {
      toast({ variant: failed.length ? "error" : "success", title: `${ok} ${ok === 1 ? "lead" : "leads"} ${what}`,
        description: failed.length ? `${failed.length} not changed: ${failed[0]}` : undefined });
      setMenu(null); onDone();
    },
  });
  const item = "flex min-h-10 w-full items-center gap-2 rounded-lg px-2.5 text-left text-[13.5px] text-[var(--haip-fg)] hover:bg-[var(--haip-surface)]";
  return (
    <div ref={ref} role="region" aria-label="Selected leads"
      className="fixed bottom-5 left-1/2 z-30 flex -translate-x-1/2 items-center gap-1.5 rounded-2xl bg-[var(--haip-fg)] p-1.5 pl-4 text-[var(--haip-card)] shadow-[var(--haip-shadow-lg)]">
      <span className="pr-2 text-[13.5px] font-semibold tabular-nums">{ids.length} selected</span>
      <div className="relative">
        <button type="button" onClick={() => setMenu(m => (m === "assign" ? null : "assign"))} aria-haspopup="menu" aria-expanded={menu === "assign"} disabled={run.isPending}
          className="min-h-10 rounded-xl bg-[var(--haip-card)] px-3.5 text-[13.5px] font-semibold text-[var(--haip-fg)]">Assign to</button>
        {menu === "assign" && (
          <div role="menu" aria-label="Assign to" className="absolute bottom-[calc(100%+8px)] left-0 max-h-72 w-56 overflow-y-auto rounded-xl border border-[var(--haip-border)] bg-[var(--haip-card)] p-1.5 shadow-[var(--haip-shadow-lg)]">
            {users.isPending ? <p className="px-2.5 py-2 text-[13px] text-[var(--haip-fg-subtle)]">Loading…</p>
              : users.isError ? <p className="px-2.5 py-2 text-[13px] text-[var(--haip-status-danger-fg)]">Couldn&apos;t load the team</p>
                : (users.data ?? []).map(u => (
                  <button key={u.id} type="button" role="menuitem" className={item} onClick={() => run.mutate({ body: { assigned_to: u.id }, what: `assigned to ${u.name}` })}>
                    <OwnerCell name={u.name} compact />
                  </button>
                ))}
          </div>
        )}
      </div>
      <div className="relative">
        <button type="button" onClick={() => setMenu(m => (m === "stage" ? null : "stage"))} aria-haspopup="menu" aria-expanded={menu === "stage"} disabled={run.isPending}
          className="min-h-10 rounded-xl bg-[var(--haip-card)] px-3.5 text-[13.5px] font-semibold text-[var(--haip-fg)]">Move to stage</button>
        {menu === "stage" && (
          <div role="menu" aria-label="Move to stage" className="absolute bottom-[calc(100%+8px)] left-0 w-60 rounded-xl border border-[var(--haip-border)] bg-[var(--haip-card)] p-1.5 shadow-[var(--haip-shadow-lg)]">
            {stages.map(s => (
              <button key={s.id} type="button" role="menuitem" className={item} onClick={() => run.mutate({ body: { stage_id: s.id }, what: `moved to ${s.label}` })}>
                <span aria-hidden className="size-2 rounded-full" style={{ background: s.color }} />{s.label}
              </button>
            ))}
            <p className="px-2.5 pb-1 pt-1.5 text-[12px] text-[var(--haip-fg-subtle)]">Sold and Lost need a reason, so they are done one lead at a time.</p>
          </div>
        )}
      </div>
      <button type="button" onClick={onClear} className="min-h-10 rounded-xl px-3 text-[13.5px] font-semibold text-[var(--haip-card)] hover:bg-[color-mix(in_srgb,var(--haip-card)_12%,transparent)]">Clear</button>
    </div>
  );
}
