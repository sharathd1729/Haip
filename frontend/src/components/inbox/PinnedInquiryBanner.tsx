"use client";
import { useQuery } from "@tanstack/react-query";
import api from "@/lib/api";
import { useSegment } from "@/lib/segments";
import { eyebrow } from "./inboxUi";

/**
 * HAIP Inbox UI-fidelity pass, ticket 5: prototype's "Pinned Inquiry" bar
 * above the thread -- dates/guests/budget + lead score at a glance without
 * opening the right panel. Reuses GET /leads/{inquiry_id} (same queryKey
 * ProfileCompletenessWidget/GuestPanel already fetch, so react-query
 * dedupes this into the same network call, no new backend endpoint).
 */

interface LeadSnapshot {
  check_in?: string | null;
  check_out?: string | null;
  adults?: number | null;
  children?: number | null;
  budget_estimate?: number | null;
  budget_currency?: string;
  profile_completeness_pct?: number;
}

function formatDate(iso?: string | null): string | null {
  if (!iso) return null;
  return new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short" });
}

export function PinnedInquiryBanner({ inquiryId, onOpen }: { inquiryId: string | null; /** Phone: tapping the row opens the guest details. */ onOpen?: () => void }) {
  const seg = useSegment();
  const { data: lead } = useQuery<LeadSnapshot>({
    queryKey: ["lead-detail", inquiryId],
    queryFn: () => api.get(`/leads/${inquiryId}`).then(r => r.data),
    enabled: !!inquiryId,
    staleTime: 30_000,
  });

  if (!inquiryId || !lead) return null;

  // Inbox redesign "trip bar": one slim row with what the agent needs to
  // quote -- missing details shown in amber so the next question is obvious.
  // Profile completeness is no longer repeated here (it lives in the guest
  // panel).
  const dateRange = lead.check_in
    ? `${formatDate(lead.check_in)}${lead.check_out ? ` – ${formatDate(lead.check_out)}` : ""}`
    : null;
  const guestCount = lead.adults != null
    ? `${lead.adults} adult${lead.adults === 1 ? "" : "s"}${lead.children ? ` · ${lead.children} kid${lead.children === 1 ? "" : "s"}` : ""}`
    : null;
  const budget = lead.budget_estimate != null
    ? `₹${lead.budget_estimate.toLocaleString("en-IN")}`
    : null;

  const facts: [string, string | null][] = [
    ["Guests", guestCount],
    ["Dates", dateRange],
    ["Budget", budget],
  ];

  // Mockup "trip bar": a sand row, "Stay" or "Trip" (the workspace's word), then the facts; a missing one says Not shared.
  return (
    <div className="relative flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1.5 border-b border-[var(--haip-border)] bg-muted px-4 py-[7px] text-[13px] max-md:min-h-10 max-md:gap-x-3">
      {onOpen && <button type="button" onClick={onOpen} aria-label={`${seg.booking.One} details`} className="absolute inset-0 cursor-pointer md:hidden" />}
      <span className={eyebrow}>{seg.booking.One}</span>
      {facts.map(([label, value]) => (
        <span key={label}>
          <span className="text-[var(--haip-fg-subtle)] max-md:sr-only">{label}</span>{" "}
          <b className={value ? "font-semibold text-[var(--haip-fg)]" : "font-semibold text-[var(--haip-accent-ink)]"}>{value ?? "Not shared"}</b>
        </span>
      ))}
    </div>
  );
}
