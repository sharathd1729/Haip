"use client";
// The reply box (mockup claude.ai/artifact/QWAms1yEpabvrc65PMGSZZ, owner OK 13 Dec 2026).
// Desktop: Reply | Team note, the text box, then ONE tools row (Saved replies, Attach, Buttons, Packages, Booking form, and
// Fix tone / Translate once there is text), Send later and Send. Phone: a "+" (More ways to reply, a bottom sheet), the text
// box and a round Send. Same sends as before: the page's handleSend, the saved-reply menu, @mention, schedule.
import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { Package, Rows2 } from "lucide-react";
import { BookmarkIcon, Clock, ClipboardList, Globe, Loader2, Pencil, Plus, Reply, Send, X } from "@/lib/icons";
import { cn } from "@/lib/utils";
import { useIsPhone } from "@/lib/useIsPhone";
import { BottomSheet } from "@/components/ui/kit/BottomSheet";
import { SavedReplyMenu } from "@/components/inbox/SavedReplyMenu";
import { ReplyButtonsRow } from "@/components/inbox/ReplyButtonsBar";
import { useChatSell } from "@/components/inbox/ChatSellBar";
import { channelWords, menuBox, mitem, sicon, tool } from "@/components/inbox/inboxUi";
import { type Message, type ConversationDetail, type Mut, COMPOSER_REWRITE_LANGUAGES, COMPOSER_REWRITE_TONES, SCHEDULE_OPTIONS } from "./types";
import { AttachButton, AttachmentChip } from "./ComposerAttach";
import type { Attachment } from "./attachment";

function scheduledWords(iso: string) {
  return new Date(iso).toLocaleString("en-IN", { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
}

/** A menu that opens above its button and closes on Escape or an outside click. */
function useOutside(open: boolean, close: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) close(); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
    document.addEventListener("mousedown", down);
    document.addEventListener("keydown", key);
    return () => { document.removeEventListener("mousedown", down); document.removeEventListener("keydown", key); };
  }, [open, close]);
  return ref;
}

const pitem = "flex min-h-12 w-full cursor-pointer items-center gap-3 rounded-[10px] px-3 text-left text-[15px] text-[var(--haip-fg)] hover:bg-muted disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-primary";
const wordCls = "@max-[720px]/th:hidden";

