import { describe, expect, it } from "vitest";
import { findCliches, scrubCliches } from "./cliches";

describe("cliches", () => {
  it("flags banned hospitality clichés including hidden gem, nestled in, and unforgettable getaway", () => {
    const found = findCliches("A hidden gem nestled in the hills for an unforgettable getaway.");
    expect(found).toContain("hidden gem");
    expect(found).toContain("nestled in");
    expect(found).toContain("unforgettable getaway");
    // Ensures longer phrase "nestled in" masks bare "nestled" so we don't duplicate alerts
    expect(found).not.toContain("nestled");
  });

  it("scrubs clichés cleanly into plain phrasing", () => {
    const clean = scrubCliches("A hidden gem nestled in Coorg for an unforgettable getaway.");
    expect(findCliches(clean)).toEqual([]);
    expect(clean.toLowerCase()).toContain("coorg");
  });

  it("returns empty array for grounded hospitality copy", () => {
    expect(findCliches("Wake up to rain over the coffee estate. Six rooms, wood-fired breakfast at 8 AM.")).toEqual([]);
  });
});
