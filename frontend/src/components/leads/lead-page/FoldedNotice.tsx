"use client";
// A duplicate card folded into the person's main card (backend identity_resolution._fold_open_inquiries, owner 13 Dec
// 2026): HAIP found two records were one person, so their second card was hidden and its chats, calls and tasks moved to the
// main card. Someone can still open the old card from a link; this sends them on.
import Link from "next/link";

export function FoldedNotice({ foldedIntoId }: { foldedIntoId?: string | null }) {
  if (!foldedIntoId) return null;
  return (
    <div role="status" className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-xl border border-[var(--haip-border)] bg-[var(--haip-status-info-bg)] px-3 py-2 text-[13.5px] text-[var(--haip-status-info-fg)]">
      <p className="min-w-0 flex-1 basis-56">
        <span className="font-semibold">This card was joined into the person&apos;s main card.</span>{" "}
        HAIP found it was the same person, so their chats, calls and tasks are on that card now.
      </p>
      <Link href={`/dashboard/leads/${foldedIntoId}`}
        className="inline-flex min-h-11 items-center rounded-lg bg-[var(--haip-card)] px-3 font-semibold text-[var(--haip-fg)] sm:min-h-8">
        Open the main card
      </Link>
    </div>
  );
}
