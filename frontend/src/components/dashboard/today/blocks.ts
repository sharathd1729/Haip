// Which blocks a person's Today shows (spec HAIP_APP_STRUCTURE_PROPOSAL.md 5.3): one block per module they work on, chosen
// by capability, never by role name. The owner holds every key, so their Today is all blocks combined. Pure, so the menu
// (nav.ts: the Today link shows when any block does) and the page read the same rule.
import { OPS_BUSINESS_TYPES } from "@/lib/segments";
import type { AgendaRow } from "@/lib/bookingAgenda";

export type TodayBlock = "queue" | "kpis" | "stays" | "ops" | "instagram" | "campaigns";

/** Any one key shows the block. The queue is for people who WORK leads or chats (reply, call), not for read-only viewers. */
export const BLOCK_CAPS: Record<TodayBlock, string[]> = {
  queue: ["leads.write", "conversations.send"],   // GET /work-queue (work_queue_service, scoped to the person)
  kpis: ["analytics.read"],                       // GET /dashboard/business-overview (its own guard)
  stays: ["bookings.read"],                       // GET /bookings: today, then the next 7 days
  ops: ["ops.read"],                              // GET /ops/files/today
  instagram: ["ig_automations.read"],             // GET /instagram/automations/overview
  campaigns: ["wa_campaigns.read"],               // GET /messaging/analytics
};

/** Most urgent first: who needs a person now, then the period's numbers, then each module's day. */
const ORDER: TodayBlock[] = ["queue", "kpis", "stays", "ops", "instagram", "campaigns"];

export const TODAY_CAPS: string[] = [...new Set(ORDER.flatMap(b => BLOCK_CAPS[b]))];

export function todayBlocks(can: (keys: string[]) => boolean, businessType: string | null | undefined): TodayBlock[] {
  return ORDER.filter(b => can(BLOCK_CAPS[b]) && (b !== "ops" || (!!businessType && OPS_BUSINESS_TYPES.includes(businessType))));
}

export const MODULES: TodayBlock[] = ["stays", "ops", "instagram", "campaigns"];

/** Which short lists fit under the blocks without a scroll: always on wider screens, on a phone only when little else shows. */
export function todayLists(blocks: TodayBlock[], phone: boolean): { queue: number; arrivals: number } {
  const modules = blocks.filter(b => MODULES.includes(b)).length;
  const queueOnly = !blocks.includes("kpis") && modules <= 1;
  return {
    queue: !blocks.includes("queue") ? 0 : phone ? (queueOnly ? (modules ? 4 : 7) : 0) : queueOnly ? 5 : 3,
    arrivals: !blocks.includes("stays") ? 0 : phone ? (blocks.length <= 2 ? 3 : 0) : 3,
  };
}

/** Arriving, leaving and staying today, and what is still owed on today's live stays. Cancelled ones are dropped. */
export function stayDay(rows: AgendaRow[], today: string) {
  const live = rows.filter(r => r.raw_status !== "cancelled");
  const owing = live.filter(r => r.total_outstanding > 0);
  return {
    arriving: live.filter(r => r.checkin === today).length,
    leaving: live.filter(r => r.checkout === today).length,
    staying: live.filter(r => r.checkin < today && r.checkout > today).length,
    due: owing.reduce((s, r) => s + r.total_outstanding, 0),
    dueCount: owing.length,
  };
}
