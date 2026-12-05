"use client";
// Shown in place of the composer while the AI answers this guest on its own (AI handling folder). Take over turns the AI
// off for this guest and makes the chat yours; it then sits in Needs you with the normal composer.
import { Loader2, User as UserRound } from "@/lib/icons";

export function AiHandlingBar({ onTakeOver, pending }: { onTakeOver: () => void; pending: boolean }) {
  return (
    <div role="note" className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-[var(--haip-border)] bg-[var(--haip-status-info-bg)] px-4 py-3">
      <p className="min-w-0 flex-1 text-[13.5px] text-[var(--haip-status-info-fg)]">
        <span className="font-semibold">The AI is replying to this guest.</span>{" "}
        Take over to write yourself; the AI then stays quiet for this guest.
      </p>
      <button type="button" onClick={onTakeOver} disabled={pending}
        className="haip-btn-primary inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-1.5 px-4 disabled:cursor-not-allowed md:min-h-9">
        {pending ? <Loader2 size={15} className="motion-safe:animate-spin" aria-hidden /> : <UserRound size={15} aria-hidden />}
        Take over
      </button>
    </div>
  );
}
