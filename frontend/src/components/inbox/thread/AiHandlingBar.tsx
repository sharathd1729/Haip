"use client";
// Shown in place of the reply box while HAIP answers this guest on its own (AI handling folder). Take over turns the AI
// off for this guest and makes the chat yours; it then sits in Needs you with the normal reply box.
import { Loader2 } from "@/lib/icons";
import { WindowCard } from "./ComposerNotices";

export function AiHandlingBar({ onTakeOver, pending, guestName }: { onTakeOver: () => void; pending: boolean; guestName?: string | null }) {
  const first = guestName?.split(" ")[0] || "this guest";
  return (
    <WindowCard tone="info" title={`HAIP is replying to ${first}`}
      text={`It hands over when ${first} asks for a person, a discount or anything it can’t answer. Take over to write yourself.`}
      primary={{ label: "Take over", onClick: onTakeOver, disabled: pending, icon: pending ? <Loader2 size={15} className="animate-spin" aria-hidden /> : undefined }} />
  );
}
