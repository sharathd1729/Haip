import { describe, it, expect } from "vitest";
import { leadPosition } from "./LeadPosition";

describe("leadPosition", () => {
  it("gives the place in the stage and the leads either side", () => {
    expect(leadPosition(["a", "b", "c"], "b")).toEqual({ index: 1, prev: "a", next: "c" });
    expect(leadPosition(["a", "b", "c"], "a")).toEqual({ index: 0, prev: undefined, next: "b" });
    expect(leadPosition(["a", "b"], "z")).toBeNull();             // past the first 200, or moved away: no position
  });
});
