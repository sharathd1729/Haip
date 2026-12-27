"use client";
// Unified Search, Local & Analytics Hub (GET /marketing/studio/analytics/overview).
// Combines GBP, GSC, GA4, PageSpeed Insights, Meta Ads ROAS, AEO/GEO Readiness Checklist,
// and weekly KB-grounded GBP Post / Q&A draft suggestions in one editorial view.
import Link from "next/link";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import api from "@/lib/api";
import { Check, Copy } from "@/lib/icons";
import { Skeleton } from "@/components/ui/skeleton";
import { Card, CardBody, CardHeader, EmptyState, ErrorState, Stat, StatusPill } from "@/components/ui/kit";
import { STUDIO, btn, btnPrimary, studioError } from "./types";

const NUM = new Intl.NumberFormat("en-IN");
const INR = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 });

interface AeoCheck {
  key: string;
  label: string;
  ok: boolean;
  detail: string;
  action_href: string;
}

interface GbpDraft {
  id: string;
  kind: "post" | "qa";
  title: string;
  body: string;
  source: string;
}

interface AnalyticsOverview {
  days: number;
  connections: { gbp: boolean; gsc: boolean; ga4: boolean; pagespeed: boolean; meta_ads: boolean };
  google: {
    data_through?: { business_profile?: string | null; search_console?: string | null; ga4?: string | null };
    visibility?: { total: number | null; business_profile: number | null; search_results: number | null; change_pct: number | null };
    actions?: { total: number | null; website_clicks: number | null; calls: number | null; directions: number | null; search_clicks: number | null; change_pct: number | null };
    speed?: { pages?: { label: string | null; url: string; mobile?: { verdict?: string | null; lab_score?: number | null } | null }[] };
  };
  ga4: {
    sessions: number;
    active_users: number;
    conversions: number;
    channels: { organic: number; paid: number; direct: number };
    top_landing_pages: { path: string; sessions: number; conversions: number }[];
    days_reported: number;
  } | null;
  meta_ads: { spend: number; clicks: number; impressions: number; revenue: number; roas: number | null } | null;
  aeo: { score: number; passed: number; total: number; checks: AeoCheck[] };
  gbp_drafts: GbpDraft[];
}

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className={btn}
      onClick={() => {
        navigator.clipboard?.writeText(text).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1800);
        }).catch(() => {});
      }}
    >
      {copied ? <><Check size={14} className="mr-1" aria-hidden /> Copied</> : <><Copy size={14} className="mr-1" aria-hidden /> Copy</>}
    </button>
  );
}

