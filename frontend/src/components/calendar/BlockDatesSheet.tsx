"use client";
// Take dates off sale for something that is not a booking: maintenance, owner use, held for someone, other. The dates are
// picked inclusive ("last day blocked"), the API takes an exclusive end like a check-out.
import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { addDays, format, parseISO } from "date-fns";
import api from "@/lib/api";
import { todayIST } from "@/lib/bookingAgenda";
import { nightsWord } from "@/lib/calendarHolds";
import { useSegment } from "@/lib/segments";
import { cn } from "@/lib/utils";
import { Drawer } from "@/components/ui/kit";

export const BLOCK_REASONS = [
  { value: "maintenance", label: "Maintenance" },
  { value: "owner_use", label: "Owner use" },
  { value: "held", label: "Held for someone" },
  { value: "other", label: "Other" },
] as const;

const field = "min-h-11 w-full rounded-lg border border-[var(--haip-border)] bg-[var(--haip-card)] px-3 text-base text-[var(--haip-fg)] outline-none focus:ring-2 focus:ring-primary";
const label = "mb-1 block text-[13px] font-semibold text-[var(--haip-fg-2)]";
const nextDay = (iso: string) => format(addDays(parseISO(iso), 1), "yyyy-MM-dd");

export function BlockDatesSheet({ open, onClose, units, unitId }: {
  open: boolean; onClose: () => void; units: { id: string; name: string }[]; unitId?: string;
}) {
  return open ? <Form onClose={onClose} units={units} unitId={unitId} /> : null;    // mounted per opening: a fresh form
}

function Form({ onClose, units, unitId }: { onClose: () => void; units: { id: string; name: string }[]; unitId?: string }) {
  const seg = useSegment();
  const qc = useQueryClient();
  const [unit, setUnit] = useState(() => (units.some(u => u.id === unitId) ? unitId! : units.length === 1 ? units[0].id : ""));
  const [reason, setReason] = useState<string>("maintenance");
  const [from, setFrom] = useState(() => todayIST());
  const [last, setLast] = useState(() => todayIST());
  const [notes, setNotes] = useState("");
  const save = useMutation({
    mutationFn: () => api.post("/calendar/blocked-dates", {
      property_id: unit, blocked_from: from, blocked_to: nextDay(last), reason, notes: notes.trim() || null,
    }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["portfolio-calendar"] });
      qc.invalidateQueries({ queryKey: ["bookings-occupancy"] });
      onClose();
    },
  });
  const detail = (save.error as { response?: { data?: { detail?: unknown } } } | null)?.response?.data?.detail;
  const valid = !!unit && !!from && !!last && last >= from;
  return (
    <Drawer open onOpenChange={o => { if (!o) onClose(); }} title="Block dates"
      description={`Take a ${seg.unit.one} off sale without making a booking.`}
      footer={
        <button type="button" disabled={!valid || save.isPending} onClick={() => save.mutate()}
          className="haip-btn-primary min-h-11 w-full cursor-pointer disabled:opacity-60">
          {save.isPending ? "Saving…" : valid ? `Block ${nightsWord(from, nextDay(last))}` : "Block dates"}
        </button>
      }>
      <div className="space-y-4">
        <label className="block">
          <span className={label}>{seg.unit.One}</span>
          <select value={unit} onChange={e => setUnit(e.target.value)} className={field}>
            {units.length !== 1 && <option value="">Choose a {seg.unit.one}</option>}
            {units.map(u => <option key={u.id} value={u.id}>{u.name}</option>)}
          </select>
        </label>
        <div role="radiogroup" aria-label="Why">
          <span className={label}>Why</span>
          <div className="grid grid-cols-2 gap-1.5">
            {BLOCK_REASONS.map(r => (
              <button key={r.value} type="button" role="radio" aria-checked={reason === r.value} onClick={() => setReason(r.value)}
                className={cn("min-h-11 cursor-pointer rounded-lg border px-3 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50",
                  reason === r.value ? "border-primary bg-[var(--haip-primary-tint)]" : "border-[var(--haip-border)] bg-[var(--haip-card)]")}>
                {r.label}
              </button>
            ))}
          </div>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <label className="block min-w-0">
            <span className={label}>First day</span>
            <input type="date" value={from} className={field}
              onChange={e => { setFrom(e.target.value); if (e.target.value > last) setLast(e.target.value); }} />
          </label>
          <label className="block min-w-0">
            <span className={label}>Last day</span>
            <input type="date" value={last} min={from} onChange={e => setLast(e.target.value)} className={field} />
          </label>
        </div>
        <label className="block">
          <span className={label}>{reason === "held" ? "Held for" : "Note"} (optional)</span>
          <input type="text" value={notes} maxLength={500} onChange={e => setNotes(e.target.value)} className={field}
            placeholder={reason === "held" ? "Name of the person" : reason === "maintenance" ? "What is being done" : ""} />
        </label>
        {save.isError && (
          <p role="alert" className="rounded-lg bg-[var(--haip-status-danger-bg)] p-3 text-sm text-[var(--haip-status-danger-fg)]">
            {typeof detail === "string" ? detail : "Couldn't block the dates. Try again."}
          </p>
        )}
      </div>
    </Drawer>
  );
}
