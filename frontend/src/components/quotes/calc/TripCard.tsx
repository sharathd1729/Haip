"use client";
// The trip: Fixed package | Custom trip, dates, days, guests, and which caravan is free on those dates.
import Link from "next/link";
import { Card, CardBody } from "@/components/ui/kit";
import { Ban, Check } from "@/lib/icons";
import { cn } from "@/lib/utils";
import { useSegment } from "@/lib/segments";
import { Field, INPUT, Stepper } from "../ui";
import { addDays, cleanNumber, dayLabel, daysFromEnd, money, tripEnd } from "./calcHelpers";
import type { CalcForm, CalcSetup, PriceResult } from "./types";

const CUSTOM = "__custom";

export function TripCard({ form, set, setup, result }: {
  form: CalcForm; set: (patch: Partial<CalcForm>) => void; setup: CalcSetup; result: PriceResult | undefined;
}) {
  const pkg = setup.packages.find(p => p.key === form.packageKey);
  const c = setup.custom;
  const avail = result?.availability ?? [];
  const pending = setup.unpublished + setup.unpriced;
  const sameDay = pkg?.product === "same_day" && form.mode === "fixed";
  const end = form.start ? tripEnd(form.start, form.days, sameDay) : "";
  const seg = useSegment();                     // trip / stay, vehicle / villa, pickup / check-in: the business's own words
  const cap = (w: string) => w.charAt(0).toUpperCase() + w.slice(1);
  const startWord = cap(seg.start), endWord = cap(seg.end);
  return (
    <Card>
      <CardBody className="space-y-3">
        {/* ONE picker: the packages, with a custom one as its last option (no separate Fixed | Custom switch). */}
        <Field label="Package or route" htmlFor="calc-pkg">
          <select id="calc-pkg" className={INPUT} value={form.mode === "custom" ? CUSTOM : form.packageKey}
            onChange={e => (e.target.value === CUSTOM ? set({ mode: "custom" }) : set({ mode: "fixed", packageKey: e.target.value }))}>
            {setup.packages.map(p => (
              <option key={p.key} value={p.key}>{p.name} · {p.basis === "per_day" ? `${money(p.price)} a day` : money(p.price)}</option>
            ))}
            <option value={CUSTOM}>Custom {seg.booking.one}</option>
          </select>
        </Field>
        {form.mode === "fixed" ? (
          <div className="space-y-1.5">
            {setup.packages.length === 0 && (
              <p className="text-[13px] text-[var(--haip-fg-subtle)]">No package is published yet. Pick Custom {seg.booking.one}, or publish packages in Settings.</p>
            )}
            <p className="text-[12.5px] text-[var(--haip-fg-subtle)]">
              Same price on every {seg.unit.one}. HAIP holds whichever one is vacant.
              {pkg?.free_guests ? ` ${pkg.free_guests} guests included.` : ""}
            </p>
            {pending > 0 && setup.permissions.can_manage && (
              <p className="text-[12.5px] text-[var(--haip-fg-subtle)]">
                {setup.unpublished > 0 && `${setup.unpublished} package${setup.unpublished === 1 ? "" : "s"} not published yet`}
                {setup.unpublished > 0 && setup.unpriced > 0 && ", "}
                {setup.unpriced > 0 && `${setup.unpriced} without a price`}.{" "}
                <Link href="/dashboard/settings/quotes" className="font-semibold text-primary underline">Publish</Link>
              </p>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Field label={`${seg.booking.One} name`} htmlFor="calc-title" className="sm:col-span-3">
              <input id="calc-title" className={INPUT} value={form.customTitle} maxLength={120} onChange={e => set({ customTitle: e.target.value })} />
            </Field>
            <Field label="Rate per day (₹)" htmlFor="calc-rate">
              <input id="calc-rate" className={cn(INPUT, "num")} inputMode="numeric" value={form.ratePerDay} onChange={e => set({ ratePerDay: cleanNumber(e.target.value) })} />
            </Field>
            <Field label="Total km planned" htmlFor="calc-km">
              <input id="calc-km" className={cn(INPUT, "num")} inputMode="numeric" value={form.plannedKm} placeholder="optional" onChange={e => set({ plannedKm: cleanNumber(e.target.value) })} />
            </Field>
            <Field label="Extra km rate (₹)" htmlFor="calc-kmrate">
              <select id="calc-kmrate" className={INPUT} value={form.kmRate} onChange={e => set({ kmRate: e.target.value })}>
                {c.km_rates.map(r => <option key={r} value={String(Number(r))}>{Number(r)}</option>)}
              </select>
            </Field>
            <p className="text-[12.5px] text-[var(--haip-fg-subtle)] sm:col-span-3">
              {Number(c.included_km_per_day)} km a day and {c.free_guests} guests are included. Extra guests {money(c.extra_guest_per_day)} each {c.extra_guest_unit === "trip" ? "per trip" : "a day"}.
            </p>
          </div>
        )}

        {/* End = Start + Days (noon to noon). Editing End sets Days; editing Start or Days moves End. */}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Field label={startWord} htmlFor="calc-start">
            <input id="calc-start" type="date" className={INPUT} value={form.start} min={setup.today} onChange={e => set({ start: e.target.value })} />
          </Field>
          <Field label={sameDay ? `${endWord} (same day)` : endWord} htmlFor="calc-end">
            <input id="calc-end" type="date" className={cn(INPUT, "disabled:opacity-60")} value={end} disabled={!form.start || sameDay}
              min={form.start ? addDays(form.start, 1) : undefined} max={form.start ? addDays(form.start, 30) : undefined}
              onChange={e => e.target.value && set({ days: daysFromEnd(form.start, e.target.value) })} />
          </Field>
          <Stepper id="calc-days" label="Days" value={form.days} min={1} max={30} onChange={v => set({ days: v })} />
          <Stepper id="calc-guests" label="Guests" value={form.guests} min={1} max={50} onChange={v => set({ guests: v })} />
        </div>
        {form.start && (
          <p className="-mt-2 text-[12.5px] text-[var(--haip-fg-subtle)]" data-testid="calc-when">
            {sameDay ? `${dayLabel(form.start)}, same day` : `${dayLabel(form.start)} noon to ${dayLabel(end)} noon`}
          </p>
        )}

        {/* Which one is free on these dates: a green tile is vacant, a red one is not (the word says it too). */}
        {avail.length > 0 && (
          <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,150px),1fr))] gap-2" role="group" aria-label={`${seg.unit.Many} on these dates`} aria-live="polite">
            {avail.map(v => {
              const free = v.status === "available";
              return (
                <div key={v.property_id} data-testid="calc-unit" title={v.property_name} className={cn("flex min-h-12 min-w-0 items-center gap-1.5 rounded-[14px] border px-2 py-1.5",
                  free ? "border-[var(--haip-status-success-border)] bg-[var(--haip-status-success-bg)]" : "border-[var(--haip-status-danger-border)] bg-[var(--haip-status-danger-bg)]")}>
                  <span aria-hidden className={cn("grid size-6 shrink-0 place-items-center rounded-full bg-[var(--haip-card)]", free ? "text-[var(--haip-status-success-fg)]" : "text-[var(--haip-status-danger-fg)]")}>
                    {free ? <Check size={14} /> : <Ban size={14} />}
                  </span>
                  <span className="grid min-w-0">
                    <b className="truncate text-[13.5px] text-[var(--haip-fg)]">{v.property_name}</b>
                    <span className={cn("text-[12px] font-bold", free ? "text-[var(--haip-status-success-fg)]" : "text-[var(--haip-status-danger-fg)]")}>
                      {free ? "Vacant" : v.status === "over_capacity" ? "Too small" : "Booked"}
                    </span>
                  </span>
                </div>
              );
            })}
          </div>
        )}
        {avail.length > 0 && !avail.some(v => v.status === "available") && (
          <p className="text-[12.5px] font-semibold text-[var(--haip-status-danger-fg)]">No {seg.unit.one} is free: pick other dates before sending.</p>
        )}
        {(result?.warnings ?? []).map(w => <p key={w} className="text-[12.5px] text-[var(--haip-status-warning-fg)]">{w}</p>)}
      </CardBody>
    </Card>
  );
}
