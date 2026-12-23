"use client";
// An unpaid booking's deadline: "held until …", or a quiet line to set one. Only while confirmed with nothing paid.
import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import api from "@/lib/api";
import { useToast } from "@/components/ui/toast";
import { heldUntil, type BookingDetail } from "@/lib/bookings";

export function HoldNotice({ booking, canEdit, onChange }: { booking: BookingDetail; canEdit: boolean; onChange: (b: BookingDetail) => void }) {
  const { toast } = useToast();
  const [hours, setHours] = useState<string | null>(null);   // null = not editing
  const save = useMutation({
    mutationFn: (h: number) => api.put<BookingDetail>(`/bookings/${booking.id}/hold`, { hours: h }),
    onSuccess: res => { onChange(res.data); setHours(null); toast({ variant: "success", title: res.data.hold_until ? "Deadline set" : "Deadline removed" }); },
    onError: () => toast({ variant: "error", title: "Couldn't change the deadline. Try again." }),
  });
  if (booking.status !== "confirmed" || (booking.financials?.paid ?? 0) > 0 || (!booking.hold_until && !canEdit)) return null;
  const btn = "min-h-11 rounded-lg px-2 font-semibold underline-offset-2 hover:underline disabled:opacity-50";
  return (
    <div className="flex flex-wrap items-center gap-x-2 rounded-lg border border-[var(--haip-border)] bg-[var(--haip-card)] px-3 py-1 text-xs text-[var(--haip-fg-2)]">
      <span className="py-2">
        {booking.hold_until
          ? <>Nothing paid yet. Held until <b>{heldUntil(booking.hold_until)}</b>, then cancelled by itself.</>
          : "Nothing paid yet. The dates stay held until someone cancels."}
      </span>
      {canEdit && hours === null && (
        <span className="ml-auto flex">
          <button type="button" className={btn} onClick={() => setHours("24")}>{booking.hold_until ? "Change" : "Set a deadline"}</button>
          {booking.hold_until && <button type="button" className={btn} disabled={save.isPending} onClick={() => save.mutate(0)}>Remove</button>}
        </span>
      )}
      {hours !== null && (
        <form className="ml-auto flex flex-wrap items-center gap-2" onSubmit={e => { e.preventDefault(); if (Number(hours) > 0) save.mutate(Math.min(720, Number(hours))); }}>
          <label htmlFor="hold-h">Hours from now</label>
          <input id="hold-h" inputMode="numeric" maxLength={3} value={hours} onChange={e => setHours(e.target.value.replace(/\D/g, ""))}
            className="min-h-11 w-20 rounded-lg border border-[var(--haip-border)] bg-[var(--haip-card)] px-2 text-base tabular-nums" />
          <button type="submit" className={btn} disabled={save.isPending || !(Number(hours) > 0)}>Save</button>
          <button type="button" className={btn} onClick={() => setHours(null)}>Close</button>
        </form>
      )}
    </div>
  );
}
