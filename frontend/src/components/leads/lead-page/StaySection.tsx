"use client";
// The lead page's ONE section about the stay (lead page redesign, Dec 2026; "Trip" for caravans, words from the segment):
// what HAIP read from the chats and calls (AI summary, full analysis), the editable stay fields with the unit
// availability (TripFields), what is still to find out, and the quote and booking (DealsCard). These used to be four
// separate places on the page. No new endpoint: GET /leads/{id} + /feed, edits through PATCH /inquiries/{id}.
import { useState } from "react";
import { cn } from "@/lib/utils";
import { useSegment, type Segment } from "@/lib/segments";
import { ChevronDown } from "@/lib/icons";
import { AiAnalysis } from "./AiAnalysis";
import { LeadSection } from "./PanelSection";
import { when } from "./format";
import { TripFields } from "./TripFields";
import { DealsCard } from "./PanelSections";
import type { LeadDetail, LeadFeed, PipelineStage, RunAction } from "./types";

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** What the team still has to ask: the stay fields that are empty, then the guest's questions nobody answered yet. */
export function stillToFindOut(lead: LeadDetail, seg: Pick<Segment, "start" | "end">): string[] {
  const out: string[] = [];
  if (!lead.check_in) out.push(`${cap(seg.start)} date`);
  else if (!lead.check_out) out.push(`${cap(seg.end)} date`);
  if (!lead.adults && !lead.children) out.push("How many guests");
  if (!lead.budget_estimate && !lead.budget_range_label && !lead.quoted_amount) out.push("Budget");
  for (const q of lead.ai_analysis?.unanswered_questions ?? []) if (q?.trim()) out.push(`They asked: “${q.trim()}”`);
  return out;
}

export function SummaryBox({ lead, stageLabel, stages, onRefresh, refreshing }: {
  lead: LeadDetail; stageLabel: string; stages: PipelineStage[]; onRefresh: () => void; refreshing: boolean;
}) {
  const a = lead.ai_analysis;
  const writtenAt = a?.written_stage_key;
  const writtenLabel = stages.find(s => s.key === writtenAt)?.label ?? writtenAt;
  const current = stages.find(s => s.key === lead.stage_key);
  const stale = writtenAt ? writtenAt !== lead.stage_key
    : !!lead.ai_summary && !current?.is_closed_lost && /\b(marked|moved|closed)\b[^.]{0,20}\blost\b/i.test(lead.ai_summary);
  return (
    <div className="grid gap-1 rounded-xl bg-[var(--haip-primary-tint)] px-3 py-2.5">
      <span className="flex items-center gap-2 text-[12px] font-bold text-primary">
        In short
        {a?.written_at && <span className="font-medium text-[var(--haip-fg-subtle)]">HAIP, {when(a.written_at)}</span>}
        <button type="button" onClick={onRefresh} disabled={refreshing} aria-label="Refresh the AI summary"
          className="-my-2 ml-auto min-h-11 px-1 text-[12.5px] font-bold text-primary disabled:opacity-60 sm:min-h-8">{refreshing ? "Asking…" : "Refresh"}</button>
      </span>
      <p className="text-[13.5px] leading-normal text-[var(--haip-fg)]">{lead.ai_summary || "No summary yet. It is written in the background after the next message or call."}</p>
      {stale && (
        <p className="text-[12.5px] font-semibold text-[var(--haip-status-warning-fg)]" data-testid="summary-stale">
          {writtenAt ? `Written when the lead was ${writtenLabel}. ` : "This summary may be out of date. "}The stage is now {stageLabel}; the next step follows the stage.
        </p>
      )}
    </div>
  );
}

export function StaySection({ lead, feed, stages, canEdit, canQuote, canBook, canOpenBookings, run, onRefresh, refreshing }: {
  lead: LeadDetail; feed?: LeadFeed; stages: PipelineStage[]; canEdit: boolean; canQuote: boolean; canBook: boolean; canOpenBookings: boolean;
  run: RunAction; onRefresh: () => void; refreshing: boolean;
}) {
  const seg = useSegment();
  const [showAnalysis, setShowAnalysis] = useState(false);
  const stageLabel = stages.find(s => s.key === lead.stage_key)?.label ?? (lead.stage_key || lead.inquiry_stage || "").replace(/_/g, " ");
  const ask = stillToFindOut(lead, seg);
  return (
    <LeadSection label={seg.booking.One} title={seg.booking.One} note={canEdit ? "Tap a value to change it" : undefined}>
        <SummaryBox lead={lead} stageLabel={stageLabel} stages={stages} onRefresh={onRefresh} refreshing={refreshing} />
        {lead.ai_analysis && (
          <>
            <button type="button" onClick={() => setShowAnalysis(v => !v)} aria-expanded={showAnalysis}
              className="-mt-2 inline-flex min-h-11 items-center gap-1 self-start text-[13px] font-semibold text-primary sm:min-h-9">
              Full analysis <ChevronDown size={13} className={cn("transition-transform", showAnalysis && "rotate-180")} aria-hidden />
            </button>
            {showAnalysis && <AiAnalysis analysis={lead.ai_analysis} onRefresh={onRefresh} refreshing={refreshing} />}
          </>
        )}
        <TripFields lead={lead} feed={feed} canEdit={canEdit} bare />
        {ask.length > 0 && (
          <div className="grid gap-1.5 rounded-xl bg-[var(--haip-accent-light)] px-3 py-2.5">
            <span className="text-[12px] font-bold text-[var(--haip-accent-ink)]">Still to find out</span>
            <ul className="flex flex-wrap gap-1.5">
              {ask.map(t => <li key={t} className="rounded-full bg-[var(--haip-card)] px-2.5 py-1 text-[13px] font-semibold text-[var(--haip-fg)] [overflow-wrap:anywhere]">{t}</li>)}
            </ul>
          </div>
        )}
        <div className="border-t border-[var(--haip-border)] pt-3">
          <DealsCard lead={lead} feed={feed} canQuote={canQuote} canBook={canBook} canOpenBookings={canOpenBookings} run={run} bare />
        </div>
    </LeadSection>
  );
}
