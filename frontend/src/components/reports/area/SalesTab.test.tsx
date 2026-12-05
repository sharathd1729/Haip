import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const get = vi.fn();
vi.mock("@/lib/api", () => ({ default: { get: (...a: unknown[]) => get(...a) } }));

import { SalesTab, BookingsTab } from "./SalesMoneyTabs";
import { fmt, periodLabel } from "./shared";

function wrap(ui: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

const period = { from: "2026-09-10", to: "2026-09-20", previous: { from: "2026-08-30", to: "2026-09-09" } };
const m = (key: string, label: string, value: number | null, previous: number | null, extra = {}) => ({
  key, label, unit: "count", restricted: false, value, previous, change: null, href: `/dashboard/leads?k=${key}`, basis: "b", ...extra,
});

beforeEach(() => {
  get.mockReset();
  get.mockImplementation((url: string) => {
    if (url === "/reports/catalog") return Promise.resolve({ data: [{ id: "guests" }] });
    if (url === "/reports/area/sales") return Promise.resolve({ data: {
      period, scope: "workspace", export: "guests", maturing: false,
      metrics: [m("leads.identified_new", "New leads", 12, 8, { change: { pct: 50, direction: "up" } }),
                m("enquiries.lost", "Lost", 3, 1, { change: { pct: 200, direction: "up" }, lower_is_better: true })],
      funnel: { stages: [{ key: "follow_up", label: "Follow up", count: 4, href: "/dashboard/leads?stage=follow_up", won: false, lost: false }], unqualified: 0 },
      stage_changes: [], lost_reasons: [], sources: [],
    } });
    if (url === "/reports/area/bookings") return Promise.resolve({ data: {
      period, export: "revenue", money_restricted: true, on_the_books: [], source_mix: [],
      metrics: [m("stays.adr", "Average daily rate", null, null, { unit: "money", restricted: true })],
    } });
    return Promise.reject(new Error(url));
  });
});
afterEach(cleanup);

describe("Reports tabs", () => {
  it("shows each number with its comparison, the tenant's own stages and an export button", async () => {
    wrap(<SalesTab preset="this_month" />);
    expect(await screen.findByText("12")).toBeTruthy();
    expect(screen.getByText("+50%")).toBeTruthy();
    expect(screen.getAllByText(/vs 30 Aug to 9 Sep/).length).toBe(2);
    expect(screen.getByRole("link", { name: /New leads: 12/ }).getAttribute("href")).toBe("/dashboard/leads?k=leads.identified_new");
    expect(screen.getByText("Follow up")).toBeTruthy();                    // stage label from the API, not a fixed list
    expect(await screen.findByRole("button", { name: /Export/ })).toBeTruthy();
    expect(screen.getByText("No enquiry was lost in this period.")).toBeTruthy();
  });

  it("hides money for a role without revenue access instead of showing zero", async () => {
    wrap(<BookingsTab preset="this_month" />);
    expect(await screen.findByText("Hidden for your role")).toBeTruthy();
    expect(screen.queryByText("₹0")).toBeNull();
  });

  it("formats units and periods", () => {
    expect(fmt(125000, "money")).toBe("₹1,25,000");
    expect(fmt(null, "count")).toBe("No data");
    expect(fmt(3700, "seconds")).toBe("1h 2m");
    expect(periodLabel("2026-09-10", "2026-09-20")).toBe("10 to 20 Sep");
  });
});
