import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const get = vi.fn();
vi.mock("@/lib/api", () => ({ default: { get: (...a: unknown[]) => get(...a) } }));
vi.mock("@/components/ui/toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));

import { LeadsReport, comparison, type LeadsSummary } from "./LeadsReport";

const summary: LeadsSummary = {
  from: "2026-12-21", to: "2026-12-21", total: 11, valid: 7, invalid: 4, previous: { from: "2026-12-20", to: "2026-12-20", total: 9 },
  reasons: [{ why: "No travel date yet", count: 3 }, { why: "Not a guest", count: 1 }], attended: 7, waiting: 4, missed_not_counted: 3,
  sources: [{ key: "campaign", name: "Campaign", hint: "Instagram and Facebook ads", total: 3, valid: 1, invalid: 2, trend: [{ date: "2026-12-21", valid: 1, invalid: 2 }] }],
  month_days: [{ date: "2026-12-21", valid: 7, invalid: 4 }],
};

function wrap(ui: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}
afterEach(cleanup);

describe("Leads report", () => {
  it("compares with the period before in words", () => {
    expect(comparison(11, 9, "yesterday")).toBe("2 more than yesterday");
    expect(comparison(9, 11, "yesterday")).toBe("2 fewer than yesterday");
    expect(comparison(9, 9, "yesterday")).toBe("Same as yesterday");
  });

  it("answers how many, why invalid, who waits and where from, and opens a day", async () => {
    get.mockResolvedValue({ data: summary });
    const onOpen = vi.fn();
    wrap(<LeadsReport onOpen={onOpen} />);
    expect(await screen.findByText("4 waiting")).toBeTruthy();
    expect(screen.getByText(/3 no travel date yet, 1 not a guest/)).toBeTruthy();
    expect(screen.getByText(/3 missed calls are not counted/)).toBeTruthy();
    expect(screen.getByText("Campaign")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Edit sources" }));
    expect(onOpen).toHaveBeenCalledWith("sources");
    await userEvent.click(screen.getByRole("button", { name: /21 Dec: 11 leads/ }));
    expect(onOpen).toHaveBeenLastCalledWith("lead_source", "2026-12-21");
  });
});
