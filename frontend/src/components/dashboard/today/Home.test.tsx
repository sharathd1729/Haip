import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const get = vi.fn();
vi.mock("@/lib/api", () => ({ default: { get: (...a: unknown[]) => get(...a) } }));
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: { tenantId: "t1" } }, status: "authenticated" }) }));

import { Home, headline, subline, todos, type HomeData } from "./Home";

const data = (over: Partial<HomeData> = {}): HomeData => ({
  scope: "workspace", name: "Sharath",
  summary: { from: "2026-12-22", to: "2026-12-22", total: 11, valid: 7, invalid: 4, previous: { from: "", to: "", total: 9 }, reasons: [], attended: 7, waiting: 4,
    missed_not_counted: 0, sources: [{ key: "calls", name: "Calls", hint: "", total: 3, valid: 2, invalid: 1, trend: [] }], month_days: [{ date: "2026-12-22", valid: 7, invalid: 4 }], first_reply_minutes: 8 },
  first: [{ kind: "new_lead", title: "Sana K.", detail: "Campaign lead", href: "/dashboard/leads/i1", guest_id: "g1", unowned: true, since: null }], first_total: 16, missed_calls: 3,
  quotes: { count: 33, median_days: 4 }, booked: { count: 1, value: 64000 }, month_booked: { count: 14, value: 390000 }, reply_target_minutes: 15,
  attending: [{ name: "Dev", leads: 4, attended: 1 }], stages: { new: 26, talks: 62, quoted: 33, booked: 14 }, ads: [{ ad: "Weekend video", leads: 44, valid: 21, booked: 3 }], my_month: null,
  ...over,
});

afterEach(cleanup);

describe("Home", () => {
  it("leads with how many came and who is waiting", () => {
    expect(headline(data(), "today")).toBe("11 leads today, 4 still waiting");
    expect(headline(data({ scope: "own", name: "Asha", summary: { ...data().summary, total: 5, waiting: 0 } }), "today")).toBe("Asha, all 5 of your leads today are attended");
    expect(subline(data(), 90000)).toBe("7 are valid. 3 missed calls need a call back. ₹90,000 is due from arrivals this week.");
  });

  it("mixes a lead to hand out, the missed calls and whoever is behind", () => {
    expect(todos(data()).map(t => t.title)).toEqual(["Give Sana K. to someone", "Call back 3 missed calls", "3 of Dev’s leads are waiting"]);
    expect(todos(data({ scope: "own" })).map(t => t.title)).toEqual(["Sana K."]);
  });

  it("shows what to do first, who is attending and the sources", async () => {
    get.mockImplementation((url: string) => (url === "/dashboard/home" ? Promise.resolve({ data: data() }) : Promise.reject(new Error(url))));
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><Home preset="today" phone={false} money={false} /></QueryClientProvider>);
    expect(await screen.findByText("Give Sana K. to someone")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Give to…" }).getAttribute("href")).toBe("/dashboard/leads/i1");
    expect(screen.getByText("3 waiting")).toBeTruthy();
    expect(screen.getByText("Weekend video")).toBeTruthy();
    expect(screen.getByRole("link", { name: "All 16" })).toBeTruthy();
  });
});
