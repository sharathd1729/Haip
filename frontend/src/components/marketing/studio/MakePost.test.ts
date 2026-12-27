import { describe, expect, it } from "vitest";
import { deskPayload } from "./MakePost";

const edit = { caption: "New caption", headline: "New headline", look: "panel" as const, photoId: "p1" };

describe("deskPayload", () => {
  it("keeps what the desk does not show when a post is saved", () => {
    const base = { kind: "post", caption: "old", hashtags: ["#stay"], first_comment: "Ask us", design: { style: "overlay", logo_asset_id: "logo" } };
    expect(deskPayload("post", base, edit)).toEqual({ kind: "post", caption: "New caption", hashtags: ["#stay"], first_comment: "Ask us",
      overlay_text: "New headline", design: { style: "panel", logo_asset_id: "logo" }, media: { asset_id: "p1" } });
  });

  it("saves a carousel as slides and a story as frames, changing only the first one", () => {
    const slides = [{ headline: "One", body: "b" }, { headline: "Two" }];
    expect(deskPayload("carousel", { caption: "old", slides }, edit)).toEqual({ caption: "New caption", design: { style: "panel" },
      slides: [{ headline: "New headline", body: "b", media: { asset_id: "p1" } }, { headline: "Two" }] });
    const story = deskPayload("story", null, edit);
    expect(story).toEqual({ design: { style: "panel" }, frames: [{ text: "New headline", media: { asset_id: "p1" } }] });
  });
});
