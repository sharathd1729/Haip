import { describe, it, expect } from "vitest";
import { timelineEvents } from "./LeadTimeline";
import type { Journey } from "./JourneyCard";
import type { EvidenceItem } from "./EvidenceCard";

// Fixtures for the function, not product data.
const journey = {
  inquiry_id: "i1", outcome: "active", owner_name: "Asha", auto_messages: 1, auto_skipped: 0, paused: false,
  steps: [
    { key: "received", label: "Received", at: "2026-10-20T04:40:00Z", done: true, warn: false, detail: "From Instagram" },
    { key: "notified", label: "Team notified", at: "2026-10-20T04:41:00Z", done: true, warn: false, detail: "Asha" },
    { key: "called", label: "Called", at: "2026-10-20T05:00:00Z", done: true, warn: false, detail: null },   // a call is a feed item already
    { key: "viewed", label: "Seen", at: null, done: false, warn: false, detail: "Not opened yet" },          // not happened: no entry
  ],
  automations: [{ id: "a1", playbook_name: "Missed call", action: "wa_template", status: "skipped", reason: "Guest said STOP", at: "2026-10-20T06:00:00Z" }],
} as Journey;
const evidence = [
  { id: "e1", kind: "chat_export", status: "done", filename: "chat.txt", created_at: "2026-10-21T09:00:00Z", uploaded_by_name: "Asha", message_count: 12 },
  { id: "e2", kind: "call_recording", status: "transcribing", filename: "call.m4a", created_at: "2026-10-21T10:00:00Z", uploaded_by_name: null, duration_seconds: 95 },
] as unknown as EvidenceItem[];

describe("timelineEvents", () => {
  it("turns journey moments that happened, workflow actions and uploads into timeline entries", () => {
    const ev = timelineEvents(journey, evidence);
    expect(ev.map(e => e.title)).toEqual(["Lead received", "Team told", "Workflow: Missed call", "Asha uploaded a WhatsApp chat", "Someone uploaded a call recording"]);
    expect(ev[2]).toMatchObject({ detail: "WhatsApp template · Guest said STOP", status: "Skipped", statusTone: "warning" });
    expect(ev[3]).toMatchObject({ detail: "12 messages added", status: null });
    expect(ev[4].detail).toBe("Call recording · 1:35");
    expect(ev[4].status).toBeTruthy();   // still being transcribed
  });

  it("is empty without a journey or uploads", () => {
    expect(timelineEvents(undefined, [])).toEqual([]);
  });
});
