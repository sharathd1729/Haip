"use client";
// My day -- the "act now" list. Everyone who gave us a number, called, or is waiting on a person, best chance first, in three
// lanes (Call now / Reply or follow up today / Chase when free, option B, owner pick 20 Oct 2026) so no enquiry sits unseen.
// The lane and the 0-100 score come from the server (lead_priority) with the reasons behind them. Backed by GET /work-queue (work_queue_service), the same source the dashboard cards read, so the numbers always agree.
//
// A person appears once, under the most specific reason. How late something is comes from the server (`severity`), the same
// rule the WhatsApp/reminder alerts use, so this screen and an alert never disagree about what is urgent.
// Keyboard triage: J / K move down / up the list, Enter does the row's action. Built on the shared kit (components/ui/kit).
import { LastTouchLine } from "@/components/myday/LastTouchLine";
import type { LastTouch } from "@/lib/lastTouch";
import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useSession } from "next-auth/react";
import { useCan } from "@/lib/access";
import api from "@/lib/api";
import { cn } from "@/lib/utils";
import { useToast } from "@/components/ui/toast";
import { Skeleton } from "@/components/ui/skeleton";
import { ChannelBadges, toGuestChannel } from "@/components/inbox/ChannelBadges";
import { SendQuoteButton } from "@/components/quotes/SendQuoteButton";
import { Card, EmptyState, FilterBar, FilterChip, PageHeader, StatusPill, Tabs, type Tone } from "@/components/ui/kit";
import { CalendarClashes } from "@/components/dashboard/today/CalendarClashes";
import { ConsultsPanel } from "@/components/consults/ConsultsPanel";
import { NumberChecksPanel } from "@/components/leads/NumberCheck";
import { Flame, MessageCircle, Clock } from "@/lib/icons";
import { useIsPhone } from "@/lib/useIsPhone";
import { PhoneMyDay } from "@/components/myday/PhoneMyDay";
import { dialPayload as dialFor } from "@/components/myday/useDial";
import { TakeIt } from "@/components/myday/TakeIt";
import { myDayHeadline } from "@/lib/myDayHeadline";

type Kind = "consult" | "callback" | "came_back" | "campaign_reply" | "new_lead" | "reply" | "handover" | "no_reply" | "followup" | "clash";
type Flag = "not_called" | "open_lead" | "at_risk";
type Severity = "fresh" | "late" | "urgent" | "critical" | "stale";
type Lane = "now" | "today" | "chase";

const REPEATS_LABEL = new Set(["Called us", "Their message is waiting", "Came back", "Replied to a campaign", "The bot handed over", "No trip details"]);

interface Item {
  kind: Kind; title: string; detail: string; action: string; href: string;
  inquiry_id: string | null; guest_id: string | null; guest_phone: string | null;
  owner_id: string | null; owner_name: string | null;
  channels: string[]; since: string | null; overdue: boolean;
  severity: Severity; attempts: number; facts: string[]; has_draft: boolean;
  /** Owner-dashboard marks from the same queue: never called, follow-up on an open lead, promising lead at risk. */
  flags?: Flag[];
  /** Who to work on first: 0-100, the My day lane, and why (lead_priority). */
  priority?: number; lane?: Lane; reasons?: string[];
  /** Open tasks about this person, shown on their row instead of a second row (work_queue_signals.merge_tasks_into_people). */
  tasks?: { title: string; due: string | null; overdue: boolean }[];
  /** A person's lead nobody owns: listed first, with "Take it" (S10). */
  unowned?: boolean;
  /** Latest contact or unanswered call in 30 days (work_queue_service._attach_last_touch). */
  last_touch?: LastTouch | null;
}
interface Queue {
  counts: Record<Kind, number>;
  oldest: Record<Kind, string | null>;
  severity: Record<Severity, number>;
  total: number;
  people: number;
  people_waiting?: number;
  /** Follow-ups as people (D-31): `all` = this page's Follow-ups list, `open_lead_due` = Home's card. */
  followup_people?: { all: number; open_lead_due: number };
  unowned: number;
  items: Item[];
  scope: "mine" | "team";

}

