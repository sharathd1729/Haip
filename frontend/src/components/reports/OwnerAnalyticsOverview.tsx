"use client";
// Source-of-Truth Executive Overview (GET /api/v1/analytics/owner-summary).
// Reconciled Sales (deduped leads + AI vs Human share), Ops (resolution/SLA/escalations),
// Marketing (explicit Connected / Not connected + Last synced, never fake zeros), and Call Analysis.
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import api from "@/lib/api";
import { Skeleton } from "@/components/ui/skeleton";
import { Card, CardBody, CardHeader, Stat, StatusPill } from "@/components/ui/kit";

const NUM = new Intl.NumberFormat("en-IN");
const INR = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 });

interface MarketingSource {
  status: "connected" | "not_connected";
  last_synced_at: string | null;
}

interface OwnerSummary {
  days: number;
  period_from: string;
  period_to: string;
  generated_at: string;
  sales: {
    total_leads: number;
    quoted_leads: number;
    booked_leads: number;
    total_bookings: number;
    revenue_inr: number;
    lead_to_quoted_pct: number | null;
    lead_to_booking_pct: number | null;
    handling: {
      ai_handled: number;
      human_handled: number;
      total: number;
      ai_share_pct: number | null;
      human_share_pct: number | null;
    };
  };
  ops: {
    total_issues: number;
    open_issues: number;
    resolved_issues: number;
    resolution_rate_pct: number | null;
    avg_resolution_hours: number | null;
    sla_breaches: number;
    escalations: number;
  };
  marketing: {
    ga4: MarketingSource & { sessions: number | null; conversions: number | null };
    gsc: MarketingSource & { impressions: number | null; clicks: number | null };
    gbp: MarketingSource & { appearances: number | null; actions: number | null };
    meta_ads: MarketingSource & { spend_inr: number | null; revenue_inr: number | null; roas: number | null; active_ads: number | null; paused_ads: number | null };
  };
  calls: {
    total_calls: number;
    echo_calls: number;
    human_calls: number;
    answered_calls: number;
    answered_rate_pct: number | null;
    booking_conversions: number;
    conversion_rate_pct: number | null;
    top_dropoffs: { reason: string; count: number }[];
  };
}

function pct(v: number | null): string {
  return v == null ? "—" : `${v}%`;
}

function syncText(src: MarketingSource): string {
  if (src.status !== "connected") return "Not connected";
  return src.last_synced_at ? `Last synced ${src.last_synced_at.slice(0, 10)}` : "Connected · waiting for first sync";
}

