"use client";
// Building blocks of the Reports tabs (spec 3.6, Dec 2026). Every number is a tile that names its period, compares with the
// period before, and opens the list behind it; every card has an Export button. Charts are one-hue bar lists (dataviz rules:
// magnitude = one hue, value text in text tokens, a native tooltip and a screen-reader label on every bar).
import { useState, type ComponentType, type ReactNode } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import api from "@/lib/api";
import { cn, formatINR } from "@/lib/utils";
import { DOWNLOAD_TIMEOUT_MS, downloadErrorMessage, saveBlob, toBlob } from "@/lib/download";
import { ArrowDownRight, ArrowUpRight, Download, Loader2, Lock, Minus, RefreshCw } from "@/lib/icons";
import { Card, CardHeader, EmptyState, KPI_TONE, type KpiTone } from "@/components/ui/kit";

export type Unit = "count" | "money" | "pct" | "days" | "seconds" | "nights" | "score" | "ratio";

export interface Metric {
  key: string; label: string; unit: Unit; restricted: boolean;
  value: number | null; previous: number | null;
  change: { pct?: number; points?: number; direction: "up" | "down" | "neutral" } | null;
  lower_is_better?: boolean; href: string; basis: string;
}
export interface Period { from: string; to: string; previous: { from: string; to: string } }

const D = (iso: string) => new Date(`${iso}T00:00:00`);
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "12 Sep" or "1 to 10 Sep" (dates are IST calendar days from the server). */
export function periodLabel(from: string, to: string): string {
  const f = D(from), t = D(to);
  const day = (d: Date) => `${d.getDate()} ${MONTHS[d.getMonth()]}`;   // not toLocaleDateString: en-IN writes "Sept"
  if (from === to) return day(f);
  if (f.getMonth() === t.getMonth() && f.getFullYear() === t.getFullYear()) return `${f.getDate()} to ${day(t)}`;
  return `${day(f)} to ${day(t)}`;
}

function duration(s: number): string {
  if (s < 60) return `${Math.round(s)}s`;
  if (s < 3600) return `${Math.round(s / 60)}m`;
  const h = Math.floor(s / 3600), m = Math.round((s % 3600) / 60);
  return m ? `${h}h ${m}m` : `${h}h`;
}

export function fmt(v: number | null | undefined, unit: Unit): string {
  if (v == null) return "No data";
  switch (unit) {
    case "money": return formatINR(v);
    case "pct": return `${v}%`;
    case "days": return `${v} ${v === 1 ? "day" : "days"}`;
    case "seconds": return duration(v);
    case "ratio": return `${v}x`;
    default: return v.toLocaleString("en-IN");
  }
}

/** The comparison line: an arrow and the change, or the previous figure when there is no fair change to show. */
function Change({ m, prev }: { m: Metric; prev: string }) {
  if (!m.change) {
    return <span className="text-[11.5px] text-[var(--haip-fg-subtle)]">{m.previous == null ? `No figure for ${prev}` : `${prev}: ${fmt(m.previous, m.unit)}`}</span>;
  }
  const { direction } = m.change;
  const good = direction === "neutral" ? null : (direction === "up") !== !!m.lower_is_better;
  const Icon = direction === "up" ? ArrowUpRight : direction === "down" ? ArrowDownRight : Minus;
  const amount = m.change.points != null ? `${m.change.points > 0 ? "+" : ""}${m.change.points} pts` : `${(m.change.pct ?? 0) > 0 ? "+" : ""}${m.change.pct}%`;
  return (
    <span className="flex min-w-0 items-center gap-1 text-[11.5px]">
      <span className={cn("inline-flex items-center gap-0.5 font-bold tabular-nums",
        good === null ? "text-[var(--haip-fg-subtle)]" : good ? "text-[var(--haip-status-success-fg)]" : "text-[var(--haip-status-danger-fg)]")}>
        <Icon size={12} aria-hidden />{amount}
      </span>
      <span className="truncate text-[var(--haip-fg-subtle)]">vs {prev}</span>
    </span>
  );
}

/** One number: domain colour, label, value, the comparison, and a tap through to the list behind it. */
export function ReportTile({ m, tone, icon: Icon, prev }: { m: Metric; tone: KpiTone; icon: ComponentType<{ size?: number; className?: string }>; prev: string }) {
  const t = KPI_TONE[tone];
  return (
    <Link href={m.href} title={m.basis}
      aria-label={m.restricted ? `${m.label}: hidden for your role` : `${m.label}: ${fmt(m.value, m.unit)}. ${m.basis}`}
      className={cn("@container flex min-w-0 flex-col gap-1 rounded-[14px] border px-3 py-2 text-[var(--haip-fg)] transition-transform duration-150 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50", t.card)}>
      <span className={cn("flex min-h-[22px] min-w-0 items-center gap-1.5 text-[12px] font-bold", t.ink)}>
        <Icon size={14} className="shrink-0" aria-hidden /><span className="truncate">{m.label}</span>
      </span>
      {m.restricted ? (
        <span className="flex items-center gap-1.5 text-[14px] font-semibold text-[var(--haip-fg-subtle)]"><Lock size={13} aria-hidden />Hidden for your role</span>
      ) : (
        <>
          <span className="whitespace-nowrap font-[family-name:var(--font-display)] text-[clamp(18px,12cqi,28px)] font-bold leading-none tabular-nums tracking-[-0.01em]">
            {fmt(m.value, m.unit)}
          </span>
          <Change m={m} prev={prev} />
        </>
      )}
    </Link>
  );
}

