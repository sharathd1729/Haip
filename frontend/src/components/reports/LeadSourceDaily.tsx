"use client";
// Reports > Lead source (16 Dec 2026, the owner's "Daily Lead Report - Lead Source Wise" sheet). GET /reports/lead-source-daily
// (lead_source_daily): per IST day of a month, Campaign / Portals / Organic / Social media x Valid / Invalid + # Leads, a Total
// row, and which sources count in each group. Excel = the same sheet. "Sources" = which source counts where (owner/manager).
// Phone: group totals, then one row per day (no wide table).
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import api from "@/lib/api";
import { DOWNLOAD_TIMEOUT_MS, downloadErrorMessage, saveBlob, toBlob } from "@/lib/download";
import { useToast } from "@/components/ui/toast";
import { Card, CardBody, CardHeader, Drawer, EmptyState } from "@/components/ui/kit";
import { ChevronLeft, ChevronRight, Download, SlidersHorizontal } from "@/lib/icons";

type GroupKey = "campaign" | "portals" | "organic" | "social";
interface Cell { valid: number; invalid: number }
interface Day { date: string; groups: Record<GroupKey, Cell> | null; leads: number | null }
export interface LeadSourceReport {
  month: string; label: string; data_through: string | null; days: Day[]; totals: Record<GroupKey, Cell>;
  groups: { key: GroupKey; label: string; sources: string[] }[]; leads: number; valid: number; invalid: number; notes: string[];
  by_ad?: { ad: string; valid: number; invalid: number; leads: number }[];
}
interface Settings {
  groups: Record<string, GroupKey>; paid_to_campaign: boolean; labels: Record<string, string>; group_labels: Record<GroupKey, string>;
  ad_lines: string[]; ad_line_suggestions?: { text: string; chats: number }[];
}
type SettingsBody = Partial<Pick<Settings, "groups" | "paid_to_campaign" | "ad_lines">>;

/** What saving the opening lines did, in words. */
export function adLinesResult(tagged: number, untagged: number): string {
  const n = (k: number, verb: string) => `${k} past chat${k === 1 ? ` ${verb}s` : `s ${verb}`}`;
  return [tagged ? `${n(tagged, "now count")} as ad leads.` : "", untagged ? `${n(untagged, "no longer count")} as ad leads.` : ""].filter(Boolean).join(" ");
}

