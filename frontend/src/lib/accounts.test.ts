import { describe, expect, it } from "vitest";
import { amt, channelName, dateRange, pct, profitChange, rs, shiftMonth } from "./accounts";

describe("accounts formatting", () => {
  it("prints lakh groups, costs in brackets", () => {
    expect(amt(1041600)).toBe("10,41,600");
    expect(amt(-111600)).toBe("(1,11,600)");
    expect(amt(-500, { brackets: false })).toBe("-500");
    expect(amt(null)).toBe("—");
    expect(rs(320000)).toBe("₹3,20,000");
    expect(rs(-79698)).toBe("−₹79,698");
  });

  it("percent: one decimal under 10", () => {
    expect(pct(34.42)).toBe("34%");
    expect(pct(5.3)).toBe("5.3%");
    expect(pct(null)).toBe("—");
  });

  it("moves months across a year", () => {
    expect(shiftMonth("2026-01", -1)).toBe("2025-12");
    expect(shiftMonth("2026-11", 2)).toBe("2027-01");
  });

  it("shows a change only against a real previous month", () => {
    expect(profitChange(12.4, "2026-10")).toEqual({ text: "+12% vs Oct", tone: "success" });
    expect(profitChange("-8", "2026-10")?.tone).toBe("danger");
    expect(profitChange(null, "2026-10")).toBeNull();
    expect(profitChange(3265.6, "2026-10")).toBeNull();   // near-zero baseline: no "+3,266%"
  });

  it("dates and channels in plain words", () => {
    expect(dateRange("2026-11-08", "2026-11-10")).toBe("8–10 Nov");
    expect(dateRange("2026-11-30", "2026-12-02")).toBe("30 Nov – 2 Dec");
    expect(channelName("Booking.com")).toBe("Booking.com");
    expect(channelName("makemytrip")).toBe("MakeMyTrip");
    expect(channelName(null)).toBe("Direct");
  });
});
