import "@testing-library/jest-dom/vitest";
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

vi.mock("@/lib/api", () => ({
  default: {
    get: () =>
      Promise.resolve({
        data: {
          days: 30,
          period_from: "2026-11-28",
          period_to: "2026-12-27",
          generated_at: "2026-12-27T12:00:00Z",
          sales: {
            total_leads: 12,
            quoted_leads: 6,
            booked_leads: 3,
            total_bookings: 3,
            revenue_inr: 90000,
            lead_to_quoted_pct: 50,
            lead_to_booking_pct: 25,
            handling: { ai_handled: 7, human_handled: 5, total: 12, ai_share_pct: 58.3, human_share_pct: 41.7 },
          },
          ops: {
            total_issues: 5,
            open_issues: 1,
            resolved_issues: 4,
            resolution_rate_pct: 80,
            avg_resolution_hours: 1.5,
            sla_breaches: 0,
            escalations: 1,
          },
          marketing: {
            ga4: { status: "not_connected", last_synced_at: null, sessions: null, conversions: null },
            gsc: { status: "connected", last_synced_at: "2026-12-26", impressions: 1200, clicks: 84 },
            gbp: { status: "not_connected", last_synced_at: null, appearances: null, actions: null },
            meta_ads: { status: "connected", last_synced_at: "2026-12-27", spend_inr: 5000, revenue_inr: 20000, roas: 4, active_ads: 2, paused_ads: 1 },
          },
          calls: {
            total_calls: 20,
            echo_calls: 12,
            human_calls: 8,
            answered_calls: 16,
            answered_rate_pct: 80,
            booking_conversions: 2,
            conversion_rate_pct: 12.5,
            top_dropoffs: [{ reason: "unanswered", count: 4 }],
          },
        },
      }),
  },
}));

import { OwnerAnalyticsOverview } from "./OwnerAnalyticsOverview";

describe("OwnerAnalyticsOverview", () => {
  it("renders reconciled Sales, Ops, Marketing (Not connected states), and Calls", async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <OwnerAnalyticsOverview />
      </QueryClientProvider>,
    );

    expect(await screen.findByTestId("owner-analytics-overview")).toBeInTheDocument();
    expect(screen.getByText("AI 58.3% / Human 41.7%")).toBeInTheDocument();
    expect(screen.getByText("1 / 4")).toBeInTheDocument();
    expect(screen.getAllByText("Not connected").length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText("84 clicks")).toBeInTheDocument();
    expect(screen.getByText("4× ROAS (2 on / 1 paused)")).toBeInTheDocument();
    expect(screen.getByText("Echo 12 / Human 8")).toBeInTheDocument();
  });
});
