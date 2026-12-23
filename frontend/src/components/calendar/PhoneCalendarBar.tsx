"use client";
// The Calendar's top on a phone (owner, 28 Nov 2026: ONE row, then at most one thin line). The row: month back / forward
// with the month between them, one filter button whose badge counts what is picked, and New booking. The thin line says
// what is shown and offers "Today" only when another month is open. Which vehicle, which channel, the colour key and
// Refresh live in the sheet, so the month grid gets the screen.
import { useState, type ReactNode } from "react";
import Link from "next/link";
import { format, isSameMonth } from "date-fns";
import { Check, ChevronDown, ChevronLeft, ChevronRight, Plus, RefreshCw, SlidersHorizontal } from "@/lib/icons";
import { cn } from "@/lib/utils";
import { BottomSheet } from "@/components/ui/kit";

const iconBtn = "flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-[var(--haip-border)] bg-[var(--haip-card)] text-[var(--haip-fg-2)] active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50";
const pickCls = (on: boolean) => cn(
  "flex min-h-11 w-full cursor-pointer items-center justify-between gap-2 rounded-xl border px-3 text-left text-[14.5px] font-semibold text-[var(--haip-fg)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50",
  on ? "border-primary bg-[var(--haip-primary-tint)]" : "border-[var(--haip-border)] bg-[var(--haip-card)]");

export interface Pick { value: string; label: string }

function Radios({ label, value, options, onPick }: { label: string; value: string; options: Pick[]; onPick: (v: string) => void }) {
  return (
    <div role="radiogroup" aria-label={label} className="grid grid-cols-[repeat(auto-fit,minmax(150px,1fr))] gap-1.5">
      {options.map(o => (
        <button key={o.value} type="button" role="radio" aria-checked={value === o.value} onClick={() => onPick(o.value)} className={pickCls(value === o.value)}>
          <span className="min-w-0 truncate">{o.label}</span>
          {value === o.value && <Check size={16} className="shrink-0 text-primary" aria-hidden />}
        </button>
      ))}
    </div>
  );
}

export function PhoneCalendarBar({
  monthStart, onMonth, onToday, units, unit, onUnit, unitWord, channels, channel, onChannel, shownLabel, shownCount, countWord,
  filtersOn, legend, rule, newBookingHref, onBlock, onRefresh, refreshing, top,
}: {
  monthStart: Date; onMonth: (step: -1 | 1) => void; onToday: () => void;
  units: Pick[]; unit: string; onUnit: (v: string) => void; unitWord: string;
  /** Booking channels to pick from; empty = this business has no channel filter. */
  channels: Pick[]; channel: string; onChannel: (v: string) => void;
  /** What the thin line says is shown ("All vehicles") and how many bookings are in the six weeks on screen. */
  shownLabel: string; shownCount: number | undefined; countWord: { one: string; many: string };
  filtersOn: number;
  legend: { dot: string; label: string }[]; rule: string;
  /** No link = this role cannot create bookings. */
  newBookingHref?: string;
  /** Absent = this role cannot block dates. */
  onBlock?: () => void;
  onRefresh: () => void; refreshing: boolean;
  top?: ReactNode;      // the Calendar | List switch, first in the sheet
}) {
  const [open, setOpen] = useState(false);
  const thisMonth = isSameMonth(monthStart, new Date());
  return (
    <div className="grid gap-0.5">
      <div className="flex items-center gap-1.5">
        <button type="button" onClick={() => onMonth(-1)} aria-label="Previous month" className={iconBtn}><ChevronLeft size={18} aria-hidden /></button>
        <h2 className="min-w-0 flex-1 truncate text-center font-display text-[17px] font-bold tabular-nums text-[var(--haip-fg)]" aria-live="polite"
          aria-label={format(monthStart, "MMMM yyyy")}>{format(monthStart, "MMM yyyy")}</h2>
        <button type="button" onClick={() => onMonth(1)} aria-label="Next month" className={iconBtn}><ChevronRight size={18} aria-hidden /></button>
        <button type="button" onClick={() => setOpen(true)} aria-label={filtersOn ? `Filters, ${filtersOn} on` : "Filters"} className={cn(iconBtn, "relative")}>
          <SlidersHorizontal size={18} aria-hidden />
          {filtersOn > 0 && <span aria-hidden className="absolute -right-1 -top-1 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-primary px-1 text-[11px] font-bold tabular-nums text-primary-foreground">{filtersOn}</span>}
        </button>
        {newBookingHref && (
          <Link href={newBookingHref} aria-label="New booking" title="New booking"
            className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-primary text-primary-foreground active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50">
            <Plus size={20} aria-hidden />
          </Link>
        )}
      </div>
      <div className="flex min-h-8 items-center justify-between gap-2">
        <button type="button" onClick={() => setOpen(true)}
          className="flex min-h-8 min-w-0 cursor-pointer items-center gap-1 rounded-lg text-left text-[13px] font-semibold text-[var(--haip-fg-2)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50">
          <span className="truncate">{shownLabel}</span>
          {shownCount != null && <span className="shrink-0 tabular-nums text-[var(--haip-fg-subtle)]">· {shownCount}</span>}
          <ChevronDown size={14} aria-hidden className="shrink-0 text-[var(--haip-fg-subtle)]" />
        </button>
        <span className="flex shrink-0 items-center gap-2">
        {!thisMonth && (
          <button type="button" onClick={onToday} className="min-h-8 shrink-0 cursor-pointer rounded-lg px-1 text-[13px] font-semibold text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50">Today</button>
        )}
        {onBlock && (
          <button type="button" onClick={onBlock} className="min-h-8 shrink-0 cursor-pointer rounded-lg px-1 text-[13px] font-semibold text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50">Block dates</button>
        )}
        </span>
      </div>

      <BottomSheet open={open} onOpenChange={setOpen} title="Show and filter" description={rule}
        footer={<button type="button" onClick={() => setOpen(false)} className="haip-btn-primary min-h-11 w-full cursor-pointer">
          {shownCount == null ? "Show calendar" : `Show ${shownCount} ${shownCount === 1 ? countWord.one : countWord.many}`}</button>}>
        {top}
        {units.length > 1 && <Radios label={unitWord} value={unit} options={units} onPick={onUnit} />}
        {channels.length > 0 && <>
          <p className="mb-1.5 mt-4 text-[12.5px] font-bold text-[var(--haip-fg-2)]">Channel</p>
          <Radios label="Channel" value={channel} options={channels} onPick={onChannel} />
        </>}
        <p className="mb-1.5 mt-4 text-[12.5px] font-bold text-[var(--haip-fg-2)]">What the colours mean</p>
        <ul className="grid grid-cols-2 gap-x-3 gap-y-1.5">
          {legend.map(l => (
            <li key={l.label} className="flex min-w-0 items-center gap-1.5 text-[12.5px] text-[var(--haip-fg-2)]">
              <i aria-hidden className={cn("h-2.5 w-[18px] shrink-0 rounded-full", l.dot)} /><span className="min-w-0">{l.label}</span>
            </li>
          ))}
        </ul>
        <button type="button" onClick={onRefresh} disabled={refreshing} className="haip-btn-secondary mt-4 min-h-11 w-full cursor-pointer gap-2">
          <RefreshCw size={15} aria-hidden className={refreshing ? "animate-spin" : ""} />{refreshing ? "Refreshing" : "Refresh calendar"}
        </button>
      </BottomSheet>
    </div>
  );
}
