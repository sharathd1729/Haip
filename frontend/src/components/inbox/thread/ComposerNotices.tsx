"use client";
// What shows instead of the reply box when the team can't write to the guest right now (mockup "window cards"):
// the WhatsApp window has closed (send a template, or a team note), the Instagram window has closed (carry on from HAIP
// WhatsApp when the guest shared a number), or there is no chat at all (calls only, a lead form).
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { pbtn, sbtn } from "@/components/inbox/inboxUi";

/** One card in the reply-box spot: a title, one line, and up to two buttons. */
export function WindowCard({ tone, title, text, primary, secondary, role = "note" }: {
  tone: "warn" | "muted" | "info"; title: string; text: ReactNode;
  primary?: { label: string; onClick: () => void; disabled?: boolean; icon?: ReactNode };
  secondary?: { label: string; onClick: () => void };
  role?: "note" | "status";
}) {
  const bg = tone === "warn" ? "bg-[var(--haip-status-warning-bg)]" : tone === "info" ? "bg-[var(--haip-status-info-bg)]" : "bg-muted";
  const big = "h-10 px-3.5 max-md:h-[46px] max-md:flex-1 max-md:rounded-xl max-md:text-[14.5px]";
  return (
    <div className="shrink-0 border-t border-[var(--haip-border)] bg-card px-3 pb-3.5 pt-3 md:px-4">
      <div role={role} className={cn("flex flex-wrap items-center gap-3 rounded-xl px-3.5 py-3", bg)}>
        <div className="min-w-0 flex-[1_1_240px]">
          <p className="text-[14px] font-bold text-[var(--haip-fg)] max-md:text-[15px]">{title}</p>
          <p className="mt-[3px] text-[13px] leading-[1.45] text-[var(--haip-fg-2)] max-md:text-[13.5px]">{text}</p>
        </div>
        {(primary || secondary) && (
          <div className="flex flex-wrap gap-2 max-md:w-full max-md:flex-nowrap">
            {primary && <button type="button" onClick={primary.onClick} disabled={primary.disabled} className={cn(pbtn, big)}>{primary.icon}{primary.label}</button>}
            {secondary && <button type="button" onClick={secondary.onClick} className={cn(sbtn, big)}>{secondary.label}</button>}
          </div>
        )}
      </div>
    </div>
  );
}

export function ComposerNotices({
  isVoiceOnly, windowBlocked, setShowTemplatePicker, setIsInternalNote, channel, onStartWhatsApp, guestName,
}: {
  isVoiceOnly: boolean; windowBlocked: boolean;
  setShowTemplatePicker: (v: boolean) => void; setIsInternalNote: (v: boolean) => void;
  /** Instagram: its window closed too, and the way on is the guest's number on WhatsApp (when they gave one). */
  channel?: string; onStartWhatsApp?: () => void;
  guestName?: string | null;
}) {
  const first = guestName?.split(" ")[0] || "the guest";
  const note = { label: "Write a team note", onClick: () => setIsInternalNote(true) };
  if (isVoiceOnly) {
    return channel === "facebook"
      ? <WindowCard tone="muted" title="A lead form, not a chat" text={`Call ${first} from the top bar, or start on WhatsApp from the lead.`} />
      : <WindowCard tone="muted" title="Only calls so far" text={`There is no chat with ${first} yet. Call from the top bar.`} />;
  }
  if (!windowBlocked) return null;
  if (channel === "instagram") {
    return onStartWhatsApp
      ? <WindowCard tone="warn" title="The Instagram window has closed" text={`${first} shared a number, so you can carry on from HAIP WhatsApp.`}
          primary={{ label: "Start on WhatsApp", onClick: onStartWhatsApp }} secondary={note} />
      : <WindowCard tone="warn" title="The Instagram window has closed" text={`Instagram only delivers within 24 hours of ${first}’s last message, and there is no number for them. Call, or wait for them to write.`}
          secondary={note} />;
  }
  return (
    <WindowCard tone="warn" title="The WhatsApp window has closed" text={`You can send only an approved template until ${first} writes again.`}
      primary={{ label: "Send a template", onClick: () => setShowTemplatePicker(true) }} secondary={note} />
  );
}