// Order here is the order of the filter chips.
const KINDS: { id: Kind; label: string }[] = [
  { id: "new_lead", label: "New leads" },
  { id: "callback", label: "Missed calls" },
  { id: "came_back", label: "Came back" },
  { id: "campaign_reply", label: "Replied to campaign" },
  { id: "reply",    label: "Waiting for a reply" },
  { id: "handover", label: "Bot handed over" },
  { id: "no_reply", label: "Not replying" },
  { id: "followup", label: "Follow-ups" },
  { id: "clash",    label: "Calendar clashes" },
];
const KIND_LABEL: Record<Kind, string> = {
  consult: "The AI is asking you",
  new_lead: "New lead", callback: "Missed call", reply: "Waiting for a reply", no_reply: "Not replying to us", followup: "Follow-up",
  came_back: "Came back", campaign_reply: "Replied to campaign", handover: "Bot handed over: call / quote needed",
  clash: "Calendar clash",
};
// The owner dashboard's cards deep-link with ?flag= so the list shows exactly the people the card counted.
const FLAG_LABEL: Record<Flag, string> = { not_called: "Not called yet", open_lead: "On active leads", at_risk: "Promising leads at risk" };

const SEVERITY: Record<Severity, { label: string; tone: Tone; stripe: string }> = {
  fresh:    { label: "New",          tone: "info",    stripe: "shadow-[inset_3px_0_0_var(--haip-status-info-fg)]" },
  late:     { label: "Waiting",      tone: "warning", stripe: "shadow-[inset_3px_0_0_var(--haip-status-warning-fg)]" },
  urgent:   { label: "Overdue",      tone: "danger",  stripe: "shadow-[inset_3px_0_0_var(--haip-status-danger-fg)]" },
  critical: { label: "Very overdue", tone: "danger",  stripe: "shadow-[inset_3px_0_0_var(--haip-status-danger-fg)]" },
  stale:    { label: "Gone cold",    tone: "neutral", stripe: "" },
};

const LANES: { id: Lane; title: string; hint: string; icon: React.ReactNode }[] = [
  { id: "now",   title: "Call now",                 hint: "they asked, called, or just arrived", icon: <Flame size={14} /> },
  { id: "today", title: "Reply or follow up today", hint: "still a good chance",                 icon: <MessageCircle size={14} /> },
  { id: "chase", title: "Chase when free",          hint: "gone quiet, no details or dates gone",icon: <Clock size={14} /> },
];
// The score badge takes its lane's colour, so the order reads at a glance.
const SCORE_CLS: Record<Lane, string> = {
  now:   "bg-[var(--haip-status-danger-bg)] text-[var(--haip-status-danger-fg)]",
  today: "bg-[var(--haip-status-warning-bg)] text-[var(--haip-status-warning-fg)]",
  chase: "bg-[var(--haip-status-neutral-bg)] text-[var(--haip-status-neutral-fg)]",
};
// Chase is the long tail: the best few are shown, the rest behind a button.
const CHASE_SHOWN = 5;

function laneOf(item: Item): Lane {
  return item.lane ?? (item.severity === "stale" ? "chase" : "today");
}

function ago(iso: string | null): string {
  if (!iso) return "";
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (m < 0) return `in ${Math.abs(m) < 60 ? `${Math.abs(m)}m` : `${Math.round(Math.abs(m) / 60)}h`}`;
  if (m < 1) return "just now";
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return m % 60 && h < 6 ? `${h}h ${m % 60}m` : `${h}h`;
  return `${Math.floor(h / 24)}d`;
}

