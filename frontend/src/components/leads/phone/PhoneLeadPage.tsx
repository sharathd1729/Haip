"use client";
// The lead page on a phone, as approved on the design canvas (Dec 2026; UI only): a compact header (who, how long in the
// stage, owner), the stage track, ONE "Do this now" card, then tabs, and Call / WhatsApp / Quote pinned at the bottom:
//   Timeline       one history from "Lead received" to now (LeadTimeline: feed, journey steps, workflows, uploads) + composer
//   Stay / Trip    the segment's word: summary, every stay field, still to find out, quote and booking (StaySection), the
//                  won / lost reason on a closed lead, other enquiries, To do
//   Person         how to reach them, where they came from, valid enquiry?, and Automatic help
// Everything is the desktop page's own pieces and endpoints (components/leads/lead-page/*): stage, owner, lost-with-reason,
// won-with-reason, task, log call, send package and the call panel are the same sheets. Desktop keeps its own layout.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { useSegment } from "@/lib/segments";
import { useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useSession } from "next-auth/react";
import api from "@/lib/api";
import { Calendar, CheckSquare, ChevronDown, ChevronLeft, Eye, FileText, Flag, MessageCircle, MoreHorizontal, Phone, Send, Sparkles, User } from "@/lib/icons";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/components/ui/toast";
import { EmptyState, QuickAction, Tabs } from "@/components/ui/kit";
import { useQuoteSheet } from "@/components/quotes/QuoteSheetProvider";
import { useCanQuote } from "@/components/quotes/SendQuoteButton";
import { SalesActionCard } from "@/components/sales/SalesActionCard";
import { deriveNextStep, leadTemperature, pickLiveBooking } from "@/lib/leadNextStep";
import { LeadTimeline } from "@/components/leads/lead-page/LeadTimeline";
import { OtherEnquiries } from "@/components/leads/lead-page/PersonBits";
import { DoThisNow, StageTrack, inStageFor } from "@/components/leads/lead-page/LeadPageParts";
import { EditableName } from "@/components/leads/lead-page/EditableName";
import { StaySection } from "@/components/leads/lead-page/StaySection";
import { AutomaticHelpSection, PersonSourceSection } from "@/components/leads/lead-page/LeadDetailsPanel";
import { LeadComposer, type ComposerHandle } from "@/components/leads/lead-page/LeadComposer";
import { CallPanel, useClickToCall } from "@/components/leads/lead-page/CallPanel";
import { LogCallSheet } from "@/components/leads/lead-page/LogCallSheet";
import { LostSheet, MoreSheet, OwnerSheet, StageSheet, TaskSheet, type SheetKey } from "@/components/leads/lead-page/LeadSheets";
import { SoldSheet } from "@/components/leads/lead-page/SoldSheet";
import { SendPackageSheet } from "@/components/leads/lead-page/SendPackageSheet";
import { TasksCard, useReveal } from "@/components/leads/lead-page/PanelSections";
import { forgetChoices, hasRememberedChoice, useContactChoice } from "@/components/contact/ContactChoice";
import { firstName } from "@/components/leads/lead-page/format";
import type { LeadActionKey, LeadDetail, LeadFeed, PipelineStage } from "@/components/leads/lead-page/types";
import { OutcomeReasonCard } from "./LeadHero";
import { FoldedNotice } from "@/components/leads/lead-page/FoldedNotice";
import { NumberCheckCard } from "@/components/leads/NumberCheck";
import { useCan } from "@/lib/access";

type Tab = "timeline" | "stay" | "person";
const LIVE_QUOTE = new Set(["issued", "pending_approval", "accepted"]);
const status = (e: unknown) => (e as { response?: { status?: number } })?.response?.status;

