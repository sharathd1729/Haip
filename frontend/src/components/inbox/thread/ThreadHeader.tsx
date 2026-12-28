"use client";
// Chat header (mockup claude.ai/artifact/QWAms1yEpabvrc65PMGSZZ, owner OK 13 Dec 2026).
// Desktop: avatar, name (Fraunces), channel + owner line, then Call, Start on WhatsApp, Send quote, Resolve, More and the guest
// panel switch (a person button that opens the drawer when the inbox is narrow). Phone: back, the name (opens the guest's
// details), Call, More. Under it ONE strip on every width: how long the guest has waited, the reply window, resolved /
// snoozed, why the AI is off, and the "AI replies" switch. Button words drop by the chat column's width (container queries).
import { isBusinessWhatsApp, isPersonalChat } from "@/components/inbox/PersonalTag";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { PanelRight, Receipt } from "lucide-react";
import { ArrowLeft, Check, CheckCircle2, Clock, Loader2, MoreHorizontal, Moon, Phone, Search, Smartphone, User } from "@/lib/icons";
import { cn } from "@/lib/utils";
import { avatarInitials, avatarTintClass } from "@/lib/avatarTint";
import { Skeleton } from "@/components/ui/skeleton";
import { WhatsAppIcon } from "@/components/inbox/ChannelIcon";
import { useCanQuote } from "@/components/quotes/SendQuoteButton";
import { useQuoteSheet } from "@/components/quotes/QuoteSheetProvider";
import { useContactChoice } from "@/components/contact/ContactChoice";
import { ChannelGlyph, Pill, SwitchTrack, channelWords, eyebrow, hicon, hpri, hsec, menuBox, mitem, type PillTone } from "@/components/inbox/inboxUi";
import { type ConversationDetail, type Mut, getWindowSecondsLeft, formatWindowCountdown } from "./types";

/** How long the guest has been waiting, when their last real message is unanswered. Internal notes and
 *  AI drafts that were never sent (pending, rejected, expired) are not replies, so they don't count. */
function waitingSince(detail: ConversationDetail): string | null {
  const real = detail.messages.filter(m => !m.is_internal && !(m.ai_drafted && m.direction === "outbound" && m.was_approved !== true));   // pending, rejected or expired: never sent
  const last = real[real.length - 1];
  return last && last.direction === "inbound" ? last.timestamp : null;
}

