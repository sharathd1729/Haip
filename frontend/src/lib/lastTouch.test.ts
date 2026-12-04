import { describe, expect, it } from "vitest";
import { lastTouchText } from "./lastTouch";

const ago = () => "2h ago";
describe("lastTouchText", () => {
  it("says nobody reached them", () => expect(lastTouchText(null, ago)).toBe("Not contacted in 30 days"));
  it("a new lead nobody reached", () => expect(lastTouchText(null, ago, true)).toBe("Not contacted yet"));
  it("names an unanswered call", () => expect(lastTouchText({ at: "x", kind: "attempt", channel: "call" }, ago)).toBe("Tried 2h ago, no answer"));
  it("names a contact", () => expect(lastTouchText({ at: "x", kind: "contact", channel: "whatsapp" }, ago)).toBe("Last contact 2h ago"));
  it("names a shared quote", () => expect(lastTouchText({ at: "x", kind: "contact", channel: "quote" }, ago)).toBe("Quote sent 2h ago"));
});
