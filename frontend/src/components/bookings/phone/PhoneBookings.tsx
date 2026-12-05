"use client";
// Bookings on a phone (mobile-first plan, approved mockup 24 Oct 2026): the list (Upcoming / Staying / Balance due / Overdue /
// Past / Cancelled with counts) and the Calendar | List switch are picked in the Filters sheet, the next 7 days of each vehicle, then one row per booking (guest and trip, dates and
// vehicle, the amount and a due / paid pill). A row opens its sheet: trip, vehicle, guests, Total / Paid / Still due, and
// Collect (the existing pay-link / record-payment sheet; never charges by itself), WhatsApp (the existing sheet) and Full page.
// Data: GET /bookings (the same list the desktop page reads; this page is only for roles with bookings.read).
import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useSession } from "next-auth/react";
import { keepPreviousData, useInfiniteQuery, useQuery } from "@tanstack/react-query";
import api from "@/lib/api";
import { formatINR } from "@/lib/utils";
import { Skeleton } from "@/components/ui/skeleton";
import { GuestAvatar } from "@/components/crm/GuestAvatar";
import { CompactRow, EmptyState, Fab, FilterSearch, RowList, RowTag } from "@/components/ui/kit";
import { ChevronDown, SlidersHorizontal } from "@/lib/icons";
import { usePhoneTopHide } from "@/hooks/usePhoneTopHide";
import { FiltersSheet } from "@/components/bookings/agenda/FiltersSheet";
import { CollectSheet } from "@/components/bookings/CollectSheet";
import { WhatsAppSheet } from "@/components/bookings/WhatsAppSheet";
import { BookingsViewSwitch } from "@/components/bookings/BookingsViewSwitch";
import {
  NO_FILTERS, SEGMENTS, linkedList, SEGMENT_EMPTY_HINT, SEGMENT_NOUN, canEditBookings, filterCount, filterParams, guestName, isOverdue, lakh, todayIST, useHydrated,
  type AgendaList, type AgendaRow, type Filters, type Segment,
} from "@/lib/bookingAgenda";
import { BookingRowSheet, dateSpan } from "./BookingRowSheet";
import { WeekStrip } from "./WeekStrip";
import { EntrySheet, type Entry } from "@/components/calendar/CalendarParts";
import { useSegment } from "@/lib/segments";

const PER_PAGE = 50;
const SHORT: Record<Segment, string> = {
  upcoming: "Upcoming", staying: "Staying", balance_due: "Balance due", overdue: "Overdue", past: "Past", cancelled: "Cancelled",
};

/** The due / paid pill on a row: overdue money (the one isOverdue rule) wins, then money still due, then paid. */
export function moneyTag(r: AgendaRow, today: string): { label: string; tone: "danger" | "warning" | "success" | "neutral" } | null {
  if (r.raw_status === "cancelled") return { label: "cancelled", tone: "neutral" };
  if (r.total <= 0) return null;
  if (isOverdue(r, today)) return { label: `${formatINR(r.total_outstanding)} overdue`, tone: "danger" };
  if (r.total_outstanding > 0) return { label: `${formatINR(r.total_outstanding)} due`, tone: "warning" };
  return { label: "paid", tone: "success" };
}

// Booking rows are tinted by the money still due (owner, 28 Nov 2026: colour carries meaning): overdue coral, due amber; a paid
// or cancelled booking stays plain. The pill beside it says the amount in words, so the colour is never the only signal.
const PAY_ROW: Record<string, string | undefined> = {
  danger: "bg-[var(--haip-heat-hot-bg)] shadow-[inset_3px_0_0_var(--haip-heat-hot-bd)]",
  warning: "bg-[var(--haip-heat-warm-bg)] shadow-[inset_3px_0_0_var(--haip-heat-warm-bd)]",
};