export function TileGrid({ metrics, tone, icons, prev }: {
  metrics: Metric[]; tone: KpiTone | ((m: Metric) => KpiTone); prev: string;
  icons: Record<string, ComponentType<{ size?: number; className?: string }>>;
}) {
  return (
    <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,10.5rem),1fr))] gap-2">
      {metrics.map(m => (
        <ReportTile key={m.key} m={m} prev={prev} tone={typeof tone === "function" ? tone(m) : tone} icon={icons[m.key] ?? icons.default} />
      ))}
    </div>
  );
}

/** Downloads the matching export from the existing report catalog (GET /reports/export) for the period on screen. Offered only
 *  when this person's catalog has that report. */
export function ExportButton({ report, period }: { report?: string; period: Period }) {
  const catalog = useQuery<{ id: string }[]>({ queryKey: ["reports-catalog"], queryFn: () => api.get("/reports/catalog").then(r => r.data), staleTime: 5 * 60_000 });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!report || !catalog.data?.some(r => r.id === report)) return null;
  async function run() {
    setBusy(true); setError(null);
    try {
      const res = await api.get("/reports/export", { params: { report_id: report, date_from: period.from, date_to: period.to, format: "xlsx" },
        responseType: "blob", timeout: DOWNLOAD_TIMEOUT_MS });
      await saveBlob(toBlob(res.data, String(res.headers?.["content-type"] ?? "")), `${report}-${period.from}-to-${period.to}.xlsx`);
    } catch (e) {
      setError(await downloadErrorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <span className="flex items-center gap-2">
      {error && <span role="alert" className="text-[12px] text-[var(--haip-status-danger-fg)]">{error}</span>}
      <button type="button" onClick={run} disabled={busy}
        className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-[var(--haip-border)] bg-[var(--haip-card)] px-3 text-[13px] font-semibold text-[var(--haip-fg-2)] transition-transform active:scale-[0.97] disabled:opacity-50 md:min-h-9 [@media(hover:hover)]:hover:bg-[var(--haip-surface)]">
        {busy ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <Download size={14} aria-hidden />}Export
      </button>
    </span>
  );
}

export function Section({ title, description, actions, children, className }: { title: ReactNode; description?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <Card className={className}>
      <CardHeader tone="plain" title={title} description={description} actions={actions} />
      <div className="px-4 pb-4 pt-2 sm:px-5">{children}</div>
    </Card>
  );
}

const BAR: Record<KpiTone, string> = {
  lead: "fill-[var(--haip-dom-lead-ink)]", call: "fill-[var(--haip-dom-call-ink)]", book: "fill-[var(--haip-dom-book-ink)]",
};

export interface BarRow { key: string; label: ReactNode; value: number; text?: string; href?: string; tip: string; muted?: boolean }

/** A one-hue horizontal bar list (funnel stages, sources, reasons). Each row opens its list; the value is written in text ink. */
export function BarList({ rows, tone, label, empty }: { rows: BarRow[]; tone: KpiTone; label: string; empty: string }) {
  if (!rows.length) return <p className="py-6 text-center text-[13px] text-[var(--haip-fg-subtle)]">{empty}</p>;
  const max = Math.max(1, ...rows.map(r => r.value));
  return (
    <ul aria-label={label} className="flex flex-col">
      {rows.map(r => {
        const inner = (
          <>
            <span className="flex items-baseline justify-between gap-3 text-[13px]">
              <span className="min-w-0 truncate text-[var(--haip-fg-2)]">{r.label}</span>
              <span className="shrink-0 font-semibold tabular-nums text-[var(--haip-fg)]">{r.text ?? r.value.toLocaleString("en-IN")}</span>
            </span>
            {/* geometry in SVG attributes, not inline styles (kit rule) */}
            <svg viewBox="0 0 100 8" preserveAspectRatio="none" className="mt-1 block h-2 w-full" aria-hidden>
              <rect x="0" y="0" width="100" height="8" rx="4" className="fill-[var(--haip-surface)]" />
              <rect x="0" y="0" height="8" rx="4" width={Math.max(r.value > 0 ? 2 : 0, (r.value / max) * 100)}
                className={cn(BAR[tone], r.muted && "opacity-40")} />
            </svg>
          </>
        );
        return (
          <li key={r.key} title={r.tip}>
            {r.href ? (
              <Link href={r.href} aria-label={r.tip}
                className="block rounded-lg px-1 py-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 max-md:min-h-11 [@media(hover:hover)]:hover:bg-[var(--haip-surface)]">{inner}</Link>
            ) : <div className="px-1 py-2" aria-label={r.tip}>{inner}</div>}
          </li>
        );
      })}
    </ul>
  );
}

/** Loading, error (with the cause and a retry) and "not allowed" states shared by every tab. */
export function TabState({ q, children }: { q: { isLoading: boolean; isError: boolean; error: unknown; refetch: () => void }; children: ReactNode }) {
  if (q.isLoading) {
    return (
      <div aria-busy="true" className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,10.5rem),1fr))] gap-2">
        {Array.from({ length: 6 }).map((_, i) => <div key={i} className="h-[84px] animate-pulse rounded-[14px] bg-[var(--haip-surface)]" />)}
      </div>
    );
  }
  if (q.isError) {
    const status = (q.error as { response?: { status?: number } })?.response?.status;
    return (
      <Card>
        <EmptyState title={status === 403 ? "This report isn't open to your role" : "Couldn't load this report"}
          hint={status === 403 ? "Ask the owner to add it to your role in Settings, Roles and permissions." : "The server didn't answer. Check your connection, then try again."}
          action={status === 403 ? undefined : (
            <button type="button" onClick={() => q.refetch()} className="inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground active:scale-[0.97]">
              <RefreshCw size={14} aria-hidden />Try again
            </button>
          )} />
      </Card>
    );
  }
  return <>{children}</>;
}
