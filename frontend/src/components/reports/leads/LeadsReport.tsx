"use client";
// Reports > Leads (GET /reports/leads; owner 22 Dec 2026, canvas board "Leads"): how many leads came, how many are valid and
// why the rest are not, who is still waiting, where they came from (the workspace's own sources) and each day of the month.
// Phone: the same in one column.
import { useState } from "react";
import Link from "next/link";
import { useMutation, useQuery } from "@tanstack/react-query";
import api from "@/lib/api";
import { cn } from "@/lib/utils";
import { DOWNLOAD_TIMEOUT_MS, downloadErrorMessage, saveBlob, toBlob } from "@/lib/download";
import { useToast } from "@/components/ui/toast";
import { EmptyState } from "@/components/ui/kit";
import { Download } from "@/lib/icons";
import { Column, Legend, SplitBar, card, h2, link, n, pill, shortDay, type Source, type VI } from "./ui";

export interface LeadsSummary extends VI {
  from: string; to: string; total: number;
  previous: { from: string; to: string; total: number };
  reasons: { why: string; count: number }[];
  attended: number; waiting: number; missed_not_counted: number;
  sources: (Source & VI & { total: number; trend: (VI & { date: string })[] })[];
  month_days: (VI & { date: string })[];
}

const PRESETS = [["today", "Today"], ["yesterday", "Yesterday"], ["last_7d", "Last 7 days"], ["this_month", "This month"], ["custom", "Pick dates"]] as const;
type Preset = (typeof PRESETS)[number][0];
const BEFORE: Record<Preset, string> = { today: "yesterday", yesterday: "the day before", last_7d: "the 7 days before", this_month: "the same days last month", custom: "the days before" };
const TITLE: Record<Preset, string> = { today: "Leads today", yesterday: "Leads yesterday", last_7d: "Leads, last 7 days", this_month: "Leads this month", custom: "Leads" };

/** "2 more than yesterday" / "Same as yesterday" / "3 fewer than the 7 days before". */
export function comparison(total: number, previous: number, before: string): string {
  const d = total - previous;
  return d === 0 ? `Same as ${before}` : `${n(Math.abs(d))} ${d > 0 ? "more" : "fewer"} than ${before}`;
}

