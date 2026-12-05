import { describe, expect, it } from "vitest";
import { TODAY_CAPS, stayDay, todayBlocks, todayLists } from "./blocks";
import type { AgendaRow } from "@/lib/bookingAgenda";

const can = (granted: string[]) => (keys: string[]) => keys.some(k => granted.includes(k));

describe("Today's blocks follow capabilities (spec 5.3)", () => {
  it("gives the owner every block, most urgent first", () => {
    expect(todayBlocks(can(TODAY_CAPS), "caravan")).toEqual(["queue", "kpis", "stays", "ops", "instagram", "campaigns"]);
  });

  it("gives a sales agent their queue, their numbers and the stays, never marketing", () => {
    const agent = ["leads.read", "leads.write", "conversations.read", "conversations.send", "analytics.read", "bookings.read"];
    expect(todayBlocks(can(agent), "villa")).toEqual(["queue", "kpis", "stays"]);
  });

  it("gives a social-media person the queue for their chats and the Instagram block", () => {
    expect(todayBlocks(can(["conversations.send", "ig_automations.read"]), "caravan")).toEqual(["queue", "instagram"]);
  });

  it("gives a WhatsApp campaigns person only the campaigns block", () => {
    expect(todayBlocks(can(["leads.read", "conversations.read", "wa_campaigns.read"]), "caravan")).toEqual(["campaigns"]);
  });

  it("shows operations only where the business type has an ops pack", () => {
    expect(todayBlocks(can(["ops.read", "bookings.read"]), "caravan")).toEqual(["stays", "ops"]);
    expect(todayBlocks(can(["ops.read", "bookings.read"]), null)).toEqual(["stays"]);
  });

  it("gives someone with none of the keys nothing (the page sends them to their first page)", () => {
    expect(todayBlocks(can(["reports.read"]), "caravan")).toEqual([]);
  });
});

describe("the short lists only appear where they fit without a scroll", () => {
  it("keeps the owner's phone to the blocks, and adds both lists on wider screens", () => {
    const all = todayBlocks(can(TODAY_CAPS), "caravan");
    expect(todayLists(all, true)).toEqual({ queue: 0, arrivals: 0 });
    expect(todayLists(all, false)).toEqual({ queue: 3, arrivals: 3 });
  });

  it("gives an agent with only the queue a longer list of people", () => {
    expect(todayLists(["queue"], true)).toEqual({ queue: 7, arrivals: 0 });
    expect(todayLists(["queue", "stays"], true)).toEqual({ queue: 4, arrivals: 3 });
  });
});

describe("stays today", () => {
  const row = (checkin: string, checkout: string, owed = 0, raw_status = "confirmed") =>
    ({ checkin, checkout, total_outstanding: owed, raw_status }) as unknown as AgendaRow;

  it("splits arriving, leaving and staying, and adds up what is owed on live stays only", () => {
    const d = stayDay([row("2026-12-05", "2026-12-07", 5000), row("2026-12-03", "2026-12-05"), row("2026-12-01", "2026-12-09", 2000),
      row("2026-12-05", "2026-12-06", 9000, "cancelled")], "2026-12-05");
    expect(d).toEqual({ arriving: 1, leaving: 1, staying: 1, due: 7000, dueCount: 2 });
  });
});