export function OwnerAnalyticsOverview() {
  const [days, setDays] = useState(30);
  const q = useQuery<OwnerSummary>({
    queryKey: ["owner-analytics-summary", days],
    queryFn: () => api.get("/analytics/owner-summary", { params: { days } }).then(r => r.data),
    staleTime: 60_000,
  });

  if (q.isLoading) return <Skeleton className="h-44 w-full" />;
  if (q.isError || !q.data) return null;

  const d = q.data;
  const h = d.sales.handling;

  return (
    <Card data-testid="owner-analytics-overview">
      <CardHeader
        title="Executive summary (reconciled)"
        description={`${d.period_from} to ${d.period_to} · Deduplicated by guest ID · Verified funnel math`}
        actions={
          <div className="flex gap-1" role="group" aria-label="Executive window">
            {[7, 30, 90].map(w => (
              <button
                key={w}
                type="button"
                aria-pressed={days === w}
                onClick={() => setDays(w)}
                className={`min-h-11 rounded-full border px-3 text-xs font-semibold sm:min-h-8 ${
                  days === w
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-[var(--haip-border)] bg-[var(--haip-card)] text-[var(--haip-fg-2)]"
                }`}
              >
                {w}d
              </button>
            ))}
          </div>
        }
      />
      <CardBody className="grid gap-4 lg:grid-cols-4">
        {/* Sales */}
        <section className="space-y-2 rounded-xl border border-[var(--haip-border)] bg-[var(--haip-surface)] p-3">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-bold uppercase tracking-wide text-[var(--haip-fg-2)]">Sales</h3>
            <StatusPill tone="brand">AI {pct(h.ai_share_pct)} / Human {pct(h.human_share_pct)}</StatusPill>
          </div>
          <Stat label="Deduplicated leads" value={NUM.format(d.sales.total_leads)} />
          <p className="text-xs text-[var(--haip-fg-muted)]">
            Quoted {pct(d.sales.lead_to_quoted_pct)} · Booked {pct(d.sales.lead_to_booking_pct)} ({NUM.format(d.sales.total_bookings)})
          </p>
          <p className="text-xs font-semibold text-[var(--haip-fg)]">{INR.format(d.sales.revenue_inr)} revenue</p>
        </section>

        {/* Ops */}
        <section className="space-y-2 rounded-xl border border-[var(--haip-border)] bg-[var(--haip-surface)] p-3">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-bold uppercase tracking-wide text-[var(--haip-fg-2)]">Ops</h3>
            <StatusPill tone={d.ops.sla_breaches > 0 ? "danger" : "success"}>
              {d.ops.sla_breaches} SLA breach{d.ops.sla_breaches === 1 ? "" : "es"}
            </StatusPill>
          </div>
          <Stat label="Open / Resolved" value={`${d.ops.open_issues} / ${d.ops.resolved_issues}`} />
          <p className="text-xs text-[var(--haip-fg-muted)]">
            Avg resolution: {d.ops.avg_resolution_hours != null ? `${d.ops.avg_resolution_hours}h` : "—"} · Escalations: {d.ops.escalations}
          </p>
        </section>

        {/* Marketing */}
        <section className="space-y-2 rounded-xl border border-[var(--haip-border)] bg-[var(--haip-surface)] p-3">
          <h3 className="text-xs font-bold uppercase tracking-wide text-[var(--haip-fg-2)]">Marketing</h3>
          <ul className="space-y-1 text-xs">
            <li className="flex items-center justify-between gap-2">
              <span className="font-semibold text-[var(--haip-fg)]">GA4</span>
              <span className="text-[var(--haip-fg-muted)]">
                {d.marketing.ga4.status === "connected" && d.marketing.ga4.sessions != null
                  ? `${NUM.format(d.marketing.ga4.sessions)} sessions`
                  : "Not connected"}
              </span>
            </li>
            <li className="flex items-center justify-between gap-2">
              <span className="font-semibold text-[var(--haip-fg)]">GSC</span>
              <span className="text-[var(--haip-fg-muted)]">
                {d.marketing.gsc.status === "connected" && d.marketing.gsc.clicks != null
                  ? `${NUM.format(d.marketing.gsc.clicks)} clicks`
                  : syncText(d.marketing.gsc)}
              </span>
            </li>
            <li className="flex items-center justify-between gap-2">
              <span className="font-semibold text-[var(--haip-fg)]">GBP</span>
              <span className="text-[var(--haip-fg-muted)]">
                {d.marketing.gbp.status === "connected" && d.marketing.gbp.actions != null
                  ? `${NUM.format(d.marketing.gbp.actions)} actions`
                  : syncText(d.marketing.gbp)}
              </span>
            </li>
            <li className="flex items-center justify-between gap-2">
              <span className="font-semibold text-[var(--haip-fg)]">Meta Ads</span>
              <span className="text-[var(--haip-fg-muted)]">
                {d.marketing.meta_ads.status === "connected"
                  ? `${d.marketing.meta_ads.roas != null ? `${d.marketing.meta_ads.roas}× ROAS` : "Active"} (${d.marketing.meta_ads.active_ads ?? 0} on / ${d.marketing.meta_ads.paused_ads ?? 0} paused)`
                  : "Not connected"}
              </span>
            </li>
          </ul>
          <p className="text-[11px] text-[var(--haip-fg-subtle)]">
            {d.marketing.ga4.last_synced_at ? `GA4 ${syncText(d.marketing.ga4)}` : d.marketing.meta_ads.last_synced_at ? `Meta ${syncText(d.marketing.meta_ads)}` : "Connect external sources in Studio"}
          </p>
        </section>

        {/* Call Analysis */}
        <section className="space-y-2 rounded-xl border border-[var(--haip-border)] bg-[var(--haip-surface)] p-3">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-bold uppercase tracking-wide text-[var(--haip-fg-2)]">Calls</h3>
            <StatusPill tone="info">Echo {d.calls.echo_calls} / Human {d.calls.human_calls}</StatusPill>
          </div>
          <Stat label="Answered rate" value={pct(d.calls.answered_rate_pct)} />
          <p className="text-xs text-[var(--haip-fg-muted)]">
            {NUM.format(d.calls.total_calls)} total · {d.calls.booking_conversions} converted ({pct(d.calls.conversion_rate_pct)})
          </p>
        </section>
      </CardBody>
    </Card>
  );
}
