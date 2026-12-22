"use client";
// Reports > Daily report (GET /reports/lead-source-daily + /day; owner 22 Dec 2026, canvas board "Daily report"): every day of
// the month by the workspace's own sources, each with valid / invalid, and the people behind the day you pick. Excel = the
// same table. Sources are edited on their own screen (LeadSources). Phone: the day picker and that day's list (no wide table).
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useMutation, useQuery } from "@tanstack/react-query";
import api from "@/lib/api";
import { cn } from "@/lib/utils";
import { DOWNLOAD_TIMEOUT_MS, downloadErrorMessage, saveBlob, toBlob } from "@/lib/download";
import { useToast } from "@/components/ui/toast";
import { EmptyState, StatusPill } from "@/components/ui/kit";
import { ChevronLeft, ChevronRight, Download, SlidersHorizontal } from "@/lib/icons";
import { Legend, SplitBar, card, h2, link, longDay, n, pill, shortDay, weekday, type Source, type VI } from "./leads/ui";

export interface LeadSourceReport extends VI {
  month: string; label: string; data_through: string | null; leads: number;
  sources: Source[];
  days: { date: string; cells: Record<string, VI> | null; leads: number | null }[];
  totals: Record<string, VI>;
  notes: string[];
  by_ad?: { ad: string; valid: number; invalid: number; leads: number }[];
}
export interface LeadDay extends VI {
  date: string; total: number;
  reasons: { why: string; count: number }[];
  leads: {
    guest_id: string; inquiry_id: string | null; at: string; name: string | null; source: string; source_name: string; detail: string;
    valid: boolean; why: string | null; check_in: string | null; travel_said?: string | null; owner: string | null; reply_minutes: number | null;
  }[];
}
type Show = "all" | "valid" | "invalid";
const FIRST = 8;