/** "2026-12" moved by n months. */
export function shiftMonth(ym: string, n: number): string {
  const [y, m] = ym.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

const dayLabel = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
const btn = "inline-flex min-h-11 items-center gap-1.5 rounded-full border border-[var(--haip-border)] bg-[var(--haip-card)] px-3.5 text-[14px] font-semibold text-[var(--haip-fg)] hover:bg-[var(--haip-surface)] disabled:opacity-50";
const th = "border border-[var(--haip-border)] px-2 py-1.5 text-center text-[12.5px] font-semibold";
const td = "border border-[var(--haip-border)] px-2 py-1 text-center tabular-nums text-[13px]";

function SourcesSheet({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const q = useQuery<Settings>({ queryKey: ["lead-source-settings"], queryFn: () => api.get("/reports/lead-source-daily/settings").then(r => r.data), enabled: open });
  const [line, setLine] = useState("");
  const save = useMutation({
    mutationFn: (body: SettingsBody) => api.put("/reports/lead-source-daily/settings", body).then(r => r.data),
    onSuccess: (out: { chats_tagged?: number; chats_untagged?: number }) => {
      qc.invalidateQueries({ queryKey: ["lead-source-settings"] }); qc.invalidateQueries({ queryKey: ["report-lead-source"] });
      if (out?.chats_tagged || out?.chats_untagged) toast({ title: "Saved", description: adLinesResult(out.chats_tagged ?? 0, out.chats_untagged ?? 0) });
    },
    onError: (e: { response?: { data?: { detail?: string } } }) =>
      toast({ title: "Not saved", description: typeof e?.response?.data?.detail === "string" ? e.response.data.detail : "Please try again.", variant: "error" }),
  });
  const s = q.data;
  const setLines = (lines: string[]) => save.mutate({ ad_lines: lines }, { onSuccess: () => setLine("") });
  return (
    <Drawer open={open} onOpenChange={onOpenChange} title="Which source counts where" description="Each change saves at once and applies to every month.">
      {!s ? <p className="text-sm text-[var(--haip-fg-muted)]">{q.isError ? "Couldn't load the settings." : "Loading…"}</p> : (
        <div className="grid gap-3">
          <label className="flex min-h-11 items-center gap-3 text-[14px] text-[var(--haip-fg)]">
            <input type="checkbox" className="size-5" checked={s.paid_to_campaign} disabled={save.isPending}
              onChange={e => save.mutate({ paid_to_campaign: e.target.checked })} />
            A lead that came from an ad counts as Campaign, whatever its source
          </label>
          <ul className="grid gap-1.5">
            {Object.keys(s.labels).map(src => (
              <li key={src} className="flex items-center justify-between gap-3">
                <span className="text-[14px] text-[var(--haip-fg-2)]">{s.labels[src]}</span>
                <select aria-label={`Group for ${s.labels[src]}`} value={s.groups[src]} disabled={save.isPending}
                  onChange={e => save.mutate({ groups: { [src]: e.target.value as GroupKey } })}
                  className="h-11 rounded-xl border border-[var(--haip-border)] bg-[var(--haip-card)] px-3 text-[16px]">
                  {(Object.keys(s.group_labels) as GroupKey[]).map(g => <option key={g} value={g}>{s.group_labels[g]}</option>)}
                </select>
              </li>
            ))}
          </ul>
          <section className="grid gap-2 border-t border-[var(--haip-border)] pt-3" aria-labelledby="ad-lines-title">
            <h3 id="ad-lines-title" className="text-[14px] font-semibold text-[var(--haip-fg)]">Instagram ad opening lines</h3>
            <p className="text-[13px] text-[var(--haip-fg-muted)]">
              Your Instagram ads put a ready-made first message in the guest&apos;s box. A chat that starts with one of these lines
              counts as a lead from an ad, for past chats too (last 4 months).
            </p>
            {s.ad_lines.length > 0 && (
              <ul className="grid gap-1.5">
                {s.ad_lines.map(l => (
                  <li key={l} className="flex items-center justify-between gap-3 rounded-xl bg-[var(--haip-surface)] px-3 py-2">
                    <span className="text-[14px] text-[var(--haip-fg)]">{l}</span>
                    <button type="button" className={btn} disabled={save.isPending} onClick={() => setLines(s.ad_lines.filter(x => x !== l))}
                      aria-label={`Remove ${l}`}>Remove</button>
                  </li>
                ))}
              </ul>
            )}
            <form className="flex gap-2" onSubmit={e => { e.preventDefault(); if (line.trim()) setLines([...s.ad_lines, line.trim()]); }}>
              <input value={line} onChange={e => setLine(e.target.value)} placeholder="e.g. Can I know more about this trip?"
                aria-label="Ad opening line" maxLength={200}
                className="h-11 min-w-0 flex-1 rounded-xl border border-[var(--haip-border)] bg-[var(--haip-card)] px-3 text-[16px]" />
              <button type="submit" className={btn} disabled={save.isPending || !line.trim()}>Add</button>
            </form>
            {!!s.ad_line_suggestions?.length && (
              <div className="grid gap-1.5">
                <p className="text-[13px] font-semibold text-[var(--haip-fg-2)]">Chats often start with</p>
                {s.ad_line_suggestions.map(sg => (
                  <div key={sg.text} className="flex items-center justify-between gap-3">
                    <span className="text-[14px] text-[var(--haip-fg-2)]">&ldquo;{sg.text}&rdquo; <span className="text-[var(--haip-fg-muted)]">· {sg.chats} chats</span></span>
                    <button type="button" className={btn} disabled={save.isPending} onClick={() => setLines([...s.ad_lines, sg.text])}>Add</button>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}
    </Drawer>
  );
}

export function LeadSourceDaily() {
  const { toast } = useToast();
  const [month, setMonth] = useState<string | null>(null);
  const [sources, setSources] = useState(false);
  const q = useQuery<LeadSourceReport>({
    queryKey: ["report-lead-source", month ?? "now"],
    queryFn: () => api.get("/reports/lead-source-daily", { params: month ? { month } : {} }).then(r => r.data),
    staleTime: 60_000,
  });
  const r = q.data;
  const current = r?.month ?? month;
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
  const shown = r?.days.filter(d => d.groups) ?? [];

  return (
    <Card>
      <CardHeader title="Daily lead report, by lead source"
        description={r ? `${r.label}${r.data_through ? `, up to ${dayLabel(r.data_through)}` : ""} · ${r.leads} leads · ${r.valid} valid · ${r.invalid} invalid` : "Leads per day by where they came from, valid and invalid."} />
      <CardBody className="grid gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className={btn} aria-label="Previous month" disabled={!current} onClick={() => current && setMonth(shiftMonth(current, -1))}><ChevronLeft size={16} /></button>
          <span className="min-w-28 text-center text-[14px] font-semibold text-[var(--haip-fg)]">{r?.label ?? "…"}</span>
          <button type="button" className={btn} aria-label="Next month" disabled={!current} onClick={() => current && setMonth(shiftMonth(current, 1))}><ChevronRight size={16} /></button>
          <span className="flex-1" />
          <button type="button" className={btn} onClick={() => setSources(true)}><SlidersHorizontal size={16} />Sources</button>
          <button type="button" className={btn} disabled={!r || excel.isPending} onClick={() => excel.mutate()}><Download size={16} />{excel.isPending ? "Preparing…" : "Excel"}</button>
        </div>

        {q.isPending ? (
          <div aria-busy="true" className="h-60 animate-pulse rounded-xl bg-[var(--haip-surface)]" />
        ) : q.isError || !r ? (
          <EmptyState title="Couldn't load the report" hint="Check your connection and try again."
            action={<button type="button" onClick={() => q.refetch()} className="min-h-11 rounded-xl bg-primary px-4 text-[14px] font-semibold text-primary-foreground">Try again</button>} />
        ) : shown.length === 0 ? (
          <EmptyState title={`No days to show for ${r.label} yet`} />
        ) : (
          <>
            {/* Phone: totals per group, then one line per day. */}
            <div className="grid gap-2 md:hidden">
              <ul className="grid grid-cols-2 gap-2">
                {r.groups.map(g => (
                  <li key={g.key} className="rounded-xl border border-[var(--haip-border)] px-3 py-2">
                    <span className="block text-[12.5px] font-semibold uppercase text-[var(--haip-fg-subtle)]">{g.label}</span>
                    <span className="text-[14px] tabular-nums text-[var(--haip-fg)]">{r.totals[g.key].valid} valid · {r.totals[g.key].invalid} invalid</span>
                  </li>
                ))}
              </ul>
              <ul className="divide-y divide-[var(--haip-border)] rounded-xl border border-[var(--haip-border)]">
                {[...shown].reverse().map(d => (
                  <li key={d.date} className="grid gap-0.5 px-3 py-2">
                    <span className="flex justify-between text-[14px]"><strong>{dayLabel(d.date)}</strong><span className="tabular-nums">{d.leads} {d.leads === 1 ? "lead" : "leads"}</span></span>
                    <span className="text-[12.5px] tabular-nums text-[var(--haip-fg-2)]">
                      {r.groups.map(g => `${g.label} ${d.groups![g.key].valid}/${d.groups![g.key].invalid}`).join(" · ")}
                    </span>
                  </li>
                ))}
              </ul>
              <p className="text-[12.5px] text-[var(--haip-fg-subtle)]">Each group shows valid / invalid.</p>
            </div>

            {/* Wider: the owner's sheet. */}
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full border-collapse">
                <thead>
                  <tr className="bg-[var(--haip-accent-light)] text-[var(--haip-accent-ink)]">
                    <th className={th} rowSpan={2}>Lead date</th>
                    {r.groups.map(g => <th key={g.key} className={th} colSpan={2}>{g.label.toUpperCase()}</th>)}
                    <th className={`${th} bg-[var(--haip-dom-lead-bg)] text-[var(--haip-dom-lead-ink)]`} rowSpan={2}># Leads</th>
                  </tr>
                  <tr className="bg-[var(--haip-surface)]">
                    {r.groups.map(g => [<th key={`${g.key}v`} className={th}>Valid</th>, <th key={`${g.key}i`} className={th}>Invalid</th>])}
                  </tr>
                </thead>
                <tbody>
                  {shown.map(d => (
                    <tr key={d.date}>
                      <td className={`${td} text-left`}>{dayLabel(d.date)}</td>
                      {r.groups.map(g => [<td key={`${g.key}v`} className={td}>{d.groups![g.key].valid}</td>, <td key={`${g.key}i`} className={td}>{d.groups![g.key].invalid}</td>])}
                      <td className={`${td} bg-[var(--haip-dom-lead-bg)] font-semibold text-[var(--haip-dom-lead-ink)]`}>{d.leads}</td>
                    </tr>
                  ))}
                  <tr className="bg-[var(--haip-surface)] font-semibold">
                    <td className={`${td} text-left`}>Total</td>
                    {r.groups.map(g => [<td key={`${g.key}v`} className={td}>{r.totals[g.key].valid}</td>, <td key={`${g.key}i`} className={td}>{r.totals[g.key].invalid}</td>])}
                    <td className={`${td} bg-[var(--haip-dom-lead-bg)] text-[var(--haip-dom-lead-ink)]`}>{r.leads}</td>
                  </tr>
                </tbody>
              </table>
            </div>

            {!!r.by_ad?.length && (
              <div className="grid gap-1.5">
                <h3 className="text-[14px] font-semibold text-[var(--haip-fg)]">Campaign leads by ad</h3>
                <ul className="divide-y divide-[var(--haip-border)] rounded-xl border border-[var(--haip-border)]">
                  {r.by_ad.map(a => (
                    <li key={a.ad} className="flex items-baseline justify-between gap-3 px-3 py-2 text-[14px]">
                      <span className="min-w-0 [overflow-wrap:anywhere] text-[var(--haip-fg)]">{a.ad}</span>
                      <span className="shrink-0 tabular-nums text-[var(--haip-fg-2)]">{a.leads} {a.leads === 1 ? "lead" : "leads"} · {a.valid} valid</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <dl className="grid gap-1 text-[13px] text-[var(--haip-fg-2)]">
              {r.groups.map(g => (
                <div key={g.key}><dt className="inline font-semibold text-[var(--haip-fg)]">{g.label}: </dt><dd className="inline">{g.sources.join(", ") || "none"}</dd></div>
              ))}
            </dl>
            <ul className="grid gap-0.5 text-[12.5px] text-[var(--haip-fg-subtle)]">{r.notes.map(n => <li key={n}>{n}</li>)}</ul>
          </>
        )}
      </CardBody>
      <SourcesSheet open={sources} onOpenChange={setSources} />
    </Card>
  );
}
