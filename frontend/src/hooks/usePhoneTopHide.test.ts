import { describe, expect, it } from "vitest";
import { topHideAfter } from "./usePhoneTopHide";

describe("topHideAfter", () => {
  const RANGE = 1200;      // a long list

  it("hides on a real scroll down and shows on a real scroll up", () => {
    expect(topHideAfter(100, 140, RANGE)).toBe(true);
    expect(topHideAfter(400, 360, RANGE)).toBe(false);
  });

  it("ignores a few pixels of jitter", () => {
    expect(topHideAfter(100, 104, RANGE)).toBeNull();
    expect(topHideAfter(100, 97, RANGE)).toBeNull();
  });

  it("is always shown at the top of the list", () => {
    expect(topHideAfter(60, 4, RANGE)).toBe(false);
    expect(topHideAfter(0, 8, RANGE)).toBe(false);
  });

  it("never hides on a list that barely scrolls (hiding would change the height and bounce)", () => {
    expect(topHideAfter(20, 90, 100)).toBe(false);
  });
});
