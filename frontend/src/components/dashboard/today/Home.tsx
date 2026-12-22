"use client";
// Home (owner, 22 Dec 2026, canvas boards "Home", "HomeAgent", "HomePhone"): how many leads came and who is waiting first, then
// what to do, where they came from, who is attending, the target and who arrives next. One read (GET /dashboard/home, the same
// definitions as the lead reports and the one work queue); the target and arrivals reuse their own screens' reads.
import { type ReactNode } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import api from "@/lib/api";
import { cn } from "@/lib/utils";
import { EmptyState } from "@/components/ui/kit";
import { Column, Legend, SplitBar, card, h2, link, n, pill, shortDay, solid } from "@/components/reports/leads/ui";
import type { LeadsSummary } from "@/components/reports/leads/LeadsReport";
import { useBusinessOverview } from "@/components/dashboard/command/CommandCenter";
import { lakh } from "@/components/dashboard/command/owner";
import { dueThisWeek, useTripsNext7 } from "@/components/dashboard/phone/PhoneHome";
import { guestName } from "@/lib/bookingAgenda";
import { PERIOD_PRESETS, type PeriodValue } from "@/components/dashboard/PeriodBar";

export interface HomeData {
  scope: "workspace" | "own"; name: string;
  summary: LeadsSummary & { first_reply_minutes: number | null };
  first: { kind: string; title: string; detail: string; href: string; guest_id: string | null; unowned: boolean; since: string | null }[];
  first_total: number; missed_calls: number;
  quotes: { count: number; median_days: number | null };
  booked: { count: number; value: number | null };
  month_booked: { count: number; value: number | null };
  reply_target_minutes: number;
  attending: { name: string; leads: number; attended: number }[];
  stages: { new: number; talks: number; quoted: number; booked: number };
  ads: { ad: string; leads: number; valid: number; booked: number }[];
  my_month: { leads: number; unsuitable: number; invalid: number; valid: number; lost: number; open: number; converted: number; days: number } | null;
  quotes_sent_month?: number;
}

export const useHome = (preset: PeriodValue) =>
  useQuery<HomeData>({
    queryKey: ["home", preset],
    queryFn: () => api.get("/dashboard/home", { params: { preset } }).then(r => r.data),
    staleTime: 30_000,
    refetchInterval: 120_000,
  });

const BEFORE: Record<PeriodValue, string> = { today: "yesterday", yesterday: "the day before", last_7d: "the 7 days before", this_month: "the same days last month", last_month: "the month before" };
const WHEN: Record<PeriodValue, string> = { today: "today", yesterday: "yesterday", last_7d: "in the last 7 days", this_month: "this month", last_month: "last month" };
const ACTION: Record<string, string> = { callback: "Call back", reply: "Reply", consult: "Answer", no_reply: "Follow up", followup: "Open", new_lead: "Attend" };
const minutes = (m: number | null) => (m == null ? "No data" : m < 1 ? "<1 min" : m < 60 ? `${m} min` : m < 1440 ? `${Math.round(m / 60)} h` : `${Math.round(m / 1440)} days`);

/** "11 leads today, 4 still waiting" / "Asha, all 5 of today's leads are attended". */
export function headline(d: HomeData, preset: PeriodValue): string {
  const { total, waiting } = d.summary;
  const when = WHEN[preset];
  if (d.scope === "workspace") return total === 0 ? `No leads ${when} yet` : `${n(total)} ${total === 1 ? "lead" : "leads"} ${when}, ${waiting ? `${n(waiting)} still waiting` : "all attended"}`;
  if (total === 0) return `${d.name}, no leads ${when} yet`;
  return waiting ? `${d.name}, ${n(waiting)} of ${n(total)} leads ${when} are waiting` : `${d.name}, all ${n(total)} of your leads ${when} are attended`;
}

export function subline(d: HomeData, due: number | null): string {
  const bits = [
    d.summary.total ? `${n(d.summary.valid)} ${d.summary.valid === 1 ? "is" : "are"} valid.` : "",
    d.missed_calls ? `${n(d.missed_calls)} missed ${d.missed_calls === 1 ? "call needs" : "calls need"} a call back.` : "",
    due ? `${lakh(due)} is due from arrivals this week.` : "",
  ];
  return bits.filter(Boolean).join(" ");
}

