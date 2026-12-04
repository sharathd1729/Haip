import { describe, expect, it } from "vitest";
import { callSource } from "./callSource";

describe("callSource", () => {
  it("names the office line, a person's own phone, a logged call and an upload", () => {
    expect(callSource("vobiz", "Priyanka S")).toEqual({ kind: "office", label: "Office line" });
    expect(callSource("mobile_app", "Priyanka S")).toEqual({ kind: "personal", label: "Priyanka's phone" });
    expect(callSource("mobile_app", null).label).toBe("Personal phone");
    expect(callSource("manual", "Raj").label).toBe("Logged by Raj");
    expect(callSource("upload").kind).toBe("upload");
    expect(callSource(undefined).kind).toBe("office");
  });
});
