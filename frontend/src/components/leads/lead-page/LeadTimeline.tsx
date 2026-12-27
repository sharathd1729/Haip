"use client";
// The lead page's ONE timeline (lead page redesign, Dec 2026): what used to be spread over the conversation, the Journey
// card, the workflow list and the Evidence card is one history from "Lead received" to now. No new endpoint: the feed
// (GET /leads/{id}/feed) plus the journey (GET /leads/{id}/journey) and uploads (GET /leads/{id}/evidence) the old
// cards already read, with the same query keys, so their caches are shared.
import { useMemo, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import api from "@/lib/api";
import { cn } from "@/lib/utils";
import { Upload } from "@/lib/icons";
import { ACTION_LABEL, STATUS_LABEL, STATUS_TONE } from "@/components/workflows/ActivityTab";
import { LeadThread } from "./LeadThread";
import { EvidenceCard, EVIDENCE_STATUS, describeEvidence, type EvidenceItem } from "./EvidenceCard";
import { useJourney, type Journey } from "./JourneyCard";
import { LeadSection } from "./PanelSection";
import type { FeedItem, TimelineEvent } from "./types";

// Journey moments the feed has no item for. Calls, proposals and the outcome are already feed items (call, quote, stage).
const MOMENTS: Record<string, { title: string; mark: TimelineEvent["mark"] }> = {
  received: { title: "Lead received", mark: "received" },
  notified: { title: "Team told", mark: "team" },
  viewed: { title: "Seen", mark: "seen" },
};

/** Journey moments, workflow actions and uploads as timeline entries. Pure, so it is tested on its own. */
export function timelineEvents(journey?: Journey, evidence: EvidenceItem[] = []): TimelineEvent[] {
  const out: TimelineEvent[] = [];
  for (const s of journey?.steps ?? []) {
    const m = MOMENTS[s.key];
    if (m && s.at) out.push({ id: `journey-${s.key}`, at: s.at, title: m.title, detail: s.detail, mark: s.warn ? "warn" : m.mark });
  }
  for (const a of journey?.automations ?? []) {
    if (!a.at) continue;
    out.push({ id: `auto-${a.id}`, at: a.at, mark: "workflow", title: `Workflow: ${a.playbook_name}`,
      detail: [ACTION_LABEL[a.action] ?? a.action.replace(/_/g, " "), a.reason].filter(Boolean).join(" · "),
      status: STATUS_LABEL[a.status] ?? a.status, statusTone: STATUS_TONE[a.status] ?? "neutral" });
  }
  for (const e of evidence) {
    const who = e.uploaded_by_name || "Someone";
    out.push({ id: `evidence-${e.id}`, at: e.created_at, mark: "upload",
      title: e.kind === "chat_export" ? `${who} uploaded a WhatsApp chat` : `${who} uploaded a call recording`,
      detail: describeEvidence(e), status: e.status === "done" ? null : EVIDENCE_STATUS[e.status]?.label ?? e.status,
      statusTone: EVIDENCE_STATUS[e.status]?.tone ?? "neutral" });
  }
  return out;
}

export function LeadTimeline({ items, inquiryId, canSend, canEdit, canOpenBookings, capped, messagesRestricted, after, composer, handlingMode, origin, linkedChannels, autoTags }: {
  items: FeedItem[]; inquiryId: string; canSend: boolean; canEdit: boolean; canOpenBookings: boolean; capped: boolean; messagesRestricted: boolean;
  /** Shown after the last entry (the sales agent's waiting quote). */
  after?: ReactNode;
  /** The reply box, at the bottom of the timeline card. */
  composer?: ReactNode;
  handlingMode?: "ai" | "human";
  origin?: { code: string; label: string; source_ref?: string | null; touchpoints?: number } | null;
  linkedChannels?: string[];
  autoTags?: {
    dates?: string[];
    guest_count?: string | null;
    property_interest?: string[];
    channel_intent?: string[];
    intent_level?: "high_intent" | "warm" | "browsing";
  } | null;
}) {
  const [upload, setUpload] = useState(false);
  const { journey } = useJourney(inquiryId);
  const evidenceQ = useQuery<{ items: EvidenceItem[] }>({
    queryKey: ["lead-evidence", inquiryId], queryFn: () => api.get(`/leads/${inquiryId}/evidence`).then(r => r.data), staleTime: 30_000,
  });
  const evidence = evidenceQ.data?.items;
  const events = useMemo(() => timelineEvents(journey, Array.isArray(evidence) ? evidence : []), [journey, evidence]);
  const total = items.length + events.length;

  return (
    <LeadSection label="Timeline" title="Timeline" note={`From the first message to now · ${total} ${total === 1 ? "entry" : "entries"}`} className="gap-3.5"
      actions={canEdit ? (
        <button type="button" onClick={() => setUpload(v => !v)} aria-expanded={upload}
          className={cn("inline-flex min-h-11 items-center gap-1.5 rounded-xl border px-3 text-[13px] font-semibold sm:min-h-9",
            upload ? "border-primary bg-[var(--haip-primary-tint)] text-primary" : "border-[var(--haip-border)] bg-[var(--haip-card)] text-[var(--haip-fg)]")}>
          <Upload size={14} aria-hidden /> Upload chat or recording
        </button>
      ) : undefined}>
      {(handlingMode || origin || (linkedChannels && linkedChannels.length > 0) || autoTags) && (
        <div
          data-testid="lifecycle-strip"
          className="flex flex-wrap items-center gap-1.5 rounded-xl border border-[var(--haip-border)] bg-[var(--haip-surface)] px-3 py-2 text-[11.5px]"
        >
          {handlingMode && (
            <span
              className={cn(
                "inline-flex items-center rounded-full px-2 py-0.5 font-semibold",
                handlingMode === "ai"
                  ? "bg-[var(--haip-primary-tint)] text-primary"
                  : "border border-[var(--haip-border-strong)] bg-[var(--haip-card)] text-[var(--haip-fg)]",
              )}
            >
              {handlingMode === "ai" ? "AI Handling" : "Human Takeover"}
            </span>
          )}
          {origin && (
            <span className="inline-flex items-center gap-1 rounded-full border border-[var(--haip-border)] bg-[var(--haip-card)] px-2 py-0.5 font-medium text-[var(--haip-fg-2)]">
              Origin: <strong className="font-semibold text-[var(--haip-fg)]">{origin.label}</strong>
              {origin.source_ref ? ` · ${origin.source_ref}` : ""}
            </span>
          )}
          {linkedChannels?.map(ch => (
            <span key={ch} className="rounded-full bg-[var(--haip-card)] px-2 py-0.5 text-[var(--haip-fg-muted)]">
              {ch}
            </span>
          ))}
          {autoTags?.intent_level === "high_intent" && (
            <span className="rounded-full bg-[var(--haip-status-danger-bg)] px-2 py-0.5 font-semibold text-[var(--haip-status-danger-fg)]">
              High intent
            </span>
          )}
          {autoTags?.guest_count && (
            <span className="rounded-full bg-[var(--haip-card)] px-2 py-0.5 font-medium text-[var(--haip-fg-2)]">
              {autoTags.guest_count}
            </span>
          )}
          {autoTags?.dates?.slice(0, 1).map(d => (
            <span key={d} className="rounded-full bg-[var(--haip-card)] px-2 py-0.5 font-medium text-[var(--haip-fg-2)]">
              {d}
            </span>
          ))}
          {autoTags?.property_interest?.slice(0, 2).map(p => (
            <span key={p} className="rounded-full bg-[var(--haip-card)] px-2 py-0.5 font-medium text-[var(--haip-fg-2)]">
              {p}
            </span>
          ))}
        </div>
      )}
      {upload && <EvidenceCard inquiryId={inquiryId} canEdit={canEdit} />}
      <LeadThread items={items} events={events} steps={journey?.steps} inquiryId={inquiryId} canSend={canSend}
        canOpenBookings={canOpenBookings} capped={capped} messagesRestricted={messagesRestricted} />
      {after}
      {composer && <div className="border-t border-[var(--haip-border)] pt-3">{composer}</div>}
    </LeadSection>
  );
}