function Spark({ values }: { values: number[] }) {
  if (values.length < 2) return null;
  const max = Math.max(1, ...values);
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * 96 + 2},${30 - (v / max) * 26}`);
  return (
    <svg viewBox="0 0 100 32" aria-hidden className="h-8 w-24 shrink-0 fill-none stroke-primary">
      <polyline points={pts.join(" ")} strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

function Tile({ label, value, note, spark, href }: { label: string; value: ReactNode; note?: ReactNode; spark?: number[]; href?: string }) {
  const body = (
    <>
      <span className="text-[13.5px] text-[var(--haip-fg-2)]">{label}</span>
      <span className="flex items-center justify-between gap-2">
        <span className="truncate font-[family-name:var(--font-display)] text-[clamp(28px,3vw,36px)] font-bold leading-tight tabular-nums text-[var(--haip-fg)]">{value}</span>
        {spark && <span className="max-lg:hidden"><Spark values={spark} /></span>}
      </span>
      {note && <span className="text-[12.5px] text-[var(--haip-fg-muted)]">{note}</span>}
    </>
  );
  const cls = cn(card, "flex min-w-0 flex-col gap-0.5 !p-3 sm:!p-4");
  return href ? <Link href={href} className={cn(cls, "[@media(hover:hover)]:hover:bg-[var(--haip-surface)]")}>{body}</Link> : <div className={cls}>{body}</div>;
}

function Head({ title, href, label }: { title: string; href?: string; label?: string }) {
  return (
    <div className="flex items-center justify-between gap-2 pb-2">
      <h2 className={h2}>{title}</h2>
      {href && <Link href={href} className={cn(link, "inline-flex min-h-11 shrink-0 items-center whitespace-nowrap text-[13.5px]")}>{label}</Link>}
    </div>
  );
}

interface Todo { key: string; title: string; note: string; href: string; action: string }

const todoOf = (p: HomeData["first"][number], own: boolean): Todo => {
  const give = p.unowned && !own;
  return { key: `${p.kind}:${p.guest_id ?? p.href}`, title: give ? `Give ${p.title} to someone` : p.title, note: p.detail, href: p.href, action: give ? "Give to…" : ACTION[p.kind] ?? "Open" };
};

/** Owner: one lead to hand out, the missed calls, whoever has most waiting, then the rest of the queue. Salesperson: their queue. */
export function todos(d: HomeData): Todo[] {
  const own = d.scope === "own";
  const all = d.first.map(p => todoOf(p, own));
  if (own) return all;
  const lead = d.first.findIndex(p => p.unowned);
  const behind = d.attending.filter(a => a.name !== "Nobody owns these" && a.leads > a.attended).sort((a, b) => b.leads - b.attended - (a.leads - a.attended))[0];
  const head: Todo[] = [];
  if (lead >= 0) head.push(all[lead]);
  if (d.missed_calls) head.push({ key: "missed", title: `Call back ${n(d.missed_calls)} missed ${d.missed_calls === 1 ? "call" : "calls"}`, note: "Nobody has talked to them yet", href: "/dashboard/calls", action: "Call" });
  if (behind) head.push({ key: "behind", title: `${n(behind.leads - behind.attended)} of ${behind.name.split(" ")[0]}’s leads are waiting`, note: "No reply or call yet", href: "/dashboard/leads", action: "See them" });
  return [...head, ...all.filter((_, i) => i !== lead)];
}

function First({ d, title, limit = 4 }: { d: HomeData; title: string; limit?: number }) {
  const list = todos(d).slice(0, limit);
  return (
    <section className={card} aria-label={title}>
      <Head title={title} href={d.first_total > limit ? "/dashboard/my-day" : undefined} label={`All ${n(d.first_total)}`} />
      {list.length === 0 ? <p className="border-t border-[var(--haip-border)] py-6 text-center text-[14px] text-[var(--haip-fg-muted)]">Nobody is waiting right now.</p> : (
        <ul>
          {list.map((t, i) => (
            <li key={t.key} className="flex items-center gap-3 border-t border-[var(--haip-border)] py-2.5">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[14.5px] font-semibold text-[var(--haip-fg)]">{t.title}</span>
                <span className="block truncate text-[13px] text-[var(--haip-fg-muted)]">{t.note}</span>
              </span>
              <Link href={t.href} className={cn(i === 0 ? solid : pill, "shrink-0")}>{t.action}</Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Gauge({ pct }: { pct: number }) {
  const len = Math.PI * 80, done = Math.min(100, Math.max(0, pct)) / 100;
  return (
    <svg viewBox="0 0 200 110" role="img" aria-label={`${pct}% of the target`} className="mx-auto block w-full max-w-[14rem]">
      <path d="M20 100 A80 80 0 0 1 180 100" fill="none" className="stroke-[var(--haip-surface)]" strokeWidth="18" />
      <path d="M20 100 A80 80 0 0 1 180 100" fill="none" className="stroke-primary" strokeWidth="18" strokeDasharray={`${len * done} ${len}`} />
      <text x="100" y="92" textAnchor="middle" className="fill-[var(--haip-fg)] font-[family-name:var(--font-display)] text-[34px] font-bold">{Math.round(pct)}%</text>
    </svg>
  );
}

function Target({ compact }: { compact?: boolean }) {
  const q = useBusinessOverview({ preset: "this_month", customFrom: "", customTo: "", channel: "", propertyId: "", agentId: "", trend: "day" });
  const t = (q.data?.owner as { target?: { restricted?: boolean; available?: boolean; achieved_pct?: number; target?: number; booked?: { total: number }; days_left?: number } } | undefined)?.target;
  if (!t || t.restricted) return null;
  const month = new Date().toLocaleDateString("en-IN", { month: "long", timeZone: "Asia/Kolkata" });
  const line = t.available ? `${lakh(t.booked?.total)} of ${lakh(t.target)}${t.days_left != null ? `, ${t.days_left} days left` : ""}` : "No target set for this month.";
  return (
    <section className={card} aria-label={`${month} target`}>
      <Head title={`${month} target`} href="/dashboard/targets" label="Targets" />
      {!t.available ? <p className="py-4 text-center text-[14px] text-[var(--haip-fg-muted)]">{line}</p> : compact ? (
        <>
          <p className="text-right text-[15px] font-bold tabular-nums">{Math.round(t.achieved_pct ?? 0)}%</p>
          <SplitBar v={{ valid: t.achieved_pct ?? 0, invalid: 0 }} max={100} className="!h-3" />
          <p className="pt-1 text-[13px] text-[var(--haip-fg-muted)]">{line}</p>
        </>
      ) : (
        <>
          <Gauge pct={t.achieved_pct ?? 0} />
          <p className="pt-2 text-center text-[13.5px] text-[var(--haip-fg-2)]">{line}</p>
        </>
      )}
    </section>
  );
}

function Attending({ d, title }: { d: HomeData; title: string }) {
  const max = Math.max(1, ...d.attending.map(a => a.leads));
  return (
    <section className={card} aria-label={title}>
      <Head title={title} href="/dashboard/reports?tab=calls" label="Team" />
      {d.attending.length === 0 ? <p className="py-4 text-[14px] text-[var(--haip-fg-muted)]">No leads to attend.</p> : (
        <ul className="grid gap-2">
          {d.attending.map(a => {
            const left = a.leads - a.attended;
            return (
              <li key={a.name} className="grid grid-cols-[minmax(0,6rem)_minmax(0,1fr)_5rem] items-center gap-3 text-[13.5px]">
                <span className="truncate font-semibold text-[var(--haip-fg)]">{a.name}</span>
                <svg viewBox="0 0 1000 20" preserveAspectRatio="none" role="img" aria-label={`${a.name}: ${a.attended} attended, ${left} waiting`} className="h-4 w-full rounded-[4px]">
                  <rect x="0" y="0" width={(a.attended / max) * 1000} height="20" className="fill-primary" />
                  <rect x={(a.attended / max) * 1000} y="0" width={(left / max) * 1000} height="20" className="fill-[var(--haip-accent)]" />
                </svg>
                <span className={cn("text-right", left ? "font-semibold text-[var(--haip-accent-ink)]" : "text-[var(--haip-fg-2)]")}>{left ? `${left} waiting` : `All ${a.leads}`}</span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function Bars({ rows }: { rows: { label: string; value: number; tone: string }[] }) {
  const max = Math.max(1, ...rows.map(r => r.value));
  return (
    <ul className="grid gap-2.5">
      {rows.map(r => (
        <li key={r.label} className="grid grid-cols-[minmax(0,8rem)_minmax(0,1fr)_3rem] items-center gap-3 text-[13.5px]">
          <span className="truncate text-[var(--haip-fg)]">{r.label}</span>
          <svg viewBox="0 0 1000 20" preserveAspectRatio="none" aria-hidden className="h-3.5 w-full">
            <rect x="0" y="0" height="20" width={Math.max(r.value ? 8 : 0, (r.value / max) * 1000)} className={r.tone} />
          </svg>
          <span className="text-right font-bold tabular-nums text-[var(--haip-fg)]">{n(r.value)}</span>
        </li>
      ))}
    </ul>
  );
}

const MONTH_ROWS = [
  ["unsuitable", "Unsuitable", "bg-[var(--haip-check-other)]", "fill-[var(--haip-check-other)]"], ["invalid", "Invalid", "bg-[var(--haip-invalid)]", "fill-[var(--haip-invalid)]"],
  ["lost", "Lost", "bg-[var(--haip-accent)]", "fill-[var(--haip-accent)]"], ["open", "Still open", "bg-[var(--haip-viz-soft)]", "fill-[var(--haip-viz-soft)]"],
  ["converted", "Converted", "bg-primary", "fill-primary"],
] as const;

function MyMonth({ m }: { m: NonNullable<HomeData["my_month"]> }) {
  let x = 0;
  const total = Math.max(1, m.leads);
  const month = new Date().toLocaleDateString("en-IN", { month: "long", timeZone: "Asia/Kolkata" });
  return (
    <section className={card} aria-label={`My ${month}`}>
      <Head title={`My ${month}`} href="/dashboard/reports" label="My report" />
      <p><b className="font-[family-name:var(--font-display)] text-[40px] leading-none tabular-nums">{n(m.leads)}</b> <span className="text-[14px] text-[var(--haip-fg-2)]">leads, {m.days} days</span></p>
      <svg viewBox="0 0 1000 24" preserveAspectRatio="none" aria-hidden className="my-3 h-5 w-full rounded-[4px]">
        {MONTH_ROWS.map(([k, , , fill]) => { const w = (m[k] / total) * 1000, at = x; x += w; return w ? <rect key={k} x={at} y="0" width={w} height="24" className={fill} /> : null; })}
      </svg>
      <ul>
        {MONTH_ROWS.slice(0, 2).map(([k, label, dot]) => <Line key={k} label={label} value={m[k]} dot={dot} />)}
        <Line label="Valid" value={m.valid} />
        {MONTH_ROWS.slice(2).map(([k, label, dot]) => <Line key={k} label={label} value={m[k]} dot={dot} />)}
      </ul>
    </section>
  );
}

function Line({ label, value, dot }: { label: string; value: number; dot?: string }) {
  return (
    <li className="flex items-center gap-2 border-t border-[var(--haip-border)] py-2 text-[14px]">
      {dot && <span aria-hidden className={cn("size-2.5 rounded-[2px]", dot)} />}
      <span className="flex-1 text-[var(--haip-fg)]">{label}</span><b className="tabular-nums">{n(value)}</b>
    </li>
  );
}

function Arriving({ money }: { money: boolean }) {
  const trips = useTripsNext7(true);
  const rows = (trips.data?.data ?? []).filter(r => r.raw_status !== "cancelled").slice(0, 3);
  return (
    <section className={card} aria-label="Arriving next">
      <Head title="Arriving next" href="/dashboard/bookings" label="Bookings" />
      {trips.isError ? <p className="text-[14px] text-[var(--haip-fg-muted)]">Couldn&apos;t load arrivals.</p> : rows.length === 0 ? <p className="py-4 text-[14px] text-[var(--haip-fg-muted)]">{trips.isPending ? "Loading…" : "Nobody arrives in the next 7 days."}</p> : (
        <ul>
          {rows.map(r => (
            <li key={r.id} className="flex items-center gap-3 border-t border-[var(--haip-border)] py-2.5 text-[13.5px]">
              <span className="w-14 shrink-0 text-[var(--haip-fg-muted)]">{shortDay(r.checkin)}</span>
              <span className="min-w-0 flex-1">
                <Link href={`/dashboard/bookings/${r.id}`} className="block truncate font-semibold text-[var(--haip-fg)] hover:underline">{guestName(r)}</Link>
                <span className="block truncate text-[13px] text-[var(--haip-fg-muted)]">{r.property?.name ?? r.trip}</span>
              </span>
              {money && <span className={cn("shrink-0 font-semibold", r.total_outstanding > 0 ? "text-[var(--haip-accent-ink)]" : "text-[var(--haip-fg-muted)]")}>{r.total_outstanding > 0 ? `${lakh(r.total_outstanding)} due` : "Paid"}</span>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function PhoneHead({ d }: { d: HomeData }) {
  const y = useHome("yesterday");
  const t = d.summary, p = y.data?.summary;
  return (
    <section className={card} aria-label="Yesterday and today">
      <div className="grid grid-cols-2 gap-3">
        {([["Yesterday", p], ["Today so far", t]] as const).map(([label, s]) => (
          <div key={label}>
            <p className="text-[13.5px] text-[var(--haip-fg-2)]">{label}</p>
            <p className="font-[family-name:var(--font-display)] text-[48px] font-bold leading-none tabular-nums">{s ? n(s.total) : "–"}</p>
            <p className="text-[13.5px] text-[var(--haip-fg)]">{s ? `${s.total === 1 ? "lead" : "leads"}, ${n(s.valid)} valid` : " "}</p>
          </div>
        ))}
      </div>
      {p && <SplitBar v={p} max={p.total} className="mt-3 !h-3" />}
    </section>
  );
}

export function Home({ preset, phone, money }: { preset: PeriodValue; phone: boolean; money: boolean }) {
  const q = useHome(preset);
  const trips = useTripsNext7(money);
  const d = q.data;
  if (q.isPending) return <div aria-busy="true" aria-label="Loading your day" className="h-72 animate-pulse rounded-[16px] bg-[var(--haip-surface)]" />;
  if (q.isError || !d) {
    return <EmptyState title="Couldn't load your day" hint="Check your connection and try again." action={<button type="button" onClick={() => q.refetch()} className={pill}>Try again</button>} />;
  }
  const own = d.scope === "own";
  const due = money ? dueThisWeek(trips.data?.data ?? []).amount : null;
  const s = d.summary;
  const days = s.month_days.slice(-14);
  const dayMax = Math.max(1, ...days.map(x => x.valid + x.invalid));
  const sources = s.sources.filter(x => x.total);
  const srcMax = Math.max(1, ...sources.map(x => x.total));
  const label = PERIOD_PRESETS.find(p => p.value === preset)?.label.toLowerCase() ?? "";

  if (phone) {
    return (
      <div className="grid gap-3">
        <h2 className="sr-only">{headline(d, preset)}</h2>
        <PhoneHead d={d} />
        <First d={d} title="Do these first" limit={3} />
        {d.scope === "workspace" && <Attending d={d} title={`Who attended ${WHEN[preset]}`} />}
        {d.scope === "workspace" && money && <Target compact />}
      </div>
    );
  }

  return (
    <div className="grid gap-3">
      <div>
        <h2 className="font-[family-name:var(--font-display)] text-[28px] font-bold leading-tight text-[var(--haip-fg)]">{headline(d, preset)}</h2>
        <p className="text-[14.5px] text-[var(--haip-fg-2)]">{own ? [d.missed_calls ? `${n(d.missed_calls)} missed calls to return.` : "", due ? `${lakh(due)} is due from arrivals this week.` : ""].join(" ") : subline(d, due)}</p>
      </div>

      {own ? (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Tile label={`My leads ${label}`} value={n(s.total)} note={s.waiting ? `${n(s.waiting)} waiting` : "All attended"} spark={days.map(x => x.valid + x.invalid)} href="/dashboard/leads" />
          <Tile label="First reply" value={minutes(s.first_reply_minutes)} note={`Target ${d.reply_target_minutes} min`} />
          <Tile label="Quotes sent this month" value={n(d.quotes_sent_month ?? 0)} note={d.quotes.count ? `${n(d.quotes.count)} with no answer yet` : "All answered"} />
          <Tile label="Booked this month" value={n(d.month_booked.count)} note={d.month_booked.value != null ? lakh(d.month_booked.value) : undefined} href="/dashboard/bookings" />
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
          <Tile label={`Leads ${label}`} value={n(s.total)} note={`${n(s.previous.total)} ${BEFORE[preset]}`} spark={days.map(x => x.valid + x.invalid)} href="/dashboard/reports?tab=leads" />
          <Tile label="Valid" value={n(s.valid)} note={s.total ? `${Math.round((s.valid / s.total) * 100)}% of the leads` : "No leads"} spark={days.map(x => x.valid)} href="/dashboard/reports?tab=leads" />
          <Tile label="Attended" value={`${n(s.attended)} of ${n(s.total)}`} note={s.first_reply_minutes != null ? `First reply in ${minutes(s.first_reply_minutes)}` : "No reply yet"} />
          <Tile label="Quotes with no answer" value={n(d.quotes.count)} note={d.quotes.median_days != null ? `Usual wait is ${d.quotes.median_days} days` : "None waiting"} href="/dashboard/leads" />
          <Tile label={`Booked ${label}`} value={n(d.booked.count)} note={d.booked.value != null ? lakh(d.booked.value) : undefined} href="/dashboard/bookings" />
        </div>
      )}

      <div className="grid items-start gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
        <First d={d} title={own ? "My list, most urgent first" : "Do these first"} />
        {own && d.my_month ? <MyMonth m={d.my_month} /> : (
          <section className={card} aria-label="Leads each day">
            <Head title="Leads each day" href="/dashboard/reports?tab=lead_source" label="Daily report" />
            <Legend />
            <div className="flex items-end gap-1.5 pt-3">
              {days.map(x => (
                <span key={x.date} title={`${shortDay(x.date)}: ${x.valid + x.invalid} leads`} className="flex min-w-0 flex-1 flex-col items-center gap-1">
                  <span className="text-[11px] font-semibold tabular-nums">{x.valid + x.invalid || ""}</span>
                  <Column v={x} max={dayMax} className="h-44" />
                  <span className="text-[11px] tabular-nums text-[var(--haip-fg-muted)]">{Number(x.date.slice(8))}</span>
                </span>
              ))}
            </div>
          </section>
        )}
      </div>

      {!own && (
        <>
          <div className="grid items-start gap-3 lg:grid-cols-3">
            <section className={card} aria-label="Where leads came from">
              <Head title={`Where ${label === "today" ? "today’s leads" : "the leads"} came from`} href="/dashboard/reports?tab=sources" label="Sources" />
              {sources.length === 0 ? <p className="py-4 text-[14px] text-[var(--haip-fg-muted)]">No leads {WHEN[preset]}.</p> : (
                <ul className="grid gap-2">
                  {sources.map(x => (
                    <li key={x.key} className="grid grid-cols-[minmax(0,7.5rem)_minmax(0,1fr)_2rem] items-center gap-3 text-[13.5px]">
                      <span className="truncate">{x.name}</span><SplitBar v={x} max={srcMax} className="!h-3.5" /><b className="text-right tabular-nums">{n(x.total)}</b>
                    </li>
                  ))}
                </ul>
              )}
            </section>
            <Attending d={d} title="Who is attending" />
            {money && <Target />}
          </div>
          <div className="grid items-start gap-3 lg:grid-cols-3">
            <section className={card} aria-label="Where leads are now">
              <Head title="Where leads are now" href="/dashboard/reports?tab=sales" label="Analysis" />
              <Bars rows={[
                { label: "New, not attended", value: d.stages.new, tone: "fill-[var(--haip-accent)]" },
                { label: "In talks", value: d.stages.talks, tone: "fill-[var(--haip-viz-soft)]" },
                { label: "Quoted, no answer", value: d.stages.quoted, tone: "fill-[var(--haip-viz-soft)]" },
                { label: "Booked this month", value: d.stages.booked, tone: "fill-primary" },
              ]} />
            </section>
            <section className={card} aria-label="Best ads and posts">
              <Head title="Best ads and posts" href="/dashboard/reports?tab=lead_source" label="All" />
              {d.ads.length === 0 ? <p className="py-4 text-[14px] text-[var(--haip-fg-muted)]">No leads from an ad this month.</p> : (
                <ul>
                  {d.ads.map(a => (
                    <li key={a.ad} className="flex items-center gap-3 border-t border-[var(--haip-border)] py-2.5">
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[14px] font-semibold">{a.ad}</span>
                        <span className="block text-[12.5px] text-[var(--haip-fg-muted)]">{n(a.leads)} leads, {n(a.valid)} valid</span>
                      </span>
                      <span className="shrink-0 text-[13.5px] font-semibold">{n(a.booked)} booked</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
            <Arriving money={money} />
          </div>
        </>
      )}
    </div>
  );
}
