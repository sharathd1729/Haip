import { describe, it, expect, beforeEach } from "vitest";
import { leadsViewKey, readLeadsView, writeLeadsView } from "./rememberLeadsView";

beforeEach(() => sessionStorage.clear());

describe("remembered Leads view", () => {
  it("is kept per workspace and person, never for an unknown account", () => {
    const a = leadsViewKey("t1", "u1");
    writeLeadsView(a, { filters: { enquiry_date_preset: "yesterday" } });
    expect(readLeadsView(a)).toEqual({ filters: { enquiry_date_preset: "yesterday" } });
    expect(readLeadsView(leadsViewKey("t2", "u1"))).toBeNull();           // another workspace on the same device
    expect(readLeadsView(leadsViewKey("t1", "u2"))).toBeNull();           // another person
    expect(leadsViewKey(undefined, "u1")).toBeNull();
    writeLeadsView(null, { x: 1 });
    expect(sessionStorage.length).toBe(1);
  });

  it("ignores a broken saved value", () => {
    const k = leadsViewKey("t1", "u1");
    sessionStorage.setItem(k!, "{not json");
    expect(readLeadsView(k)).toBeNull();
  });
});
