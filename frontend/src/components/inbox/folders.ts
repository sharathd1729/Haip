// Inbox folders (Dec 2026): Needs you / AI handling / My WhatsApp / Done / Other / All, plus the Calls tab. All = every chat
// (open or done), the server's default list when no folder is sent. Other holds open chats
// with people marked partner / vendor / other (guests.contact_type), so they never wait in Needs you or AI handling. The server decides which
// folder a chat is in (backend inbox_service.state_parts); this file only holds the names, the filter shape and the badge.
import type { Tone } from "@/components/ui/page";
import type { ConversationSummary } from "@/store/inbox";

export type InboxFolder = "needs_you" | "ai_handling" | "my_whatsapp" | "done" | "other" | "all" | "calls";
export const FOLDERS: InboxFolder[] = ["needs_you", "ai_handling", "my_whatsapp", "done", "other", "all", "calls"];

export type Heat = "" | "hot" | "warm" | "cold";
export interface InboxFilters {
  owner: "" | "mine" | "unassigned";
  channel: string;
  stageId: string;
  heat: Heat;
  /** Only inside Needs you: chats with an AI draft held for a person. */
  needsApproval: boolean;
}
export const NO_FILTERS: InboxFilters = { owner: "", channel: "", stageId: "", heat: "", needsApproval: false };

export interface FolderCounts {
  needs_you?: number;
  ai_handling?: number;
  needs_approval?: number;
  other?: number;
  to_call_back?: number;
}

export function activeFilterCount(f: InboxFilters, folder: InboxFolder): number {
  return [f.owner, f.channel, f.stageId, f.heat].filter(Boolean).length + (folder === "needs_you" && f.needsApproval ? 1 : 0);
}

/** GET /conversations params for a folder and its filters. */
export function folderParams(folder: InboxFolder, f: InboxFilters): Record<string, string | boolean> {
  return {
    ...(folder === "all" ? {} : { folder }),
    ...(f.owner ? { view: f.owner } : {}),
    ...(f.channel ? { channel: f.channel } : {}),
    ...(f.stageId ? { stage_id: f.stageId } : {}),
    ...(f.heat ? { heat: f.heat } : {}),
    ...(folder === "needs_you" && f.needsApproval ? { needs_approval: true } : {}),
  };
}

/** Folder from a deep link: ?folder=needs_you|..., or the Reports page's ?ch=ai. */
export function folderFromParams(p: { get: (k: string) => string | null }): InboxFolder | null {
  const f = p.get("folder");
  if (f && (FOLDERS as string[]).includes(f)) return f as InboxFolder;
  return p.get("ch") === "ai" ? "ai_handling" : null;
}

/** The row badge: who acts next. A guest waiting an hour or more on us turns red. */
export function stateBadge(c: Pick<ConversationSummary, "inbox_state" | "status" | "waiting_since" | "is_waiting_reply">): { label: string; tone: Tone } | null {
  switch (c.inbox_state) {
    case "needs_you": {
      const mins = c.is_waiting_reply && c.waiting_since ? (Date.now() - new Date(c.waiting_since).getTime()) / 60000 : 0;
      return { label: "Needs you", tone: mins >= 60 ? "danger" : "warning" };
    }
    case "ai": return { label: "AI", tone: "info" };
    case "waiting": return { label: "Waiting on guest", tone: "neutral" };
    case "done": return c.status === "resolved" ? { label: "Resolved", tone: "neutral" } : null;
    default: return null;
  }
}

export const EMPTY_TEXT: Record<Exclude<InboxFolder, "calls">, { title: string; hint: string }> = {
  needs_you: { title: "Nobody needs you right now", hint: "New guest messages, handovers from the AI and drafts to approve land here." },
  ai_handling: { title: "The AI is not replying to anyone right now", hint: "Chats the AI answers on its own show here, so you can take one over." },
  my_whatsapp: { title: "No chats from your own WhatsApp", hint: "Link your phone in Settings, Personal WhatsApp to mirror those chats here." },
  done: { title: "Nothing done yet", hint: "Chats you resolve, and chats waiting on the guest, show here." },
  all: { title: "No chats yet", hint: "Every WhatsApp, Instagram and email chat shows here once a guest writes." },
  other: { title: "No chats with partners or vendors", hint: "Mark a person as a partner, vendor or other on their lead page and their open chats move here." },
};