export function LeadsReport({ onOpen }: { onOpen: (tab: string, date?: string) => void }) {
  const { toast } = useToast();
  const [preset, setPreset] = useState<Preset>("today");
  const [range, setRange] = useState({ from: "", to: "" });
  const custom = preset === "custom" && range.from && range.to;
  const q = useQuery<LeadsSummary>({
    queryKey: ["report-leads", preset, custom ? range : null],
    queryFn: () => api.get("/reports/leads", { params: custom ? { from: range.from, to: range.to } : { preset: preset === "custom" ? "this_month" : preset } }).then(r => r.data),
    staleTime: 60_000,
    refetchInterval: preset === "today" ? 120_000 : false,
  });
  const d = q.data;
  const excel = useMutation({
    mutationFn: async () => {
      const month = d!.to.slice(0, 7);
      try {
        const res = await api.get("/reports/lead-source-daily.xlsx", { params: { month }, responseType: "blob", timeout: DOWNLOAD_TIMEOUT_MS });
        return await saveBlob(toBlob(res.data, String(res.headers?.["content-type"] ?? "")), `leads-${month}.xlsx`);
      } catch (e) {
        throw new Error(await downloadErrorMessage(e));
      }
    },
    onError: e => toast({ title: "No download", description: (e as Error).message, variant: "error" }),
  });
  const max = d ? Math.max(1, ...d.sources.map(s => s.total)) : 1;
  const trendMax = d ? Math.max(1, ...d.sources.flatMap(s => s.trend.map(t => t.valid + t.invalid))) : 1;
  const dayMax = d ? Math.max(1, ...d.month_days.map(t => t.valid + t.invalid)) : 1;
  const month = d?.month_days.length ? `${d.month_days.length > 1 ? `${Number(d.month_days[0].date.slice(8))} to ` : ""}${shortDay(d.to)}` : "";

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div role="group" aria-label="Period" className="flex max-w-full gap-1 overflow-x-auto rounded-full border border-[var(--haip-border)] bg-[var(--haip-card)] p-1">
          {PRESETS.map(([v, l]) => (
            <button key={v} type="button" aria-pressed={preset === v} onClick={() => setPreset(v)}
              className={cn("min-h-11 shrink-0 rounded-full px-4 text-[14px] font-semibold md:min-h-9", preset === v ? "bg-primary text-primary-foreground" : "text-[var(--haip-fg-2)]")}>
              {l}
            </button>
          ))}
        </div>
        {preset === "custom" && (
          <span className="flex flex-wrap items-center gap-2">
            <input type="date" aria-label="From" value={range.from} onChange={e => setRange(r => ({ ...r, from: e.target.value }))}
              className="h-11 rounded-xl border border-[var(--haip-border)] bg-[var(--haip-card)] px-3 text-[16px]" />
            <input type="date" aria-label="To" value={range.to} onChange={e => setRange(r => ({ ...r, to: e.target.value }))}
              className="h-11 rounded-xl border border-[var(--haip-border)] bg-[var(--haip-card)] px-3 text-[16px]" />
          </span>
        )}
        <span className="flex-1" />
        {d && <span className="text-[13.5px] text-[var(--haip-fg-muted)]">{d.from === d.to ? shortDay(d.to) : `${shortDay(d.from)} to ${shortDay(d.to)}`}</span>}
        <button type="button" className={pill} disabled={!d || excel.isPending} onClick={() => excel.mutate()}>
          <Download size={16} aria-hidden />{excel.isPending ? "Preparing…" : "Excel"}
        </button>
      </div>

      {q.isPending ? <div aria-busy="true" className="h-72 animate-pulse rounded-[16px] bg-[var(--haip-surface)]" /> : q.isError || !d ? (
        <EmptyState title="Couldn't load the leads" hint="Check your connection and try again."
          action={<button type="button" onClick={() => q.refetch()} className={pill}>Try again</button>} />
      ) : (
        <>
          <section className={card} aria-label={TITLE[preset]}>
            <div className="grid gap-4 lg:grid-cols-[minmax(0,14rem)_minmax(0,1fr)_minmax(0,16rem)] lg:items-center lg:gap-8">
              <div>
                <p className="text-[14px] text-[var(--haip-fg-muted)]">{TITLE[preset]}</p>
                <p className="font-[family-name:var(--font-display)] text-[72px] font-bold leading-none tabular-nums text-[var(--haip-fg)] sm:text-[96px]">{n(d.total)}</p>
                <p className="mt-1 text-[14px] text-[var(--haip-fg-2)]">{comparison(d.total, d.previous.total, BEFORE[preset])}</p>
              </div>
              <div className="min-w-0">
                <div className="flex items-baseline justify-between pb-2 text-[15px] text-[var(--haip-fg-2)]">
                  <span><b className="font-[family-name:var(--font-display)] text-[30px] tabular-nums text-[var(--haip-fg)]">{n(d.valid)}</b> valid</span>
                  <span><b className="font-[family-name:var(--font-display)] text-[30px] tabular-nums text-[var(--haip-fg)]">{n(d.invalid)}</b> invalid</span>
                </div>
                <SplitBar v={d} max={d.total} className="h-7" />
                {d.invalid > 0 && (
                  <p className="mt-2 text-[14px] text-[var(--haip-fg-2)]">
                    Why invalid: {d.reasons.map(r => `${r.count} ${r.why.charAt(0).toLowerCase()}${r.why.slice(1)}`).join(", ")}.{" "}
                    <Link href="/dashboard/settings/lead-rules" className={link}>Change the rule</Link>
                  </p>
                )}
              </div>
              {d.total > 0 && (
                <div className={cn("rounded-[14px] p-4", d.waiting ? "bg-[var(--haip-accent-light)] text-[var(--haip-accent-ink)]" : "bg-[var(--haip-primary-tint)] text-[var(--haip-fg)]")}>
                  <p className="font-[family-name:var(--font-display)] text-[30px] font-bold leading-tight">{d.waiting ? `${n(d.waiting)} waiting` : "All attended"}</p>
                  <p className="mt-1 text-[14px] text-[var(--haip-fg-2)]">
                    {d.waiting ? `No person has replied or called yet. ${n(d.attended)} of the ${n(d.total)} are attended.` : "A person has replied or called every one."}
                  </p>
                  {d.waiting > 0 && <Link href="/dashboard/leads" className="mt-2 inline-flex min-h-11 items-center font-semibold underline underline-offset-2">Open Leads</Link>}
                </div>
              )}
            </div>
            <p className="mt-4 border-t border-[var(--haip-border)] pt-3 text-[13.5px] text-[var(--haip-fg-2)]">
              Each person is counted once, on any channel.
              {d.missed_not_counted > 0 && ` ${n(d.missed_not_counted)} missed ${d.missed_not_counted === 1 ? "call is" : "calls are"} not counted until someone talks.`}{" "}
              <button type="button" className={link} onClick={() => onOpen("lead_check")}>How HAIP decides</button>
            </p>
          </section>

          <section className={card} aria-label="Where they came from">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3">
              <h2 className={h2}>Where they came from</h2>
              <span className="flex items-center gap-3">
                <Legend />
                <button type="button" className={pill} onClick={() => onOpen("sources")}>Edit sources</button>
              </span>
            </div>
            {month && <p aria-hidden className="hidden text-right text-[12px] text-[var(--haip-fg-muted)] md:block">{month}</p>}
            <ul>
              {d.sources.map(s => (
                <li key={s.key} className="grid grid-cols-[minmax(0,7rem)_minmax(0,1fr)_2rem] items-center gap-x-3 border-t border-[var(--haip-border)] py-2.5 sm:grid-cols-[minmax(0,13rem)_minmax(0,1fr)_2.5rem_5.5rem] md:grid-cols-[minmax(0,13rem)_minmax(0,1fr)_2.5rem_5.5rem_9rem]">
                  <span className="min-w-0">
                    <span className="block truncate text-[14px] font-semibold text-[var(--haip-fg)]">{s.name}</span>
                    <span className="hidden truncate text-[13px] text-[var(--haip-fg-muted)] sm:block">{s.hint}</span>
                  </span>
                  <SplitBar v={s} max={max} />
                  <span className="text-right font-[family-name:var(--font-display)] text-[22px] font-bold tabular-nums text-[var(--haip-fg)]">{n(s.total)}</span>
                  <span className="hidden text-[13px] text-[var(--haip-fg-muted)] sm:block">{s.total ? `${n(s.valid)} valid` : "None"}</span>
                  <span className="hidden items-end gap-px md:flex" role="img" aria-label={`${s.name}, each day ${month}`}>
                    {s.trend.map(t => <Column key={t.date} v={t} max={trendMax} className="h-8 flex-1" />)}
                  </span>
                </li>
              ))}
            </ul>
          </section>

          <section className={card} aria-label="Each day this month">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className={h2}><span className="sm:hidden">Last 7 days</span><span className="max-sm:hidden">Each day this month</span></h2>
              <Legend />
            </div>
            <p className="pb-3 text-[14px] text-[var(--haip-fg-2)]">
              {n(d.month_days.reduce((a, t) => a + t.valid + t.invalid, 0))} leads: {n(d.month_days.reduce((a, t) => a + t.valid, 0))} valid,{" "}
              {n(d.month_days.reduce((a, t) => a + t.invalid, 0))} invalid. Click a day to open its report.
            </p>
            <div className="flex items-end gap-0.5 sm:gap-2">
              {d.month_days.map((t, i) => (
                <button key={t.date} type="button" onClick={() => onOpen("lead_source", t.date)}
                  aria-label={`${shortDay(t.date)}: ${t.valid + t.invalid} leads, ${t.valid} valid`}
                  className={cn("flex min-w-0 flex-1 flex-col items-center gap-1 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50 [@media(hover:hover)]:hover:bg-[var(--haip-surface)]", i < d.month_days.length - 7 && "max-sm:hidden")}>
                  <span className="hidden text-[12px] font-semibold tabular-nums text-[var(--haip-fg)] sm:block">{t.valid + t.invalid || ""}</span>
                  <Column v={t} max={dayMax} className="h-40" />
                  <span className="text-[11px] tabular-nums text-[var(--haip-fg-muted)]">{Number(t.date.slice(8))}</span>
                </button>
              ))}
            </div>
          </section>
        </>
      )}
    </div>
  );
}
