// The Inbox list's one-line preview: placeholders the backend stores for media and taps ("[ig_reel]", "[image]",
// an automation payload) become words a person reads.
const TOKENS: Record<string, string> = {
  ig_reel: "Shared a reel", reel: "Shared a reel", ig_post: "Shared a post", share: "Shared a post", ig_story: "Shared a story",
  "story mention": "Mentioned you in a story", image: "Photo", photo: "Photo", video: "Video", audio: "Voice note",
  voice: "Voice note", sticker: "Sticker", file: "File", document: "Document", location: "Location", contacts: "Contact card",
  template: "Automatic message", button: "Tapped a button", unsupported_type: "Message Instagram can't show",
};

export function previewText(body: string | null | undefined, empty = "No messages yet"): string {
  const t = (body ?? "").trim();
  if (!t) return empty;
  if (/^igauto:/i.test(t)) return "Tapped a button";
  const m = /^\[([^\]]+)\]$/.exec(t);
  if (m) return TOKENS[m[1].toLowerCase()] ?? "Attachment";
  return t;
}
