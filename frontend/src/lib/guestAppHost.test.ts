import { describe, expect, it } from "vitest";
import { guestAppPath, isGuestAppHost } from "./guestAppHost";

describe("the guest app's own address", () => {
  it("knows its host only", () => {
    expect(["jolliday.genhaip.com", "jolliday.localhost:3100"].every(isGuestAppHost)).toBe(true);
    expect(["www.genhaip.com", "yaad.genhaip.com", "notjolliday.genhaip.com"].some(isGuestAppHost)).toBe(false);
  });
  it("opens guest pages, short business addresses, and nothing of HAIP", () => {
    expect(guestAppPath("/r/app/aB3dE5")).toBeNull();
    expect(guestAppPath("/demo-caravans")).toBe("/r/app/in/demo-caravans");
    for (const p of ["/", "/dashboard/ops", "/r/team/x", "/r/application"]) expect(guestAppPath(p)).toBe("/r/app/in/-");
    expect(guestAppPath("/login")).toBe("/r/app/in/login");   // no such business: "This address is not right"
  });
});
