"use client";
// One Filters button instead of six dropdowns: status, payment, vehicle, channel and check-in dates, applied together.
import { useEffect, useState, type ReactNode } from "react";
import { ActionSheet, SheetChip, sheetBtn, sheetInput, sheetLabel } from "@/components/bookings/ActionSheet";
import { CHANNEL_OPTIONS, STATUS_OPTIONS } from "@/lib/bookings";
import { NO_FILTERS, PAY_OPTIONS, toggle, type Filters } from "@/lib/bookingAgenda";

export function FiltersSheet({ open, onClose, value, onApply, vehicles, unitLabel = "Vehicle", views, view, onView, top }: {
  open: boolean; onClose: () => void; value: Filters; onApply: (f: Filters) => void; vehicles: { id: string; name: string }[];
  unitLabel?: string;   // "Vehicle" / "Villa" / "Room": lib/segments
  /** Phone only: which list is shown (Upcoming / Staying / Balance due..., with counts) is picked here, not in a chip row. */
  views?: { value: string; label: string; count?: number }[]; view?: string; onView?: (value: string) => void;
  top?: ReactNode;      // phone: the Calendar | List switch, so the top row stays one row
}) {
  const [draft, setDraft] = useState<Filters>(value);
  const [draftView, setDraftView] = useState(view);
  useEffect(() => { if (open) { setDraft(value); setDraftView(view); } }, [open, value, view]);
  // The counts belong to the filters now applied: once a filter is changed here, the number is not known until it is shown.
  const known = JSON.stringify(draft) === JSON.stringify(value) ? views?.find(v => v.value === draftView)?.count : undefined;

  const group = (key: "status" | "pay" | "vehicle" | "channel", label: string, options: { value: string; label: string }[]) => (
    <fieldset className="grid gap-1.5">
      <legend className="mb-1.5 text-[12.5px] font-semibold text-[var(--haip-fg-2)]">{label}</legend>
      <div className="flex flex-wrap gap-1.5">
        {options.map(o => (
          <SheetChip key={o.value} on={draft[key].includes(o.value)} onClick={() => setDraft(d => ({ ...d, [key]: toggle(d[key], o.value) }))}>{o.label}</SheetChip>
        ))}
      </div>
    </fieldset>
  );

  return (
    <ActionSheet open={open} onClose={onClose} title={views ? "Show and filter" : "Filters"}>
      {top}
      {views && (
        <div role="radiogroup" aria-label="Which bookings" className="grid grid-cols-2 gap-1.5">
          {views.map(v => {
            const on = v.value === draftView;
            return (
              <button key={v.value} type="button" role="radio" aria-checked={on} onClick={() => setDraftView(v.value)}
                className={"flex min-h-11 cursor-pointer items-center justify-between gap-2 rounded-xl border px-3 text-left text-[14.5px] font-semibold text-[var(--haip-fg)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50 "
                  + (on ? "border-primary bg-[var(--haip-primary-tint)]" : "border-[var(--haip-border)] bg-[var(--haip-card)]")}>
                <span className="min-w-0 truncate">{v.label}</span>
                {v.count != null && <span className="shrink-0 tabular-nums text-[13px] text-[var(--haip-fg-subtle)]">{v.count}</span>}
              </button>
            );
          })}
        </div>
      )}
      {group("status", "Status", STATUS_OPTIONS)}
      {group("pay", "Payment", PAY_OPTIONS)}
      {vehicles.length > 0 && group("vehicle", unitLabel, vehicles.map(v => ({ value: v.id, label: v.name })))}
      {group("channel", "Channel", CHANNEL_OPTIONS)}
      <fieldset className="grid gap-1.5">
        <legend className="mb-1.5 text-[12.5px] font-semibold text-[var(--haip-fg-2)]">Check-in between</legend>
        <div className="grid grid-cols-2 gap-2.5">
          <label className={sheetLabel}><span className="sr-only">From</span>
            <input type="date" aria-label="Check-in from" className={sheetInput} value={draft.from} max={draft.to || undefined} onChange={e => setDraft(d => ({ ...d, from: e.target.value }))} />
          </label>
          <label className={sheetLabel}><span className="sr-only">To</span>
            <input type="date" aria-label="Check-in to" className={sheetInput} value={draft.to} min={draft.from || undefined} onChange={e => setDraft(d => ({ ...d, to: e.target.value }))} />
          </label>
        </div>
      </fieldset>
      <div className="flex flex-wrap gap-2 pt-1">
        <button type="button" className={sheetBtn.primary} onClick={() => { onApply(draft); if (draftView && draftView !== view) onView?.(draftView); onClose(); }}>
          {known == null ? "Show bookings" : `Show ${known} ${known === 1 ? "booking" : "bookings"}`}</button>
        <button type="button" className={sheetBtn.secondary} onClick={() => setDraft(NO_FILTERS)}>Reset</button>
      </div>
    </ActionSheet>
  );
}
