"use client";
// One message in the chat (mockup claude.ai/artifact/QWAms1yEpabvrc65PMGSZZ, owner OK 13 Dec 2026):
//   guest = card with a border on the left, the channel above the text; ours = soft green on the right with who sent it,
//   the time and ticks; team note = sand box in the middle ("only your team sees this"); a send that failed = red border,
//   the reason in words and the step that fixes it; a HAIP draft = dashed green card "not sent · check it first" with
//   Send this reply / Edit / Don't send / Tone / Translate, edited in place.
import { CheckCheck, Check, Clock, RotateCw, Reply, Pencil, ChevronDown, AlertTriangle, Send } from "@/lib/icons";
import { cn } from "@/lib/utils";
import { failureStep } from "@/lib/deliveryFailure";
import { memo, useEffect, useRef, useState } from "react";
import { AIRecommendationCard, type RecommendedAction } from "@/components/ai/AIRecommendationCard";
import { channelWords, gbtn, menuBox, mitem, pbtn, sbtn } from "./inboxUi";

// Translate / tone fix of a pending draft, scoped to that draft's own message id. A small fixed list: the guest languages
// HAIP's hospitality workspaces see.
const REWRITE_LANGUAGES = ["Hindi", "Kannada", "Tamil", "Telugu", "Malayalam"];
const REWRITE_TONES = ["warm", "formal", "brief", "persuasive"] as const;

export type MessageDirection = "inbound" | "outbound";
export type MessageStatus = "pending" | "queued" | "sent" | "delivered" | "read" | "failed";

export interface MessageBubbleProps {
  id: string;
  text: string;
  direction: MessageDirection;
  status?: MessageStatus;
  deliveryError?: string;
  timestamp: string;
  isAiDraft?: boolean;
  /** An AI reply that went out (approved, or sent on its own). */
  sentByAi?: boolean;
  isInternal?: boolean;
  aiConfidence?: number;
  senderName?: string;
  /** Channel the message travelled on: guest messages say it, so a thread spanning Instagram + WhatsApp reads clearly. */
  channel?: string;
  mediaUrl?: string | null;
  mediaType?: string | null;
  sharedPostUrl?: string | null;
  suggestedActions?: RecommendedAction[];
  entityRefs?: { guest_id?: string; inquiry_id?: string };
  onApprove?: (id: string) => void;
  onEdit?: (id: string, text: string) => void;
  onReject?: (id: string) => void;
  onRetry?: (id: string) => void;
  /** A failed send whose fix is not a retry: open the template picker, or Start on WhatsApp (Instagram window closed). */
  onFailureAction?: (step: "template" | "whatsapp") => void;
  isTemplate?: boolean;
  onReply?: (id: string) => void;
  onRewrite?: (id: string, opts: { tone?: string; target_language?: string }) => void;
  isRewriting?: boolean;
  /** This draft is being edited in place. */
  editing?: boolean;
  editText?: string;
  onEditText?: (t: string) => void;
  onSaveEdit?: () => void;
  onCancelEdit?: () => void;
  savingEdit?: boolean;
  className?: string;
}

function formatTime(iso: string) {
  return new Date(iso).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
}

function Ticks({ status, error }: { status?: MessageStatus; error?: string }) {
  if (!status) return null;
  const label = error ? `Failed: ${error}` : { pending: "Pending", queued: "Queued", sent: "Sent", delivered: "Delivered", read: "Read", failed: "Failed" }[status];
  const icon = status === "read" || status === "delivered" ? <CheckCheck size={15} /> : status === "sent" ? <Check size={14} /> : status === "failed" ? <RotateCw size={12} /> : <Clock size={12} />;
  return (
    <span role="img" aria-label={label} title={label}
      className={cn("flex shrink-0", status === "read" ? "text-[var(--haip-status-success-fg)]" : status === "failed" ? "text-[var(--haip-accent-ink)]" : "text-[var(--haip-fg-subtle)]")}>
      {icon}
    </span>
  );
}

