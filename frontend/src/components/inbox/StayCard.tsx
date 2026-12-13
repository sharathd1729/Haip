"use client";
// Stay card (Hospitality Hybrid inbox): the guest's stay that matters right now, at the top of the Guest panel. A stay in
// progress wins; otherwise the next one coming up. Reads GET /bookings?guest_id= (needs bookings.read, so roles without it
// never see the card or its amounts). Opens the full booking.
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import api from "@/lib/api";
import { useSegment } from "@/lib/segments";
import { cn } from "@/lib/utils";
import { useCan } from "@/lib/access";
import { Pill, pillCls, secfull, type PillTone } from "./inboxUi";

export interface BookingRow {
  id: string; checkin: string; checkout: string; status: string; adults?: number | null; children?: number | null;
  payment_status?: string | null; total?: number | null; total_outstanding?: number | null; payment_overdue?: boolean;
  property?: { name?: string | null } | null; currency?: { symbol?: string | null } | null;
}

const IST = "Asia/Kolkata";
const todayIst = () => new Intl.DateTimeFormat("en-CA", { timeZone: IST, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const day = (iso: string) => new Date(`${iso.slice(0, 10)}T12:00:00+05:30`).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: IST });
const nights = (a: string, b: string) => Math.max(0, Math.round((Date.parse(b.slice(0, 10)) - Date.parse(a.slice(0, 10))) / 86_400_000));

/** The stay to show: one starting or in progress today, else the soonest upcoming one. Cancelled stays never count. */
export function pickStay(rows: BookingRow[], today: string): { row: BookingRow; when: "today" | "now" | "next" } | null {
  const live = rows.filter(r => r.status !== "cancelled" && r.checkin && r.checkout);
  const now = live.find(r => r.checkin.slice(0, 10) <= today && today < r.checkout.slice(0, 10));
  if (now) return { row: now, when: now.checkin.slice(0, 10) === today ? "today" : "now" };
  const next = live.filter(r => r.checkin.slice(0, 10) >= today).sort((a, b) => a.checkin.localeCompare(b.checkin))[0];
  return next ? { row: next, when: "next" } : null;
}

const PAY: Record<string, { label: string; tone: PillTone }> = {
  paid: { label: "Paid", tone: "ok" }, partial: { label: "Part paid", tone: "warn" }, unpaid: { label: "Unpaid", tone: "late" },
  not_set: { label: "Amount not set", tone: "muted" },
};

export function StayCard({ guestId, role }: { guestId?: string | null; role?: string }) {
  const can = useCan();
  const allowed = !!guestId && !!role && can("bookings.read");
  const seg = useSegment();
  const { data } = useQuery<{ data: BookingRow[] }>({
    queryKey: ["guest-bookings", guestId],
    queryFn: () => api.get("/bookings", { params: { guest_id: guestId, per_page: 20 } }).then(r => r.data),
    enabled: allowed,
    staleTime: 60_000,
  });
  const pick = allowed ? pickStay(data?.data ?? [], todayIst()) : null;
  // The same booking's guest form and ops file (GET /bookings/{id}/thread, record_thread): Phase 4 linked records.
  const thread = useQuery<{ steps: { key: string; label: string; value: string; state: string; href: string | null }[] }>({
    queryKey: ["booking-thread", pick?.row.id], queryFn: () => api.get(`/bookings/${pick!.row.id}/thread`).then(r => r.data),
    enabled: !!pick, staleTime: 60_000,
  });
  if (!allowed) return null;
  if (!pick) return null;
  const { row, when } = pick;
  const n = nights(row.checkin, row.checkout);
  const people = [row.adults ? `${row.adults} adult${row.adults > 1 ? "s" : ""}` : null, row.children ? `${row.children} child${row.children > 1 ? "ren" : ""}` : null].filter(Boolean).join(", ");
  const pay = row.payment_overdue ? { label: "Payment overdue", tone: "late" as PillTone } : PAY[row.payment_status ?? ""];
  const sym = row.currency?.symbol || "₹";
  const owed = row.total_outstanding != null && row.total_outstanding > 0;
  const amount = owed ? row.total_outstanding : row.total;
  const extra = (thread.data?.steps ?? []).filter(st => st.key === "form" || st.key === "ops");

  // Mockup: a cream card with the booking's state and payment as pills, the unit, the dates, the amount, the guest form and
  // ops file as small pills, then "Open booking".
  return (
    <div className="rounded-xl border border-[var(--haip-border)] bg-[var(--haip-app-bg)] p-3">
      <div className="flex flex-wrap gap-1.5">
        <Pill tone="ok">{when === "today" ? "Arrives today" : when === "now" ? "Staying now" : "Booked"}</Pill>
        {pay && <Pill tone={pay.tone}>{pay.label}</Pill>}
      </div>
      <p className="mt-2 text-[15px] font-bold text-[var(--haip-fg)]">{row.property?.name || `${seg.unit.One} not picked yet`}</p>
      <p className="mt-0.5 text-[13px] text-[var(--haip-fg-2)]">{[`${day(row.checkin)} → ${day(row.checkout)}`, `${n} night${n === 1 ? "" : "s"}`, people || null].filter(Boolean).join(" · ")}</p>
      {amount != null && (
        <div className="mt-2 flex items-baseline justify-between gap-2">
          <span className="text-[12.5px] text-[var(--haip-fg-subtle)]">{owed ? "Still to pay" : "Total"}</span>
          <span className="num text-[16px] font-bold text-[var(--haip-fg)]">{sym}{Math.round(amount).toLocaleString("en-IN")}</span>
        </div>
      )}
      {extra.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {extra.map(st => {
            const body = <>{st.label} · {st.value}</>;
            return st.href
              ? <Link key={st.key} href={st.href} className={cn(pillCls(st.state === "done" ? "ok" : "muted"), "hover:underline")}>{body}</Link>
              : <span key={st.key} className={pillCls(st.state === "done" ? "ok" : "muted")}>{body}</span>;
          })}
        </div>
      )}
      <Link href={`/dashboard/bookings/${row.id}`} className={cn(secfull, "mt-2.5")}>Open {seg.booking.one}</Link>
    </div>
  );
}
