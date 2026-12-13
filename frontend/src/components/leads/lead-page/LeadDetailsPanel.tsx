"use client";
// Shared lead-page pieces: who may do what (LeadPerms), the next-step buttons, and the Person and source and Automatic
// help sections (design canvas, Dec 2026), used by the desktop page and the phone page.
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import api from "@/lib/api";
import { ChevronDown, Phone, Plus, X } from "@/lib/icons";
import { cn } from "@/lib/utils";
import { AutopilotPanel } from "@/components/leads/AutopilotPanel";
import type { NextStep, NextStepAction, Temperature } from "@/lib/leadNextStep";
import { AutomationsSwitch } from "./JourneyCard";
import { WhereFromCard } from "./WhereFromCard";
import { LeadReviewCard } from "./LeadReviewCard";
import { StaySection } from "./StaySection";
import { AiRepliesToggle, TasksCard, useReveal } from "./PanelSections";
import { LeadSection } from "./PanelSection";
import { channelName, istDate, sourceName, when } from "./format";
import type { LeadDetail, LeadFeed, PipelineStage, RunAction } from "./types";
import { ContactTypeAiNote, ContactTypeControl, ContactTypeSuggestion, OtherEnquiries } from "./PersonBits";
import { ContactProgressTag } from "@/components/leads/leadViews";

export interface LeadPerms { canCall: boolean; canSend: boolean; canQuote: boolean; canBook: boolean; canEdit: boolean; canReveal: boolean; canOpenBookings: boolean }

const ACTION_LABEL: Record<NextStepAction, string> = {
  call: "Call now", message: "Message", quote: "Send quote", book: "Add booking", open_booking: "Open booking", review_draft: "Review the AI reply", stage: "Move stage", mark_sold: "Mark as Sold",
};
const btn = "inline-flex min-h-11 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl px-3.5 text-[14px] font-semibold";
const btnPrimary = `${btn} bg-primary text-primary-foreground`;
const btnOutline = `${btn} border border-[var(--haip-border-strong)] bg-[var(--haip-card)] text-[var(--haip-fg-2)]`;

/** Buttons for a next step, filtered to what this person may do. Shared by the panel and the pinned bar. */
export function stepButtons(step: NextStep, perms: LeadPerms): NextStepAction[] {
  return step.actions.filter(a => (a !== "call" || perms.canCall) && (a !== "message" || perms.canSend) && (a !== "quote" || perms.canQuote)
    && (a !== "book" || perms.canBook) && (a !== "open_booking" || perms.canOpenBookings) && (a !== "review_draft" || perms.canSend)
    && (a !== "stage" || perms.canEdit) && (a !== "mark_sold" || perms.canEdit));
}

export function StepButton({ action, primary, run, small }: { action: NextStepAction; primary?: boolean; run: RunAction; small?: boolean }) {
  return (
    <button type="button" onClick={() => run(action === "review_draft" ? "review_draft" : action)}
      className={cn(primary ? btnPrimary : btnOutline, small && "sm:min-h-9 sm:px-3 sm:text-[13px]")}>
      {action === "call" && <Phone size={14} aria-hidden />}{ACTION_LABEL[action]}
    </button>
  );
}

/** Who they are and how they found you, as labelled rows (design canvas, Dec 2026): phone, where to reach them, where
 *  they came from, what they said, who it is, valid enquiry?. The full editors (measured touches + answer + note, the
 *  review with its checks) open under their row, with the same endpoints as before. Desktop panel and the phone's Person tab. */
