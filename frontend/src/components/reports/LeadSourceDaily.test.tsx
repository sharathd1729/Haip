import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const get = vi.fn();
vi.mock("@/lib/api", () => ({ default: { get: (...a: unknown[]) => get(...a) } }));
vi.mock("@/components/ui/toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));

import { LeadSourceDaily, dayMessage, shiftMonth, whoAttended, type LeadDay, type LeadSourceReport } from "./LeadSourceDaily";

const cell = (v: number, i: number) => ({ valid: v, invalid: i });
const report: LeadSourceReport = {
  month: "2026-12", label: "December 2026", data_through: "2026-12-02", leads: 3, valid: 2, invalid: 1,
  sources: [{ key: "campaign", name: "Campaign", hint: "Instagram and Facebook ads" }, { key: "calls", name: "Calls", hint: "Office line and staff phones" }],
  days: [
    { date: "2026-12-01", leads: 1, cells: { campaign: cell(1, 0), calls: cell(0, 0) } },
    { date: "2026-12-02", leads: 2, cells: { campaign: cell(0, 1), calls: cell(1, 0) } },
    { date: "2026-12-03", leads: null, cells: null },
  ],
  totals: { campaign: cell(1, 1), calls: cell(1, 0) },
  notes: [],
};
const day: LeadDay = {
  date: "2026-12-02", total: 2, valid: 1, invalid: 1, reasons: [{ why: "No travel date yet", count: 1 }],
  leads: [{ guest_id: "g1", inquiry_id: "i1", at: "2026-12-02T04:00:00Z", name: "Riya M.", source: "campaign", source_name: "Campaign", detail: "Weekend video ad",
    valid: false, why: "No travel date yet", check_in: null, owner: "Asha", reply_minutes: 4 }],
};

function wrap(ui: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}
afterEach(cleanup);

describe("Daily report", () => {
  it("says who attended and how fast", () => {
    expect(whoAttended({ owner: "Asha", reply_minutes: 4 })).toBe("Asha, in 4 min");
    expect(whoAttended({ owner: null, reply_minutes: 0 })).toBe("Answered at once");
    expect(whoAttended({ owner: "Dev", reply_minutes: null })).toBe("Nobody yet");
    expect(shiftMonth("2026-12", 1)).toBe("2027-01");
  });

  it("sends counts only, never a name", () => {
    const text = dayMessage(day);
    expect(text).toContain("2 (1 valid, 1 invalid)");
    expect(text).toContain("Campaign: 1");
    expect(text).not.toContain("Riya");
  });

  it("shows the month by source, the latest day's people, and another day when picked", async () => {
    get.mockImplementation((url: string) => Promise.resolve({ data: url.endsWith("/day") ? day : report }));
    wrap(<LeadSourceDaily />);
    expect(await screen.findByRole("link", { name: "Riya M." })).toBeTruthy();
    expect(screen.getByText("Asha, in 4 min")).toBeTruthy();
    expect(screen.getByRole("rowheader", { name: "Campaign" })).toBeTruthy();
    expect(screen.getByText(/3 leads · 2 valid · 1 invalid/)).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: /Tue\s*1/ }));
    expect(get).toHaveBeenLastCalledWith("/reports/lead-source-daily/day", { params: { date: "2026-12-01" } });
  });
});