/** "2026-12" moved by n months. */
export function shiftMonth(ym: string, by: number): string {
  const [y, m] = ym.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + by, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

export function whoAttended(r: Pick<LeadDay["leads"][number], "owner" | "reply_minutes">): string {
  if (r.reply_minutes == null) return "Nobody yet";
  const t = r.reply_minutes < 1 ? "at once" : r.reply_minutes < 60 ? `in ${r.reply_minutes} min` : r.reply_minutes < 1440 ? `in ${Math.round(r.reply_minutes / 60)} h` : `in ${Math.round(r.reply_minutes / 1440)} days`;
  return r.owner ? `${r.owner}, ${t}` : `Answered ${t}`;
}

/** What "Send this day" shares: counts only, never a guest's name or number. */
export function dayMessage(d: LeadDay): string {
  const bySource = new Map<string, number>();
  d.leads.forEach(l => bySource.set(l.source_name, (bySource.get(l.source_name) ?? 0) + 1));
  return [`Leads on ${longDay(d.date)}: ${d.total} (${d.valid} valid, ${d.invalid} invalid)`,
    ...[...bySource].map(([k, v]) => `${k}: ${v}`)].join("\n");
}

const sum = (v: VI | undefined, show: Show) => !v ? 0 : show === "valid" ? v.valid : show === "invalid" ? v.invalid : v.valid + v.invalid;

function Cell({ v, show }: { v: VI | undefined; show: Show }) {
  const total = sum(v, show);
  return (
    <span className="flex flex-col items-center gap-1">
      <span className={cn("tabular-nums", total ? "text-[var(--haip-fg)]" : "text-[var(--haip-fg-muted)]")}>{total}</span>
      {total > 0 && <SplitBar v={show === "valid" ? { valid: total, invalid: 0 } : show === "invalid" ? { valid: 0, invalid: total } : v!} max={total} className="!h-1 w-6" />}
    </span>
  );
}

function DayPanel({ date, today, onDate }: { date: string; today: string | null; onDate: (d: string) => void }) {
  const { toast } = useToast();
  const [all, setAll] = useState(false);
  const q = useQuery<LeadDay>({ queryKey: ["report-lead-day", date], queryFn: () => api.get("/reports/lead-source-daily/day", { params: { date } }).then(r => r.data), staleTime: 60_000 });
  const d = q.data;
  const step = (by: number) => { const x = new Date(`${date}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + by); onDate(x.toISOString().slice(0, 10)); setAll(false); };
  const send = async () => {
    const text = dayMessage(d!);
    try {
      if (navigator.share) await navigator.share({ text });
      else { await navigator.clipboard.writeText(text); toast({ variant: "success", title: "Copied. Paste it where you want to send it." }); }
    } catch { /* the share sheet was closed */ }
  };
  const max = d ? Math.max(1, ...d.reasons.map(r => r.count)) : 1;
  const shown = d ? (all ? d.leads : d.leads.slice(0, FIRST)) : [];
  return (
    <section className={card} aria-label={longDay(date)}>
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3">
        <h2 className={h2}>{longDay(date)}</h2>
        <span className="flex flex-wrap gap-2">
          <button type="button" className={pill} onClick={() => step(-1)}>Day before</button>
          <button type="button" className={pill} disabled={!!today && date >= today} onClick={() => step(1)}>Day after</button>
          <button type="button" className={pill} disabled={!d?.total} onClick={send}>Send this day</button>
        </span>
      </div>
      {q.isPending ? <div aria-busy="true" className="h-40 animate-pulse rounded-xl bg-[var(--haip-surface)]" /> : q.isError || !d ? (
        <EmptyState title="Couldn't load this day" hint="Check your connection and try again." action={<button type="button" onClick={() => q.refetch()} className={pill}>Try again</button>} />
      ) : d.total === 0 ? <p className="py-6 text-center text-[14px] text-[var(--haip-fg-muted)]">No leads came on this day.</p> : (
        <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,2.5fr)]">
          <div>
            <p><b className="font-[family-name:var(--font-display)] text-[56px] leading-none tabular-nums text-[var(--haip-fg)]">{n(d.total)}</b> <span className="text-[15px] text-[var(--haip-fg-2)]">{d.total === 1 ? "lead" : "leads"}</span></p>
            <SplitBar v={d} max={d.total} className="mt-3 h-6" />
            <p className="mt-2 text-[14px] text-[var(--haip-fg-2)]">{n(d.valid)} valid, {n(d.invalid)} invalid</p>
            {d.reasons.length > 0 && (
              <>
                <p className="mt-4 text-[13.5px] font-semibold text-[var(--haip-fg)]">Why invalid</p>
                <ul className="mt-1 grid gap-2">
                  {d.reasons.map(r => (
                    <li key={r.why} className="grid grid-cols-[minmax(0,10rem)_minmax(0,1fr)_1.5rem] items-center gap-2 text-[13.5px] text-[var(--haip-fg-2)]">
                      <span className="truncate">{r.why}</span>
                      <SplitBar v={{ valid: 0, invalid: r.count }} max={max} className="!h-3" />
                      <span className="text-right font-semibold tabular-nums">{r.count}</span>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
          <div className="min-w-0">
            <ul>
              {shown.map(l => (
                <li key={l.guest_id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-0.5 border-t border-[var(--haip-border)] py-2.5 md:grid-cols-[4.5rem_minmax(0,1fr)_minmax(0,11rem)_5rem_minmax(0,9rem)_minmax(0,8rem)]">
                  <span className="hidden text-[13.5px] text-[var(--haip-fg-muted)] md:block">{new Date(l.at).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" })}</span>
                  <span className="min-w-0 truncate text-[14px] font-semibold text-[var(--haip-fg)]">
                    {l.inquiry_id ? <Link href={`/dashboard/leads/${l.inquiry_id}`} className="hover:underline">{l.name || "Unnamed"}</Link> : l.name || "Unnamed"}
                  </span>
                  <span className="order-3 col-span-2 min-w-0 md:order-none md:col-span-1">
                    <span className="block truncate text-[13.5px] text-[var(--haip-fg)]">{l.source_name}</span>
                    <span className="block truncate text-[12.5px] text-[var(--haip-fg-muted)]">{l.detail}</span>
                  </span>
                  <span><StatusPill tone={l.valid ? "success" : "danger"}>{l.valid ? "Valid" : "Invalid"}</StatusPill></span>
                  <span className="order-4 text-[13px] text-[var(--haip-fg-2)] md:order-none">{l.valid ? (l.check_in ? `Travel ${shortDay(l.check_in)}` : l.travel_said ? `Travel ${l.travel_said}` : "No travel date yet") : l.why}</span>
                  <span className={cn("order-4 text-right text-[13px] md:order-none md:text-left", l.reply_minutes == null ? "font-semibold text-[var(--haip-accent-ink)]" : "text-[var(--haip-fg-2)]")}>{whoAttended(l)}</span>
                </li>
              ))}
            </ul>
            {!all && d.leads.length > FIRST && <button type="button" className={cn(link, "min-h-11 text-[14px]")} onClick={() => setAll(true)}>Show all {n(d.total)}</button>}
          </div>
        </div>
      )}
    </section>
  );
}

export function LeadSourceDaily({ date, onDate, onSources }: { date?: string | null; onDate?: (d: string | null) => void; onSources?: () => void }) {
  const { toast } = useToast();
  const [month, setMonth] = useState<string | null>(date ? date.slice(0, 7) : null);
  const [picked, setPicked] = useState<string | null>(date ?? null);
  const [show, setShow] = useState<Show>("all");
  const q = useQuery<LeadSourceReport>({
    queryKey: ["report-lead-source", month ?? "now"],
    queryFn: () => api.get("/reports/lead-source-daily", { params: month ? { month } : {} }).then(r => r.data),
    staleTime: 60_000,
  });
  const r = q.data;
  const current = r?.month ?? month;
  const days = r?.days.filter(d => d.cells) ?? [];
  // Open on the latest days: the month is usually wider than the screen.
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => { if (scroller.current) scroller.current.scrollLeft = scroller.current.scrollWidth; }, [r?.month, days.length]);
  const day = picked && days.some(d => d.date === picked) ? picked : r?.data_through ?? null;
  const pick = (d: string) => { setPicked(d); setMonth(d.slice(0, 7)); onDate?.(d); };
  const excel = useMutation({
    mutationFn: async () => {
      try {
        const res = await api.get("/reports/lead-source-daily.xlsx", { params: { month: current }, responseType: "blob", timeout: DOWNLOAD_TIMEOUT_MS });
        return await saveBlob(toBlob(res.data, String(res.headers?.["content-type"] ?? "")), `lead-source-${current}.xlsx`);
      } catch (e) {
        throw new Error(await downloadErrorMessage(e));
      }
    },
    onError: e => toast({ title: "No download", description: (e as Error).message, variant: "error" }),
  });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div role="group" aria-label="Which leads" className="flex gap-1 rounded-full border border-[var(--haip-border)] bg-[var(--haip-card)] p-1">
          {([["all", "All leads"], ["valid", "Valid only"], ["invalid", "Invalid only"]] as const).map(([v, l]) => (
            <button key={v} type="button" aria-pressed={show === v} onClick={() => setShow(v)}
              className={cn("min-h-11 rounded-full px-3.5 text-[14px] font-semibold md:min-h-9", show === v ? "bg-primary text-primary-foreground" : "text-[var(--haip-fg-2)]")}>{l}</button>
          ))}
        </div>
        <span className="flex-1" />
        <Legend />
        <span className="flex items-center gap-1">
          <button type="button" className={cn(pill, "w-11 px-0 md:w-10")} aria-label="Previous month" disabled={!current} onClick={() => { if (current) { setMonth(shiftMonth(current, -1)); setPicked(null); } }}><ChevronLeft size={16} /></button>
          <span className="min-w-28 text-center text-[14px] font-semibold text-[var(--haip-fg)]">{r?.label ?? "…"}</span>
          <button type="button" className={cn(pill, "w-11 px-0 md:w-10")} aria-label="Next month" disabled={!current} onClick={() => { if (current) { setMonth(shiftMonth(current, 1)); setPicked(null); } }}><ChevronRight size={16} /></button>
        </span>
        <button type="button" className={pill} onClick={onSources}><SlidersHorizontal size={16} aria-hidden />Edit sources</button>
        <button type="button" className={pill} disabled={!r || excel.isPending} onClick={() => excel.mutate()}><Download size={16} aria-hidden />{excel.isPending ? "Preparing…" : "Excel"}</button>
      </div>

      {q.isPending ? <div aria-busy="true" className="h-72 animate-pulse rounded-[16px] bg-[var(--haip-surface)]" /> : q.isError || !r ? (
        <EmptyState title="Couldn't load the report" hint="Check your connection and try again."
          action={<button type="button" onClick={() => q.refetch()} className={pill}>Try again</button>} />
      ) : days.length === 0 ? <EmptyState title={`No days to show for ${r.label} yet`} /> : (
        <>
          <section className={cn(card, "!p-0")} aria-label={`${r.label}, each day by source`}>
            <p className="px-4 pt-3 text-[13px] text-[var(--haip-fg-muted)] sm:px-6">
              {n(r.leads)} leads · {n(r.valid)} valid · {n(r.invalid)} invalid
            </p>
            {/* Phone: pick a day; its people are below. */}
            <label className="flex items-center justify-between gap-3 px-4 py-3 text-[14px] md:hidden">
              <span className="font-semibold">Day</span>
              <select value={day ?? ""} onChange={e => pick(e.target.value)} aria-label="Day"
                className="h-11 min-w-0 rounded-xl border border-[var(--haip-border)] bg-[var(--haip-card)] px-3 text-[16px]">
                {[...days].reverse().map(d => <option key={d.date} value={d.date}>{weekday(d.date)} {shortDay(d.date)} · {d.cells && Object.values(d.cells).reduce((a, v) => a + sum(v, show), 0)}</option>)}
              </select>
            </label>
            <div ref={scroller} className="relative hidden overflow-x-auto px-6 py-3 md:block">
              <table className="w-full border-collapse text-[14px]">
                <thead>
                  <tr>
                    <th className="sticky left-0 z-10 bg-[var(--haip-card)]" />
                    {days.map(d => (
                      <th key={d.date} scope="col" className="p-0">
                        <button type="button" aria-pressed={d.date === day} onClick={() => pick(d.date)}
                          className={cn("flex min-h-12 w-9 flex-col items-center justify-center rounded-t-[10px] text-[12px] font-normal",
                            d.date === day ? "bg-primary text-primary-foreground" : "text-[var(--haip-fg-muted)]")}>
                          <span className={cn((weekday(d.date) === "Sat" || weekday(d.date) === "Sun") && "font-bold")}>{weekday(d.date)}</span>
                          <span className={cn("text-[14px] font-semibold", d.date !== day && "text-[var(--haip-fg)]")}>{Number(d.date.slice(8))}</span>
                        </button>
                      </th>
                    ))}
                    <th scope="col" className="sticky right-0 z-10 bg-[var(--haip-card)] px-3 text-right text-[12px] font-semibold text-[var(--haip-fg)]">Total</th>
                  </tr>
                </thead>
                <tbody>
                  {[...r.sources.map(s => ({ key: s.key, name: s.name })), { key: "", name: "All leads" }].map(s => (
                    <tr key={s.key || "all"} className={cn("border-t border-[var(--haip-border)]", !s.key && "border-t-2")}>
                      <th scope="row" className="sticky left-0 z-10 min-w-32 bg-[var(--haip-card)] py-2 pr-4 text-left font-semibold text-[var(--haip-fg)]">{s.name}</th>
                      {days.map(d => {
                        const v = s.key ? d.cells![s.key] : Object.values(d.cells!).reduce<VI>((a, x) => ({ valid: a.valid + x.valid, invalid: a.invalid + x.invalid }), { valid: 0, invalid: 0 });
                        return <td key={d.date} className={cn("px-0 py-2 text-center", d.date === day && "bg-[var(--haip-primary-tint)]")}><Cell v={v} show={show} /></td>;
                      })}
                      <td className="sticky right-0 z-10 bg-[var(--haip-card)] px-3 text-right font-bold tabular-nums text-[var(--haip-fg)]">
                        {n(s.key ? sum(r.totals[s.key], show) : sum(r, show))}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {!!r.by_ad?.length && (
              <div className="border-t border-[var(--haip-border)] px-4 py-3 sm:px-6">
                <p className="text-[13.5px] font-semibold text-[var(--haip-fg)]">Leads by ad</p>
                <ul className="mt-1 grid gap-1">
                  {r.by_ad.map(a => <li key={a.ad} className="flex justify-between gap-3 text-[13.5px] text-[var(--haip-fg-2)]"><span className="min-w-0 truncate">{a.ad}</span><span className="shrink-0 tabular-nums">{a.leads} · {a.valid} valid</span></li>)}
                </ul>
              </div>
            )}
          </section>
          {day && <DayPanel key={day} date={day} today={r.data_through} onDate={pick} />}
        </>
      )}
    </div>
  );
}
