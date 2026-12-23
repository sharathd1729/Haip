"use client";
// HAIP's calendar in the business's own Google Calendar (one-way). Owner/manager only: everyone else gets 403 and sees nothing.
import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import api from "@/lib/api";
import { useToast } from "@/components/ui/toast";
import { openOAuth } from "@/components/marketing/studio/types";

export interface GoogleCalendarStatus {
  available: boolean; connected: boolean; calendar_name: string | null; events: number; synced_at: string | null; error: string | null;
}

export function GoogleBookingCalendar() {
  const { toast } = useToast();
  const [confirming, setConfirming] = useState(false);
  const { data, refetch } = useQuery<GoogleCalendarStatus>({
    queryKey: ["google-booking-calendar"], retry: false, queryFn: () => api.get("/calendar/google").then(r => r.data),
  });
  const sync = useMutation({
    mutationFn: () => api.post("/calendar/google/sync"),
    onSuccess: () => { toast({ variant: "success", title: "Updating Google Calendar" }); setTimeout(() => refetch(), 4000); },
    onError: () => toast({ variant: "error", title: "Couldn't start the update. Try again." }),
  });
  const disconnect = useMutation({
    mutationFn: () => api.delete("/calendar/google"),
    onSuccess: () => { setConfirming(false); refetch(); },
    onError: () => toast({ variant: "error", title: "Couldn't disconnect. Try again." }),
  });
  useEffect(() => {   // back from Google's sign-in
    const q = new URLSearchParams(window.location.search);
    if (q.get("google") === "connected") toast({ variant: "success", title: "Google Calendar connected" });
    if (q.get("google") === "error") toast({ variant: "error", title: q.get("reason") || "Google sign-in didn't finish" });
  }, [toast]);
  if (!data) return null;
  const btn = "min-h-11 rounded-lg px-4 text-sm font-semibold disabled:opacity-50";
  const quiet = `${btn} border border-[var(--haip-border)] text-[var(--haip-fg-2)] hover:bg-[var(--haip-surface)]`;
  return (
    <section className="space-y-3 rounded-xl border border-[var(--haip-border)] bg-[var(--haip-card)] p-4">
      <h2 className="text-sm font-semibold text-[var(--haip-fg)]">Your team&apos;s Google Calendar</h2>
      <p className="text-sm text-[var(--haip-fg-2)]">
        See bookings and blocked dates in Google Calendar: unit, guest name, dates, times and number of guests. No phone numbers or amounts.
        HAIP makes its own calendar there and can&apos;t see your other events. Changes made in Google don&apos;t come back to HAIP.
      </p>
      {data.connected ? (
        <>
          <p className="text-sm text-[var(--haip-fg)]">
            Connected{data.calendar_name ? <> · calendar <b>{data.calendar_name}</b> · {data.events} {data.events === 1 ? "entry" : "entries"}</> : " · first update is on its way"}
            {data.synced_at && <span className="text-[var(--haip-fg-subtle)]"> · updated {new Date(data.synced_at).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" })}</span>}
          </p>
          {data.error && <p role="alert" className="text-sm text-[var(--haip-status-danger-fg)]">{data.error}</p>}
          <p className="text-xs text-[var(--haip-fg-subtle)]">
            To show your team: open Google Calendar on a computer, open this calendar&apos;s settings, and add their emails under &ldquo;Share with&rdquo;.
          </p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={quiet} disabled={sync.isPending} onClick={() => sync.mutate()}>Update now</button>
            {confirming ? (
              <>
                <button type="button" className={`${btn} border border-[var(--haip-status-danger-border)] text-[var(--haip-status-danger-fg)]`} disabled={disconnect.isPending} onClick={() => disconnect.mutate()}>Yes, stop updating</button>
                <button type="button" className={quiet} onClick={() => setConfirming(false)}>Keep</button>
              </>
            ) : <button type="button" className={quiet} onClick={() => setConfirming(true)}>Disconnect</button>}
          </div>
        </>
      ) : data.available ? (
        <button type="button" className={`${btn} bg-primary text-primary-foreground`} onClick={() => openOAuth("/calendar/google/oauth-start")}>
          Connect Google Calendar
        </button>
      ) : <p className="text-sm text-[var(--haip-fg-subtle)]">Google sign-in isn&apos;t set up on this HAIP server yet.</p>}
    </section>
  );
}
