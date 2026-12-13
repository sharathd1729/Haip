"use client";
// Accounts › Bookings: each booking's own profit for the month (same rows as the P&L, from GET /accounts/pnl). Filter by
// unit or "no bills yet"; a row opens the booking's P&L in a drawer. Phones get one row per booking.
import { useMemo } from "react";
import { DataTable, FilterBar, FilterChip, StatusPill, type Column } from "@/components/ui/kit";
import { cn } from "@/lib/utils";
import { amt, channelName, dateRange, pct, type BookingRow, type Pnl } from "@/lib/accounts";

export type BookingFilter = { unit: string | null; noBills: boolean };

function Margin({ r }: { r: BookingRow }) {
  if (r.no_bills) return <StatusPill tone="warning">No bills yet</StatusPill>;
  return <span className={cn("font-semibold", (r.margin_pct ?? 0) < 0 && "text-[var(--haip-accent-ink)]")}>{pct(r.margin_pct)}</span>;
}

export function useBookingRows(data: Pnl, filter: BookingFilter) {
  const units = useMemo(() => [...new Set(data.bookings.map(b => b.unit).filter(Boolean))].sort(), [data.bookings]);
  const rows = data.bookings.filter(b => (!filter.unit || b.unit === filter.unit) && (!filter.noBills || b.no_bills));
  return { units, rows, noBills: data.bookings.filter(b => b.no_bills).length };
}

function Filters({ data, filter, onFilter }: { data: Pnl; filter: BookingFilter; onFilter: (f: BookingFilter) => void }) {
  const { units, noBills } = useBookingRows(data, filter);
  return (
    <FilterBar className="max-md:flex-nowrap max-md:overflow-x-auto">
      <FilterChip active={!filter.unit && !filter.noBills} onClick={() => onFilter({ unit: null, noBills: false })} count={data.bookings.length}>All</FilterChip>
      {units.length > 1 && units.map(u => (
        <FilterChip key={u} active={filter.unit === u} onClick={() => onFilter({ ...filter, unit: filter.unit === u ? null : u })}>{u}</FilterChip>
      ))}
      {noBills > 0 && <FilterChip active={filter.noBills} onClick={() => onFilter({ ...filter, noBills: !filter.noBills })} count={noBills}>No bills yet</FilterChip>}
    </FilterBar>
  );
}

export function BookingsTab({ data, filter, onFilter, onOpen }: {
  data: Pnl; filter: BookingFilter; onFilter: (f: BookingFilter) => void; onOpen: (id: string) => void;
}) {
  const { rows } = useBookingRows(data, filter);
  const split = data.settings.basis !== "check_in";
  const columns: Column<BookingRow>[] = [
    { key: "who", header: "Booking", cell: r => (
      <span className="block min-w-[150px]">
        <span className="block font-semibold text-[var(--haip-fg)]">{r.guest}</span>
        <span className="block text-[12.5px] text-[var(--haip-fg-subtle)]">{r.unit} · {channelName(r.channel)}</span>
      </span>
    ) },
    { key: "dates", header: "Dates", cell: r => (
      <span className="whitespace-nowrap">{dateRange(r.check_in, r.check_out)}
        {split && r.share != null && r.share < 1 && <span className="block text-[12px] text-[var(--haip-fg-subtle)]">{Math.round(r.share * 100)}% this month</span>}
      </span>
    ) },
    { key: "revenue", header: "Revenue", align: "right", cell: r => amt(r.revenue), hideBelow: "lg" },
    { key: "gst", header: "GST", align: "right", cell: r => amt(r.gst), hideBelow: "lg" },
    { key: "net", header: "Net", align: "right", cell: r => amt(r.net) },
    { key: "bills", header: "Bills + fees", align: "right", cell: r => (r.no_bills && !r.fees ? "—" : amt(r.bills + r.fees)) },
    { key: "profit", header: "Profit", align: "right", cell: r => (
      <span className={cn("font-semibold", r.profit < 0 && "text-[var(--haip-accent-ink)]")}>{amt(r.profit)}</span>
    ) },
    { key: "margin", header: "Margin", align: "right", cell: r => <Margin r={r} /> },
  ];
  if (data.settings.overhead_share) {
    columns.push({ key: "after", header: "After overheads", align: "right", hideBelow: "lg", cell: r => (
      <span className={cn("text-[var(--haip-fg-muted)]", (r.after_overheads ?? 0) < 0 && "text-[var(--haip-accent-ink)]")}>{amt(r.after_overheads)}</span>
    ) });
  }
  return (
    <div className="flex flex-col gap-3">
      <Filters data={data} filter={filter} onFilter={onFilter} />
      <DataTable columns={columns} rows={rows} rowKey={r => r.booking_id} onRowClick={r => onOpen(r.booking_id)} maxHeightClass="max-h-[68vh]"
        empty={{ title: "No bookings this month", hint: "Bookings that count in this month show here with their own profit." }} />
      <p className="text-[12.5px] text-[var(--haip-fg-subtle)]">
        Profit = net revenue less the bills on the booking&apos;s file and estimated fees.
        {data.settings.overhead_share && " After overheads also takes its share of the month's overheads, by revenue."}
      </p>
    </div>
  );
}

export function BookingsPhone({ data, filter, onFilter, onOpen }: {
  data: Pnl; filter: BookingFilter; onFilter: (f: BookingFilter) => void; onOpen: (id: string) => void;
}) {
  const { rows } = useBookingRows(data, filter);
  return (
    <div className="flex flex-col gap-3">
      <Filters data={data} filter={filter} onFilter={onFilter} />
      {rows.length === 0 ? (
        <p className="haip-card px-4 py-8 text-center text-[14px] text-[var(--haip-fg-subtle)]">No bookings this month.</p>
      ) : (
        <ul className="haip-card divide-y divide-[var(--haip-border)] overflow-hidden">
          {rows.map(r => (
            <li key={r.booking_id}>
              <button type="button" onClick={() => onOpen(r.booking_id)} className="flex min-h-14 w-full items-center gap-3 px-4 py-2.5 text-left">
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold text-[var(--haip-fg)]">{r.guest}</span>
                  <span className="block truncate text-[13px] text-[var(--haip-fg-subtle)]">{r.unit} · {dateRange(r.check_in, r.check_out)}</span>
                </span>
                <span className="shrink-0 text-right">
                  <span className={cn("num block font-semibold tabular-nums", r.profit < 0 && "text-[var(--haip-accent-ink)]")}>{amt(r.profit)}</span>
                  <span className="block text-[12.5px] text-[var(--haip-fg-subtle)]">{r.no_bills ? "No bills yet" : `${pct(r.margin_pct)} margin`}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