// Inline media. mediaUrl is only ever set server-side after passing an SSRF domain allowlist check (meta_graph.validate_media_url).
function MediaContent({ url, type }: { url: string; type?: string | null }) {
  const kind = (type || "").toLowerCase();
  if (kind.startsWith("image")) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={url} alt="Attachment" className="max-h-72 max-w-full rounded-[10px] object-contain" />;
  }
  if (kind === "sticker") {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={url} alt="Sticker" className="max-h-40 max-w-[10rem] object-contain" />;
  }
  if (kind.startsWith("video") || kind === "ig_reel" || kind === "reel" || kind === "share") {
    return <video src={url} controls className="max-h-72 max-w-full rounded-[10px]" />;
  }
  if (kind.startsWith("audio")) return <audio src={url} controls className="max-w-full" />;
  return (
    <a href={url} target="_blank" rel="noopener noreferrer" className="text-[13.5px] font-semibold text-[var(--haip-status-info-fg)] underline">View attachment</a>
  );
}

/** A small menu under a draft button (Tone, Translate). */
function PickMenu({ label, items, onPick, disabled, capitalize }: { label: string; items: readonly string[]; onPick: (v: string) => void; disabled?: boolean; capitalize?: boolean }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", close); document.removeEventListener("keydown", esc); };
  }, [open]);
  return (
    <div ref={ref} className="relative">
      <button type="button" onClick={() => setOpen(o => !o)} disabled={disabled} aria-expanded={open} aria-haspopup="menu" className={gbtn}>
        {label}<ChevronDown size={13} aria-hidden />
      </button>
      {open && (
        <div role="menu" aria-label={label} className={cn(menuBox, "absolute right-0 top-full z-20 mt-1 w-[200px]")}>
          {items.map(v => (
            <button key={v} type="button" role="menuitem" onClick={() => { onPick(v); setOpen(false); }} className={cn(mitem, capitalize && "capitalize")}>{v}</button>
          ))}
        </div>
      )}
    </div>
  );
}

function Body({ text, mediaUrl, mediaType, sharedPostUrl, big = true }: { text: string; mediaUrl?: string | null; mediaType?: string | null; sharedPostUrl?: string | null; big?: boolean }) {
  // A bracketed placeholder ("[image]") is only a fallback caption: not shown once the real media or post link is drawn.
  const placeholder = /^\[[a-z_]+\]$/i.test(text);
  return (
    <>
      {mediaUrl && <div className={cn(text && !placeholder && "mb-1.5")}><MediaContent url={mediaUrl} type={mediaType} /></div>}
      {!mediaUrl && sharedPostUrl && (
        <div className={cn(text && !placeholder && "mb-1.5")}>
          <a href={sharedPostUrl} target="_blank" rel="noopener noreferrer" className="text-[13.5px] font-semibold text-[var(--haip-status-info-fg)] underline">View shared post on Instagram</a>
        </div>
      )}
      {text && !((mediaUrl || sharedPostUrl) && placeholder) && (
        <p className={cn("whitespace-pre-wrap leading-[1.45] [overflow-wrap:anywhere]", big ? "text-[14.5px]" : "text-[14px]")}>{text}</p>
      )}
    </>
  );
}

const replyBtn = "flex size-[30px] shrink-0 cursor-pointer items-center justify-center rounded-full border border-[var(--haip-border)] bg-card text-[var(--haip-fg-2)] opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-primary pointer-coarse:opacity-100";