export function PhoneBookings() {
  const router = useRouter();
  const params = useSearchParams();
  const { data: session } = useSession();
  const canEdit = canEditBookings(session?.user?.role);
  const [segment, setSegment] = useState<Segment>(() => linkedList(params).segment);
  const [filters, setFilters] = useState<Filters>(() => linkedList(params).filters);
  const [search, setSearch] = useState("");
  const [debounced, setDebounced] = useState("");
  const [showFilters, setShowFilters] = useState(false);
  const [picked, setPicked] = useState<AgendaRow | null>(null);
  const [waFor, setWaFor] = useState<string | null>(null);
  const [collectFor, setCollectFor] = useState<string | null>(null);
  const hydrated = useHydrated();
  useEffect(() => { const t = setTimeout(() => setDebounced(search.trim()), 350); return () => clearTimeout(t); }, [search]);

  const { data: vehicles = [] } = useQuery<{ id: string; name: string }[]>({
    queryKey: ["bookable-properties"], queryFn: () => api.get("/bookings/properties").then(r => r.data), staleTime: 5 * 60_000,
  });
  const base = { search: debounced || undefined, ...filterParams(filters) };
  const sort = segment === "past" || segment === "cancelled" ? "check_in" : "check_in_asc";
  const list = useInfiniteQuery<AgendaList>({
    queryKey: ["bookings", "cards", segment, base],
    queryFn: ({ pageParam }) => api.get("/bookings", {
      params: { ...base, segment, sort, page: pageParam, per_page: PER_PAGE, counts: pageParam === 1 || undefined },
    }).then(r => r.data),
    initialPageParam: 1,
    getNextPageParam: last => (last.meta.current_page < last.meta.last_page ? last.meta.current_page + 1 : undefined),
    placeholderData: keepPreviousData, staleTime: 20_000,
  });
  const pending = !hydrated || list.isPending;
  const first = pending ? undefined : list.data?.pages[0];
  const rows = useMemo(() => (pending ? [] : list.data?.pages.flatMap(p => p.data) ?? []), [pending, list.data]);
  const today = first?.meta.today ?? todayIST();
  const nFilters = filterCount(filters);
  const nOn = nFilters + (segment !== "upcoming" ? 1 : 0);          // the page opens on Upcoming: any other list counts as one
  const scroller = useRef<HTMLDivElement>(null);
  usePhoneTopHide(scroller);
  const seg = useSegment();
  const [holdFor, setHoldFor] = useState<Entry | null>(null);   // a calendar hold tapped on the strip

  // A bar on the strip may be a booking that is not in the loaded list (another segment): open its full page instead.
  const openById = (id: string) => {
    const r = rows.find(x => x.id === id);
    if (r) setPicked(r); else router.push(`/dashboard/bookings/${id}`);
  };

  return (
    <div ref={scroller} className="h-full overflow-y-auto bg-[var(--haip-bg,var(--background))]">
      <div className="grid gap-3 px-4 pb-24">
        {/* ONE row on top (owner, 28 Nov 2026): the search bar is the header, with one filter button whose badge counts what is
            on. Which list (Upcoming, Staying...) and every filter are picked in the sheet; no chip row. The row hides while
            the list is scrolled down and returns on scroll up. */}
        <div className="haip-phone-row -mx-4 grid gap-1 bg-[var(--haip-bg,var(--background))] px-4 pb-1 pt-3">
          <div className="flex items-center gap-2">
            <FilterSearch value={search} onChange={setSearch} placeholder={`Guest, phone or ${seg.unit.one}`} label="Search bookings" className="min-w-0 max-w-none" />
            <button type="button" onClick={() => setShowFilters(true)} aria-label={nOn ? `Filters, ${nOn} on` : "Filters"}
              className="relative flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-[var(--haip-border)] bg-[var(--haip-card)] text-[var(--haip-fg-2)] active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50">
              <SlidersHorizontal size={18} aria-hidden />
              {nOn > 0 && <span aria-hidden className="absolute -right-1 -top-1 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-primary px-1 text-[11px] font-bold tabular-nums text-primary-foreground">{nOn}</span>}
            </button>
          </div>
          <button type="button" onClick={() => setShowFilters(true)}
            className="flex min-h-8 cursor-pointer items-center gap-1 self-start rounded-lg text-left text-[13px] font-semibold text-[var(--haip-fg-2)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50">
            <span>{SHORT[segment]}</span>
            {first && <span className="tabular-nums text-[var(--haip-fg-subtle)]">· {first.meta.total}</span>}
            <ChevronDown size={14} aria-hidden className="text-[var(--haip-fg-subtle)]" />
          </button>
        </div>
        {(segment === "upcoming" || segment === "staying") && <WeekStrip onOpen={openById} onOpenHold={(block, unitName) => setHoldFor({ kind: "block", block, propertyName: unitName })} />}

        {pending ? (
          <div className="grid gap-1.5" aria-busy="true">{[0, 1, 2, 3].map(i => <Skeleton key={i} className="h-[72px] rounded-xl" />)}</div>
        ) : list.isError ? (
          <div className="haip-card"><EmptyState title="Could not load bookings" hint="Check your connection and try again."
            action={<button type="button" onClick={() => list.refetch()} className="haip-btn-secondary min-h-11">Try again</button>} /></div>
        ) : rows.length === 0 ? (
          <div className="haip-card"><EmptyState
            title={debounced || nFilters ? "No bookings match" : segment === "staying" ? seg.nobodyIn : `No ${SEGMENT_NOUN[segment]}`}
            hint={debounced || nFilters ? "Clear the search or a filter to see more." : SEGMENT_EMPTY_HINT[segment]} /></div>
        ) : (
          <>
            <RowList label={`${SHORT[segment]} bookings`}>
              {rows.map(r => {
                const name = guestName(r);
                const tag = moneyTag(r, today);
                return (
                  <CompactRow key={r.id} onClick={() => setPicked(r)} label={`${name}, open booking details`} avatar={<GuestAvatar name={name} />}
                    title={r.trip && seg.card.includes("route") ? `${name} · ${r.trip}` : name}
                    subtitle={[dateSpan(r.checkin, r.checkout), r.property?.name].filter(Boolean).join(" · ")}
                    meta={r.total > 0 ? lakh(r.total) : undefined} metaTone="neutral"
                    className={tag ? PAY_ROW[tag.tone] : undefined}
                    extra={tag ? <RowTag tone={tag.tone}>{tag.label}</RowTag> : undefined} />
                );
              })}
            </RowList>
            {list.hasNextPage && (
              <button type="button" onClick={() => list.fetchNextPage()} disabled={list.isFetchingNextPage} className="haip-btn-secondary min-h-11">
                {list.isFetchingNextPage ? "Loading…" : `Show more (${rows.length} of ${first?.meta.total ?? rows.length})`}
              </button>
            )}
          </>
        )}
      </div>

      <Fab label="New booking" href="/dashboard/bookings/new" />
      <BookingRowSheet row={picked} today={today} canCollect={canEdit} onClose={() => setPicked(null)}
        onCollect={id => { setPicked(null); setCollectFor(id); }} onWhatsApp={id => { setPicked(null); setWaFor(id); }} />
      <FiltersSheet open={showFilters} onClose={() => setShowFilters(false)} value={filters} onApply={setFilters} vehicles={vehicles} unitLabel={seg.unit.One}
        views={SEGMENTS.map(s => ({ value: s.value, label: SHORT[s.value], count: first?.meta.segment_counts?.[s.value] }))}
        view={segment} onView={v => setSegment(v as Segment)} top={<BookingsViewSwitch current="list" />} />
      <EntrySheet entry={holdFor} onClose={() => setHoldFor(null)} channelLabel={src => src} />
      {waFor && <WhatsAppSheet bookingId={waFor} open onClose={() => setWaFor(null)} />}
      {collectFor && <CollectSheet bookingId={collectFor} open onClose={() => setCollectFor(null)} />}
    </div>
  );
}
