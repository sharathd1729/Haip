"use client";
// "Pause all automations" for a set time (GET/PUT /instagram/automations/pause, audited). While paused nothing is sent;
// the banner says until when and resumes in one tap. The same read carries Instagram's automatic pause (the account was
// limited, backend services/ig_send_guard.py) and the sending limits, shown as one quiet line when nothing is paused.
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import api from "@/lib/api";

const OPTIONS: [number, string][] = [[1, "1 hour"], [4, "4 hours"], [24, "24 hours"], [72, "3 days"], [168, "7 days"]];

export type PauseState = {
  paused_until: string | null;
  auto_paused_until?: string | null;
  auto_pause_reason?: string | null;
  hourly_cap?: number;
  daily_cap?: number;
  warm_up?: boolean;
  sent_last_hour?: number;
  sent_today?: number;
};

const when = (iso: string) =>
  new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

export function PauseAll({ banner = false }: { banner?: boolean }) {
  const qc = useQueryClient();
  const [err, setErr] = useState("");
  const q = useQuery<PauseState>({
    queryKey: ["ig-automations-pause"],
    queryFn: () => api.get("/instagram/automations/pause").then(r => r.data),
  });
  const set = useMutation({
    mutationFn: (hours: number | null) => api.put("/instagram/automations/pause", { hours }).then(r => r.data),
    onSuccess: data => { setErr(""); qc.setQueryData(["ig-automations-pause"], data); },
    onError: () => setErr("Couldn't change it. Try again."),
  });
  const until = q.data?.paused_until ? new Date(q.data.paused_until) : null;
  const autoUntil = q.data?.auto_paused_until ?? null;

  const resume = (
    <button type="button" onClick={() => set.mutate(null)} disabled={set.isPending}
      className="min-h-11 rounded-full bg-primary px-4 text-[14px] font-semibold text-primary-foreground disabled:opacity-60">Resume now</button>
  );
  const error = err && <p role="alert" className="w-full text-[13px] text-[var(--haip-status-danger-fg)]">{err}</p>;

  if (banner) {
    if (autoUntil) return (
      <div role="status" className="flex flex-wrap items-center gap-2 rounded-[12px] border border-[var(--haip-status-danger-border)] bg-[var(--haip-status-danger-bg)] px-3 py-2">
        <div className="min-w-0 flex-1">
          <p className="text-[14px] font-medium">
            Instagram limited this account, so HAIP stopped automatic Instagram messages until {when(autoUntil)}. Messages you send yourself still go.
          </p>
          {q.data?.auto_pause_reason && <p className="mt-0.5 text-[13px] text-[var(--haip-fg-muted)]">{q.data.auto_pause_reason}</p>}
          <p className="mt-0.5 text-[13px] text-[var(--haip-fg-muted)]">Resume early only if Instagram shows no restriction in the app (Settings, Account status).</p>
        </div>
        {resume}
        {error}
      </div>
    );
    if (until) return (
      <div role="status" className="flex flex-wrap items-center gap-2 rounded-[12px] border border-[var(--haip-status-warning-border)] bg-[var(--haip-status-warning-bg)] px-3 py-2">
        <p className="min-w-0 flex-1 text-[14px] font-medium">All Instagram automations are paused until {when(until.toISOString())}.</p>
        {resume}
        {error}
      </div>
    );
    return <SendLimits data={q.data} />;
  }
  if (until || autoUntil) return null;
  return (
    <label className="inline-flex items-center gap-2 text-[14px]">
      <span className="sr-only">Pause all automations</span>
      <select value="" disabled={set.isPending || q.isLoading} onChange={e => { if (e.target.value) set.mutate(Number(e.target.value)); }}
        className="min-h-11 rounded-full border border-[var(--haip-border)] bg-[var(--haip-card)] px-4 text-[14.5px] font-medium">
        <option value="">Pause all…</option>
        {OPTIONS.map(([h, l]) => <option key={h} value={h}>Pause for {l}</option>)}
      </select>
      {err && <span role="alert" className="text-[13px] text-[var(--haip-status-danger-fg)]">{err}</span>}
    </label>
  );
}

/** One quiet line: how many automatic messages went out against the limits that keep the account safe. */
export function SendLimits({ data }: { data?: PauseState }) {
  if (!data || data.hourly_cap == null || data.daily_cap == null) return null;
  return (
    <p className="text-[13px] text-[var(--haip-fg-muted)]">
      Automatic messages: {data.sent_last_hour ?? 0} of {data.hourly_cap} in the last hour, {data.sent_today ?? 0} of {data.daily_cap} in the last 24 hours.
      {data.warm_up ? " Lower limits this week while the account settles in." : ""}
    </p>
  );
}