export const MessageBubble = memo(function MessageBubble({
  id, text, direction, status, deliveryError, timestamp, isAiDraft, sentByAi, isInternal, aiConfidence, senderName, channel,
  mediaUrl, mediaType, sharedPostUrl, suggestedActions, entityRefs, onApprove, onEdit, onReject, onRetry, onFailureAction,
  isTemplate, onReply, onRewrite, isRewriting, editing, editText, onEditText, onSaveEdit, onCancelEdit, savingEdit, className,
}: MessageBubbleProps) {
  const isOut = direction === "outbound";
  const isFailed = status === "failed";
  const at = formatTime(timestamp);

  if (isInternal) {
    return (
      <div className={cn("w-[min(86%,560px)] self-center rounded-xl bg-[var(--haip-status-warning-bg)] px-3 py-[9px]", className)}>
        <p className="flex items-center gap-1.5 text-[11.5px] font-bold text-[var(--haip-status-warning-fg)]">
          <Pencil size={13} aria-hidden /> Team note{senderName ? ` · ${senderName}` : ""} · only your team sees this
        </p>
        <p className="mt-[3px] whitespace-pre-wrap text-[14px] leading-[1.45] text-[var(--haip-fg)] [overflow-wrap:anywhere]">{text}</p>
        <p className="mt-0.5 text-right text-[11.5px] text-[var(--haip-fg-subtle)]">{at}</p>
      </div>
    );
  }

  if (isAiDraft) {
    const canAct = !!onApprove;
    return (
      <div className={cn("flex w-[min(84%,600px)] flex-col gap-2 self-end", className)}>
        <div className="relative rounded-[14px_4px_14px_14px] border-[1.5px] border-dashed border-primary bg-[var(--haip-status-info-bg)] px-3 py-2.5">
          <p className="flex flex-wrap items-center gap-1.5 text-[11.5px] font-bold text-[var(--haip-status-info-fg)]">
            <Pencil size={13} aria-hidden /><span>HAIP draft · not sent · check it first</span>
            {aiConfidence != null && Number(aiConfidence) > 0 && <span className="font-semibold text-[var(--haip-fg-subtle)]">{Math.round(aiConfidence * 100)}% sure</span>}
          </p>
          {editing ? (
            <textarea aria-label="Change HAIP’s draft" value={editText ?? text} onChange={e => onEditText?.(e.target.value)} rows={4} autoFocus
              className="mt-1.5 min-h-24 w-full resize-y rounded-[10px] border border-[var(--haip-border)] bg-card px-2.5 py-2 text-[16px] leading-[1.45] text-[var(--haip-fg)] outline-none focus-visible:outline-2 focus-visible:outline-primary md:text-[14.5px]" />
          ) : (
            <div className="mt-1 text-[var(--haip-fg)]"><Body text={text} mediaUrl={mediaUrl} mediaType={mediaType} sharedPostUrl={sharedPostUrl} /></div>
          )}
          {canAct ? (
            // The row wraps: five buttons are wider than a phone bubble, and an unwrapped row spilled off the left edge.
            <div data-testid="ai-draft-actions" className="mt-2.5 flex max-w-full flex-wrap items-center gap-1.5">
              {editing ? (
                <>
                  <button type="button" onClick={onSaveEdit} disabled={savingEdit || !(editText ?? "").trim()} className={pbtn}>Save and send</button>
                  <button type="button" onClick={onCancelEdit} className={sbtn}>Cancel</button>
                </>
              ) : (
                <>
                  <button type="button" onClick={() => onApprove!(id)} className={pbtn}><Send size={14} aria-hidden /> Send this reply</button>
                  {onEdit && <button type="button" onClick={() => onEdit(id, text)} className={sbtn}>Edit</button>}
                  {onReject && <button type="button" onClick={() => onReject(id)} className={sbtn}>Don’t send</button>}
                  {onRewrite && (
                    <>
                      <PickMenu label="Tone" items={REWRITE_TONES} capitalize disabled={isRewriting} onPick={t => onRewrite(id, { tone: t })} />
                      <PickMenu label="Translate" items={REWRITE_LANGUAGES} disabled={isRewriting} onPick={l => onRewrite(id, { target_language: l })} />
                    </>
                  )}
                  {isRewriting && <span role="status" className="text-[12.5px] text-[var(--haip-fg-subtle)]">Rewriting…</span>}
                </>
              )}
            </div>
          ) : (
            <p className="mt-2 text-[12.5px] text-[var(--haip-fg-subtle)]">Only people who can reply can send this draft.</p>
          )}
        </div>
        {suggestedActions && suggestedActions.length > 0 && (
          <div className="max-w-full self-end overflow-hidden rounded-xl border border-[var(--haip-border)] bg-card">
            <AIRecommendationCard
              title="HAIP suggests next"
              summary={
                suggestedActions.some(a => a.action_type === "send_quote")
                  ? "A live quote is ready to send."
                  : suggestedActions.some(a => a.action_type === "send_whatsapp_draft")
                    ? "This draft asks the guest for their phone number."
                    : "HAIP has a suggested next step."
              }
              entityRefs={entityRefs ?? {}}
              actions={suggestedActions}
              source="inbox_thread"
            />
          </div>
        )}
      </div>
    );
  }

  if (!isOut) {
    return (
      <div className={cn("group flex max-w-[78%] items-end gap-1.5 self-start", className)}>
        <div className="min-w-0 rounded-[4px_14px_14px_14px] border border-[var(--haip-border)] bg-card px-3 pb-1.5 pt-2">
          <p className="text-[11.5px] font-bold text-[var(--haip-status-success-fg)]">
            {[senderName, channel ? channelWords(channel) : null].filter(Boolean).join(" · ") || "Guest"}
          </p>
          <div className="mt-0.5 text-[var(--haip-fg)]"><Body text={text} mediaUrl={mediaUrl} mediaType={mediaType} sharedPostUrl={sharedPostUrl} /></div>
          <p className="mt-[3px] text-right text-[11.5px] text-[var(--haip-fg-subtle)]">{at}</p>
        </div>
        {onReply && (
          <button type="button" onClick={() => onReply(id)} aria-label="Reply to this message" title="Reply" className={replyBtn}>
            <Reply size={14} aria-hidden />
          </button>
        )}
      </div>
    );
  }

  const step = isFailed ? failureStep(deliveryError, { isTemplate, channel }) : null;
  const fix = step === "retry" && onRetry ? <button type="button" onClick={() => onRetry(id)} className={sbtn}><RotateCw size={14} aria-hidden /> Retry</button>
    : step === "template" && onFailureAction ? <button type="button" onClick={() => onFailureAction("template")} className={sbtn}>Send a template</button>
    : step === "whatsapp" && onFailureAction ? <button type="button" onClick={() => onFailureAction("whatsapp")} className={sbtn}>Message on WhatsApp</button>
    : null;
  const by = senderName ? `${senderName} · ${at}` : at;

  if (isFailed) {
    return (
      <div className={cn("group flex max-w-[78%] flex-row-reverse items-end gap-1.5 self-end", className)}>
        <div className="min-w-0 rounded-[14px_4px_14px_14px] border-[1.5px] border-[var(--haip-accent-ink)] bg-card px-3 py-2">
          <div className="text-[var(--haip-fg)]"><Body text={text} mediaUrl={mediaUrl} mediaType={mediaType} sharedPostUrl={sharedPostUrl} /></div>
          <p role="status" className="mt-1.5 flex items-start gap-1.5 text-[12.5px] font-semibold leading-[1.4] text-[var(--haip-accent-ink)]">
            <AlertTriangle size={14} aria-hidden className="mt-px shrink-0" /><span>{deliveryError || "This message wasn’t delivered."}</span>
          </p>
          <div className="mt-2 flex flex-wrap items-center justify-end gap-1.5">
            <span className="mr-auto self-center text-[11.5px] text-[var(--haip-fg-subtle)]">{by}</span>
            <Ticks status={status} error={deliveryError} />
            {fix}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className={cn("group flex max-w-[78%] flex-row-reverse items-end gap-1.5 self-end", className)}>
      <div className={cn("min-w-0 rounded-[14px_4px_14px_14px] bg-[var(--haip-status-success-bg)]", mediaUrl ? "p-1.5" : "px-3 pb-1.5 pt-2")}>
        {sentByAi ? (
          <p className={cn("inline-flex items-center rounded-full bg-[var(--haip-primary-tint)] px-1.5 py-px text-[10.5px] font-bold text-primary", mediaUrl && "mx-1.5 mt-0.5")}>
            AI (HAIP / Echo)
          </p>
        ) : (
          <p className={cn("inline-flex items-center rounded-full border border-[var(--haip-border)] bg-[var(--haip-card)] px-1.5 py-px text-[10.5px] font-semibold text-[var(--haip-fg-2)]", mediaUrl && "mx-1.5 mt-0.5")}>
            {senderName ? `Human (${senderName})` : "Human (Team)"}
          </p>
        )}
        <div className={cn("mt-0.5 text-[var(--haip-fg)]", mediaUrl && "[&>p]:px-1.5 [&>p]:pt-1")}>
          <Body text={text} mediaUrl={mediaUrl} mediaType={mediaType} sharedPostUrl={sharedPostUrl} />
        </div>
        <p className={cn("mt-[3px] flex items-center justify-end gap-1 text-[11.5px] text-[var(--haip-fg-subtle)]", mediaUrl && "px-1.5")}>
          {by}<Ticks status={status} error={deliveryError} />
        </p>
      </div>
      {onReply && (
        <button type="button" onClick={() => onReply(id)} aria-label="Reply to this message" title="Reply" className={replyBtn}>
          <Reply size={14} aria-hidden />
        </button>
      )}
    </div>
  );
});