export function UnifiedAnalyticsHub() {
  const [days, setDays] = useState(28);
  const q = useQuery<AnalyticsOverview>({
    queryKey: ["studio-analytics-overview", days],
    queryFn: () => api.get(`${STUDIO}/analytics/overview`, { params: { days } }).then(r => r.data),
  });

  if (q.isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-28 w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }
  if (q.isError || !q.data) {
    return (
      <ErrorState
        title="Couldn't load unified analytics"
        detail={studioError(q.error, "Try again.")}
        onRetry={() => q.refetch()}
        retrying={q.isFetching}
      />
    );
  }

  const d = q.data;
  const vis = d.google.visibility;
  const act = d.google.actions;
  const speedPages = d.google.speed?.pages ?? [];

  return (
    <div className="space-y-5">
      {/* Range & Quick Navigation */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Reporting window">
          {[7, 28, 90].map(win => (
            <button
              key={win}
              type="button"
              aria-pressed={days === win}
              onClick={() => setDays(win)}
              className={`min-h-11 rounded-full border px-3 text-xs font-semibold sm:min-h-9 ${
                days === win
                  ? "border-primary bg-primary text-primary-foreground"
                  : "border-[var(--haip-border)] bg-[var(--haip-card)] text-[var(--haip-fg-2)]"
              }`}
            >
              Last {win} days
            </button>
          ))}
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href="/dashboard/marketing/website/google" className={btn}>Google settings</Link>
          <Link href="/dashboard/marketing/website/grow" className={btn}>SEO Agency</Link>
          <Link href="/dashboard/marketing" className={btn}>Full Ads report</Link>
        </div>
      </div>

      {/* Unified KPI Strip: GBP + GSC + GA4 + Meta ROAS */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Card className="p-4">
          <Stat
            label="Google appearances"
            value={vis?.total == null ? "—" : NUM.format(vis.total)}
            hint={d.connections.gbp || d.connections.gsc ? `GBP + Search (${days}d)` : "Connect GBP / GSC"}
          />
        </Card>
        <Card className="p-4">
          <Stat
            label="Google actions"
            value={act?.total == null ? "—" : NUM.format(act.total)}
            hint="Clicks, calls & directions"
          />
        </Card>
        <Card className="p-4">
          <Stat
            label="GA4 sessions"
            value={d.ga4 ? NUM.format(d.ga4.sessions) : "—"}
            hint={d.ga4 ? `${NUM.format(d.ga4.conversions)} conversions` : "GA4 not connected"}
          />
        </Card>
        <Card className="p-4">
          <Stat
            label="Meta Ads ROAS"
            value={d.meta_ads?.roas != null ? `${d.meta_ads.roas}×` : "—"}
            hint={d.meta_ads ? `${INR.format(d.meta_ads.spend)} spend` : "No ad spend recorded"}
          />
        </Card>
      </div>

      {/* GA4 Acquisition & Top Landing Pages */}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader
            title="GA4 traffic & acquisition"
            description={d.ga4 ? `${d.ga4.days_reported} day${d.ga4.days_reported === 1 ? "" : "s"} synced · ${NUM.format(d.ga4.active_users)} active users` : "Official GA4 Data API reporting"}
            actions={<StatusPill tone={d.ga4 ? "success" : "neutral"}>{d.ga4 ? "Connected" : "Not connected"}</StatusPill>}
          />
          <CardBody>
            {d.ga4 ? (
              <div className="space-y-4">
                <div className="grid grid-cols-3 gap-2">
                  <div className="rounded-xl bg-[var(--haip-surface)] p-3 text-center">
                    <p className="text-xs text-[var(--haip-fg-subtle)]">Organic</p>
                    <p className="mt-1 text-lg font-semibold tabular-nums text-[var(--haip-fg)]">{NUM.format(d.ga4.channels.organic)}</p>
                  </div>
                  <div className="rounded-xl bg-[var(--haip-surface)] p-3 text-center">
                    <p className="text-xs text-[var(--haip-fg-subtle)]">Paid</p>
                    <p className="mt-1 text-lg font-semibold tabular-nums text-[var(--haip-fg)]">{NUM.format(d.ga4.channels.paid)}</p>
                  </div>
                  <div className="rounded-xl bg-[var(--haip-surface)] p-3 text-center">
                    <p className="text-xs text-[var(--haip-fg-subtle)]">Direct</p>
                    <p className="mt-1 text-lg font-semibold tabular-nums text-[var(--haip-fg)]">{NUM.format(d.ga4.channels.direct)}</p>
                  </div>
                </div>
                {d.ga4.top_landing_pages.length > 0 && (
                  <div className="space-y-1.5">
                    <p className="text-xs font-semibold uppercase tracking-wide text-[var(--haip-fg-subtle)]">Top landing pages</p>
                    <ul className="divide-y divide-[var(--haip-border)] rounded-xl border border-[var(--haip-border)] text-sm">
                      {d.ga4.top_landing_pages.slice(0, 5).map(lp => (
                        <li key={lp.path} className="flex items-center justify-between gap-2 px-3 py-2">
                          <span className="truncate font-medium text-[var(--haip-fg)]">{lp.path}</span>
                          <span className="shrink-0 tabular-nums text-xs text-[var(--haip-fg-muted)]">
                            {NUM.format(lp.sessions)} sessions · {NUM.format(lp.conversions)} conv.
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            ) : (
              <EmptyState
                title="GA4 not connected yet"
                hint="Connect your Google Analytics 4 property to see sessions, conversions, organic vs. paid vs. direct traffic, and top landing pages."
                action={<Link href="/dashboard/marketing/website/google" className={btnPrimary}>Configure Google</Link>}
              />
            )}
          </CardBody>
        </Card>

        {/* PageSpeed Insights Summary */}
        <Card>
          <CardHeader
            title="PageSpeed & Search signals"
            description="Core Web Vitals (mobile first) alongside Search Console clicks"
            actions={<StatusPill tone={speedPages.length ? "success" : "neutral"}>{speedPages.length ? `${speedPages.length} pages` : "Waiting"}</StatusPill>}
          />
          <CardBody>
            {speedPages.length ? (
              <ul className="divide-y divide-[var(--haip-border)] rounded-xl border border-[var(--haip-border)] text-sm">
                {speedPages.map(p => (
                  <li key={p.url} className="flex items-center justify-between gap-2 px-3 py-2.5">
                    <span className="min-w-0 truncate font-medium text-[var(--haip-fg)]">{p.label || p.url}</span>
                    <div className="flex shrink-0 items-center gap-2">
                      {p.mobile?.lab_score != null && (
                        <span className="text-xs font-semibold tabular-nums text-[var(--haip-fg-2)]">Lab {p.mobile.lab_score}</span>
                      )}
                      <StatusPill tone={p.mobile?.verdict === "FAST" ? "success" : p.mobile?.verdict === "SLOW" ? "danger" : "warning"}>
                        {p.mobile?.verdict ?? "No field data"}
                      </StatusPill>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <EmptyState
                title="No PageSpeed runs yet"
                hint="Once PAGESPEED_API_KEY is configured and your site is live, mobile & desktop Core Web Vitals appear here."
                action={<Link href="/dashboard/marketing/website/google" className={btn}>Open Google panel</Link>}
              />
            )}
          </CardBody>
        </Card>
      </div>

      {/* Deterministic AEO / GEO Readiness Checklist */}
      <Card>
        <CardHeader
          title="AEO / GEO readiness checklist"
          description="Deterministic checks helping AI answer engines and Google Local cite your property accurately."
          actions={
            <StatusPill tone={d.aeo.score >= 80 ? "success" : d.aeo.score >= 50 ? "warning" : "neutral"}>
              {d.aeo.score}/100 ({d.aeo.passed}/{d.aeo.total})
            </StatusPill>
          }
        />
        <CardBody>
          <ul className="grid gap-3 md:grid-cols-2">
            {d.aeo.checks.map(c => (
              <li
                key={c.key}
                className="flex flex-col justify-between gap-2 rounded-xl border border-[var(--haip-border)] bg-[var(--haip-card)] p-3.5"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-[var(--haip-fg)]">{c.label}</span>
                    <StatusPill tone={c.ok ? "success" : "warning"}>{c.ok ? "Ready" : "Action needed"}</StatusPill>
                  </div>
                  <p className="text-xs text-[var(--haip-fg-muted)]">{c.detail}</p>
                </div>
                {!c.ok && (
                  <div>
                    <Link href={c.action_href} className="inline-flex min-h-11 items-center text-xs font-semibold text-primary underline-offset-2 hover:underline sm:min-h-8">
                      Fix this
                    </Link>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </CardBody>
      </Card>

      {/* Weekly KB-Grounded GBP Post / Q&A Draft Suggestions */}
      <Card>
        <CardHeader
          title="Weekly GBP post & Q&A drafts"
          description="Grounded strictly in active property records and approved Knowledge Base entries — zero fabricated claims."
        />
        <CardBody>
          {d.gbp_drafts.length ? (
            <ul className="grid gap-3 md:grid-cols-3">
              {d.gbp_drafts.map(draft => (
                <li key={draft.id} className="flex flex-col justify-between gap-3 rounded-xl border border-[var(--haip-border)] bg-[var(--haip-surface)] p-3.5">
                  <div className="space-y-1.5">
                    <StatusPill tone="brand">{draft.kind === "post" ? "GBP Post" : "GBP Q&A"}</StatusPill>
                    <p className="text-sm font-semibold text-[var(--haip-fg)]">{draft.title}</p>
                    <p className="text-xs leading-relaxed text-[var(--haip-fg-2)]">{draft.body}</p>
                    <p className="text-[11px] text-[var(--haip-fg-subtle)]">Source: {draft.source}</p>
                  </div>
                  <div>
                    <CopyButton text={`${draft.title}\n\n${draft.body}`} />
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState
              title="No GBP draft suggestions yet"
              hint="Add an active property and approve guest FAQs in the Knowledge Base to generate grounded weekly drafts."
            />
          )}
        </CardBody>
      </Card>
    </div>
  );
}
