"use client";
// The lead timeline: ONE history from "Lead received" to now, oldest at the top, newest just above the composer, a day
// separator between days. Messages read like WhatsApp; calls, quotes, bookings, stage changes, tasks and merges sit inline
// at the moment they happened (GET /leads/{id}/feed). Journey steps, workflow actions and uploaded evidence come in as
// `events` (LeadTimeline builds them), and `steps` is the journey at a glance ("Steps so far") above the filters.
import { Fragment, useMemo, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { EmptyState } from "@/components/ui/page";
import { BookingCard, CallCard, MessageBubble, MilestoneLine, QuoteCard, SysLine } from "./ThreadItems";
import { dayLabel, istDate, istTime, sameDay } from "./format";
import type { FeedItem, FeedKind, JourneyStep, TimelineEvent } from "./types";

type Filter = "all" | "message" | "call" | "deal" | "update";
type Row = { at: string; item?: FeedItem; event?: TimelineEvent };
const FILTERS: { key: Filter; label: string; kinds: FeedKind[] | null; events: boolean }[] = [
  { key: "all", label: "All", kinds: null, events: true },
  { key: "message", label: "Messages", kinds: ["message"], events: false },
  { key: "call", label: "Calls", kinds: ["call"], events: false },
  { key: "deal", label: "Quotes & bookings", kinds: ["quote", "booking"], events: false },
  { key: "update", label: "Team & HAIP steps", kinds: ["stage", "task", "merge"], events: true },
];
const keep = (f: (typeof FILTERS)[number], r: Row) => (r.event ? f.events : !f.kinds || f.kinds.includes(r.item!.kind));

/** "Steps so far": every journey step on one line. Done ones say when; one that needs attention and the next one to
 *  happen say why; later ones are just their name (the detail is in the tooltip), so the strip stays short. */
function Steps({ steps, now }: { steps: JourneyStep[]; now?: Date }) {
  const next = steps.find(s => !s.done && !s.warn)?.key;
  return (
    <div className="grid gap-1.5">
      <span className="text-[12px] font-semibold text-[var(--haip-fg-subtle)]">Steps so far</span>
      <ol aria-label="Steps so far" className="flex flex-wrap gap-1.5">
        {steps.map(s => (
          <li key={s.key} title={s.detail ?? undefined}
            className={cn("inline-flex min-h-8 max-w-full items-center gap-1.5 rounded-full border py-1 pl-1.5 pr-2.5 text-[12.5px] font-semibold",
              s.warn ? "border-[color-mix(in_srgb,var(--haip-accent)_35%,transparent)] bg-[var(--haip-accent-light)] text-[var(--haip-accent-ink)]"
                : s.done ? "border-[var(--haip-border)] bg-[var(--haip-card)] text-[var(--haip-fg)]"
                  : "border-dashed border-[var(--haip-border-strong)] text-[var(--haip-fg-muted)]")}>
            {s.warn ? <span aria-label="Needs attention" className="grid size-[18px] shrink-0 place-items-center rounded-full bg-[var(--haip-accent)] text-[10px] font-bold text-[var(--haip-on-accent)]">!</span>
              : s.done ? <span aria-label="Done" className="grid size-[18px] shrink-0 place-items-center rounded-full bg-primary text-[10px] font-bold text-primary-foreground">✓</span>
                : <span aria-label="Not yet" className="size-[18px] shrink-0 rounded-full border-2 border-dashed border-[var(--haip-border-strong)]" />}
            <span className="truncate">{s.label}</span>
            <span className="truncate font-normal text-[var(--haip-fg-subtle)]">
              {s.done && s.at ? `${istDate(s.at, now)}, ${istTime(s.at)}` : !s.done && (s.warn || s.key === next) ? s.detail : null}
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}

export function LeadThread({ items, events = [], steps, header, inquiryId, canSend, canOpenBookings, capped, messagesRestricted, now }: {
  items: FeedItem[]; events?: TimelineEvent[]; steps?: JourneyStep[]; header?: ReactNode;
  inquiryId: string; canSend: boolean; canOpenBookings: boolean; capped: boolean; messagesRestricted: boolean; now?: Date;
}) {
  const [filter, setFilter] = useState<Filter>("all");
  // Feed items arrive oldest first; events slot in by time (a stable merge keeps same-time feed items first).
  const rows = useMemo<Row[]>(() => {
    const all: Row[] = [...items.map(item => ({ at: item.at, item })), ...events.map(event => ({ at: event.at, event }))];
    return all.map((r, i) => ({ r, i, t: Date.parse(r.at) || 0 })).sort((a, b) => a.t - b.t || a.i - b.i).map(x => x.r);
  }, [items, events]);
  const current = FILTERS.find(f => f.key === filter)!;
  const shown = rows.filter(r => keep(current, r));

  return (
    <div className="grid min-w-0 gap-3">
      {header}
      {steps && steps.length > 0 && <Steps steps={steps} now={now} />}
      <div role="group" aria-label="Show in the timeline" className={cn("flex min-w-0 gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:none]", steps && steps.length > 0 && "border-t border-[var(--haip-border)] pt-3")}>
        {FILTERS.map(f => {
          const n = rows.filter(r => keep(f, r)).length;
          return (
            <button key={f.key} type="button" aria-pressed={filter === f.key} onClick={() => setFilter(f.key)}
              className={cn("inline-flex min-h-11 shrink-0 items-center gap-1 rounded-full border px-3 text-[13px] font-semibold sm:min-h-9",
                filter === f.key ? "border-primary bg-primary text-primary-foreground" : "border-[var(--haip-border-strong)] bg-[var(--haip-card)] text-[var(--haip-fg-2)]")}>
              {f.label}<span className="opacity-70 tabular-nums">{n}</span>
            </button>
          );
        })}
      </div>

      {capped && <p className="text-center text-[12.5px] text-[var(--haip-fg-subtle)]">Showing the latest 50. Older activity is on the Calls page and in the Inbox.</p>}
      {messagesRestricted && <p className="text-center text-[12.5px] text-[var(--haip-fg-subtle)]">Messages are hidden for your role. Calls, quotes and updates still show.</p>}

      {shown.length === 0 ? (
        <EmptyState className="py-10" title={filter === "all" ? "Nothing here yet" : "Nothing of this kind yet"}
          hint={filter === "all" ? "Calls, messages, quotes and stage changes with this person will appear here as they happen." : undefined} />
      ) : (
        <ol className="grid gap-2 pb-2" aria-label="Timeline">
          {shown.map((r, i) => (
            <Fragment key={r.item?.id ?? r.event!.id}>
              {(i === 0 || !sameDay(shown[i - 1].at, r.at)) && (
                <li className="my-1.5 justify-self-center rounded-full border border-[var(--haip-border)] bg-[var(--haip-surface)] px-3 py-0.5 text-[12px] font-bold text-[var(--haip-fg-subtle)]">
                  {dayLabel(r.at, now)}
                </li>
              )}
              <li className="grid">
                {r.event ? <MilestoneLine event={r.event} />
                  : r.item!.kind === "message" ? <MessageBubble item={r.item!} canSend={canSend} inquiryId={inquiryId} />
                    : r.item!.kind === "call" ? <CallCard item={r.item!} />
                      : r.item!.kind === "quote" ? <QuoteCard item={r.item!} />
                        : r.item!.kind === "booking" ? <BookingCard item={r.item!} canOpen={canOpenBookings} />
                          : <SysLine item={r.item!} />}
              </li>
            </Fragment>
          ))}
        </ol>
      )}
    </div>
  );
}
