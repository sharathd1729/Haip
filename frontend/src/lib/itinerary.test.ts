import { describe, expect, it } from "vitest";
import { computeLocalQuote, formatINR, splitRouteLabel, themeStyleVars, type DayPlan } from "./itinerary";

const BASE_RULES = {
  currency: "INR",
  base_daily_rate: 25000,
  included_km_per_day: 250,
  extra_km_rate: 100,
  base_guests: 4,
  extra_guest_rate_per_day: 2500,
  second_driver_rate_per_day: 5000,
  gst_percent: 18,
  advance_percent: 50,
  km_mode: "pooled" as const,
  default_validity_days: 7,
  kits: [
    { key: "entertainment", name: "Entertainment Kit", description: "", price: 5000, billing: "per_trip" as const },
    { key: "snack", name: "Daily Snack Box", description: "", price: 1500, billing: "per_day" as const },
  ],
};

describe("itinerary pricing & formatting", () => {
  it("formats INR using Indian lakh/crore grouping", () => {
    expect(formatINR(0)).toBe("₹0");
    expect(formatINR(25000)).toBe("₹25,000");
    expect(formatINR(125000)).toBe("₹1,25,000");
    expect(formatINR(1234567)).toBe("₹12,34,567");
  });

  it("matches pooled vs per-day KM math and festive day overrides", () => {
    const days: DayPlan[] = [
      { day_number: 1, title: "D1", route: "", description: "", highlights: [], stay_location: "", km: 400, rate_override: 60000, parking_cost: 2500, meals_note: "" },
      { day_number: 2, title: "D2", route: "", description: "", highlights: [], stay_location: "", km: 50, rate_override: null, parking_cost: 0, meals_note: "" },
    ];

    const pooled = computeLocalQuote({
      duration_days: 2,
      guest_count: 6,
      days,
      selected_kits: ["entertainment", "snack"],
      pricing_overrides: { km_mode: "pooled", include_second_driver: true, include_parking_estimate: true },
      custom_notes: { jlr_applicable: true, interstate_permit: true, show_negotiable: true },
      config_snapshot: { pricing_rules: BASE_RULES },
    });

    expect(pooled.base_total).toBe(85000);
    expect(pooled.has_festive_override).toBe(true);
    expect(pooled.extra_guest_amount).toBe(10000);
    expect(pooled.extra_km).toBe(0);
    expect(pooled.kits_total).toBe(8000); // 5000 + 1500*2
    expect(pooled.second_driver_amount).toBe(10000);
    expect(pooled.parking_amount).toBe(2500);
    expect(pooled.subtotal).toBe(115500);
    expect(pooled.gst_amount).toBe(20790);
    expect(pooled.total_incl_gst).toBe(136290);
    expect(pooled.advance_amount).toBe(68145);
    expect(pooled.footnotes.map(f => f.key)).toEqual(["jlr", "interstate", "negotiable"]);

    const perDay = computeLocalQuote({
      duration_days: 2,
      guest_count: 6,
      days,
      selected_kits: ["entertainment", "snack"],
      pricing_overrides: { km_mode: "per_day", include_second_driver: true, include_parking_estimate: true },
      config_snapshot: { pricing_rules: BASE_RULES },
    });

    expect(perDay.extra_km).toBe(150);
    expect(perDay.extra_km_amount).toBe(15000);
    expect(perDay.subtotal).toBe(115500 + 15000);
  });

  it("builds round-trip route label and dynamic CSS variables", () => {
    expect(splitRouteLabel("Bengaluru", [{ name: "Udupi" }, { name: "Kaup" }])).toBe("Bengaluru → Udupi → Kaup → Bengaluru");
    const vars = themeStyleVars({ primary_color: "#111111", accent_color: "#C5A059", background_color: "#FAF9F6" }) as Record<string, string>;
    expect(vars["--it-primary"]).toBe("#111111");
    expect(vars["--it-accent"]).toBe("#C5A059");
    expect(vars["--it-bg"]).toBe("#FAF9F6");
  });
});
