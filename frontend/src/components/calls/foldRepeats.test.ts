import { describe, expect, it } from "vitest";
import { foldRepeats, type CallItem } from "./CallListParts";

const call = (id: string, phone: string, missed = true): CallItem =>
  ({ id, direction: "inbound", is_missed: missed, duration_seconds: 0, guest_phone: phone }) as CallItem;

describe("foldRepeats", () => {
  it("one row for back-to-back missed calls from one number", () => {
    const out = foldRepeats([call("a", "+911"), call("b", "+911"), call("c", "+912")]);
    expect(out.map(c => [c.id, c.repeat ?? 1])).toEqual([["a", 2], ["c", 1]]);
  });
  it("an answered call in between keeps them apart", () => {
    expect(foldRepeats([call("a", "+911"), call("b", "+911", false), call("c", "+911")])).toHaveLength(3);
  });
});