export function Composer({
  isVoiceOnly, windowBlocked, isInternalNote, exitInternalNote, replyToMsg, setReplyToMsg, scheduledFor, setScheduledFor,
  replyText, setReplyText, isEmpty, emptyPulse, isComposerRewriting, showComposerTonePicker, setShowComposerTonePicker,
  showComposerLangPicker, setShowComposerLangPicker, composerRewrite, showSavedReplies, setShowSavedReplies,
  savedReplyQuery, detail, textareaRef, mentionQuery, mentionMatches, insertMention, onlineUsers, showSchedule,
  setShowSchedule, handleTextChange, handleKeyDown, handleSend, sendMutation, notesOnly = false,
  attachment = null, setAttachment, canAttach = false, setIsInternalNote, info, replyButtons = [], setReplyButtons,
  canButtons = false, canSell = false,
}: {
  isVoiceOnly: boolean; windowBlocked: boolean; isInternalNote: boolean; exitInternalNote: () => void;
  replyToMsg: Message | null; setReplyToMsg: (m: Message | null) => void;
  scheduledFor: string | null; setScheduledFor: (v: string | null) => void;
  replyText: string; setReplyText: (v: string | ((prev: string) => string)) => void;
  isEmpty: boolean; emptyPulse: boolean;
  isComposerRewriting: boolean;
  showComposerTonePicker: boolean; setShowComposerTonePicker: (fn: boolean | ((v: boolean) => boolean)) => void;
  showComposerLangPicker: boolean; setShowComposerLangPicker: (fn: boolean | ((v: boolean) => boolean)) => void;
  composerRewrite: Mut;
  showSavedReplies: boolean; setShowSavedReplies: (v: boolean) => void; savedReplyQuery: string;
  detail?: ConversationDetail;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  mentionQuery: string | null; mentionMatches: any[]; insertMention: (u: any) => void;
  onlineUsers: { id: string }[];
  showSchedule: boolean; setShowSchedule: (fn: boolean | ((v: boolean) => boolean)) => void;
  handleTextChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => void;
  handleKeyDown: (e: React.KeyboardEvent<HTMLTextAreaElement>) => void;
  handleSend: (overrideScheduled?: string | null) => void;
  sendMutation: Mut;
  /** Read-only thread: only team notes, no way back to a guest reply. */
  notesOnly?: boolean;
  /** WhatsApp file attachment (ComposerAttach): the typed text becomes its caption. */
  attachment?: Attachment | null; setAttachment?: (a: Attachment | null) => void; canAttach?: boolean;
  /** Reply | Team note. Falls back to exitInternalNote for Reply when not given. */
  setIsInternalNote?: (v: boolean) => void;
  /** One grey line above the box (why HAIP can't reply here, and so on). */
  info?: ReactNode;
  /** WhatsApp reply buttons on the next message (up to 3). */
  replyButtons?: string[]; setReplyButtons?: (v: string[]) => void; canButtons?: boolean;
  /** WhatsApp packages list and booking form. */
  canSell?: boolean;
}) {
  const isPhone = useIsPhone();
  const sell = useChatSell(detail?.id);
  const [btnsOpen, setBtnsOpen] = useState(replyButtons.length > 0);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [laterSheet, setLaterSheet] = useState(false);
  const attachOn = canAttach && !isInternalNote && !!detail?.id && !!setAttachment;
  const buttonsOn = canButtons && !isInternalNote && !!setReplyButtons;
  const sellOn = canSell && !isInternalNote && !!detail?.id;
  const textTools = !isInternalNote && replyText.trim().length > 0;
  const toneRef = useOutside(showComposerTonePicker, () => setShowComposerTonePicker(false));
  const langRef = useOutside(showComposerLangPicker, () => setShowComposerLangPicker(false));
  const laterRef = useOutside(showSchedule, () => setShowSchedule(false));

  // A new chat starts without the buttons row.
  useEffect(() => { if (replyButtons.length === 0) setBtnsOpen(false); }, [replyButtons.length]);

  if (isVoiceOnly || (windowBlocked && !isInternalNote)) return null;

  const toReply = () => { if (setIsInternalNote) setIsInternalNote(false); else exitInternalNote(); };
  const toNote = () => setIsInternalNote?.(true);
  const openButtons = () => { setBtnsOpen(true); if (!replyButtons.length) setReplyButtons?.(["", ""]); };
  const closeButtons = () => { setBtnsOpen(false); setReplyButtons?.([]); };
  const sendLabel = isInternalNote ? "Add note" : scheduledFor ? "Schedule" : "Send";
  const first = detail?.guest_name?.split(" ")[0] || "the guest";
  const placeholder = isInternalNote ? (isPhone ? "Note for your team" : "Write a note for your team. Type @ to mention someone.")
    : attachOn && attachment ? (attachment.kind === "audio" ? "Audio goes without a caption" : "Add a caption (optional)")
    : isPhone ? `Message ${first}` : `Write to ${first}, or type / for saved replies`;
  const hint = isInternalNote ? "Only your team sees this"
    : detail ? `Replying on ${channelWords(detail.channel, detail.source)}` : "";

  const chips = (
    <>
      {replyToMsg && (
        <div className="flex items-center gap-2 rounded-[10px] border border-[var(--haip-border)] bg-[var(--haip-app-bg)] py-1 pl-2.5 pr-1">
          <span className="flex text-[var(--haip-fg-subtle)]"><Reply size={14} aria-hidden /></span>
          <span className="min-w-0 flex-1 truncate text-[13px] text-[var(--haip-fg-2)]">Replying to: “{replyToMsg.text}”</span>
          <button type="button" aria-label="Stop replying to this message" onClick={() => setReplyToMsg(null)} className={sicon}><X size={14} aria-hidden /></button>
        </div>
      )}
      {scheduledFor && (
        <div className="flex items-center gap-2 rounded-[10px] bg-[var(--haip-status-info-bg)] py-1 pl-2.5 pr-1">
          <span className="flex text-[var(--haip-status-info-fg)]"><Clock size={14} aria-hidden /></span>
          <span className="min-w-0 flex-1 truncate text-[13px] font-semibold text-[var(--haip-status-info-fg)]">Sends {scheduledWords(scheduledFor)}</span>
          <button type="button" aria-label="Don’t schedule" onClick={() => setScheduledFor(null)} className={sicon}><X size={14} aria-hidden /></button>
        </div>
      )}
      {attachOn && attachment && <AttachmentChip attachment={attachment} onRemove={() => setAttachment!(null)} />}
      {isComposerRewriting && <p role="status" className="text-[12.5px] text-[var(--haip-fg-subtle)]">Rewriting your message…</p>}
      {sell.error && (
        <p role="alert" className="flex items-center gap-2 text-[12.5px] font-semibold text-[var(--haip-accent-ink)]">
          {sell.error}<button type="button" onClick={sell.clearError} aria-label="Dismiss" className={sicon}><X size={13} aria-hidden /></button>
        </p>
      )}
    </>
  );

  const savedMenu = showSavedReplies && (
    <SavedReplyMenu
      query={replyText.startsWith("/") ? savedReplyQuery : ""}
      context={{ guest_name: detail?.guest_name }}
      onSelect={(resolved) => { setReplyText(resolved); setShowSavedReplies(false); textareaRef.current?.focus(); }}
      onClose={() => setShowSavedReplies(false)}
      anchorRef={textareaRef}
    />
  );

  const mentionMenu = mentionQuery !== null && mentionMatches.length > 0 && (
    <div role="listbox" aria-label="Mention someone" className={cn(menuBox, "absolute bottom-full left-4 z-30 mb-1.5 w-[240px]")}>
      <p className="px-2.5 py-1 text-[12px] text-[var(--haip-fg-subtle)]">Mention someone</p>
      {mentionMatches.map((u: any) => (
        <button key={u.id} type="button" role="option" aria-selected={false} onClick={() => insertMention(u)} className={mitem}>
          <span aria-hidden className="inline-flex size-6 shrink-0 items-center justify-center rounded-full bg-primary text-[10.5px] font-bold text-primary-foreground">{u.name?.[0]?.toUpperCase() ?? "?"}</span>
          <span className="min-w-0 flex-1 text-left">
            <span className="block truncate text-[13.5px] font-semibold">{u.name}</span>
            <span className="block truncate text-[12px] capitalize text-[var(--haip-fg-subtle)]">{u.role}</span>
          </span>
          {onlineUsers.some(o => o.id === u.id) && <span role="img" aria-label="Online" className="size-2 shrink-0 rounded-full bg-[var(--haip-status-success-fg)]" />}
        </button>
      ))}
    </div>
  );

  const laterOptions = (onPick: () => void, itemCls: string) => (
    <>
      {SCHEDULE_OPTIONS.map(opt => (
        <button key={opt.label} type="button" role="menuitem" className={itemCls} onClick={() => { setScheduledFor(opt.getValue()); onPick(); }}>
          <Clock size={15} aria-hidden /><span className="flex-1">{opt.label}</span>
        </button>
      ))}
      <label className="flex flex-col gap-1 px-2.5 pb-2 pt-1.5 text-[12px] text-[var(--haip-fg-subtle)]">
        Pick a time
        <input type="datetime-local" onChange={e => { if (e.target.value) { setScheduledFor(new Date(e.target.value).toISOString()); onPick(); } }}
          className="h-9 rounded-lg border border-[var(--haip-border)] bg-card px-2 text-[16px] text-[var(--haip-fg)] md:text-[13.5px] pointer-coarse:h-11" />
      </label>
    </>
  );

  const textarea = (cls: string) => (
    <textarea
      ref={textareaRef}
      value={replyText}
      onChange={handleTextChange}
      onKeyDown={handleKeyDown}
      rows={isPhone ? 1 : 2}
      aria-label={isInternalNote ? "Team note" : "Reply to the guest"}
      placeholder={placeholder}
      className={cn("w-full resize-none border text-[var(--haip-fg)] outline-none placeholder:text-[var(--haip-fg-subtle)] focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-primary",
        isInternalNote ? "bg-[var(--haip-status-warning-bg)]" : "bg-[var(--haip-app-bg)]",
        emptyPulse ? "animate-pulse border-[var(--haip-accent-ink)]" : "border-[var(--haip-border)]", cls)}
    />
  );

  // ── Phone ────────────────────────────────────────────────────────────────
  if (isPhone) {
    const closeTools = () => setToolsOpen(false);
    return (
      <div className="relative flex shrink-0 flex-col gap-1.5 border-t border-[var(--haip-border)] bg-card px-2 pb-3 pt-2">
        {info && <p className="mx-1 rounded-[10px] bg-muted px-2.5 py-2 text-[13px] leading-[1.4] text-[var(--haip-fg-2)]">{info}</p>}
        {isInternalNote && (
          <div className="mx-1 flex items-center gap-2 text-[13px] font-bold text-[var(--haip-status-warning-fg)]">
            <Pencil size={14} aria-hidden /><span className="flex-1">Team note · only your team sees it</span>
            {!notesOnly && <button type="button" onClick={toReply} className="min-h-11 cursor-pointer px-1 text-[13px] font-bold text-[var(--haip-status-info-fg)]">Write a reply</button>}
          </div>
        )}
        <div className="mx-1 flex flex-col gap-1.5 empty:hidden">{chips}</div>
        {buttonsOn && btnsOpen && <div className="mx-1"><ReplyButtonsRow value={replyButtons} onChange={setReplyButtons!} onClose={closeButtons} /></div>}
        {savedMenu}
        {mentionMenu}
        <div className="flex items-end gap-1.5">
          <button type="button" aria-label="More ways to reply" onClick={() => setToolsOpen(true)}
            className="flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-full border border-[var(--haip-border)] text-[var(--haip-fg-2)] focus-visible:outline-2 focus-visible:outline-primary">
            <Plus size={20} aria-hidden />
          </button>
          {textarea("min-h-11 max-h-[120px] rounded-[22px] px-3.5 py-2.5 text-[16px] leading-[1.4]")}
          <button type="button" onClick={() => handleSend()} disabled={sendMutation.isPending} aria-label={sendLabel}
            className="flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-full bg-primary text-primary-foreground disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
            {sendMutation.isPending ? <Loader2 size={18} className="animate-spin" aria-hidden /> : <Send size={18} aria-hidden />}
          </button>
        </div>

        <BottomSheet open={toolsOpen} onOpenChange={setToolsOpen} title="More ways to reply">
          <div className="px-1 pb-2">
            {!isInternalNote && !notesOnly && setIsInternalNote && (
              <button type="button" className={pitem} onClick={() => { toNote(); closeTools(); }}><Pencil size={18} aria-hidden /><span className="flex-1">Write a team note instead</span></button>
            )}
            {!isInternalNote && (
              <button type="button" className={pitem} onClick={() => { closeTools(); setShowSavedReplies(true); }}><BookmarkIcon size={18} aria-hidden /><span className="flex-1">Saved replies</span></button>
            )}
            {attachOn && (
              <AttachButton conversationId={detail!.id} onAttached={a => { setAttachment!(a); closeTools(); }} disabled={sendMutation.isPending} className={pitem}>
                <span className="flex-1">Photo or file</span>
              </AttachButton>
            )}
            {buttonsOn && <button type="button" className={pitem} onClick={() => { openButtons(); closeTools(); }}><Rows2 size={18} aria-hidden /><span className="flex-1">Reply buttons</span></button>}
            {sellOn && (
              <>
                <button type="button" className={pitem} disabled={sell.pending} onClick={() => { sell.send("send-packages"); closeTools(); }}><Package size={18} aria-hidden /><span className="flex-1">Send packages</span></button>
                <button type="button" className={pitem} disabled={sell.pending} onClick={() => { sell.send("send-booking-form"); closeTools(); }}><ClipboardList size={18} aria-hidden /><span className="flex-1">Send booking form</span></button>
              </>
            )}
            {!isInternalNote && <button type="button" className={pitem} onClick={() => { closeTools(); setLaterSheet(true); }}><Clock size={18} aria-hidden /><span className="flex-1">Send later</span></button>}
            {textTools && (
              <>
                <p className="mx-3 mb-1 mt-3 text-[12px] font-bold uppercase tracking-[0.05em] text-[var(--haip-fg-subtle)]">Fix the tone</p>
                <div className="flex flex-wrap gap-1.5 px-3">
                  {COMPOSER_REWRITE_TONES.map(t => (
                    <button key={t} type="button" disabled={isComposerRewriting} onClick={() => { composerRewrite.mutate({ tone: t }); closeTools(); }}
                      className="h-11 cursor-pointer rounded-full border border-[var(--haip-border)] px-4 text-[14px] font-semibold capitalize text-[var(--haip-fg-2)]">{t}</button>
                  ))}
                </div>
                <p className="mx-3 mb-1 mt-3 text-[12px] font-bold uppercase tracking-[0.05em] text-[var(--haip-fg-subtle)]">Translate</p>
                <div className="flex flex-wrap gap-1.5 px-3">
                  {COMPOSER_REWRITE_LANGUAGES.map(l => (
                    <button key={l} type="button" disabled={isComposerRewriting} onClick={() => { composerRewrite.mutate({ targetLanguage: l }); closeTools(); }}
                      className="h-11 cursor-pointer rounded-full border border-[var(--haip-border)] px-4 text-[14px] font-semibold text-[var(--haip-fg-2)]">{l}</button>
                  ))}
                </div>
              </>
            )}
          </div>
        </BottomSheet>
        <BottomSheet open={laterSheet} onOpenChange={setLaterSheet} title="Send later">
          <div role="menu" aria-label="Send later" className="px-1 pb-2">{laterOptions(() => setLaterSheet(false), pitem)}</div>
        </BottomSheet>
      </div>
    );
  }

  // ── Desktop ──────────────────────────────────────────────────────────────
  return (
    <div className="relative flex shrink-0 flex-col gap-2 border-t border-[var(--haip-border)] bg-card px-4 pb-3 pt-2.5">
      {info && <div className="rounded-[10px] bg-muted px-2.5 py-[7px] text-[12.5px] leading-[1.4] text-[var(--haip-fg-2)]">{info}</div>}
      <div className="flex flex-wrap items-center gap-2.5">
        {notesOnly ? (
          <span className="flex items-center gap-1.5 text-[13px] font-bold text-[var(--haip-status-warning-fg)]"><Pencil size={14} aria-hidden /> Team note</span>
        ) : (
          <div role="tablist" aria-label="Write a reply or a team note" className="flex rounded-[10px] bg-muted p-[3px]">
            {([["Reply", !isInternalNote, toReply], ["Team note", isInternalNote, toNote]] as const).map(([label, on, act]) => (
              <button key={label} type="button" role="tab" aria-selected={on} onClick={act}
                className={cn("h-[30px] cursor-pointer rounded-lg px-3 text-[13px] font-semibold focus-visible:outline-2 focus-visible:outline-primary pointer-coarse:h-11",
                  on ? (label === "Team note" ? "bg-[var(--haip-status-warning-bg)] text-[var(--haip-status-warning-fg)] shadow-sm" : "bg-card text-[var(--haip-fg)] shadow-sm") : "text-[var(--haip-fg-2)]")}>
                {label}
              </button>
            ))}
          </div>
        )}
        <span className="min-w-[100px] flex-1 truncate text-right text-[12.5px] text-[var(--haip-fg-subtle)]">{hint}</span>
      </div>
      {chips}
      {textarea("min-h-[62px] rounded-xl px-3 py-2.5 text-[14.5px] leading-[1.45]")}
      {buttonsOn && btnsOpen && <ReplyButtonsRow value={replyButtons} onChange={setReplyButtons!} onClose={closeButtons} />}
      <div className="flex flex-wrap items-center gap-0.5">
        {!isInternalNote && (
          <button type="button" onClick={() => setShowSavedReplies(!showSavedReplies)} aria-expanded={showSavedReplies} aria-label="Saved replies" title="Saved replies (or type /)" className={tool}>
            <BookmarkIcon size={16} aria-hidden /><span aria-hidden className={wordCls}>Saved replies</span>
          </button>
        )}
        {attachOn && <AttachButton conversationId={detail!.id} onAttached={setAttachment!} disabled={sendMutation.isPending} className={tool} />}
        {buttonsOn && (
          <button type="button" onClick={() => (btnsOpen ? closeButtons() : openButtons())} aria-pressed={btnsOpen} aria-label="Reply buttons" title="Reply buttons" className={tool}>
            <Rows2 size={16} aria-hidden /><span aria-hidden className={wordCls}>Buttons</span>
          </button>
        )}
        {sellOn && (
          <>
            <button type="button" onClick={() => sell.send("send-packages")} disabled={sell.pending} aria-label="Send packages" title="Send packages" className={tool}>
              {sell.busy("send-packages") ? <Loader2 size={16} className="animate-spin" aria-hidden /> : <Package size={16} aria-hidden />}<span aria-hidden className={wordCls}>Packages</span>
            </button>
            <button type="button" onClick={() => sell.send("send-booking-form")} disabled={sell.pending} aria-label="Send booking form" title="Send booking form" className={tool}>
              {sell.busy("send-booking-form") ? <Loader2 size={16} className="animate-spin" aria-hidden /> : <ClipboardList size={16} aria-hidden />}<span aria-hidden className={wordCls}>Booking form</span>
            </button>
          </>
        )}
        {textTools && (
          <>
            <span aria-hidden className="mx-1 h-5 w-px bg-[var(--haip-border)]" />
            <div ref={toneRef} className="relative">
              <button type="button" onClick={() => { setShowComposerTonePicker(v => !v); setShowComposerLangPicker(false); }} disabled={isComposerRewriting}
                aria-expanded={showComposerTonePicker} aria-haspopup="menu" aria-label="Fix the tone" title="Fix the tone" className={tool}>
                {isComposerRewriting ? <Loader2 size={16} className="animate-spin" aria-hidden /> : <Pencil size={16} aria-hidden />}<span aria-hidden className={wordCls}>Fix tone</span>
              </button>
              {showComposerTonePicker && (
                <div role="menu" aria-label="Tone" className={cn(menuBox, "absolute bottom-full left-0 z-30 mb-1.5 w-[200px]")}>
                  {COMPOSER_REWRITE_TONES.map(t => (
                    <button key={t} type="button" role="menuitem" className={cn(mitem, "capitalize")} onClick={() => { composerRewrite.mutate({ tone: t }); setShowComposerTonePicker(false); }}>{t}</button>
                  ))}
                </div>
              )}
            </div>
            <div ref={langRef} className="relative">
              <button type="button" onClick={() => { setShowComposerLangPicker(v => !v); setShowComposerTonePicker(false); }} disabled={isComposerRewriting}
                aria-expanded={showComposerLangPicker} aria-haspopup="menu" aria-label="Translate" title="Translate" className={tool}>
                <Globe size={16} aria-hidden /><span aria-hidden className={wordCls}>Translate</span>
              </button>
              {showComposerLangPicker && (
                <div role="menu" aria-label="Translate" className={cn(menuBox, "absolute bottom-full left-0 z-30 mb-1.5 w-[200px]")}>
                  {COMPOSER_REWRITE_LANGUAGES.map(l => (
                    <button key={l} type="button" role="menuitem" className={mitem} onClick={() => { composerRewrite.mutate({ targetLanguage: l }); setShowComposerLangPicker(false); }}>{l}</button>
                  ))}
                </div>
              )}
            </div>
          </>
        )}
        {isInternalNote && <span className="pl-1 text-[12.5px] text-[var(--haip-fg-subtle)]">Type @ to mention someone</span>}
        <span className="flex-1" />
        {!isInternalNote && (
          <div ref={laterRef} className="relative">
            <button type="button" onClick={() => setShowSchedule(v => !v)} aria-expanded={showSchedule} aria-haspopup="menu" aria-label="Send later" title="Send later" className={tool}>
              <Clock size={16} aria-hidden /><span aria-hidden className={wordCls}>Send later</span>
            </button>
            {showSchedule && (
              <div role="menu" aria-label="Send later" className={cn(menuBox, "absolute bottom-full right-0 z-30 mb-1.5 w-[250px]")}>
                {laterOptions(() => setShowSchedule(false), mitem)}
              </div>
            )}
          </div>
        )}
        <button type="button" onClick={() => handleSend()} disabled={sendMutation.isPending}
          className="ml-1 flex h-10 cursor-pointer items-center gap-1.5 rounded-[10px] bg-primary px-4 text-[14px] font-semibold text-primary-foreground hover:opacity-95 disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary pointer-coarse:h-11">
          {sendMutation.isPending ? <Loader2 size={15} className="animate-spin" aria-hidden /> : <Send size={15} aria-hidden />} {sendLabel}
        </button>
      </div>
      {savedMenu}
      {mentionMenu}
    </div>
  );
}
