import { describe, expect, it } from "vitest";
import {
  applyToolDependency,
  downsamplePeaks,
  formatDuration,
  groupCallsByOutcome,
  maskPhoneNumber,
  type EchoCallRow,
  type EchoToolItem,
} from "./echo";

describe("echo helpers", () => {
  it("downsamples peaks into normalized 0-1 buckets", () => {
    expect(downsamplePeaks([], 10)).toEqual([]);
    const out = downsamplePeaks([0.1, 0.9, 0.2, 0.4, 0.8, 0.3], 3);
    expect(out).toEqual([0.9, 0.4, 0.8]);
    expect(downsamplePeaks([1.5, -0.2], 4)).toEqual([1, 0]);
  });

  it("masks phone numbers to the last 4 digits", () => {
    expect(maskPhoneNumber("+91 98450 12345")).toBe("••••2345");
    expect(maskPhoneNumber("12")).toBe("••••");
    expect(maskPhoneNumber("")).toBe("");
  });

  it("formats durations cleanly", () => {
    expect(formatDuration(0)).toBe("0:00");
    expect(formatDuration(67)).toBe("1:07");
    expect(formatDuration(125.9)).toBe("2:05");
  });

  it("groups calls by outcome", () => {
    const mk = (id: string, outcome: EchoCallRow["outcome"]): EchoCallRow => ({
      id,
      agent: "sales",
      guest_name: null,
      guest_phone_masked: "••••1111",
      lead_id: null,
      started_at: null,
      duration_s: 30,
      outcome,
      escalated: outcome === "escalated",
      tool_call_count: 0,
      summary: "",
    });
    const grouped = groupCallsByOutcome([mk("1", "quoted"), mk("2", "escalated"), mk("3", "hold_sent"), mk("4", "quoted")]);
    expect(grouped.quoted.map(c => c.id)).toEqual(["1", "4"]);
    expect(grouped.escalated.map(c => c.id)).toEqual(["2"]);
    expect(grouped.hold_sent.map(c => c.id)).toEqual(["3"]);
    expect(grouped.dropped).toEqual([]);
  });

  it("turns off dependent tools when availability_quote is disabled", () => {
    const base: EchoToolItem[] = [
      { key: "availability_quote", label: "Quote", why: "w", enabled: true },
      { key: "negotiate", label: "Negotiate", why: "w", enabled: true },
      { key: "send_hold_link", label: "Hold", why: "w", enabled: true },
    ];
    const res = applyToolDependency(base, "availability_quote", false);
    expect(res.tools.every(t => !t.enabled)).toBe(true);
    expect(res.cascadeNote).toMatch(/turned off/i);

    const re = applyToolDependency(res.tools, "negotiate", true);
    expect(re.tools.find(t => t.key === "availability_quote")?.enabled).toBe(true);
    expect(re.tools.find(t => t.key === "negotiate")?.enabled).toBe(true);
  });
});
