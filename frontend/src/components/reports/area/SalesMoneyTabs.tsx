"use client";
// Reports > Sales, Bookings & revenue, Payments, Marketing (GET /reports/area/{tab}). Leads wear sea green, bookings and money
// coral (owner, 28 Nov 2026). A channel is its icon (ChannelIcon drops the word for the marks everyone knows).
import Link from "next/link";
import { ChannelIcon } from "@/components/inbox/ChannelIcon";
import { Card, EmptyState } from "@/components/ui/kit";
import {
  Ban, CalendarCheck, Clock, IndianRupee, Megaphone, MessageCircle, Moon, Target, Timer, TrendingUp, UserPlus, Users, Wallet, XCircle,
} from "@/lib/icons";
import { formatINR } from "@/lib/utils";
import { BarList, ExportButton, Section, TabState, TileGrid, periodLabel, type Metric, type Period } from "./shared";
import { useArea } from "./useArea";

interface StageRow { key: string; label: string; count: number; href: string; won: boolean; lost: boolean }
interface SourceRow { key: string; label: string; leads: number; booked?: number; rate?: number | null; previous_rate?: number | null; bookings?: number | null; href: string }
interface SalesData {
  period: Period; scope: string; metrics: Metric[]; export: string; maturing: boolean;
  funnel: { stages: StageRow[]; unqualified: number };
  stage_changes: { key: string; label: string; count: number; previous: number; href: string }[];
  lost_reasons: { reason: string; label: string; count: number }[];
  sources: SourceRow[];
}

const prevOf = (p: Period) => periodLabel(p.previous.from, p.previous.to);

export function SalesTab({ preset }: { preset: string }) {
  const q = useArea<SalesData>("sales", preset);
  const d = q.data;
  return (
    <TabState q={q}>
      {d && (
        <div className="space-y-3">
          <Section title="Leads and conversion" description={`${periodLabel(d.period.from, d.period.to)}${d.scope === "own" ? ", your leads" : ""}`}
            actions={<ExportButton report={d.export} period={d.period} />}>
            <TileGrid metrics={d.metrics} tone="lead" prev={prevOf(d.period)} icons={{
              "leads.identified_new": UserPlus, "leads.qualified_new": Users, "leads.booked_cohort": CalendarCheck,
              "leads.conversion_cohort": TrendingUp, "leads.time_to_book": Timer, "enquiries.lost": XCircle, default: Target }} />
            {d.maturing && <p className="mt-2 text-[12px] text-[var(--haip-fg-subtle)]">Leads from the last 30 days can still book, so their conversion is still growing.</p>}
          </Section>
          <div className="grid gap-3 lg:grid-cols-2">
            <Section title="Where the enquiries stand" description="Enquiries from this period's leads, by the stage they are in now">
              <BarList tone="lead" label="Enquiries by stage" empty="No enquiries from new leads in this period."
                rows={d.funnel.stages.map(s => ({ key: s.key, label: s.label, value: s.count, href: s.href, muted: s.lost,
                  tip: `${s.label}: ${s.count} enquiries` }))} />
              {d.funnel.unqualified > 0 && <p className="mt-1 text-[12px] text-[var(--haip-fg-subtle)]">{d.funnel.unqualified} marked spam, not counted.</p>}
            </Section>
            <Section title="Conversion by first channel" description="Leads, and the share that booked so far">
              <BarList tone="lead" label="Leads by first channel" empty="No new leads in this period."
                rows={d.sources.map(s => ({ key: s.key, value: s.leads, href: s.href,
                  label: <ChannelIcon channel={s.key} showBg={false} showLabel />,
                  text: `${s.leads} · ${s.rate == null ? "no bookings" : `${s.rate}% booked`}`,
                  tip: `${s.label}: ${s.leads} leads, ${s.booked ?? 0} booked${s.previous_rate != null ? `, ${s.previous_rate}% in ${prevOf(d.period)}` : ""}` }))} />
            </Section>
            <Section title="Stage changes" description={`Moves into each stage, ${periodLabel(d.period.from, d.period.to)}`}>
              <BarList tone="lead" label="Stage changes" empty="No enquiry changed stage in this period."
                rows={d.stage_changes.map(s => ({ key: s.key, label: s.label, value: s.count, href: s.href,
                  text: `${s.count} (${s.previous} before)`, tip: `${s.count} moved to ${s.label}; ${s.previous} in ${prevOf(d.period)}` }))} />
            </Section>
            <Section title="Why leads were lost" description="Enquiries that entered a lost stage, by the reason recorded">
              <BarList tone="book" label="Lost reasons" empty="No enquiry was lost in this period."
                rows={d.lost_reasons.map(r => ({ key: r.reason, label: r.label, value: r.count, tip: `${r.label}: ${r.count}` }))} />
            </Section>
          </div>
        </div>
      )}
    </TabState>
  );
}

