import { describe, expect, it } from "vitest";
import { previewText } from "./messagePreview";

describe("previewText", () => {
  it("names a shared reel", () => expect(previewText("[ig_reel]")).toBe("Shared a reel"));
  it("hides an automation payload", () => expect(previewText("igauto:c6e0c89b:open")).toBe("Tapped a button"));
  it("keeps real words", () => expect(previewText("Is it free on the 20th?")).toBe("Is it free on the 20th?"));
  it("unknown placeholder", () => expect(previewText("[weird]")).toBe("Attachment"));
  it("empty", () => expect(previewText("")).toBe("No messages yet"));
});