export function PhoneLeadPage({ inquiryId }: { inquiryId: string }) {
  const seg = useSegment();
  const router = useRouter();
  const qc = useQueryClient();
  const { toast } = useToast();
  const { data: session } = useSession();
  const user = session?.user as { role?: string; id?: string } | undefined;
  const can = useCan();
  const quoteSheet = useQuoteSheet();
  const canQuote = useCanQuote();
  const [tab, setTab] = useState<Tab>("timeline");
  const [sheet, setSheet] = useState<SheetKey>(null);
  const [wonStage, setWonStage] = useState<PipelineStage | null>(null);
  const [logOpen, setLogOpen] = useState(false);
  const [packageOpen, setPackageOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const composer = useRef<ComposerHandle>(null);
  useEffect(() => setMounted(true), []);

  // Same queries and keys as the desktop page, so switching layout or coming back reuses the cache.
  const leadQ = useQuery<LeadDetail>({
    queryKey: ["lead", inquiryId], queryFn: () => api.get(`/leads/${inquiryId}`).then(r => r.data),
    refetchOnWindowFocus: true, staleTime: 10_000, retry: (n, e) => n < 2 && ![401, 403, 404].includes(status(e) ?? 0),
  });
  const feedQ = useQuery<LeadFeed>({
    queryKey: ["lead-feed", inquiryId], queryFn: () => api.get(`/leads/${inquiryId}/feed`).then(r => r.data),
    refetchOnWindowFocus: true, staleTime: 10_000, enabled: leadQ.isSuccess,
  });
  const viewedFor = useRef<string | null>(null);
  useEffect(() => {   // lead journey "viewed", once per visit, best-effort (as on desktop)
    if (!leadQ.isSuccess || viewedFor.current === inquiryId) return;
    viewedFor.current = inquiryId;
    try { void Promise.resolve(api.post(`/leads/${inquiryId}/viewed`)).catch(() => undefined); } catch { /* tracking only */ }
  }, [leadQ.isSuccess, inquiryId]);
  const stagesQ = useQuery<PipelineStage[]>({ queryKey: ["pipeline-stages"], queryFn: () => api.get("/pipeline-stages").then(r => r.data), staleTime: 5 * 60_000 });
  const { data: me } = useQuery<{ id: string }>({ queryKey: ["users", "me"], queryFn: () => api.get("/users/me").then(r => r.data), staleTime: 60_000 });
  const refresh = useMutation({
    mutationFn: () => api.post(`/leads/${inquiryId}/refresh-summary`),
    onSuccess: () => { toast({ title: "Summary queued", description: "It is rewritten in the background." }); setTimeout(() => qc.invalidateQueries({ queryKey: ["lead", inquiryId] }), 8000); },
  });

  const lead = leadQ.data;
  const feed = feedQ.data;
  const stages = stagesQ.data ?? [];
  const items = useMemo(() => feed?.items ?? [], [feed]);
  const calls = useMemo(() => items.filter(i => i.kind === "call"), [items]);
  const refetchFeed = useCallback(() => { feedQ.refetch(); }, [feedQ]);
  const call = useClickToCall(inquiryId, calls, refetchFeed);
  const reveal = useReveal(inquiryId);

  const name = firstName(lead?.display_name);
  const hasPhone = !!feed?.contact.has_phone;
  const canCall = hasPhone && can(["calls.write", "conversations.send"]);   // anyone who may reach the guest
  const canSend = can("conversations.send");
  const canBook = can("bookings.write");
  const canEdit = can("leads.write");
  const canReveal = can("guests.pii.reveal");
  const canOpenBookings = can("bookings.read");
  const stage = stages.find(s => s.key === lead?.stage_key);
  const stageLabel = stage?.label ?? (lead?.stage_key || lead?.inquiry_stage || "").replace(/_/g, " ");   // same fallback as the details panel
  const quote = (lead?.quote_history ?? []).find(q => (q.option_rank ?? 1) === 1 && LIVE_QUOTE.has(q.status || ""));
  const booking = pickLiveBooking(feed?.bookings ?? [], inquiryId, lead?.check_in);
  const facts = feed && lead ? {
    name, stage: { key: lead.stage_key, label: stage?.label, category: stage?.category, is_closed_won: stage?.is_closed_won, is_closed_lost: stage?.is_closed_lost },
    hasPhone, lastInboundAt: feed.facts.last_inbound_at, lastOutboundAt: feed.facts.last_outbound_at,
    unansweredOutboundCalls: feed.facts.unanswered_outbound_calls, missedInboundUnreturned: feed.facts.missed_inbound_unreturned,
    pendingDrafts: feed.facts.pending_drafts, lostReason: feed.trip.lost_reason,
    openQuote: quote ? { amount: quote.amount, validUntil: quote.valid_until, sharedVia: quote.shared_via, status: quote.status } : null,
    booking: booking ? { id: booking.booking_id, outstanding: booking.amount_restricted ? null : booking.outstanding, checkIn: booking.check_in,
      checkOut: booking.check_out, propertyName: booking.property_name } : null,
    pastBooking: (feed.bookings ?? []).some(b => b.inquiry_id === inquiryId && b.status === "checked_out"), words: seg,
  } : null;
  const step = facts ? deriveNextStep(facts) : null;
  const temp = facts ? leadTemperature(facts) : undefined;
  const perms = { canCall, canSend, canQuote, canBook, canEdit, canReveal, canOpenBookings };

  const message = () => { setTab("timeline"); setTimeout(() => composer.current?.focus("whatsapp"), 250); };
  // Agents also use their own phone and WhatsApp (owner, 28 Nov 2026): Call and WhatsApp each offer two ways.
  const callChoice = useContactChoice({ kind: "call", inquiryId, name, canReveal, phoneMasked: feed?.contact.phone_masked, onOffice: () => call.start() });
  const waChoice = useContactChoice({ kind: "whatsapp", inquiryId, name, canReveal, phoneMasked: feed?.contact.phone_masked, onOffice: message });
  const run = (key: LeadActionKey) => {
    switch (key) {
      case "call":
        if (!hasPhone) { toast({ variant: "error", title: `${name} hasn't shared a phone number yet` }); return; }
        setSheet(null); callChoice.start(); return;                            // My phone | Office line
      case "message": setSheet(null); if (hasPhone) waChoice.start(); else message(); return;   // My WhatsApp | HAIP WhatsApp
      case "quote": setSheet(null); quoteSheet.open({ inquiryId, from: "lead", name: lead?.display_name }); return;
      case "book": router.push(`/dashboard/bookings/new?inquiry=${encodeURIComponent(inquiryId)}`); return;
      case "open_booking": if (booking) router.push(`/dashboard/bookings/${booking.booking_id}`); return;
      case "mark_sold": {
        const won = stages.find(st => st.is_closed_won);
        if (!won) { toast({ variant: "error", title: "This workspace has no Sold stage", description: "Add one in Leads → Pipeline settings." }); return; }
        setWonStage(won); setSheet("won"); return;
      }
      case "review_draft":
        setTab("timeline");
        setTimeout(() => document.querySelector("[data-testid='thread-draft']")?.scrollIntoView({ block: "center", behavior: "smooth" }), 250);
        return;
      default: setSheet(key as SheetKey);
    }
  };

  if (leadQ.isPending) {
    return <div className="grid gap-3 px-4 py-3" aria-busy="true"><Skeleton className="h-20 rounded-2xl" /><Skeleton className="h-14 rounded-xl" /><Skeleton className="h-64 rounded-2xl" /></div>;
  }
  if (leadQ.isError || !lead) {
    const s = status(leadQ.error);
    const [title, hint] = s === 404 ? ["Lead not found", "It may have been merged into another lead, or it belongs to someone else's list."]
      : s === 403 ? ["You don't have access to this lead", "Ask an owner or manager to give your role access to leads."]
        : s === 401 ? ["You've been signed out", "Sign in again to open this lead."]
          : ["Couldn't load this lead", "Check your connection and try again."];
    return (
      <EmptyState title={title} hint={hint} action={<div className="flex gap-2">
        {s !== 404 && s !== 403 && s !== 401 && <button type="button" onClick={() => leadQ.refetch()} className="haip-btn-primary min-h-11">Try again</button>}
        <Link href="/dashboard/leads" className="haip-btn-secondary inline-flex min-h-11 items-center">Back to Leads</Link>
      </div>} />
    );
  }

  const closedKind = stage?.is_closed_won ? "won" : stage?.is_closed_lost ? "lost" : null;
  const owner = lead.assigned_agent_name;
  const barBtn = "inline-flex min-h-12 items-center justify-center gap-1.5 rounded-xl border border-[var(--haip-border)] bg-[var(--haip-card)] text-[14px] font-semibold text-[var(--haip-fg)] disabled:opacity-50";
  return (
    // The design canvas's phone lead page: header, stage track, Do this now, three tabs, and Call / WhatsApp / Quote at the
    // bottom. The page scrolls; the tabs and the contact bar stay in reach.
    <div className="flex h-full flex-col bg-[var(--haip-bg,var(--background))]">
      <header className="flex shrink-0 items-center gap-1 border-b border-[var(--haip-border)] bg-[var(--haip-card)] py-2 pl-1 pr-2.5">
        <Link href="/dashboard/leads" aria-label="Back to Leads" className="grid size-11 shrink-0 place-items-center rounded-xl text-[var(--haip-fg)]"><ChevronLeft size={20} aria-hidden /></Link>
        <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-full bg-[var(--haip-surface)] text-[13px] font-semibold text-[var(--haip-fg-2)]">
          {(lead.display_name || "?").split(/\s+/).map(w => w.charAt(0)).join("").slice(0, 2).toUpperCase()}
        </span>
        <div className="ml-1.5 grid min-w-0 flex-1">
          <EditableName inquiryId={inquiryId} name={lead.display_name} canEdit={canEdit}
            className="haip-page-title haip-page-title--keep truncate font-[family-name:var(--font-display)] text-[18px] font-semibold leading-tight text-[var(--haip-fg)]" />
          <span className="flex min-w-0 items-center gap-1 text-[12px] text-[var(--haip-fg-subtle)]">
            <button type="button" onClick={() => setSheet("stage")} disabled={!canEdit} aria-haspopup="dialog" aria-label={`Stage: ${stageLabel || "none"}`}
              className="inline-flex min-h-8 min-w-0 items-center gap-0.5 truncate font-semibold text-primary disabled:opacity-90">{inStageFor(lead, items, stageLabel)}{canEdit && <ChevronDown size={11} aria-hidden />}</button>
            <span aria-hidden>·</span>
            <button type="button" onClick={() => setSheet("owner")} disabled={!canEdit} aria-haspopup="dialog" aria-label={`Owner: ${owner || "nobody"}`}
              className="inline-flex min-h-8 min-w-0 items-center gap-0.5 truncate disabled:opacity-90">{owner || "No owner"}{canEdit && <ChevronDown size={11} aria-hidden />}</button>
          </span>
        </div>
        <button type="button" onClick={() => setSheet("more")} aria-label="More actions" aria-haspopup="dialog" className="grid size-11 shrink-0 place-items-center rounded-xl text-[var(--haip-fg-2)]"><MoreHorizontal size={20} aria-hidden /></button>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <div className="flex flex-col gap-3 px-3 pb-5 pt-2.5">
          <FoldedNotice foldedIntoId={lead.folded_into_id} />
          <NumberCheckCard inquiryId={inquiryId} check={lead.number_check} canEdit={canEdit} />
          <StageTrack stages={stages} lead={lead} items={items} />
          {/* Log a call and Send package stay visible on the lead (owner feedback, Oct 2026), not only in the ⋯ menu. */}
          {(canEdit || (canSend && hasPhone)) && (
            <div className="flex flex-wrap gap-2">
              {canEdit && <QuickAction icon={Phone} onClick={() => setLogOpen(true)}>Log a call</QuickAction>}
              {canSend && hasPhone && <QuickAction icon={Send} onClick={() => setPackageOpen(true)}>Send package</QuickAction>}
            </div>
          )}
          {step && <DoThisNow step={step} perms={perms} run={run} lead={lead} stages={stages} compact />}

          <div className="sticky top-0 z-[2] -mx-3 bg-[var(--haip-bg,var(--background))] px-3 py-1">
            <Tabs label="Lead sections" value={tab} onChange={v => setTab(v as Tab)} className="w-full [&>button]:flex-1 [&>button]:justify-center [&>button]:px-2"
              items={[{ value: "timeline", label: "Timeline" }, { value: "stay", label: seg.booking.One }, { value: "person", label: "Person" }]} />
          </div>

          {tab === "timeline" && (
            feedQ.isPending ? <div className="grid gap-2"><Skeleton className="h-12 w-2/3 rounded-2xl" /><Skeleton className="ml-auto h-12 w-1/2 rounded-2xl" /></div>
              : feedQ.isError ? <EmptyState title="Couldn't load the conversation" hint="Check your connection and try again."
                action={<button type="button" onClick={() => feedQ.refetch()} className="haip-btn-primary min-h-11">Try again</button>} />
                : <LeadTimeline items={items} inquiryId={inquiryId} canSend={canSend} canEdit={canEdit} canOpenBookings={canOpenBookings} capped={!!feed?.capped}
                    messagesRestricted={!!feed?.messages_restricted}
                    handlingMode={feed?.handling_mode} origin={feed?.origin} linkedChannels={feed?.linked_channels} autoTags={feed?.auto_tags}
                    after={<SalesActionCard inquiryId={inquiryId} />}
                    composer={
                      <LeadComposer ref={composer} inCard channels={feed?.channels ?? []} name={name} canSend={canSend} canQuote={canQuote} canBook={canBook} hasPhone={canCall} run={run}
                        startWhatsApp={feed?.contact.has_phone && feed.guest_id ? { guestId: feed.guest_id, inquiryId } : null}
                        onSent={ch => { toast({ variant: "success", title: `Sent on ${ch === "instagram" ? "Instagram" : "WhatsApp"}`, description: "Logged on this lead." }); qc.invalidateQueries({ queryKey: ["lead-feed", inquiryId] }); }}
                        onError={msg => toast({ variant: "error", title: "Not sent", description: msg })} />
                    } />
          )}
          {tab === "stay" && (
            <div className="grid gap-3">
              {closedKind && <OutcomeReasonCard inquiryId={inquiryId} kind={closedKind} />}
              <StaySection lead={lead} feed={feed} stages={stages} canEdit={canEdit} canQuote={canQuote} canBook={canBook} canOpenBookings={canOpenBookings}
                run={run} onRefresh={() => refresh.mutate()} refreshing={refresh.isPending} />
              <OtherEnquiries lead={lead} />
              <TasksCard feed={feed} inquiryId={inquiryId} closed={!!stage?.is_closed_lost || lead.stage_key === "unsuitable"} run={run} />
            </div>
          )}
          {tab === "person" && (
            <div className="grid gap-3">
              <PersonSourceSection lead={lead} feed={feed} perms={perms} run={run} reveal={reveal} />
              <AutomaticHelpSection lead={lead} feed={feed} canEdit={canEdit} meRole={user?.role ?? ""} />
            </div>
          )}
        </div>
      </div>

      <div role="group" aria-label="Contact" className="grid shrink-0 grid-cols-3 gap-2 border-t border-[var(--haip-border)] bg-[var(--haip-card)] px-3 pb-3 pt-2.5">
        <button type="button" className={barBtn} onClick={() => run("call")} disabled={!canCall}><Phone size={16} aria-hidden />Call</button>
        <button type="button" className={barBtn} onClick={() => run("message")} disabled={!canSend}><MessageCircle size={16} aria-hidden />WhatsApp</button>
        <button type="button" className={barBtn} onClick={() => run("quote")} disabled={!canQuote}><FileText size={16} aria-hidden />Quote</button>
      </div>

      {mounted && createPortal(
        <CallPanel phase={call.phase} error={call.error} newCall={call.newCall} name={name} onClose={call.close}
          onRetry={() => { call.close(); setTimeout(call.start, 0); }}
          onLogCall={canEdit ? () => { call.close(); setLogOpen(true); } : undefined}
          onSendPackage={canSend && hasPhone ? () => { call.close(); setPackageOpen(true); } : undefined} />, document.body)}
      <LogCallSheet open={logOpen} onClose={() => setLogOpen(false)} inquiryId={inquiryId} name={name} />
      <SendPackageSheet open={packageOpen} onClose={() => setPackageOpen(false)} inquiryId={inquiryId} name={name} />
      <StageSheet open={sheet === "stage"} onClose={() => setSheet(null)} inquiryId={inquiryId} stages={stages} currentKey={lead.stage_key}
        canReverse={can("leads.reopen")} onLost={() => setSheet("lost")} onWon={s => { setWonStage(s); setSheet("won"); }} />
      <SoldSheet open={sheet === "won"} onClose={() => setSheet(null)} inquiryId={inquiryId} name={name} hasBooking={!!booking} stage={wonStage ?? stages.find(s => s.is_closed_won)} />
      <LostSheet open={sheet === "lost"} onClose={() => setSheet(null)} inquiryId={inquiryId} name={name} lostStage={stages.find(s => s.is_closed_lost)} />
      <OwnerSheet open={sheet === "owner"} onClose={() => setSheet(null)} inquiryId={inquiryId} ownerId={lead.assigned_agent_id} />
      <TaskSheet open={sheet === "task"} onClose={() => setSheet(null)} inquiryId={inquiryId} guestId={lead.guest_id} meId={me?.id ?? user?.id} name={name} />
      <MoreSheet open={sheet === "more"} onClose={() => setSheet(null)} items={[
        ...(canQuote ? [{ key: "quote" as const, label: "Send quote", icon: <Sparkles size={15} aria-hidden />, onClick: () => run("quote") }] : []),
        ...(canBook ? [{ key: "book" as const, label: "Add booking", icon: <Calendar size={15} aria-hidden />, onClick: () => run("book") }] : []),
        ...(canEdit ? [{ key: "stage" as const, label: "Move stage", hint: `Now: ${stageLabel}`, icon: <Flag size={15} aria-hidden />, onClick: () => setSheet("stage") }] : []),
        ...(canEdit && !closedKind ? [{ key: "lost" as const, label: "Mark lost", onClick: () => setSheet("lost") }] : []),
        ...(canEdit ? [{ key: "log_call" as const, label: "Log a call", hint: "A call from your own phone", icon: <Phone size={15} aria-hidden />, onClick: () => { setSheet(null); setLogOpen(true); } }] : []),
        { key: "task" as const, label: "Add a task", icon: <CheckSquare size={15} aria-hidden />, onClick: () => setSheet("task") },
        ...(canEdit ? [{ key: "owner" as const, label: "Change owner", hint: `Now: ${lead.assigned_agent_name || "nobody"}`, icon: <User size={15} aria-hidden />, onClick: () => setSheet("owner") }] : []),
        ...(canReveal && hasPhone ? [{ key: "reveal" as const, label: reveal.shown?.phone ? `Phone: ${reveal.shown.phone}` : "Show full phone number", hint: "Shown for 30 seconds · logged", icon: <Eye size={15} aria-hidden />, onClick: () => { reveal.reveal(); } }] : []),
        ...(mounted && hasRememberedChoice() ? [{ key: "forget_choice" as const, label: "Ask me again for Call and WhatsApp", hint: "Forgets the choice remembered on this device",
          onClick: () => { forgetChoices(); setSheet(null); toast({ title: "You will be asked next time" }); } }] : []),
      ]} />
      {callChoice.sheet}
      {waChoice.sheet}
    </div>
  );
}