interface BookingsData {
  period: Period; metrics: Metric[]; export: string; money_restricted: boolean;
  on_the_books: { days: number; count: number; value: number | null; occupancy_pct: number | null; href: string }[];
  source_mix: { key: string; count: number; value: number | null; href: string }[];
}

export function BookingsTab({ preset }: { preset: string }) {
  const q = useArea<BookingsData>("bookings", preset);
  const d = q.data;
  return (
    <TabState q={q}>
      {d && (
        <div className="space-y-3">
          <Section title="Stays and revenue" description={`By stay date, ${periodLabel(d.period.from, d.period.to)}`}
            actions={<ExportButton report={d.export} period={d.period} />}>
            <TileGrid metrics={d.metrics} tone="book" prev={prevOf(d.period)} icons={{
              "stays.occupancy_pct": CalendarCheck, "stays.occupied_nights": Moon, "stays.adr": IndianRupee, "stays.arriving_value": IndianRupee,
              "payments.on_arriving": Wallet, "stays.booked": TrendingUp, "stays.booked_value": IndianRupee, "stays.cancelled": Ban, default: CalendarCheck }} />
          </Section>
          <div className="grid gap-3 lg:grid-cols-2">
            <Section title="On the books" description="Live stays checking in from today; a forward look, so no comparison">
              <ul className="divide-y divide-[var(--haip-border)]">
                {d.on_the_books.map(b => (
                  <li key={b.days}>
                    <Link href={b.href} className="flex min-h-11 items-center justify-between gap-3 py-2 text-[13.5px] [@media(hover:hover)]:hover:bg-[var(--haip-surface)]">
                      <span className="font-semibold text-[var(--haip-fg)]">Next {b.days} days</span>
                      <span className="flex flex-wrap justify-end gap-x-3 tabular-nums text-[var(--haip-fg-2)]">
                        <span>{b.count} stays</span>
                        {b.value != null && <span>{formatINR(b.value)}</span>}
                        <span>{b.occupancy_pct == null ? "No vehicles or villas set up" : `${b.occupancy_pct}% full`}</span>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </Section>
            <Section title="Where bookings came from" description={`Bookings made ${periodLabel(d.period.from, d.period.to)}, by booking channel`}>
              <BarList tone="book" label="Bookings by channel" empty="No bookings were made in this period."
                rows={d.source_mix.map(s => ({ key: s.key, value: s.count, href: s.href,
                  label: <ChannelIcon channel={s.key} showBg={false} showLabel />,
                  text: s.value == null ? `${s.count}` : `${s.count} · ${formatINR(s.value)}`, tip: `${s.key}: ${s.count} bookings` }))} />
            </Section>
          </div>
        </div>
      )}
    </TabState>
  );
}

interface PaymentsData {
  period: Period; metrics: Metric[]; export: string; money_restricted: boolean;
  now: { owing: { count: number; amount: number | null; href: string }; overdue: { count: number; amount: number | null; href: string }; truncated: boolean };
  board: { balances: { items: { stay_id?: string; guest: string; property: string; due_date: string | null; overdue: boolean; amount: number | null; href: string }[] } } | null;
}

export function PaymentsTab({ preset }: { preset: string }) {
  const q = useArea<PaymentsData>("payments", preset);
  const d = q.data;
  const amount = (n: number | null) => (n == null ? "" : ` · ${formatINR(n)}`);
  return (
    <TabState q={q}>
      {d && (
        <div className="space-y-3">
          <Section title="Money in" description={`By payment date, ${periodLabel(d.period.from, d.period.to)}`} actions={<ExportButton report={d.export} period={d.period} />}>
            <TileGrid metrics={d.metrics} tone="book" prev={prevOf(d.period)} icons={{ "payments.collected": Wallet, "payments.refunded": XCircle, default: Wallet }} />
          </Section>
          <Section title="Still to collect" description="As of now, on live bookings">
            <div className="grid gap-2 sm:grid-cols-2">
              {[{ k: "owing", label: "Balance due", icon: Clock, v: d.now.owing }, { k: "overdue", label: "Overdue", icon: Ban, v: d.now.overdue }].map(x => (
                <Link key={x.k} href={x.v.href}
                  className="flex min-h-11 items-center justify-between gap-3 rounded-[14px] border border-[var(--haip-dom-book-bd)] bg-[var(--haip-dom-book-bg)] px-3 py-2.5 active:scale-[0.97]">
                  <span className="flex items-center gap-1.5 text-[13px] font-bold text-[var(--haip-dom-book-ink)]"><x.icon size={14} aria-hidden />{x.label}</span>
                  <span className="font-semibold tabular-nums text-[var(--haip-fg)]">{x.v.count} bookings{amount(x.v.amount)}</span>
                </Link>
              ))}
            </div>
            {d.now.truncated && <p className="mt-2 text-[12px] text-[var(--haip-fg-subtle)]">Only the first 2,000 live bookings were checked.</p>}
            {d.board && d.board.balances.items.length > 0 && (
              <ul className="mt-3 divide-y divide-[var(--haip-border)]">
                {d.board.balances.items.slice(0, 8).map(r => (
                  <li key={r.href}>
                    <Link href={r.href} className="flex min-h-11 items-center justify-between gap-3 py-2 text-[13.5px] [@media(hover:hover)]:hover:bg-[var(--haip-surface)]">
                      <span className="min-w-0 truncate"><span className="font-semibold text-[var(--haip-fg)]">{r.guest}</span>
                        <span className="text-[var(--haip-fg-subtle)]"> · {r.property}</span></span>
                      <span className={r.overdue ? "shrink-0 font-semibold text-[var(--haip-status-danger-fg)]" : "shrink-0 text-[var(--haip-fg-2)]"}>
                        {r.overdue ? "Overdue" : r.due_date ? `Due ${periodLabel(r.due_date, r.due_date)}` : "Due"}{amount(r.amount)}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Section>
        </div>
      )}
    </TabState>
  );
}

interface MarketingData { period: Period; metrics: Metric[]; export: string; ads: { configured: boolean; last_error?: string | null }; sources: SourceRow[] }

export function MarketingTab({ preset }: { preset: string }) {
  const q = useArea<MarketingData>("marketing", preset);
  const d = q.data;
  return (
    <TabState q={q}>
      {d && (
        <div className="space-y-3">
          {d.ads.configured ? (
            <Section title="Meta ads" description={periodLabel(d.period.from, d.period.to)}
              actions={<Link href="/dashboard/marketing" className="inline-flex min-h-11 items-center text-sm font-semibold text-primary md:min-h-9">Campaigns</Link>}>
              <TileGrid metrics={d.metrics} prev={prevOf(d.period)} tone={m => (m.unit === "money" || m.key === "ads.verified_bookings" || m.key === "ads.roas" ? "book" : "lead")}
                icons={{ "ads.spend": IndianRupee, "ads.reported_chats": MessageCircle, "ads.verified_leads": UserPlus, "ads.verified_bookings": CalendarCheck,
                  "ads.cost_per_lead": IndianRupee, "ads.roas": TrendingUp, default: Megaphone }} />
              {d.ads.last_error && <p role="alert" className="mt-2 text-[12px] text-[var(--haip-status-danger-fg)]">Last sync from Meta failed: {d.ads.last_error}</p>}
            </Section>
          ) : (
            <Card><EmptyState title="Meta ads aren't connected" hint="Connect your ad account to see spend next to the leads and bookings it brought."
              action={<Link href="/dashboard/marketing" className="inline-flex min-h-11 items-center rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground">Open Marketing</Link>} /></Card>
          )}
          <Section title="New leads by first channel" description={periodLabel(d.period.from, d.period.to)} actions={<ExportButton report={d.export} period={d.period} />}>
            <BarList tone="lead" label="New leads by first channel" empty="No new leads in this period."
              rows={d.sources.map(s => ({ key: s.key, value: s.leads, href: s.href, label: <ChannelIcon channel={s.key} showBg={false} showLabel />,
                text: s.bookings == null ? `${s.leads}` : `${s.leads} · ${s.bookings} bookings`, tip: `${s.label}: ${s.leads} leads` }))} />
          </Section>
        </div>
      )}
    </TabState>
  );
}
