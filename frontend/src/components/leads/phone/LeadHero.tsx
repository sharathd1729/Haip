"use client";
// The won / lost reason card on a closed lead (lead_outcome, GET /leads/{id}/outcome, the same query the Won / Lost dialog
// reads). Shown on the phone lead page's Stay / Trip tab. (The old phone hero with its trip chips was replaced by the
// design canvas's header, Dec 2026.)
import { useQuery } from "@tanstack/react-query";
import api from "@/lib/api";
import type { OutcomeView } from "@/components/leads/lead-page/OutcomeSheet";

/** Why a closed lead was won or lost, as recorded (reason + note); "Not recorded" when nobody gave one. */
export function OutcomeReasonCard({ inquiryId, kind }: { inquiryId: string; kind: "won" | "lost" }) {
  const q = useQuery<OutcomeView>({
    queryKey: ["lead-outcome", inquiryId], queryFn: () => api.get(`/leads/${inquiryId}/outcome`).then(r => r.data), staleTime: 60_000,
  });
  const label = q.data?.reason ? q.data.catalogue?.[kind]?.find(o => o.key === q.data!.reason)?.label ?? q.data.reason.replace(/_/g, " ") : null;
  return (
    <section aria-label={kind === "won" ? "Why they booked" : "Why it was lost"}
      className="grid gap-1 rounded-xl border border-[var(--haip-border)] bg-[var(--haip-card)] px-3 py-2.5 text-[13.5px]">
      <span className="text-[12px] font-bold text-[var(--haip-fg-subtle)]">{kind === "won" ? "Why they booked" : "Why it was lost"}</span>
      {q.isPending ? <span className="text-[var(--haip-fg-subtle)]">Loading…</span>
        : q.isError ? <button type="button" onClick={() => q.refetch()} className="min-h-11 justify-self-start font-semibold text-primary">Couldn&apos;t load. Try again</button>
          : <span className="text-[var(--haip-fg)]">{label ?? "Not recorded"}{q.data?.note ? <span className="text-[var(--haip-fg-2)]"> · {q.data.note}</span> : null}</span>}
    </section>
  );
}