export function PersonSourceSection({ lead, feed, perms, run, reveal, onAddSignal }: {
  lead: LeadDetail; feed?: LeadFeed; temp?: Temperature; perms: LeadPerms; run: RunAction; reveal: ReturnType<typeof useReveal>; onAddSignal?: () => void;
}) {
  const [open, setOpen] = useState<"source" | "review" | null>(null);
  const c = feed?.contact;
  const touches = useQuery<{ heard_about: string | null; choices?: { value: string; label: string }[] }>({
    queryKey: ["lead-touches", lead.inquiry_id], queryFn: () => api.get(`/leads/${lead.inquiry_id}/touches`).then(r => r.data), staleTime: 60_000,
  });
  const heard = touches.data?.heard_about ? (touches.data.choices ?? []).find(x => x.value === touches.data?.heard_about)?.label ?? touches.data.heard_about : null;
  const channels = feed?.channels ?? [];
  const wa = channels.find(ch => ch.channel === "whatsapp");
  const v = lead.validation;
  const row = "flex min-h-[42px] min-w-0 items-center gap-2.5 border-t border-[var(--haip-border)] py-2 text-[14px]";
  const label = "w-[104px] shrink-0 text-[12px] font-semibold text-[var(--haip-fg-subtle)]";
  const link = "inline-flex min-h-11 shrink-0 items-center gap-1 px-1 text-[13px] font-semibold text-primary sm:min-h-8";
  const pick = "flex min-h-11 min-w-0 flex-1 items-center gap-1 rounded-lg border border-[var(--haip-border)] bg-[var(--haip-card)] px-2.5 text-left text-[13px] font-semibold sm:min-h-9";
  return (
    <LeadSection label="Person and source" title="Person and source" className="gap-0">
      <div className="mt-1.5" />
      <div className={row}>
        <span className={label}>Phone</span>
        <span className="min-w-0 flex-1 truncate tabular-nums">{reveal.shown?.phone || c?.phone_masked || "No phone yet"}</span>
        {perms.canReveal && c?.has_phone && !reveal.shown && <button type="button" onClick={reveal.reveal} disabled={reveal.pending} className={link}>Show</button>}
        {onAddSignal && <button type="button" onClick={onAddSignal} className={link}><Plus size={12} aria-hidden /> Add</button>}
      </div>
      <div className={`${row} items-start`}>
        <span className={`${label} pt-0.5`}>Reach on</span>
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          {channels.length === 0 && <span className="text-[13px] text-[var(--haip-fg-subtle)]">{c?.has_phone ? "Phone only, no chat yet" : "No chat yet"}</span>}
          {channels.map(ch => (
            <span key={ch.conversation_id} className="flex items-center justify-between gap-2 text-[13px]">
              <span className="whitespace-nowrap font-semibold">{channelName(ch.channel)}</span>
              <span className="truncate text-right text-[var(--haip-fg-subtle)]">{ch.last_inbound_at ? `wrote ${when(ch.last_inbound_at)}` : ch.can_send ? "can message" : "read only"}</span>
            </span>
          ))}
          {perms.canSend && (wa?.can_send || c?.has_phone) && (
            <button type="button" onClick={() => run("message")} className={`${link} -ml-1 self-start`}>{wa ? "Message on WhatsApp" : "Start on WhatsApp"}</button>
          )}
        </span>
      </div>
      <div className={row}>
        <span className={label}>Came from</span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-[13.5px] font-semibold">{sourceName(lead.source)}</span>
          {c?.first_touch_channel && <span className="truncate text-[12px] text-[var(--haip-fg-subtle)]">First contact: {channelName(c.first_touch_channel)}{c.first_touch_at ? `, ${istDate(c.first_touch_at)}` : ""}</span>}
        </span>
      </div>
      <div className={row}>
        <span className={label}>They said</span>
        <button type="button" onClick={() => setOpen(o => (o === "source" ? null : "source"))} aria-expanded={open === "source"}
          className={cn(pick, heard ? "text-[var(--haip-fg)]" : "text-[var(--haip-fg-subtle)]")}>
          <span className="min-w-0 flex-1 truncate">{heard || "Not asked yet"}</span><ChevronDown size={14} className={cn("shrink-0 transition-transform", open === "source" && "rotate-180")} aria-hidden />
        </button>
      </div>
      {open === "source" && <div className="pb-3"><WhereFromCard inquiryId={lead.inquiry_id} canEdit={perms.canEdit} bare /></div>}
      <div className={row}>
        <span className={label}>Who it is</span>
        <span className="min-w-0 flex-1"><ContactTypeControl lead={lead} canEdit={perms.canEdit} /></span>
      </div>
      <ContactTypeAiNote lead={lead} canEdit={perms.canEdit} />
      <ContactTypeSuggestion lead={lead} canEdit={perms.canEdit} />
      <div className={row}>
        <span className={label}>Valid enquiry?</span>
        <span className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
          <span className={cn("text-[13px] font-semibold", v?.status === "valid" ? "text-[var(--haip-status-success-fg)]" : v?.status === "invalid" ? "text-[var(--haip-status-danger-fg)]" : "text-[var(--haip-fg-subtle)]")}>
            {v?.status === "valid" ? "Valid" : v?.status === "invalid" ? "Not valid" : "Not reviewed yet"}{v?.by_name ? ` · ${v.by_name}` : ""}
          </span>
          <button type="button" onClick={() => setOpen(o => (o === "review" ? null : "review"))} aria-expanded={open === "review"} className={`${link} ml-auto`}>
            {open === "review" ? "Close" : perms.canEdit ? "Review" : "See"}
          </button>
        </span>
      </div>
      {open === "review" && (
        <div className="pb-1"><LeadReviewCard inquiryId={lead.inquiry_id} leadType={lead.lead_type} validation={lead.validation} validity={lead.validity} canEdit={perms.canEdit} bare /></div>
      )}
    </LeadSection>
  );
}

/** What HAIP does on its own for this lead: AI replies per chat, the lead workflows, and the stage autopilot (suggestions a
 *  person applies). Same controls and endpoints as before. */
export function AutomaticHelpSection({ lead, feed, canEdit, meRole }: { lead: LeadDetail; feed?: LeadFeed; canEdit: boolean; meRole: string }) {
  return (
    <LeadSection label="Automatic help" title="Automatic help on this lead" className="gap-0">
      <div className="mt-1.5" />
      {feed && <AiRepliesToggle channels={feed.channels} inquiryId={lead.inquiry_id} />}
      <div className="border-t border-[var(--haip-border)] py-1"><AutomationsSwitch inquiryId={lead.inquiry_id} canEdit={canEdit} /></div>
      <p className="border-t border-[var(--haip-border)] py-2.5 text-[12.5px] leading-snug text-[var(--haip-fg-2)]">Stage moves: HAIP suggests, a person applies.</p>
      <AutopilotPanel inquiryId={lead.inquiry_id} autopilot={lead.autopilot} canEdit={["owner", "manager", "reservations", "concierge"].includes(meRole)} />
    </LeadSection>
  );
}
