"use client";
// One booking's own P&L (GET /accounts/bookings/{id}): what was sold with and without GST by stream, the bills on its
// trip/stay file, estimated fees, profit, and (when the owner keeps it on) its share of the check-in month's overheads.
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import api from "@/lib/api";
import { Drawer, EmptyState, StatusPill } from "@/components/ui/kit";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { amt, channelName, dateRange, monthName, pct, rs, shortDate, type BookingPnl } from "@/lib/accounts";
import { useSegment } from "@/lib/segments";

function Section({ title, right, children }: { title: string; right?: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col">
      <div className="flex items-baseline justify-between border-b border-[var(--haip-border)] pb-1.5 text-[12px] font-semibold uppercase tracking-[0.06em] text-[var(--haip-fg-subtle)]">
        <span>{title}</span>{right && <span className="normal-case tracking-normal">{right}</span>}
      </div>
      {children}
    </section>
  );
}

function Line({ label, sub, a, b, strong }: { label: React.ReactNode; sub?: string; a?: string; b: string; strong?: boolean }) {
  return (
    <div className={cn("flex items-baseline gap-3 border-b border-[var(--haip-border)] py-2 text-[14px] last:border-b-0", strong && "font-semibold")}>
      <span className="min-w-0 flex-1">{label}{sub && <span className="text-[12.5px] font-normal text-[var(--haip-fg-subtle)]"> · {sub}</span>}</span>
      {a !== undefined && <span className="num w-24 text-right tabular-nums text-[var(--haip-fg-muted)]">{a}</span>}
      <span className="num w-24 text-right tabular-nums">{b}</span>
    </div>
  );
}

export function BookingDrawer({ bookingId, onOpenChange }: { bookingId: string | null; onOpenChange: (open: boolean) => void }) {
  const seg = useSegment();
  const { data, isPending, isError, refetch } = useQuery<BookingPnl>({
    queryKey: ["accounts-booking", bookingId], enabled: !!bookingId, staleTime: 30_000,
    queryFn: () => api.get(`/accounts/bookings/${bookingId}`).then(r => r.data),
  });
  const title = data ? data.guest : "Booking";
  const desc = data ? `${data.unit || seg.unit.One} · ${dateRange(data.check_in, data.check_out)} · ${data.nights} night${data.nights === 1 ? "" : "s"}` : undefined;
  const footer = data ? (
    <div className="flex w-full flex-wrap gap-2">
      <Link href={`/dashboard/bookings/${data.booking_id}`} className="haip-btn-primary inline-flex min-h-11 items-center px-4">Open booking</Link>
      {data.file_id && (
        <Link href={`/dashboard/ops/files/${data.file_id}`} className="haip-btn-secondary inline-flex min-h-11 items-center px-4">
          {seg.booking.One} file
        </Link>
      )}
    </div>
  ) : undefined;

  return (
    <Drawer open={!!bookingId} onOpenChange={onOpenChange} title={title} description={desc} footer={footer} wide>
      {isPending ? (
        <div className="flex flex-col gap-3" aria-busy="true"><Skeleton className="h-28" /><Skeleton className="h-40" /><Skeleton className="h-24" /></div>
      ) : isError || !data ? (
        <EmptyState title="This booking didn't load" hint="It may be cancelled, or the connection dropped."
          action={<button type="button" className="haip-btn-secondary min-h-11 px-4" onClick={() => refetch()}>Try again</button>} />
      ) : (
        <div className="flex flex-col gap-5">
          <div className="flex flex-wrap items-center gap-2 text-[13px] text-[var(--haip-fg-subtle)]">
            <StatusPill tone={data.owed > 0 ? "warning" : "success"}>{data.owed > 0 ? `${rs(data.owed)} still owed` : "Paid in full"}</StatusPill>
            <span>{channelName(data.channel)}</span>
            {data.invoice && <span>· {data.invoice}</span>}
            <span>· GST {data.gst_percent}%</span>
          </div>

          <Section title="Sold">
            <div className="flex gap-3 pt-1.5 text-[12px] text-[var(--haip-fg-subtle)]">
              <span className="flex-1" /><span className="w-24 text-right">With GST</span><span className="w-24 text-right">Without</span>
            </div>
            {data.lines.map((l, i) => <Line key={i} label={l.label} sub={l.stream_label} a={amt(l.gross)} b={amt(l.net)} />)}
            <Line strong label={`Total · GST ${rs(data.gst)}`} a={amt(data.revenue)} b={amt(data.net)} />
          </Section>

          <Section title={`Bills on this ${seg.booking.one}`}>
            {data.bills_list.length === 0 ? (
              <p className="py-3 text-[14px] text-[var(--haip-fg-subtle)]">
                {data.file_id ? "No bills added on its file yet." : `No ${seg.booking.one} file yet, so no bills.`}
              </p>
            ) : (
              <>
                {data.bills_list.map((b, i) => (
                  <Line key={i} label={b.label} sub={[b.vendor, shortDate(b.on)].filter(Boolean).join(" · ")} b={amt(b.cost)} />
                ))}
                <Line strong label="Total bills" b={amt(data.bills)} />
              </>
            )}
            {data.commission > 0 && <Line label="Channel commission" sub="estimated" b={amt(data.commission)} />}
            {data.gateway > 0 && <Line label="Payment gateway fee" sub="estimated" b={amt(data.gateway)} />}
          </Section>

          <div className="rounded-2xl border border-[var(--haip-band-border)] bg-[var(--haip-band-bg)] px-4 py-3 text-[var(--haip-band-fg)]">
            <div className="flex items-baseline justify-between gap-3">
              <span className="font-[family-name:var(--font-display)] text-[16px] font-semibold">Profit on this booking</span>
              <span className="num font-[family-name:var(--font-display)] text-[20px] font-semibold tabular-nums">{rs(data.profit)}
                <span className="ml-1.5 text-[13px] font-normal opacity-80">{pct(data.margin_pct)}</span></span>
            </div>
            {data.overhead_share != null && (
              <>
                <div className="mt-2 flex items-baseline justify-between gap-3 text-[14px] opacity-90">
                  <span>Share of {monthName(data.month, "long", false)} overheads (by revenue)</span>
                  <span className="num tabular-nums">({amt(data.overhead_share)})</span>
                </div>
                <div className="mt-1 flex items-baseline justify-between gap-3 text-[14px] font-semibold">
                  <span>After overheads</span><span className="num tabular-nums">{rs(data.after_overheads)}</span>
                </div>
              </>
            )}
          </div>
          {data.deposit && (
            <p className="text-[13px] text-[var(--haip-fg-subtle)]">
              Security deposit {rs(data.deposit.amount)} ({data.deposit.status}) is not revenue and is left out.
            </p>
          )}
        </div>
      )}
    </Drawer>
  );
}