function Row({ item, active, index }: { item: Item; active: boolean; index: number }) {
  const { toast } = useToast();
  const channels = item.channels.map(toGuestChannel).filter(Boolean) as ReturnType<typeof toGuestChannel>[];
  const sev = SEVERITY[item.severity];
  const late = item.severity !== "fresh" && item.severity !== "stale";
  // Reason chips that only repeat the row's label ("The bot handed over") or say nothing useful are left out.
  const reasons = (item.reasons ?? []).filter(r => !REPEATS_LABEL.has(r));

  // "Call" and "Call back" place the call -- the IVR rings your phone, then connects the guest (POST /calls/click-to-call) --
  // instead of opening a page and leaving you to dial by hand. A lead is named by its enquiry (the server holds the number);
  // a lead with no enquiry yet, or a missed call, carries its own number.
  const dialPayload = dialFor(item);
  const dial = useMutation({
    mutationFn: () => api.post("/calls/click-to-call", dialPayload!),
    onSuccess: () => toast({
      variant: "success", title: "Calling…",
      description: `Your phone will ring first, then we'll connect you to ${item.title}.`,
    }),
    onError: (err: any) => {
      const raw = err?.response?.data?.detail;
      const description = typeof raw === "string"
        ? raw
        : Array.isArray(raw) ? raw.map((e: any) => e?.msg ?? JSON.stringify(e)).join("; ") : "Could not start the call.";
      toast({ variant: "error", title: "Call failed", description });
    },
  });

  const rowCls = cn(
    "flex min-h-16 flex-1 min-w-0 items-center gap-3 px-4 py-3 outline-none transition-colors hover:bg-[var(--haip-surface)]",
    "focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary",
  );
  const actionCls = "inline-flex min-h-11 items-center justify-center whitespace-nowrap rounded-lg bg-primary px-4 text-[13px] font-bold text-primary-foreground disabled:opacity-60 outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2";

  const body = (
    <>
      <span className={cn("hidden h-8 min-w-10 shrink-0 items-center justify-center rounded-lg text-[13px] font-bold tabular-nums sm:inline-flex", SCORE_CLS[laneOf(item)])}
        title="Priority score: how likely this one is to book, from what they told us and how fresh it is">
        {item.priority ?? "–"}
      </span>
      <div className="min-w-0 flex-1">
        <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
          <span className="truncate text-sm font-bold text-[var(--haip-fg)]">{item.title}</span>
          {channels.length > 0 && <ChannelBadges channels={channels as never} size={13} />}
          <StatusPill tone={sev.tone}>{sev.label}</StatusPill>
          {/* Phones: the wait sits in this line, so the right-hand column (and its width) is not needed. */}
          <span className={cn("text-[11.5px] font-bold tabular-nums sm:hidden", late ? "text-[var(--haip-status-danger-fg)]" : "text-[var(--haip-fg-subtle)]")}>
            {ago(item.since)}
          </span>
          {item.kind !== "new_lead" && <span className="text-[11px] font-semibold uppercase tracking-wide text-[var(--haip-fg-subtle)]">{KIND_LABEL[item.kind]}</span>}
        </span>
        <p className="mt-0.5 truncate text-xs text-[var(--haip-fg-subtle)]" title={item.detail}>{item.detail}</p>
        {item.guest_id && item.kind !== "clash" && <LastTouchLine touch={item.last_touch} newLead={item.kind === "new_lead"} className="mt-0.5" />}
        {/* One task line; the rest are counted (owner, 4 Dec 2026: rows had too much text). */}
        {item.tasks?.slice(0, 1).map(t => (
          <p key={t.title} className="mt-0.5 truncate text-xs text-[var(--haip-fg-2)]" title={t.title}>
            <span className="font-semibold">Task:</span> {t.title}
            {t.due && (
              <span className={cn("ml-1 tabular-nums", t.overdue ? "font-semibold text-[var(--haip-status-danger-fg)]" : "text-[var(--haip-fg-subtle)]")}>
                · {t.overdue ? `overdue ${ago(t.due)}` : `due ${ago(t.due)}`}
              </span>
            )}
          </p>
        ))}
        {(item.tasks?.length ?? 0) > 1 && <p className="text-[11.5px] text-[var(--haip-fg-subtle)]">+{item.tasks!.length - 1} more task{item.tasks!.length > 2 ? "s" : ""}</p>}
        {(item.facts.length > 0 || reasons.length > 0 || item.has_draft || item.guest_phone || item.owner_name) && (
          <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11.5px] text-[var(--haip-fg-subtle)]">
            {item.facts.map(f => <span key={f} className="rounded bg-[var(--haip-surface)] px-1.5 py-0.5 font-medium text-[var(--haip-fg-2)]">{f}</span>)}
            {reasons.map(r => <span key={r} className="rounded-full border border-[var(--haip-border)] px-2 py-0.5 text-[11px] font-semibold text-[var(--haip-fg-2)]">{r}</span>)}
            {item.guest_phone && <span className="tabular-nums">{item.guest_phone}</span>}
            {item.has_draft && <span className="font-semibold text-[var(--haip-status-info-fg)]">AI reply ready to review</span>}
            {item.owner_name && <span>· {item.owner_name}</span>}{/* unowned rows sit under "Nobody owns these yet" */}
          </p>
        )}
      </div>
      <div className="hidden min-w-12 flex-col items-end text-right sm:flex">
        <span className={cn("text-sm font-bold tabular-nums", late ? "text-[var(--haip-status-danger-fg)]" : "text-[var(--haip-fg-subtle)]")}
          title={item.since ? `Waiting since ${new Date(item.since).toLocaleString("en-IN")}` : undefined}>
          {ago(item.since)}
        </span>
        <span className="text-[11.5px] text-[var(--haip-fg-subtle)]">{item.kind !== "followup" ? "waiting" : item.overdue ? "overdue" : "due"}</span>
      </div>
    </>
  );

  const wrap = cn("flex items-center border-t border-[var(--haip-border)] first:border-t-0", sev.stripe, active && "bg-primary/5");

  // "Quote": the rate calculator for this person, beside the row (a button can't sit inside a link). Same work-queue item;
  // the sheet resolves the lead (open lead, a new one after Sold/Lost, or "Add as new lead" for a number with none).
  const quote = (
    <>
      {item.unowned && item.inquiry_id && <TakeIt inquiryId={item.inquiry_id} name={item.title} />}
      <SendQuoteButton iconOnlyBelowSm label="Quote" className="mr-1"
        args={{ inquiryId: item.inquiry_id, guestId: item.guest_id, phone: item.inquiry_id || item.guest_id ? null : item.guest_phone,
          from: "my_day", name: item.title }} />
    </>
  );
  // Everything else opens where it says: the whole row is one link.
  if (!dialPayload) {
    return (
      <div className={cn(wrap, "pr-3")} data-row={index}>
        <Link href={item.href} data-primary className={rowCls}>
          {body}
          <span className={actionCls} aria-hidden>{item.action}</span>
        </Link>
        {quote}
      </div>
    );
  }
  // A call row: the details are a link, the action is a real button beside it (a button can't sit inside a link).
  return (
    <div className={cn(wrap, "gap-3 pr-4")} data-row={index}>
      <Link href={item.href} className={rowCls}>{body}</Link>
      {quote}
      <button type="button" data-primary onClick={() => dial.mutate()} disabled={dial.isPending} className={actionCls}>
        {dial.isPending ? "Calling…" : item.action}
      </button>
    </div>
  );
}

