"use client";
// My day on a phone (mobile-first plan, approved mockup 24 Oct 2026): one list, best chance first. Owners and managers pick
// Mine / Team; one chip row (All, Call backs, New, Replies) with the rest of the kinds behind Filters; then the server's lanes
// as "Call now", "Waiting for a reply" and "Chase when free". Each row: who, why, how late (the server's `severity`, the same
// rule the alerts use), and ONE action: Call (click-to-call), Reply, or Open. Same source as the desktop page: GET /work-queue.
import { LastTouchLine } from "@/components/myday/LastTouchLine";
import type { LastTouch } from "@/lib/lastTouch";
import { useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { useSession } from "next-auth/react";
import api from "@/lib/api";
import { Check, ChevronDown, ChevronRight, MessageCircle, Phone, SlidersHorizontal } from "@/lib/icons";
import { cn } from "@/lib/utils";
import { usePhoneTopHide } from "@/hooks/usePhoneTopHide";
import { canRevealNumbers, useContactChoice } from "@/components/contact/ContactChoice";
import { Skeleton } from "@/components/ui/skeleton";
import { GuestAvatar } from "@/components/crm/GuestAvatar";
import { CalendarClashes } from "@/components/dashboard/today/CalendarClashes";
import { ConsultsPanel } from "@/components/consults/ConsultsPanel";
import { NumberChecksPanel } from "@/components/leads/NumberCheck";
import {
  BottomSheet, CompactRow, EmptyState, RowAction, RowList, RowSection, RowTag, Tabs,
} from "@/components/ui/kit";
import { SEVERITY_TONE, waitText, type Severity } from "@/lib/waitText";
import { dialPayload, useDial } from "./useDial";
import { TakeIt } from "./TakeIt";

type Kind = "consult" | "callback" | "came_back" | "campaign_reply" | "new_lead" | "reply" | "handover" | "no_reply" | "followup" | "clash";
type Lane = "now" | "today" | "chase";
export interface MyDayItem {
  kind: Kind; title: string; detail: string; action: string; href: string;
  inquiry_id: string | null; guest_id: string | null; guest_phone: string | null;
  owner_id: string | null; owner_name: string | null; channels: string[]; since: string | null;
  severity: Severity; facts: string[]; has_draft: boolean; flags?: string[]; lane?: Lane;
  tasks?: { title: string; due: string | null; overdue: boolean }[];
  unowned?: boolean;
  last_touch?: LastTouch | null;
}
interface Queue {
  counts: Record<Kind, number>; people: number; people_waiting?: number; items: MyDayItem[]; scope: "mine" | "team";
  followup_people?: { all: number; open_lead_due: number };   // follow-ups as people, not task rows (D-31)

}

const CHIPS: { value: string; label: string; kind?: Kind }[] = [
  { value: "all", label: "All" },
  { value: "callback", label: "Call backs", kind: "callback" },
  { value: "new_lead", label: "New", kind: "new_lead" },
  { value: "reply", label: "Replies", kind: "reply" },
];
// The rest of the kinds live behind Filters. Why a row is here (came back, campaign, bot handover) also shows as a tag.
const WHY: Partial<Record<Kind, string>> = { came_back: "came back", campaign_reply: "replied to campaign", handover: "bot handed over" };
const MORE: { value: Kind; label: string }[] = [
  { value: "came_back", label: "Came back" },
  { value: "campaign_reply", label: "Replied to campaign" },
  { value: "handover", label: "Bot handed over" },
  { value: "no_reply", label: "Not replying to us" },
  { value: "followup", label: "Follow-ups" },
  { value: "clash", label: "Calendar clashes" },
];
// One list of kinds, for the sheet and for the line that says what is shown.
const KINDS: { value: string; label: string }[] = [{ value: "all", label: "Everyone" }, ...CHIPS.slice(1), ...MORE];
const LANES: { id: Lane; title: string }[] = [
  { id: "now", title: "Call now" },
  { id: "today", title: "Reply or follow up today" },
  { id: "chase", title: "Chase when free" },
];
const CHASE_SHOWN = 5;
const FLAG_LABEL: Record<string, string> = { not_called: "Not called yet", open_lead: "On active leads", at_risk: "Promising leads at risk" };

const laneOf = (i: MyDayItem): Lane => i.lane ?? (i.severity === "stale" ? "chase" : "today");

// Work rows are tinted by urgency (owner, 28 Nov 2026: colour carries meaning), from the server's own `severity`: very late
// coral, late amber; on time and "chase when free" stay plain. The wait time beside the row says it in words too.
const URGENCY_ROW: Partial<Record<Severity, string>> = {
  critical: "bg-[var(--haip-heat-hot-bg)] shadow-[inset_3px_0_0_var(--haip-heat-hot-bd)]",
  urgent: "bg-[var(--haip-heat-hot-bg)] shadow-[inset_3px_0_0_var(--haip-heat-hot-bd)]",
  late: "bg-[var(--haip-heat-warm-bg)] shadow-[inset_3px_0_0_var(--haip-heat-warm-bd)]",
};

function Row({ item, canReveal }: { item: MyDayItem; canReveal: boolean }) {
  const dial = useDial(item.title);
  const payload = dialPayload(item);
  const fact = item.facts[0];
  const task = item.tasks?.[0];
  // Call = My phone | Office line (components/contact/ContactChoice). A row that carries its number uses it as is.
  // A row with a lead gets its number from the logged reveal; only a caller with no lead yet uses the number the queue sent.
  const callChoice = useContactChoice({ kind: "call", inquiryId: item.inquiry_id ?? "", name: item.title,
    phone: !item.inquiry_id && canReveal ? item.guest_phone : undefined,
    canReveal: canReveal && !!item.inquiry_id, onOffice: () => { if (payload) dial.mutate(payload); } });
  const call = payload
    ? <><RowAction icon={Phone} label={`${item.action} ${item.title}`} primary disabled={dial.isPending} onClick={callChoice.start} />{callChoice.sheet}</>
    : item.kind === "reply" || item.kind === "no_reply"
      ? <RowAction icon={MessageCircle} label={`Reply to ${item.title}`} href={item.href} />
      : <RowAction icon={ChevronRight} label={`Open ${item.title}`} href={item.href} />;
  const action = item.unowned && item.inquiry_id ? <><TakeIt inquiryId={item.inquiry_id} name={item.title} />{call}</> : call;
  return (
    <CompactRow href={item.href} avatar={<GuestAvatar name={item.title} phone={item.guest_phone} />}
      title={fact ? `${item.title} · ${fact}` : item.title}
      subtitle={task ? `${item.detail} · Task: ${task.title}` : item.detail}
      meta={waitText(item.since, item.severity) || undefined} metaTone={SEVERITY_TONE[item.severity]}
      className={URGENCY_ROW[item.severity]}
      extra={<>
        {item.guest_id && item.kind !== "clash" && <LastTouchLine touch={item.last_touch} newLead={item.kind === "new_lead"} />}
        {item.has_draft && <RowTag tone="info">AI reply ready</RowTag>}
        {WHY[item.kind] && <RowTag tone="brand">{WHY[item.kind]}</RowTag>}
        {item.unowned && <RowTag tone="warning">unassigned</RowTag>}
      </>}
      actions={action} />
  );
}

export function PhoneMyDay() {
  const { data: session } = useSession();
  const role = session?.user?.role;
  const isOwnerView = role === "owner" || role === "manager";
  const params0 = useSearchParams();
  const k0 = params0.get("kind");
  const [chip, setChip] = useState<string>(k0 && [...CHIPS, ...MORE].some(c => c.value === k0) ? k0 : "all");
  const f0 = params0.get("flag");
  const [flag, setFlag] = useState<string | null>(f0 && f0 in FLAG_LABEL ? f0 : null);
  const [scope, setScope] = useState<"team" | "mine">("team");
  const [filters, setFilters] = useState(false);
  const [allChase, setAllChase] = useState(false);
  const mine = isOwnerView && scope === "mine";
  const canReveal = canRevealNumbers(role);
  const scroller = useRef<HTMLDivElement>(null);
  usePhoneTopHide(scroller);
  const qs = mine ? "mine_only=true" : "";

  // Same key as the desktop page, the Now button and Home, so they share one cached answer.
  const { data, isError, refetch } = useQuery<Queue>({
    queryKey: ["work-queue", qs],
    queryFn: () => api.get(`/work-queue${qs ? `?${qs}` : ""}`).then(r => r.data),
    staleTime: 15_000, refetchInterval: 30_000, refetchOnWindowFocus: true,
  });
  // The other scope's head count, for its tab (owners and managers only).
  const other = useQuery<{ people_waiting?: number; people: number }>({
    queryKey: ["work-queue-counts", mine ? "" : "mine_only=true"],
    queryFn: () => api.get("/work-queue/counts", { params: mine ? {} : { mine_only: true } }).then(r => r.data),
    enabled: isOwnerView, staleTime: 30_000,
  });

  const kind = chip === "all" ? null : (chip as Kind);
  const filtered = useMemo(() => (data?.items ?? []).filter(i =>
    (!kind || i.kind === kind || (kind === "followup" && (i.tasks?.length ?? 0) > 0)) && (!flag || (i.flags ?? []).includes(flag))), [data, kind, flag]);
  const clashes = filtered.filter(i => i.kind === "clash");
  const people = filtered.filter(i => i.kind !== "clash" && i.kind !== "consult");
  // Leads nobody owns first, for everyone, with "Take it" (S10); the rest by lane.
  const unowned = people.filter(i => i.unowned && i.severity !== "stale");
  const byLane: Record<Lane, MyDayItem[]> = { now: [], today: [], chase: [] };
  for (const i of people) if (!unowned.includes(i)) byLane[laneOf(i)].push(i);
  const count = (q?: { people_waiting?: number; people: number }) => q ? (q.people_waiting ?? q.people) : undefined;
  const moreOn = MORE.some(m => m.value === chip);

  return (
    <div ref={scroller} className="h-full overflow-y-auto bg-[var(--haip-bg,var(--background))]">
      <div className="grid gap-3 px-4 pb-8">
        {/* ONE row on top (owner, 28 Nov 2026): whose work (owners and managers) and one filter button whose badge shows a
            kind is picked. The kinds of work are chosen in the sheet; no chip row. The row hides on scroll down. */}
        <div className="haip-phone-row -mx-4 grid gap-1 bg-[var(--haip-bg,var(--background))] px-4 pb-1 pt-3">
          <div className="flex items-center gap-2">
            {isOwnerView ? (
              <Tabs label="Whose work" value={scope} onChange={v => setScope(v as "team" | "mine")} className="min-w-0 flex-1 [&>button]:flex-1 [&>button]:justify-center"
                items={[{ value: "mine", label: "Mine", count: mine ? count(data) : count(other.data) },
                  { value: "team", label: "Team", count: mine ? count(other.data) : count(data) }]} />
            ) : <span className="min-w-0 flex-1" />}
            <button type="button" onClick={() => setFilters(true)} aria-label={chip !== "all" ? "Filters, 1 on" : "Filters"}
              className="relative flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-[var(--haip-border)] bg-[var(--haip-card)] text-[var(--haip-fg-2)] active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50">
              <SlidersHorizontal size={18} aria-hidden />
              {chip !== "all" && <span aria-hidden className="absolute -right-1 -top-1 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-primary px-1 text-[11px] font-bold tabular-nums text-primary-foreground">1</span>}
            </button>
          </div>
          <button type="button" onClick={() => setFilters(true)}
            className="flex min-h-8 cursor-pointer items-center gap-1 self-start rounded-lg text-left text-[13px] font-semibold text-[var(--haip-fg-2)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50">
            <span>{KINDS.find(k => k.value === chip)?.label ?? "Everyone"}</span>
            {data && <span className="tabular-nums text-[var(--haip-fg-subtle)]">· {filtered.length}</span>}
            <ChevronDown size={14} aria-hidden className="text-[var(--haip-fg-subtle)]" />
          </button>
        </div>
        <ConsultsPanel />
        <NumberChecksPanel mineOnly={!isOwnerView || mine} />
        {(flag || moreOn) && (
          <p className="flex flex-wrap items-center gap-2 text-[13px] text-[var(--haip-fg-2)]">
            Showing only: <RowTag tone="brand">{flag ? FLAG_LABEL[flag] : MORE.find(m => m.value === chip)?.label}</RowTag>
            <button type="button" onClick={() => { setFlag(null); setChip("all"); }} className="min-h-11 px-1 font-semibold text-primary">Show everyone</button>
          </p>
        )}

        {isError ? (
          <div className="haip-card"><EmptyState title="Couldn't load your list" hint="Check your connection and try again."
            action={<button type="button" onClick={() => refetch()} className="haip-btn-secondary min-h-11">Try again</button>} /></div>
        ) : !data ? (
          <div className="grid gap-1.5" aria-busy="true">{[0, 1, 2, 3, 4].map(i => <Skeleton key={i} className="h-[64px] rounded-xl" />)}</div>
        ) : filtered.length === 0 ? (
          <div className="haip-card"><EmptyState title={chip === "all" && !flag ? "All caught up" : "Nothing here right now"}
            hint={chip === "all" && !flag ? "Every lead has been contacted, every missed call returned and no follow-up is due." : "Clear this filter to see everyone else."} /></div>
        ) : (
          <>
            <CalendarClashes items={clashes} />
            {unowned.length > 0 && (
              <RowSection title="Nobody owns these yet" count={unowned.length}>
                <RowList label="Nobody owns these yet">{unowned.map((i, n) => <Row key={`u-${i.guest_id ?? i.inquiry_id ?? n}-${n}`} item={i} canReveal={canReveal} />)}</RowList>
              </RowSection>
            )}
            {LANES.map(l => {
              const rows = byLane[l.id];
              if (!rows.length) return null;
              const shown = l.id === "chase" && !allChase ? rows.slice(0, CHASE_SHOWN) : rows;
              return (
                <RowSection key={l.id} title={l.title} count={rows.length}>
                  <RowList label={l.title}>{shown.map((i, n) => <Row key={`${i.kind}-${i.guest_id ?? i.inquiry_id ?? n}-${n}`} item={i} canReveal={canReveal} />)}</RowList>
                  {l.id === "chase" && rows.length > CHASE_SHOWN ? (
                    <button type="button" aria-expanded={allChase} onClick={() => setAllChase(v => !v)}
                      className="min-h-11 justify-self-start text-[13px] font-semibold text-primary">
                      {allChase ? "Show fewer" : `Show ${rows.length - CHASE_SHOWN} more`}
                    </button>
                  ) : null}
                </RowSection>
              );
            })}
          </>
        )}
      </div>

      <BottomSheet open={filters} onOpenChange={setFilters} title="Show" description="Pick one kind of work to see only that."
        footer={<button type="button" onClick={() => setFilters(false)} className="haip-btn-primary min-h-11 w-full cursor-pointer">
          {data ? `Show ${filtered.length} ${filtered.length === 1 ? "person" : "people"}` : "Show"}</button>}>
        <div role="radiogroup" aria-label="What kind" className="grid gap-1.5">
          {KINDS.map(k => {
            const on = chip === k.value;
            // "Everyone" counts the rows listed (the tabs count only people waiting now), so it matches the line and the button
            const n = k.value === "all" ? data?.items.length : k.value === "followup" ? (data?.followup_people?.all ?? data?.counts.followup) : data?.counts[k.value as Kind];
            return (
              <button key={k.value} type="button" role="radio" aria-checked={on} onClick={() => setChip(k.value)}
                className={cn("flex min-h-11 w-full cursor-pointer items-center justify-between gap-2 rounded-xl border px-3 text-left text-[14.5px] font-semibold text-[var(--haip-fg)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50",
                  on ? "border-primary bg-[var(--haip-primary-tint)]" : "border-[var(--haip-border)] bg-[var(--haip-card)]")}>
                <span className="min-w-0 truncate">{k.label}</span>
                <span className="flex shrink-0 items-center gap-2 tabular-nums text-[13px] text-[var(--haip-fg-subtle)]">{n ?? ""}{on && <Check size={16} className="text-primary" aria-hidden />}</span>
              </button>
            );
          })}
        </div>
      </BottomSheet>
    </div>
  );
}