function waitLabel(iso: string): { text: string; mins: number } {
  const mins = Math.max(1, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (mins < 60) return { text: `${mins}m`, mins };
  const h = Math.floor(mins / 60);
  return { text: h < 24 ? `${h}h ${mins % 60}m` : `${Math.floor(h / 24)}d`, mins };
}

/** The reply-window pill: what the team may send right now. */
function windowPill(d: ConversationDetail, isOfficialWhatsApp: boolean, windowOpen: boolean): { text: string; lead?: string; tone: PillTone } | null {
  if (d.can_send === false) return { text: "Read only", tone: "muted" };
  if (d.channel === "voice") return { text: "Calls only", tone: "muted" };
  if (d.channel === "facebook") return { text: "Lead form", tone: "muted" };
  if (isOfficialWhatsApp && d.last_inbound_at) {
    return windowOpen ? { lead: "Window open · ", text: formatWindowCountdown(getWindowSecondsLeft(d.last_inbound_at)), tone: "ok" } : { text: "Template needed", tone: "warn" };
  }
  if (d.channel === "instagram" && d.last_inbound_at) {
    const left = getWindowSecondsLeft(d.last_inbound_at);
    return left > 0 ? { lead: "Instagram · ", text: formatWindowCountdown(left), tone: "ok" } : { text: "Window closed", tone: "warn" };
  }
  return null;
}

/** "More" menu: the things an agent does occasionally (find in thread, snooze, hand over). It closes on
 *  Escape or an outside click, and each action closes it. */
function MoreMenu({ children, label, buttonClass }: { children: (close: () => void) => ReactNode; label: string; buttonClass: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", onDown); document.removeEventListener("keydown", onKey); };
  }, [open]);
  return (
    <div ref={ref} className="relative">
      <button type="button" className={buttonClass} aria-label={label} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(o => !o)}>
        <MoreHorizontal size={17} aria-hidden />
      </button>
      {open && (
        <div role="menu" aria-label="More"
          className={cn(menuBox, "absolute right-0 top-full z-30 mt-1.5 max-h-[70vh] w-[260px] origin-top-right overflow-y-auto transition-[opacity,transform] duration-150 starting:scale-95 starting:opacity-0")}>
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  );
}

function MenuLabel({ children }: { children: ReactNode }) {
  return <p className={cn(eyebrow, "mx-2.5 mb-0.5 mt-1.5")}>{children}</p>;
}

export function ThreadHeader({
  detail, setMobileView, isOfficialWhatsApp, windowOpen, aiToggleMutation, assignMutation, teamMembers,
  currentUserId, clickToCallMutation, resolveMutation, setShowGuestSheet, setShowSearch, snoozeMutation, onStartWhatsApp,
  guestPanelOpen = true, onToggleGuestPanel, onOpenGuestDrawer,
}: {
  detail?: ConversationDetail;
  setMobileView: (v: "list" | "thread") => void;
  isOfficialWhatsApp: boolean;
  windowOpen: boolean;
  aiToggleMutation: Mut; assignMutation: Mut; clickToCallMutation: Mut; resolveMutation: Mut; snoozeMutation: Mut;
  teamMembers: any[];
  currentUserId: string | null;
  setShowGuestSheet: (v: boolean) => void;
  setShowSearch: (fn: (s: boolean) => boolean) => void;
  /** Kept for the page's call site; the menu owns its own open state. */
  showSnooze?: boolean;
  setShowSnooze?: (fn: (s: boolean) => boolean) => void;
  /** An Instagram chat with a guest who gave their number: message that number on the official WhatsApp. */
  onStartWhatsApp?: () => void;
  /** Wide inbox: the guest panel beside the chat is shown; the button hides or shows it. */
  guestPanelOpen?: boolean;
  onToggleGuestPanel?: () => void;
  /** Narrow inbox (1080px or less): the guest panel opens as a drawer over the chat. */
  onOpenGuestDrawer?: () => void;
}) {
  // Call = My phone | Office line; WhatsApp = My WhatsApp | HAIP WhatsApp (components/contact/ContactChoice). The Inbox already
  // shows this person the number, so it is used as is.
  const guestName = detail?.guest_name || "the guest";
  const callChoice = useContactChoice({ kind: "call", inquiryId: detail?.inquiry_id ?? "", name: guestName, canReveal: false,
    phone: detail?.guest_phone, onOffice: () => { if (detail?.guest_phone) clickToCallMutation.mutate(detail.guest_phone); } });
  const waChoice = useContactChoice({ kind: "whatsapp", inquiryId: detail?.inquiry_id ?? "", name: guestName, canReveal: false,
    phone: detail?.guest_phone, onOffice: () => { if (detail?.channel === "instagram") onStartWhatsApp?.(); } });
  const canQuote = useCanQuote();
  const quoteSheet = useQuoteSheet();
  if (!detail) {
    return (
      <div className="shrink-0 border-b border-[var(--haip-border)] bg-card px-4 py-2.5 pt-[calc(0.625rem+env(safe-area-inset-top))] md:pt-2.5">
        <div className="flex items-center gap-3"><Skeleton className="size-10 rounded-full" /><Skeleton className="h-6 w-56" /></div>
      </div>
    );
  }

  const aiOn = detail.ai_enabled ?? true;
  const waiting = waitingSince(detail);
  const wait = waiting ? waitLabel(waiting) : null;
  const owner = teamMembers.find((u: any) => u.id === detail.assigned_to);
  const name = detail.guest_name || detail.guest_phone;
  const ownerText = owner ? (owner.id === currentUserId ? "Yours" : `Owner ${owner.name.split(" ")[0]}`) : "No owner yet";
  const win = windowPill(detail, isOfficialWhatsApp, windowOpen);
  const resolved = detail.status === "resolved";
  const quoteArgs = { conversationId: detail.id, inquiryId: detail.inquiry_id ?? null, from: "inbox" as const, name: detail.guest_name || null };
  const showStartWa = !!onStartWhatsApp && detail.channel === "instagram" && !!detail.guest_phone;
  const showAiSwitch = detail.can_send !== false && detail.channel !== "email";
  const personal = isPersonalChat(detail.source);
  // Channel = icon (owner): WhatsApp, Instagram and calls are never also written out. Screen readers still get the word.
  const channelName = channelWords(detail.channel, detail.source);
  const iconSaysIt = ["whatsapp", "instagram", "voice", "call"].includes((detail.channel || "").toLowerCase());
  const line = iconSaysIt ? ownerText : `${channelName} · ${ownerText}`;
  // Words beside the icons: Call keeps its word until the inbox is narrow; the others also drop it in a chat column of 720px or less.
  const wordCall = "@max-[1080px]/ibx:hidden";
  const wordMore = "@max-[720px]/th:hidden @max-[1080px]/ibx:hidden";
  // Phone: Call and More are plain 44px round icons (mockup), not the desktop's framed buttons.
  const phoneIcon = "max-md:size-11 max-md:min-w-11 max-md:rounded-full max-md:border-0 max-md:bg-transparent max-md:px-0";
  // The fill only from md up: globals.css paints any button with a bare `bg-primary` as the main action, which a phone's
  // plain Call icon must not be.
  const callCls = hpri.replace("bg-primary", "md:bg-primary").replace("text-primary-foreground", "md:text-primary-foreground");

  return (
    <div className="shrink-0 bg-card pt-[env(safe-area-inset-top)] md:pt-0">
      <div className="relative flex items-center gap-2 border-b border-[var(--haip-border)] py-2.5 pl-2 pr-3 max-md:gap-0.5 max-md:py-1 max-md:pl-0.5 max-md:pr-1 md:pl-4">
        <button type="button" onClick={() => setMobileView("list")} aria-label="Back to conversations"
          className="flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-full text-[var(--haip-fg-2)] focus-visible:outline-2 focus-visible:outline-primary md:hidden">
          <ArrowLeft size={20} aria-hidden />
        </button>
        <span aria-hidden className={cn("relative mr-1 flex size-10 shrink-0 items-center justify-center rounded-full text-[13.5px] font-bold max-md:mr-0 max-md:size-[38px]", avatarTintClass(name || "?"))}>
          {avatarInitials(name || "?")}
          <span className="absolute -bottom-1 -right-1 flex size-[19px] items-center justify-center rounded-full border-[1.5px] border-[var(--haip-border)] bg-card text-[var(--haip-fg-2)] md:hidden">
            <ChannelGlyph channel={detail.channel} source={detail.source} size={10} />
          </span>
        </span>

        {/* Phone: the name opens the guest's details. */}
        <button type="button" onClick={() => setShowGuestSheet(true)} aria-label={`${name}, guest details`}
          className="min-h-12 min-w-0 flex-1 cursor-pointer rounded-lg px-1 text-left focus-visible:outline-2 focus-visible:outline-primary md:hidden">
          <span className="flex min-w-0 items-center gap-1.5">
            <span className="truncate font-display text-[17px] font-semibold leading-tight text-[var(--haip-fg)]">{name}</span>
            {personal && <span role="img" aria-label="Personal WhatsApp" className="flex text-[var(--haip-status-warning-fg)]"><Smartphone size={13} /></span>}
            {isBusinessWhatsApp(detail.channel, detail.source) && <span className="inline-flex h-[18px] shrink-0 items-center rounded-full bg-[var(--haip-status-success-bg)] px-1.5 text-[11px] font-bold text-[var(--haip-status-success-fg)]">Business</span>}
          </span>
          <span className="mt-0.5 block truncate text-[12.5px] text-[var(--haip-fg-subtle)]">{line}</span>
        </button>

        <div className="hidden min-w-0 flex-1 md:block">
          <div className="flex min-w-0 items-center gap-1.5">
            <h2 className="truncate font-display text-[19px] font-semibold text-[var(--haip-fg)]" title={name}>{name}</h2>
            {personal && <Pill tone="warn" className="h-5 px-[7px] text-[11.5px] font-bold"><Smartphone size={12} aria-hidden /> Personal</Pill>}
            {isBusinessWhatsApp(detail.channel, detail.source) && <Pill tone="ok" className="h-5 px-[7px] text-[11.5px] font-bold">Business number</Pill>}
          </div>
          <div className="mt-0.5 flex min-w-0 items-center gap-[5px] text-[12.5px] text-[var(--haip-fg-subtle)]">
            <span className="flex text-[var(--haip-fg-2)]"><ChannelGlyph channel={detail.channel} source={detail.source} size={13} /></span>
            {iconSaysIt && <span className="sr-only">{channelName}</span>}
            <span className="truncate">{line}</span>
          </div>
        </div>

        {detail.guest_phone && (
          <button type="button" onClick={callChoice.start} disabled={clickToCallMutation.isPending} aria-label="Call" title="Call" className={cn(callCls, phoneIcon, "max-md:text-[var(--haip-status-info-fg)]")}>
            {clickToCallMutation.isPending ? <Loader2 size={16} className="animate-spin" aria-hidden /> : <Phone size={16} aria-hidden />}
            <span aria-hidden className={cn("max-md:hidden", wordCall)}>Call</span>
          </button>
        )}
        {showStartWa && (
          <button type="button" onClick={waChoice.start} aria-label="Start on WhatsApp" title="Start on WhatsApp" className={cn(hsec, "max-md:hidden")}>
            <WhatsAppIcon size={16} /><span aria-hidden className={wordMore}>Start on WhatsApp</span>
          </button>
        )}
        {canQuote && (
          <button type="button" onClick={() => quoteSheet.open(quoteArgs)} aria-label="Send quote" title="Send quote" className={cn(hsec, "max-md:hidden")}>
            <Receipt size={16} aria-hidden /><span aria-hidden className={wordMore}>Send quote</span>
          </button>
        )}
        <button type="button" onClick={() => resolveMutation.mutate()} disabled={resolveMutation.isPending || resolved}
          aria-label={resolved ? "Resolved" : "Mark resolved"} title={resolved ? "Resolved" : "Mark resolved"} className={cn(hicon, "max-md:hidden")}>
          <CheckCircle2 size={17} aria-hidden />
        </button>

        <MoreMenu label="More actions" buttonClass={cn(hicon, phoneIcon)}>
          {close => (
            <>
              {/* Phone only: what the desktop header shows as buttons */}
              <div className="md:hidden">
                <button type="button" role="menuitem" className={mitem} onClick={() => { setShowGuestSheet(true); close(); }}>
                  <User size={15} aria-hidden /><span className="flex-1">Guest details</span>
                </button>
                {canQuote && (
                  <button type="button" role="menuitem" className={mitem} onClick={() => { quoteSheet.open(quoteArgs); close(); }}>
                    <Receipt size={15} aria-hidden /><span className="flex-1">Send quote</span>
                  </button>
                )}
                <button type="button" role="menuitem" className={mitem} disabled={resolveMutation.isPending || resolved}
                  onClick={() => { resolveMutation.mutate(); close(); }}>
                  <CheckCircle2 size={15} aria-hidden /><span className="flex-1">{resolved ? "Resolved" : "Mark resolved"}</span>
                </button>
                {detail.guest_phone && (
                  <button type="button" role="menuitem" className={mitem} onClick={() => { waChoice.start(); close(); }}>
                    <WhatsAppIcon size={15} /><span className="flex-1">{detail.channel === "instagram" ? "Start on WhatsApp" : "Open in my WhatsApp"}</span>
                  </button>
                )}
              </div>
              <button type="button" role="menuitem" className={mitem} onClick={() => { setShowSearch(s => !s); close(); }}>
                <Search size={15} aria-hidden /><span className="flex-1">Search in this chat</span>
              </button>
              <MenuLabel>Snooze</MenuLabel>
              {[{ label: "For 3 hours", hours: 3 }, { label: "Until tomorrow", hours: 18 }, { label: "For a week", hours: 168 }].map(opt => (
                <button key={opt.label} type="button" role="menuitem" className={mitem}
                  onClick={() => { snoozeMutation.mutate(new Date(Date.now() + opt.hours * 3600_000).toISOString()); close(); }}>
                  <Moon size={15} aria-hidden /><span className="flex-1">{opt.label}</span>
                </button>
              ))}
              <button type="button" role="menuitem" className={mitem} onClick={() => { snoozeMutation.mutate(null); close(); }}>
                <span className="w-[15px]" /><span className="flex-1">Clear snooze</span>
              </button>
              <MenuLabel>Owner</MenuLabel>
              <button type="button" role="menuitemradio" aria-checked={!detail.assigned_to} className={mitem} onClick={() => { assignMutation.mutate(null); close(); }}>
                <span aria-hidden className="inline-flex size-[22px] items-center justify-center rounded-full bg-muted text-[10.5px] font-bold text-[var(--haip-fg-2)]">–</span>
                <span className="flex-1">Nobody</span>
                {!detail.assigned_to && <Check size={15} aria-hidden className="text-[var(--haip-status-info-fg)]" />}
              </button>
              {teamMembers.map((u: any) => (
                <button key={u.id} type="button" role="menuitemradio" aria-checked={detail.assigned_to === u.id} className={mitem} onClick={() => { assignMutation.mutate(u.id); close(); }}>
                  <span aria-hidden className={cn("inline-flex size-[22px] items-center justify-center rounded-full text-[10.5px] font-bold", avatarTintClass(u.name || "?"))}>{u.name?.[0]?.toUpperCase()}</span>
                  <span className="flex-1 truncate">{u.id === currentUserId ? `${u.name} (me)` : u.name}</span>
                  {detail.assigned_to === u.id && <Check size={15} aria-hidden className="text-[var(--haip-status-info-fg)]" />}
                </button>
              ))}
            </>
          )}
        </MoreMenu>

        {onToggleGuestPanel && (
          <button type="button" onClick={onToggleGuestPanel} aria-label="Guest details" aria-pressed={guestPanelOpen} title="Show or hide guest details"
            className={cn(hicon, "hidden md:inline-flex md:@max-[1080px]/ibx:hidden", guestPanelOpen && "bg-muted")}>
            <PanelRight size={17} aria-hidden />
          </button>
        )}
        {onOpenGuestDrawer && (
          <button type="button" onClick={onOpenGuestDrawer} aria-label="Guest details" title="Guest details"
            className={cn(hicon, "hidden md:@max-[1080px]/ibx:inline-flex")}>
            <User size={17} aria-hidden />
          </button>
        )}
      </div>

      {/* One strip on every width: only what tells the team what to do now. */}
      <div className="flex min-h-[38px] flex-wrap items-center gap-x-2 gap-y-1 border-b border-[var(--haip-border)] px-4 py-1.5 max-md:min-h-11 max-md:gap-x-1.5 max-md:py-1 max-md:pr-2">
        {wait && <Pill tone="late"><Clock size={13} aria-hidden /> Waiting {wait.text}</Pill>}
        {win && <Pill tone={win.tone} className="min-w-0">{win.lead && <span className="max-md:hidden">{win.lead}</span>}{win.text}</Pill>}
        {resolved && <Pill tone="ok"><Check size={13} aria-hidden /> Resolved</Pill>}
        {detail.status === "snoozed" && <Pill tone="muted"><Moon size={13} aria-hidden /> Snoozed</Pill>}
        {!aiOn && detail.ai_off_reason && <span className="min-w-0 truncate text-[12.5px] text-[var(--haip-fg-subtle)] max-md:order-last max-md:basis-full max-md:pb-1 max-md:text-[13px]">AI turned off: {detail.ai_off_reason}</span>}
        <span className="flex-1" />
        {/* A read-only thread never gets AI replies (can_send), and email has no AI replies, so there is nothing to switch. */}
        {showAiSwitch && (
          <Pill tone={aiOn ? "ok" : "muted"}>
            {aiOn ? "AI Handling" : "Human Takeover"}
          </Pill>
        )}
        {showAiSwitch && (
          <button type="button" role="switch" aria-checked={aiOn} onClick={() => aiToggleMutation.mutate(!aiOn)} disabled={aiToggleMutation.isPending}
            title={aiOn ? "HAIP is replying to this guest. Click to pause." : "HAIP is paused for this guest. Click to resume."}
            className="flex h-[30px] cursor-pointer items-center gap-2 rounded-lg text-[13px] font-semibold text-[var(--haip-fg-2)] disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary max-md:h-11 max-md:px-1.5 pointer-coarse:h-11">
            <span className="max-md:hidden">{aiOn ? "AI replies" : detail.ai_off_reason ? "AI off" : "AI paused"}</span>
            <span aria-hidden className="md:hidden">AI</span>
            <SwitchTrack on={aiOn} />
          </button>
        )}
      </div>
      {callChoice.sheet}
      {waChoice.sheet}
    </div>
  );
}
