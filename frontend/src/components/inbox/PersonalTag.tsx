// Marks a chat mirrored from an agent's own WhatsApp (Conversation.source = "personal_bridge"), so staff can tell it
// from the business number. Same look as the "personal phone" call tag (components/calls/CallSourceTag.tsx).
import { Smartphone } from "@/lib/icons";
import { cn } from "@/lib/utils";

export const isPersonalChat = (source?: string | null) => source === "personal_bridge";
/** The guest's chat on the business number; the same guest can have a separate one on a staff phone. */
export const isBusinessWhatsApp = (channel?: string | null, source?: string | null) => (channel || "").toLowerCase() === "whatsapp" && !isPersonalChat(source);

export function PersonalTag({ className }: { className?: string }) {
  return (
    <span title="From a team member's own WhatsApp (read-only)" className={cn(
      "inline-flex shrink-0 items-center gap-1 rounded-full border px-1.5 py-px text-[11px] font-semibold whitespace-nowrap",
      "border-[var(--haip-status-warning-border)] bg-[var(--haip-status-warning-bg)] text-[var(--haip-status-warning-fg)]",
      className,
    )}>
      <Smartphone size={11} aria-hidden />Personal
    </span>
  );
}
