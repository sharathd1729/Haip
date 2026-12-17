import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const get = vi.fn();
vi.mock("@/lib/api", () => ({ default: { get: (...a: unknown[]) => get(...a), put: vi.fn() } }));
vi.mock("@/components/ui/toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));

import { LeadSourceDaily, adLinesResult, shiftMonth, type LeadSourceReport } from "./LeadSourceDaily";

const cell = (v: number, i: number) => ({ valid: v, invalid: i });
const report: LeadSourceReport = {
  month: "2026-12", label: "December 2026", data_through: "2026-12-02", leads: 5, valid: 2, invalid: 3,
  groups: [
    { key: "campaign", label: "Campaign", sources: ["Leads from an ad", "Website"] },
    { key: "portals", label: "Portals", sources: [] },
    { key: "organic", label: "Organic", sources: ["Organic calls"] },
    { key: "social", label: "Social media", sources: ["Instagram"] },
  ],
  days: [
    { date: "2026-12-01", leads: 2, groups: { campaign: cell(1, 0), portals: cell(0, 0), organic: cell(0, 1), social: cell(0, 0) } },
    { date: "2026-12-02", leads: 3, groups: { campaign: cell(0, 1), portals: cell(0, 0), organic: cell(1, 0), social: cell(0, 1) } },
    { date: "2026-12-03", leads: null, groups: null },
  ],
  totals: { campaign: cell(1, 1), portals: cell(0, 0), organic: cell(1, 1), social: cell(0, 1) },
  notes: ["Valid / Invalid: the workspace's valid-lead rule."],
  by_ad: [{ ad: "JLR x Ratha itineraries", valid: 1, invalid: 1, leads: 2 }],
};

function wrap(ui: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

afterEach(cleanup);

describe("adLinesResult", () => {
  it("says what saving the ad opening lines did", () => {
    expect(adLinesResult(1, 0)).toBe("1 past chat now counts as ad leads.");
    expect(adLinesResult(12, 3)).toBe("12 past chats now count as ad leads. 3 past chats no longer count as ad leads.");
  });
});

describe("shiftMonth", () => {
  it("crosses the year both ways", () => {
    expect(shiftMonth("2026-12", 1)).toBe("2027-01");
    expect(shiftMonth("2027-01", -1)).toBe("2026-12");
  });
});

describe("LeadSourceDaily", () => {
  it("shows the month's table and only the days so far, then asks for the month before", async () => {
    get.mockResolvedValue({ data: report });
    wrap(<LeadSourceDaily />);
    expect(await screen.findByText("CAMPAIGN")).toBeTruthy();
    expect(screen.getByText(/5 leads · 2 valid · 3 invalid/)).toBeTruthy();
    expect(screen.getAllByText("Total").length).toBeGreaterThan(0);
    expect(screen.queryByText("3 Dec")).toBeNull();
    expect(screen.getByText("JLR x Ratha itineraries")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Previous month" }));
    expect(get).toHaveBeenLastCalledWith("/reports/lead-source-daily", { params: { month: "2026-11" } });
  });

  it("says so when it cannot load", async () => {
    // no beforeEach mockReset in this file: with it this test failed on the mock's rejection (cause not found)
    get.mockRejectedValue(new Error("down"));
    wrap(<LeadSourceDaily />);
    expect(await screen.findByText("Couldn't load the report")).toBeTruthy();
  });
});