function isTyping(el: EventTarget | null): boolean {
  const n = el as HTMLElement | null;
  return !!n && (n.tagName === "INPUT" || n.tagName === "TEXTAREA" || n.tagName === "SELECT" || n.isContentEditable);
}

function Section({ title, hint, count, icon, children }: {
  title: string; hint?: string; count: number; icon?: React.ReactNode; children: React.ReactNode;
}) {
  return (
    <section className="space-y-2">
      <h2 className="flex flex-wrap items-center gap-2 text-[13px] font-bold uppercase tracking-wide text-[var(--haip-fg-2)]">
        {icon && <span aria-hidden className="text-[var(--haip-fg-subtle)]">{icon}</span>}
        {title}
        <span className="rounded-full bg-[var(--haip-surface)] px-2 py-0.5 text-[11px] font-semibold tabular-nums text-[var(--haip-fg-subtle)]">{count}</span>
        {hint && <span className="text-[11.5px] font-normal normal-case tracking-normal text-[var(--haip-fg-subtle)]">{hint}</span>}
      </h2>
      <Card className="overflow-hidden">{children}</Card>
    </section>
  );
}

/** Phones get their own My day (components/myday/PhoneMyDay.tsx, same GET /work-queue); tablets and desktops keep this page. */
export default function MyDayPage() {
  return useIsPhone() ? <PhoneMyDay /> : <DesktopMyDay />;
}

