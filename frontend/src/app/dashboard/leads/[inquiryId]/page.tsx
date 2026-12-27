"use client";
// Lead page, as approved on the design canvas (Dec 2026; UI only, same endpoints, permissions, sheets and rules). Header:
// who, temperature, how long in the stage, owner (Change), and the actions (stage, Call, WhatsApp, Send quote, Add
// booking, Mark lost, ⋯). The stage track with the time spent in each stage. Then two columns: "Do this now" (the ONE
// next step, lib/leadNextStep.ts) and ONE timeline card from "Lead received" to now with the reply box at its foot
// (LeadTimeline); beside it Stay / Trip (the segment's word), To do, Person and source, Automatic help. On a narrower
// page the blocks stack: Do this now, Stay, To do, Timeline, Person, help. Phones get PhoneLeadPage.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useSession } from "next-auth/react";
import api from "@/lib/api";
import { cn } from "@/lib/utils";
import { useSegment } from "@/lib/segments";
import { Calculator, Calendar, CheckSquare, ChevronDown, ChevronLeft, Eye, Flag, MessageSquare, MoreHorizontal, Phone, Send, User } from "@/lib/icons";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/ui/page";
import { useToast } from "@/components/ui/toast";
import { useQuoteSheet } from "@/components/quotes/QuoteSheetProvider";
import { useCanQuote } from "@/components/quotes/SendQuoteButton";
import { deriveNextStep, leadTemperature, pickLiveBooking } from "@/lib/leadNextStep";
import { LeadTimeline } from "@/components/leads/lead-page/LeadTimeline";
import { EditableName } from "@/components/leads/lead-page/EditableName";
import { DoThisNow, StageTrack, inStageFor } from "@/components/leads/lead-page/LeadPageParts";
import { AutomaticHelpSection, PersonSourceSection, type LeadPerms } from "@/components/leads/lead-page/LeadDetailsPanel";
import { StatusPill } from "@/components/ui/kit";
import { UserAvatar } from "@/components/crm/UserAvatar";
import { ContactProgressTag } from "@/components/leads/leadViews";
import { LeadComposer, type ComposerHandle } from "@/components/leads/lead-page/LeadComposer";
import { CallPanel, useClickToCall } from "@/components/leads/lead-page/CallPanel";
import { LogCallSheet } from "@/components/leads/lead-page/LogCallSheet";
import { LostSheet, MoreSheet, OwnerSheet, StageSheet, TaskSheet, type SheetKey } from "@/components/leads/lead-page/LeadSheets";
import { SoldSheet } from "@/components/leads/lead-page/SoldSheet";
import { SendPackageSheet } from "@/components/leads/lead-page/SendPackageSheet";
import { TasksCard, useReveal } from "@/components/leads/lead-page/PanelSections";
import { forgetChoices, hasRememberedChoice, useContactChoice } from "@/components/contact/ContactChoice";
import { SalesActionCard } from "@/components/sales/SalesActionCard";
import { SignalDrawer } from "@/components/leads/SignalDrawer";
import { firstName } from "@/components/leads/lead-page/format";
import { StaySection } from "@/components/leads/lead-page/StaySection";
import { OtherEnquiries } from "@/components/leads/lead-page/PersonBits";
import type { LeadActionKey, LeadDetail, LeadFeed, PipelineStage } from "@/components/leads/lead-page/types";
import { useIsPhone } from "@/lib/useIsPhone";
import { PhoneLeadPage } from "@/components/leads/phone/PhoneLeadPage";
import { BookingThread } from "@/components/bookings/BookingThread";
import { LeadPosition } from "@/components/leads/lead-page/LeadPosition";
import { FoldedNotice } from "@/components/leads/lead-page/FoldedNotice";
import { NumberCheckCard } from "@/components/leads/NumberCheck";
import { useCan } from "@/lib/access";

const LIVE_QUOTE = new Set(["issued", "pending_approval", "accepted"]);


function status(e: unknown): number | undefined {
  return (e as { response?: { status?: number } })?.response?.status;
}

/** Phones get the mockup's lead page (components/leads/phone/PhoneLeadPage.tsx, same pieces and endpoints); tablets and
 *  desktops keep this layout. */
export default function LeadDetailPage() {
  const { inquiryId } = useParams<{ inquiryId: string }>();
  return useIsPhone() ? <PhoneLeadPage inquiryId={inquiryId} /> : <DesktopLeadPage inquiryId={inquiryId} />;
}

