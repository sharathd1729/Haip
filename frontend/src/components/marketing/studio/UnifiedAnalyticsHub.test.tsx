import "@testing-library/jest-dom/vitest";
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

vi.mock("next/link", () => ({
  default: ({ href, children, ...p }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...p}>{children}</a>
  ),
}));
vi.mock("@/lib/api", () => ({
  default: {
    get: () =>
      Promise.resolve({
        data: {
          days: 28,
          connections: { gbp: true, gsc: false, ga4: false, pagespeed: false, meta_ads: true },
          google: {
            visibility: { total: 4200, business_profile: 4200, search_results: null, change_pct: null },
            actions: { total: 140, website_clicks: 90, calls: 30, directions: 20, search_clicks: null, change_pct: null },
            speed: { pages: [] },
          },
          ga4: null,
          meta_ads: { spend: 12000, clicks: 410, impressions: 18500, revenue: 48000, roas: 4 },
          aeo: {
            score: 50,
            passed: 3,
            total: 6,
            checks: [
              { key: "llms_txt", label: "Dynamic /llms.txt active", ok: true, detail: "Served live at /llms.txt.", action_href: "/dashboard/marketing/website" },
              { key: "gsc_sitemap", label: "Search Console & sitemap", ok: false, detail: "Connect GSC.", action_href: "/dashboard/marketing/website/google" },
            ],
          },
          gbp_drafts: [
            { id: "d1", kind: "post", title: "Weekly update: Pine Cabin", body: "Direct stays open at Pine Cabin.", source: "Active property record" },
          ],
        },
      }),
  },
}));

import { UnifiedAnalyticsHub } from "./UnifiedAnalyticsHub";

describe("UnifiedAnalyticsHub", () => {
  it("renders unified KPIs, GA4 graceful fallback, AEO readiness score, and GBP drafts", async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <UnifiedAnalyticsHub />
      </QueryClientProvider>,
    );

    expect(await screen.findByText("4,200")).toBeInTheDocument();
    expect(screen.getByText("4×")).toBeInTheDocument();
    expect(screen.getByText("GA4 not connected yet")).toBeInTheDocument();
    expect(screen.getByText("50/100 (3/6)")).toBeInTheDocument();
    expect(screen.getByText("Dynamic /llms.txt active")).toBeInTheDocument();
    expect(screen.getByText("Weekly update: Pine Cabin")).toBeInTheDocument();
  });
});