function DesktopMyDay() {
  const { data: session } = useSession();
  const isOwnerView = useCan()("leads.scope.all");   // backend work_queue_service: everyone's queue
  const [mineOnly, setMineOnly] = useState(false);
  const [showAllChase, setShowAllChase] = useState(false);
  // The dashboard cards deep-link here with ?kind=, so a card opens exactly the rows it counted.
  const params0 = useSearchParams();
  const initial = params0.get("kind") as Kind | null;
  const [kind, setKind] = useState<Kind | "all">(
    initial && KINDS.some(k => k.id === initial) ? initial : "all",
  );
  const flag0 = params0.get("flag") as Flag | null;
  const [flag, setFlag] = useState<Flag | null>(flag0 && flag0 in FLAG_LABEL ? flag0 : null);
  const [cursor, setCursor] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);

  const params = new URLSearchParams();
  if (isOwnerView && mineOnly) params.set("mine_only", "true");
  const qs = params.toString();

  const { data, isError, refetch } = useQuery<Queue>({
    queryKey: ["work-queue", qs],
    queryFn: () => api.get(`/work-queue${qs ? `?${qs}` : ""}`).then(r => r.data),
    staleTime: 15_000,
    refetchInterval: 30_000,
    refetchOnWindowFocus: true,
  });

  // "Follow-ups" also shows people whose task rides on their row.
  const filtered = (data?.items ?? []).filter(i =>
    (kind === "all" || i.kind === kind || (kind === "followup" && (i.tasks?.length ?? 0) > 0)) && (!flag || (i.flags ?? []).includes(flag)));
  // Calendar clashes are about the calendar, not a person: their own section, outside the people lists and the J/K cursor.
  const clashes = filtered.filter(i => i.kind === "clash");
  const people = filtered.filter(i => i.kind !== "clash" && i.kind !== "consult");   // consults: ConsultsPanel above
  // Leads nobody owns come first, for everyone, with "Take it" (S10); the rest by lane, in the server's order.
  const unowned = people.filter(i => i.unowned && i.severity !== "stale");
  const byLane: Record<Lane, Item[]> = { now: [], today: [], chase: [] };
  for (const i of people) if (!unowned.includes(i)) byLane[laneOf(i)].push(i);
  const visible: Record<Lane, Item[]> = {
    now: byLane.now, today: byLane.today, chase: showAllChase ? byLane.chase : byLane.chase.slice(0, CHASE_SHOWN),
  };
  // One flat order for the keyboard cursor: exactly what is on screen, top to bottom.
  const shown = useMemo(() => [...unowned, ...visible.now, ...visible.today, ...visible.chase],
    [unowned, visible.now, visible.today, visible.chase]);
  const at = Math.min(cursor, Math.max(0, shown.length - 1));
  const offset: Record<Lane, number> = {
    now: unowned.length, today: unowned.length + visible.now.length,
    chase: unowned.length + visible.now.length + visible.today.length,
  };
  const firstName = (session?.user?.name || "").split(" ")[0];

  // The tab title carries the number, so a pinned tab works as an alert.
  useEffect(() => {
    if (!data) return;
    const n = data.counts.new_lead + data.counts.callback;
    document.title = n > 0 ? `(${n}) My day · HAIP` : "My day · HAIP";
    return () => { document.title = "HAIP"; };
  }, [data]);

  // J / K / Enter. Ignored while typing, with modifier keys, or when nothing is listed.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.metaKey || e.ctrlKey || e.altKey || isTyping(e.target) || shown.length === 0) return;
      const k = e.key.toLowerCase();
      if (k === "j" || k === "k") {
        e.preventDefault();
        setCursor(c => {
          const next = Math.min(shown.length - 1, Math.max(0, Math.min(c, shown.length - 1) + (k === "j" ? 1 : -1)));
          listRef.current?.querySelector(`[data-row="${next}"]`)?.scrollIntoView({ block: "nearest" });
          return next;
        });
      } else if (e.key === "Enter" && !(e.target as HTMLElement).closest("a,button")) {
        (listRef.current?.querySelector(`[data-row="${at}"] [data-primary]`) as HTMLElement | null)?.click();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [shown.length, at]);

  // People, not rows; "need action now" is the nav badge's number (one source: work_queue_service.people_waiting).
  const subtitle = myDayHeadline(data);

  const rows = (list: Item[], start: number) => list.map((item, i) => (
    <Row key={`${item.kind}-${item.guest_id ?? item.inquiry_id ?? i}-${i}`} item={item} active={start + i === at} index={start + i} />
  ));

  return (
    <div className="h-full overflow-y-auto bg-[var(--haip-bg,var(--background))]">
      <div className="mx-auto max-w-[1000px] space-y-4 px-4 py-5 sm:px-6">
        <PageHeader
          title={`My day${firstName ? `, ${firstName}` : ""}`}
          subtitle={subtitle}
          actions={isOwnerView && (
            <Tabs label="Scope" value={mineOnly ? "mine" : "team"} onChange={v => setMineOnly(v === "mine")}
              items={[{ value: "team", label: "Whole team" }, { value: "mine", label: "Mine" }]} />
          )}
        />
        <ConsultsPanel />
        <NumberChecksPanel mineOnly={!isOwnerView || mineOnly} />

        {/* Counts double as filters, so the summary and the list can't disagree. */}
        <FilterBar className="flex-nowrap overflow-x-auto pb-1 sm:flex-wrap">
          <FilterChip active={kind === "all"} onClick={() => { setKind("all"); setCursor(0); }} count={data?.people}>Everyone</FilterChip>
          {KINDS.map(k => (
            <FilterChip key={k.id} active={kind === k.id}
              count={k.id === "followup" ? (data?.followup_people?.all ?? data?.counts.followup) : data?.counts[k.id]}
              onClick={() => { setKind(kind === k.id ? "all" : k.id); setCursor(0); }}>
              {k.label}
            </FilterChip>
          ))}
        </FilterBar>
        {flag && (
          <p className="flex flex-wrap items-center gap-2 text-[13px] text-[var(--haip-fg-2)]">
            Showing only: <StatusPill tone="brand">{FLAG_LABEL[flag]}</StatusPill>
            <button type="button" onClick={() => setFlag(null)} className="min-h-11 rounded-lg px-2 font-semibold text-primary hover:underline lg:min-h-0">Show everyone</button>
          </p>
        )}

        <div ref={listRef} className="space-y-5">
          {isError ? (
            <Card><EmptyState title="Couldn't load your list" hint="Check your connection and try again."
              action={<button type="button" onClick={() => refetch()} className="h-11 rounded-lg border border-[var(--haip-border)] px-4 text-[13px] font-semibold hover:bg-[var(--haip-surface)]">Try again</button>} /></Card>
          ) : !data ? (
            // No data yet. On the server a query is never "loading", so keying off `data` keeps the server
            // and browser renders identical (no hydration mismatch).
            <Card><div className="space-y-2 p-4">{[0, 1, 2, 3].map(i => <Skeleton key={i} className="h-14" />)}</div></Card>
          ) : filtered.length === 0 ? (
            <Card><EmptyState
              title={kind === "all" ? "All caught up" : "Nothing here right now"}
              hint={kind === "all"
                ? "Every lead has been contacted, every missed call returned and no follow-up is due."
                : "Clear this filter to see everyone else."} /></Card>
          ) : (
            <>
              <CalendarClashes items={clashes} />
              {unowned.length > 0 && (
                <Section icon={<Flame size={14} />} title="Nobody owns these yet" count={unowned.length} hint="take one and it's yours">
                  {rows(unowned, 0)}
                </Section>
              )}
              {LANES.map(l => byLane[l.id].length > 0 && (
                <Section key={l.id} icon={l.icon} title={l.title} count={byLane[l.id].length} hint={l.hint}>
                  {rows(visible[l.id], offset[l.id])}
                  {l.id === "chase" && byLane.chase.length > CHASE_SHOWN && (
                    <button type="button" onClick={() => setShowAllChase(v => !v)} aria-expanded={showAllChase}
                      className="flex min-h-11 w-full items-center justify-center border-t border-[var(--haip-border)] text-[13px] font-semibold text-primary hover:bg-[var(--haip-surface)]">
                      {showAllChase ? "Show fewer" : `Show ${byLane.chase.length - CHASE_SHOWN} more`}
                    </button>
                  )}
                </Section>
              ))}
            </>
          )}
        </div>


        {shown.length > 0 && (
          <p className="hidden text-xs text-[var(--haip-fg-subtle)] md:block">
            <kbd className="rounded border border-[var(--haip-border)] px-1.5 font-sans">J</kbd> next ·{" "}
            <kbd className="rounded border border-[var(--haip-border)] px-1.5 font-sans">K</kbd> previous ·{" "}
            <kbd className="rounded border border-[var(--haip-border)] px-1.5 font-sans">Enter</kbd> do the action
          </p>
        )}
      </div>
    </div>
  );
}