function DesktopLeadPage({ inquiryId }: { inquiryId: string }) {
  const router = useRouter();
  const qc = useQueryClient();
  const { toast } = useToast();
  const seg = useSegment();
  const { data: session } = useSession();
  const user = session?.user as { role?: string; id?: string } | undefined;
  const role = user?.role ?? "";
  const can = useCan();
  const quoteSheet = useQuoteSheet();
  const canQuote = useCanQuote();
  const [sheet, setSheet] = useState<SheetKey>(null);
  const [wonStage, setWonStage] = useState<PipelineStage | null>(null);
  const [signalOpen, setSignalOpen] = useState(false);
  const [logOpen, setLogOpen] = useState(false);
  const [packageOpen, setPackageOpen] = useState(false);
  const composer = useRef<ComposerHandle>(null);
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  const leadQ = useQuery<LeadDetail>({
    queryKey: ["lead", inquiryId], queryFn: () => api.get(`/leads/${inquiryId}`).then(r => r.data),
    refetchOnWindowFocus: true, staleTime: 10_000, retry: (n, e) => n < 2 && ![401, 403, 404].includes(status(e) ?? 0),
  });
  const feedQ = useQuery<LeadFeed>({
    queryKey: ["lead-feed", inquiryId], queryFn: () => api.get(`/leads/${inquiryId}/feed`).then(r => r.data),
    refetchOnWindowFocus: true, staleTime: 10_000, enabled: leadQ.isSuccess,
  });
  // Lead journey: record that this person opened the lead (POST /leads/{id}/viewed), once per visit. Best-effort.
  const viewedFor = useRef<string | null>(null);
  useEffect(() => {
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
  const perms: LeadPerms = {
    canCall: hasPhone && can(["calls.write", "conversations.send"]),   // anyone who may reach the guest
    canSend: can("conversations.send"), canQuote, canBook: can("bookings.write"),
    canEdit: can("leads.write"),
    canReveal: can("guests.pii.reveal"),
    canOpenBookings: can("bookings.read"),
  };
  // Agents also use their own phone and WhatsApp (owner, 28 Nov 2026): Call and WhatsApp each offer two ways.
  const openComposer = () => { setTimeout(() => composer.current?.focus("whatsapp"), 250); };
  const callChoice = useContactChoice({ kind: "call", inquiryId, name, canReveal: perms.canReveal,
    phoneMasked: feed?.contact.phone_masked, onOffice: () => call.start() });
  const waChoice = useContactChoice({ kind: "whatsapp", inquiryId, name, canReveal: perms.canReveal,
    phoneMasked: feed?.contact.phone_masked, onOffice: openComposer });
  const stage = stages.find(s => s.key === lead?.stage_key);
  const quote = (lead?.quote_history ?? []).find(q => (q.option_rank ?? 1) === 1 && LIVE_QUOTE.has(q.status || ""));
  const booking = pickLiveBooking(feed?.bookings ?? [], inquiryId, lead?.check_in);
  const pastBooking = (feed?.bookings ?? []).some(b => b.inquiry_id === inquiryId && b.status === "checked_out");
  const facts = {
    name, stage: { key: lead?.stage_key, label: stage?.label, category: stage?.category, is_closed_won: stage?.is_closed_won, is_closed_lost: stage?.is_closed_lost },
    hasPhone, lastInboundAt: feed?.facts.last_inbound_at, lastOutboundAt: feed?.facts.last_outbound_at,
    unansweredOutboundCalls: feed?.facts.unanswered_outbound_calls, missedInboundUnreturned: feed?.facts.missed_inbound_unreturned,
    pendingDrafts: feed?.facts.pending_drafts, lostReason: feed?.trip.lost_reason,
    openQuote: quote ? { amount: quote.amount, validUntil: quote.valid_until, sharedVia: quote.shared_via, status: quote.status } : null,
    booking: booking ? { id: booking.booking_id, outstanding: booking.amount_restricted ? null : booking.outstanding, checkIn: booking.check_in,
      checkOut: booking.check_out, propertyName: booking.property_name } : null,
    pastBooking, words: seg,
  };
  // Until the thread is in, the facts are unknown: show no step rather than a wrong one.
  const step = feed ? deriveNextStep(facts) : null;
  const temp = leadTemperature(facts);

  // Open on the newest message, like a chat; follow new items as they arrive.

  const run = (key: LeadActionKey) => {
    switch (key) {
      case "call":
        if (!hasPhone) { toast({ variant: "error", title: `${name} hasn't shared a phone number yet` }); return; }
        setSheet(null); callChoice.start(); return;      // My phone | Office line
      case "message":
        setSheet(null);
        if (hasPhone) waChoice.start(); else openComposer();                 // My WhatsApp | HAIP WhatsApp
        return;
      case "quote": setSheet(null); quoteSheet.open({ inquiryId, from: "lead", name: lead?.display_name }); return;
      case "book": router.push(`/dashboard/bookings/new?inquiry=${encodeURIComponent(inquiryId)}`); return;
      case "open_booking": if (booking) router.push(`/dashboard/bookings/${booking.booking_id}`); return;
      case "mark_sold": {
        const won = stages.find(st => st.is_closed_won);
        if (!won) { toast({ variant: "error", title: "This workspace has no Sold stage", description: "Add one in Leads → Pipeline settings." }); return; }
        setWonStage(won); setSheet("won");   // the Won dialog: why they booked (AI proposal from the evidence), then the move
        return;
      }
      case "review_draft":
        setTimeout(() => document.querySelector("[data-testid='thread-draft']")?.scrollIntoView({ block: "center", behavior: "smooth" }), 250);
        return;
      default: setSheet(key as SheetKey);
    }
  };

  if (leadQ.isPending) {
    return (
      <div className="mx-auto grid w-full max-w-3xl gap-3 p-4">
        <Skeleton className="h-16 w-full rounded-2xl" /><Skeleton className="h-12 w-full rounded-xl" /><Skeleton className="h-64 w-full rounded-2xl" />
      </div>
    );
  }
  if (leadQ.isError || !lead) {
    const s = status(leadQ.error);
    const [title, hint] = s === 404 ? ["Lead not found", "It may have been merged into another lead, or it belongs to someone else's list."]
      : s === 403 ? ["You don't have access to this lead", "Ask an owner or manager to give your role access to leads."]
        : s === 401 ? ["You've been signed out", "Sign in again to open this lead."]
          : ["Couldn't load this lead", "Check your connection and try again."];
    return (
      <EmptyState title={title} hint={hint} action={
        <div className="flex gap-2">
          {s !== 404 && s !== 403 && s !== 401 && <button type="button" onClick={() => leadQ.refetch()} className="min-h-11 rounded-xl bg-primary px-4 text-[14px] font-semibold text-primary-foreground">Try again</button>}
          <Link href="/dashboard/leads" className="inline-flex min-h-11 items-center rounded-xl border border-[var(--haip-border-strong)] px-4 text-[14px] font-semibold text-[var(--haip-fg-2)]">Back to Leads</Link>
        </div>
      } />
    );
  }

  const stageLabel = stage?.label ?? (lead.stage_key || "").replace(/_/g, " ");
  const owner = lead.assigned_agent_name;
  const closedStage = !!stage?.is_closed_lost || !!stage?.is_closed_won;
  const btn = "inline-flex min-h-11 items-center gap-1.5 whitespace-nowrap rounded-[10px] border border-[var(--haip-border)] bg-[var(--haip-card)] px-2.5 text-[13.5px] font-semibold text-[var(--haip-fg)] hover:bg-[var(--haip-surface)] sm:min-h-10";
  // Below a 1010px-wide page the two columns stack in the canvas's order: Do this now, Stay, To do, Timeline, Person, help
  // (the columns become `contents`, each block takes a row; classes written out so Tailwind sees them).

  return (
    <div className="h-full overflow-y-auto overscroll-contain">
      <div className="@container mx-auto w-full max-w-[1400px] px-4 pb-10 md:px-7">
        <div className="flex items-center py-2">
          <Link href="/dashboard/leads" className="-ml-2 inline-flex min-h-11 items-center gap-1 rounded-xl px-2 text-[13.5px] font-semibold text-primary hover:bg-[var(--haip-surface)]">
            <ChevronLeft size={18} aria-hidden /> Back to leads
          </Link>
          <LeadPosition inquiryId={inquiryId} stageKey={lead.stage_key} stageLabel={stageLabel} />
        </div>
        {lead.folded_into_id && <div className="mb-3"><FoldedNotice foldedIntoId={lead.folded_into_id} /></div>}
        {lead.number_check && <div className="mb-3"><NumberCheckCard inquiryId={inquiryId} check={lead.number_check} canEdit={perms.canEdit} /></div>}

        <header className="flex flex-wrap items-center gap-3">
          <span aria-hidden className="grid size-12 shrink-0 place-items-center rounded-full bg-[var(--haip-surface)] font-[family-name:var(--font-display)] text-[16px] font-semibold text-[var(--haip-fg-2)]">
            {(lead.display_name || "?").split(/\s+/).map(w => w.charAt(0)).join("").slice(0, 2).toUpperCase()}
          </span>
          <div className="flex min-w-0 flex-[1_1_220px] flex-col gap-1">
            <div className="flex min-w-0 flex-wrap items-center gap-2.5">
              <EditableName inquiryId={inquiryId} name={lead.display_name} canEdit={perms.canEdit}
                className="haip-page-title haip-page-title--keep break-words font-[family-name:var(--font-display)] text-[26px] font-semibold leading-tight tracking-[-0.01em] text-[var(--haip-fg)]" />
              <StatusPill tone={temp.tone}>{temp.label}</StatusPill>
              <ContactProgressTag progress={lead.contact_progress} />
            </div>
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[13.5px] text-[var(--haip-fg-2)]">
              <span>{inStageFor(lead, items, stageLabel)}</span>
              <span aria-hidden className="text-[var(--haip-border-strong)]">|</span>
              <span className="inline-flex items-center gap-1.5">
                {owner && <UserAvatar name={owner} size="sm" />}
                <span className={owner ? "font-semibold text-[var(--haip-fg)]" : "text-[var(--haip-fg-subtle)]"}>{owner || "Nobody owns this yet"}</span>
                {perms.canEdit && (
                  <button type="button" onClick={() => run("owner")} aria-haspopup="dialog" aria-label={`Owner: ${owner || "nobody"}. Change`}
                    className="inline-flex min-h-11 items-center gap-0.5 px-0.5 text-[13px] font-semibold text-primary sm:min-h-8">Change<ChevronDown size={12} aria-hidden /></button>
                )}
              </span>
            </div>
          </div>
          <div className="ml-auto flex flex-wrap items-center gap-1.5">
            <button type="button" onClick={() => run("stage")} disabled={!perms.canEdit} aria-haspopup="dialog" aria-label={`Stage: ${stageLabel || "none"}`} className={cn(btn, "disabled:opacity-90")}>
              <span aria-hidden className={cn("size-2 rounded-full", stage?.is_closed_lost ? "bg-[var(--haip-status-danger-fg)]" : stage?.is_closed_won ? "bg-[var(--haip-status-success-fg)]" : "bg-primary")} />
              {stageLabel || "No stage"}{perms.canEdit && <ChevronDown size={14} aria-hidden />}
            </button>
            {perms.canCall && <button type="button" onClick={() => run("call")} className={btn}><Phone size={15} aria-hidden />Call</button>}
            {perms.canSend && <button type="button" onClick={() => run("message")} className={btn}><MessageSquare size={15} aria-hidden />WhatsApp</button>}
            {perms.canQuote && <button type="button" onClick={() => run("quote")} className={btn}><Calculator size={15} aria-hidden />Send quote</button>}
            {perms.canBook && !booking && <button type="button" onClick={() => run("book")} className={cn(btn, "border-[var(--haip-status-success-fg)] text-[var(--haip-status-success-fg)]")}>Add booking</button>}
            {perms.canEdit && !closedStage && <button type="button" onClick={() => setSheet("lost")} className={cn(btn, "text-[var(--haip-status-danger-fg)]")}>Mark lost</button>}
            <button type="button" onClick={() => setSheet("more")} aria-haspopup="dialog" aria-label="More actions"
              className="grid size-11 shrink-0 place-items-center rounded-[10px] text-[var(--haip-fg-2)] hover:bg-[var(--haip-surface)] sm:size-10"><MoreHorizontal size={19} aria-hidden /></button>
          </div>
        </header>
        <div className="mt-3"><StageTrack stages={stages} lead={lead} items={items} /></div>

        <div className="mt-4 flex flex-wrap items-start gap-x-[22px] gap-y-4">
          <div className="flex min-w-0 flex-[999_1_560px] flex-col gap-4 @max-[1010px]:contents">
            <div className="min-w-0 @max-[1010px]:order-1 @max-[1010px]:basis-full">
              {step ? <DoThisNow step={step} perms={perms} run={run} lead={lead} stages={stages} />
                : feedQ.isError ? null : <Skeleton className="h-28 w-full rounded-2xl" />}
            </div>
            <div className="min-w-0 @max-[1010px]:order-4 @max-[1010px]:basis-full" data-testid="thread-scroll">
              {feedQ.isPending ? (
                <div className="grid gap-2 rounded-2xl border border-[var(--haip-border)] bg-[var(--haip-card)] p-4"><Skeleton className="h-12 w-2/3 rounded-2xl" /><Skeleton className="ml-auto h-12 w-1/2 rounded-2xl" /><Skeleton className="h-24 w-full rounded-2xl" /></div>
              ) : feedQ.isError ? (
                <EmptyState title="Couldn't load the conversation" hint="Check your connection and try again."
                  action={<button type="button" onClick={() => feedQ.refetch()} className="min-h-11 rounded-xl bg-primary px-4 text-[14px] font-semibold text-primary-foreground">Try again</button>} />
              ) : (
                <LeadTimeline items={items} inquiryId={inquiryId} canSend={perms.canSend} canEdit={perms.canEdit} canOpenBookings={perms.canOpenBookings}
                  capped={!!feed?.capped} messagesRestricted={!!feed?.messages_restricted}
                  handlingMode={feed?.handling_mode} origin={feed?.origin} linkedChannels={feed?.linked_channels} autoTags={feed?.auto_tags}
                  after={<SalesActionCard inquiryId={inquiryId} />}
                  composer={
                    <LeadComposer ref={composer} inCard channels={feed?.channels ?? []} name={name} canSend={perms.canSend} canQuote={perms.canQuote}
                      canBook={perms.canBook} hasPhone={perms.canCall} run={run}
                      startWhatsApp={feed?.contact.has_phone && feed.guest_id ? { guestId: feed.guest_id, inquiryId } : null}
                      onSent={ch => { toast({ variant: "success", title: `Sent on ${ch === "instagram" ? "Instagram" : "WhatsApp"}`, description: "Logged on this lead." }); qc.invalidateQueries({ queryKey: ["lead-feed", inquiryId] }); }}
                      onError={msg => toast({ variant: "error", title: "Not sent", description: msg })} />
                  } />
              )}
            </div>
          </div>

          <aside aria-label="About this lead" className="flex min-w-[310px] flex-[0_1_370px] flex-col gap-3.5 @max-[1010px]:contents">
            <div className="grid min-w-0 gap-3.5 @max-[1010px]:order-2 @max-[1010px]:basis-full">
              <StaySection lead={lead} feed={feed} stages={stages} canEdit={perms.canEdit} canQuote={perms.canQuote} canBook={perms.canBook}
                canOpenBookings={perms.canOpenBookings} run={run} onRefresh={() => refresh.mutate()} refreshing={refresh.isPending} />
              {/* The booking this lead became, across modules (money, guest form, ops file, review). */}
              {booking && perms.canOpenBookings && <BookingThread bookingId={booking.booking_id} />}
            </div>
            <div className="grid min-w-0 gap-3.5 @max-[1010px]:order-3 @max-[1010px]:basis-full">
              <OtherEnquiries lead={lead} />
              <TasksCard feed={feed} inquiryId={inquiryId} closed={!!stage?.is_closed_lost || lead.stage_key === "unsuitable"} run={run} />
            </div>
            <div className="min-w-0 @max-[1010px]:order-5 @max-[1010px]:flex-[1_1_300px]">
              <PersonSourceSection lead={lead} feed={feed} perms={perms} run={run} reveal={reveal}
                onAddSignal={can("guests.identity") ? () => setSignalOpen(true) : undefined} />
            </div>
            <div className="min-w-0 @max-[1010px]:order-6 @max-[1010px]:flex-[1_1_300px]">
              <AutomaticHelpSection lead={lead} feed={feed} canEdit={perms.canEdit} meRole={role} />
            </div>
          </aside>
        </div>
      </div>

      {mounted && createPortal(
        <CallPanel phase={call.phase} error={call.error} newCall={call.newCall} name={name} onClose={call.close}
          onRetry={() => { call.close(); setTimeout(call.start, 0); }}
          onLogCall={perms.canEdit ? () => { call.close(); setLogOpen(true); } : undefined}
          onSendPackage={perms.canSend && hasPhone ? () => { call.close(); setPackageOpen(true); } : undefined} />, document.body)}
      <LogCallSheet open={logOpen} onClose={() => setLogOpen(false)} inquiryId={inquiryId} name={name} />
      <SendPackageSheet open={packageOpen} onClose={() => setPackageOpen(false)} inquiryId={inquiryId} name={name} />

      {signalOpen && (
        <SignalDrawer inquiryId={inquiryId} onClose={() => setSignalOpen(false)}
          onSuccess={() => { qc.invalidateQueries({ queryKey: ["lead", inquiryId] }); qc.invalidateQueries({ queryKey: ["lead-feed", inquiryId] }); }} />
      )}
      <StageSheet open={sheet === "stage"} onClose={() => setSheet(null)} inquiryId={inquiryId} stages={stages} currentKey={lead.stage_key}
        canReverse={can("leads.reopen")} onLost={() => setSheet("lost")} onWon={s => { setWonStage(s); setSheet("won"); }} />
      <SoldSheet open={sheet === "won"} onClose={() => setSheet(null)} inquiryId={inquiryId} name={name} hasBooking={!!booking}
        stage={wonStage ?? stages.find(s => s.is_closed_won)} />
      <LostSheet open={sheet === "lost"} onClose={() => setSheet(null)} inquiryId={inquiryId} name={name} lostStage={stages.find(s => s.is_closed_lost)} />
      <OwnerSheet open={sheet === "owner"} onClose={() => setSheet(null)} inquiryId={inquiryId} ownerId={lead.assigned_agent_id} />
      <TaskSheet open={sheet === "task"} onClose={() => setSheet(null)} inquiryId={inquiryId} guestId={lead.guest_id} meId={me?.id ?? user?.id} name={name} />
      <MoreSheet open={sheet === "more"} onClose={() => setSheet(null)} items={[
        ...(perms.canBook ? [{ key: "book" as const, label: "Add booking", icon: <Calendar size={15} aria-hidden />, onClick: () => run("book") }] : []),
        ...(perms.canEdit ? [{ key: "stage" as const, label: "Move stage", hint: `Now: ${stageLabel}`, icon: <Flag size={15} aria-hidden />, onClick: () => setSheet("stage") }] : []),
        ...(perms.canEdit && !stage?.is_closed_lost && !stage?.is_closed_won ? [{ key: "lost" as const, label: "Mark lost", onClick: () => setSheet("lost") }] : []),
        ...(perms.canSend && hasPhone ? [{ key: "send_package" as const, label: "Send package", hint: "A published package on WhatsApp", icon: <Send size={15} aria-hidden />, onClick: () => { setSheet(null); setPackageOpen(true); } }] : []),
        ...(perms.canEdit ? [{ key: "log_call" as const, label: "Log a call", hint: "A call from your own phone", icon: <Phone size={15} aria-hidden />, onClick: () => { setSheet(null); setLogOpen(true); } }] : []),
        { key: "task" as const, label: "Add a task", icon: <CheckSquare size={15} aria-hidden />, onClick: () => setSheet("task") },
        ...(perms.canEdit ? [{ key: "owner" as const, label: "Change owner", hint: `Now: ${lead.assigned_agent_name || "nobody"}`, icon: <User size={15} aria-hidden />, onClick: () => setSheet("owner") }] : []),
        ...(perms.canReveal && hasPhone ? [{ key: "reveal" as const, label: "Show full phone number", hint: "Shown for 30 seconds · logged", icon: <Eye size={15} aria-hidden />, onClick: () => { setSheet(null); reveal.reveal(); } }] : []),
        ...(perms.canQuote ? [{ key: "quote" as const, label: "Send quote", icon: <Calculator size={15} aria-hidden />, onClick: () => run("quote") }] : []),
        ...(mounted && hasRememberedChoice() ? [{ key: "forget_choice" as const, label: "Ask me again for Call and WhatsApp", hint: "Forgets the choice remembered on this device",
          onClick: () => { forgetChoices(); setSheet(null); toast({ title: "You will be asked next time" }); } }] : []),
      ]} />
      {callChoice.sheet}
      {waChoice.sheet}
    </div>
  );
}
