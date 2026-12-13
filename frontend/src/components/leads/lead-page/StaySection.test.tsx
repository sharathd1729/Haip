import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

vi.mock("@/lib/api", () => ({ default: { patch: vi.fn(), get: vi.fn(), post: vi.fn() } }));
vi.mock("@/components/ui/toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
let businessType = "villa_resort";
vi.mock("@/components/providers/WorkspaceProvider", () => ({ useBusinessType: () => businessType }));

import { StaySection, stillToFindOut } from "./StaySection";
import { awayText } from "./TripFields";
import type { LeadDetail, LeadFeed } from "./types";

// Fixtures for the component, not product data.
const lead = {
  inquiry_id: "i1", guest_id: "g1", display_name: "Asha K", stage_key: "active", inquiry_stage: "new", check_in: "2027-01-08", check_out: null,
  adults: 4, children: 0, ai_summary: "Wants a pool villa for a family weekend.", quote_history: [],
  ai_analysis: { unanswered_questions: ["Is the pool heated?"] },
} as unknown as LeadDetail;
const feed = {
  bookings: [], tasks: [], merges: [], items: [], channels: [], contact: { has_phone: true },
  trip: { route: "Not shown for villas", pickup: null, special_requests: null, lost_reason: null },
  availability: [{ property_id: "p1", name: "Villa Teak", free: true }],
} as unknown as LeadFeed;

function renderStay() {
  const client = new QueryClient();
  return render(<QueryClientProvider client={client}>
    <StaySection lead={lead} feed={feed} stages={[]} canEdit canQuote canBook canOpenBookings run={vi.fn()} onRefresh={vi.fn()} refreshing={false} />
  </QueryClientProvider>);
}

afterEach(() => { cleanup(); businessType = "villa_resort"; });

describe("StaySection", () => {
  it("for a villa: titled Stay, check-in words, no route, and everything about the stay in one section", () => {
    renderStay();
    const stay = screen.getByRole("region", { name: "Stay" });
    expect(within(stay).getByText("Wants a pool villa for a family weekend.")).toBeTruthy();
    expect(within(stay).getByRole("button", { name: "Adults: 4, edit" })).toBeTruthy();
    expect(within(stay).getByText("Check-out date")).toBeTruthy();
    expect(within(stay).getByText("They asked: “Is the pool heated?”")).toBeTruthy();
    expect(within(stay).getByText(/Villa Teak · free/)).toBeTruthy();
    expect(within(stay).getByText("Check-in → check-out")).toBeTruthy();       // the dates as two stops
    expect(within(stay).getByRole("button", { name: /^Check-in: .*edit$/ })).toBeTruthy();
    expect(within(stay).getByText("dates?")).toBeTruthy();                     // no check-out yet, so no nights
    expect(within(stay).getByRole("region", { name: "Quote and booking" })).toBeTruthy();
    expect(within(stay).queryByText("Not shown for villas")).toBeNull();
    expect(screen.queryByText(/\btrip\b/i)).toBeNull();
  });

  it("for a caravan: titled Trip, with pickup and drop words", () => {
    businessType = "caravan";
    renderStay();
    const trip = screen.getByRole("region", { name: "Trip" });
    expect(within(trip).getByText("Drop date")).toBeTruthy();
  });
});

describe("stillToFindOut", () => {
  it("names each missing stay detail once, then the guest's unanswered questions", () => {
    const words = { start: "check-in", end: "check-out" };
    expect(stillToFindOut({ ...lead, check_in: null, adults: 0 } as LeadDetail, words)).toEqual(["Check-in date", "How many guests", "Budget", "They asked: “Is the pool heated?”"]);
    expect(stillToFindOut({ ...lead, check_out: "2027-01-10", budget_estimate: 90000, ai_analysis: null } as unknown as LeadDetail, words)).toEqual([]);
  });
});

describe("awayText", () => {
  it("counts IST days to the start", () => {
    const now = Date.parse("2026-12-13T06:30:00Z");
    expect(awayText("2026-12-13", "check-in", now)).toBe("Check-in today");
    expect(awayText("2026-12-14", "pickup", now)).toBe("Pickup tomorrow");
    expect(awayText("2027-01-05", "check-in", now)).toBe("Check-in in 3 weeks");
    expect(awayText("2026-12-09", "check-in", now)).toBe("Check-in was 4 days ago");
  });
});
