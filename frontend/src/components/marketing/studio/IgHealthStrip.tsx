"use client";
// Compact live status strip for Instagram sending safety (ig_send_guard).
// Surfaces hourly/daily headroom, 7-day warmup status, and active manual or 24-hour auto-pause alerts.
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import api from "@/lib/api";
import { AlertTriangle, ShieldCheck } from "@/lib/icons";
import { StatusPill } from "@/components/ui/kit";
import { when } from "./types";

export interface IgGuardStatus {
  paused_until: string | null;
  auto_paused_until: string | null;
  auto_pause_reason: string | null;
  hourly_cap: number;
  daily_cap: number;
  warm_up: boolean;
  sent_last_hour: number;
  sent_today: number;
}

function Meter({ label, used, cap }: { label: string; used: number; cap: number }) {
  const pct = cap > 0 ? Math.min(100, Math.round((used / cap) * 100)) : 0;
  const tight = pct >= 85;
  return (
    <div className="flex min-w-[130px] flex-1 flex-col gap-1">
      <div className="flex items-baseline justify-between gap-2 text-xs">
        <span className="font-medium text-[var(--haip-fg-2)]">{label}</span>
        <span className={`tabular-nums font-semibold ${tight ? "text-[var(--haip-status-danger-fg)]" : "text-[var(--haip-fg)]"}`}>
          {used} / {cap}
        </span>
      </div>
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--haip-surface)]">
        <div
          className={`h-full rounded-full transition-all ${tight ? "bg-[var(--haip-status-danger-fg)]" : "bg-primary"}`}
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}

export function IgHealthStrip() {
  const q = useQuery<IgGuardStatus>({
    queryKey: ["ig-send-guard-status"],
    queryFn: () => api.get("/instagram/automations/pause").then(r => r.data),
    staleTime: 30_000,
    retry: false,
  });

  if (q.isLoading || q.isError || !q.data) return null;

  const d = q.data;
  const now = Date.now();
  const autoPaused = !!d.auto_paused_until && new Date(d.auto_paused_until).getTime() > now;
  const manualPaused = !!d.paused_until && new Date(d.paused_until).getTime() > now;
  const isPaused = autoPaused || manualPaused;
  const nearCap = d.sent_last_hour >= d.hourly_cap || d.sent_today >= d.daily_cap;

  const borderCls = isPaused
    ? "border-[var(--haip-status-danger-fg)] bg-[var(--haip-status-danger-bg)]"
    : "border-[var(--haip-border)] bg-[var(--haip-card)]";

  return (
    <aside
      aria-label="Instagram automation health"
      className={`flex flex-col gap-3 rounded-2xl border px-4 py-3 sm:flex-row sm:items-center sm:justify-between ${borderCls}`}
    >
      <div className="flex min-w-0 items-start gap-2.5 sm:items-center">
        {isPaused ? (
          <AlertTriangle size={18} className="mt-0.5 shrink-0 text-[var(--haip-status-danger-fg)] sm:mt-0" aria-hidden />
        ) : (
          <ShieldCheck size={18} className="mt-0.5 shrink-0 text-primary sm:mt-0" aria-hidden />
        )}
        <div className="min-w-0 space-y-0.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[13px] font-semibold text-[var(--haip-fg)]">IG automation health</span>
            {autoPaused ? (
              <StatusPill tone="danger">24h auto-pause active</StatusPill>
            ) : manualPaused ? (
              <StatusPill tone="warning">Paused manually</StatusPill>
            ) : nearCap ? (
              <StatusPill tone="warning">Cap reached</StatusPill>
            ) : (
              <StatusPill tone="success">Healthy</StatusPill>
            )}
            {d.warm_up && <StatusPill tone="info">7-day warmup caps</StatusPill>}
          </div>
          {autoPaused ? (
            <p className="text-xs text-[var(--haip-status-danger-fg)]">
              Paused until {when(d.auto_paused_until)}{d.auto_pause_reason ? ` · ${d.auto_pause_reason}` : ""}
            </p>
          ) : manualPaused ? (
            <p className="text-xs text-[var(--haip-fg-2)]">Paused until {when(d.paused_until)}</p>
          ) : (
            <p className="text-xs text-[var(--haip-fg-subtle)]">
              {d.warm_up
                ? "Lower limits active while Instagram warms up this account."
                : "Automatic spacing & rate-limit guards are active."}
            </p>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-4 sm:shrink-0 sm:justify-end">
        <Meter label="Hourly headroom" used={d.sent_last_hour} cap={d.hourly_cap} />
        <Meter label="Daily headroom" used={d.sent_today} cap={d.daily_cap} />
        <Link
          href="/dashboard/automations"
          className="inline-flex min-h-11 items-center text-xs font-semibold text-primary underline-offset-2 hover:underline sm:min-h-9"
        >
          Manage guards
        </Link>
      </div>
    </aside>
  );
}
