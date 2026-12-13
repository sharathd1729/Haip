"use client";
// The chat itself (mockup claude.ai/artifact/QWAms1yEpabvrc65PMGSZZ): messages and calls in time order on the cream
// background, a day pill before each day, "Load older messages" at the top, a never-sent expired draft as a dashed pill.
import { useState, type RefObject } from "react";
import { Loader2 } from "@/lib/icons";
import { MessageBubble } from "@/components/inbox/MessageBubble";
import { CallLogCard, type CallTimelineItem } from "@/components/inbox/CallLogCard";
import { useSaveEditedDraft } from "./DraftEditor";
import { type Message, type ConversationDetail, type TimelineCallItem, type Mut } from "./types";

export function ThreadBody({
  detail, detailLoading, olderMessages, hasMoreOlderMessages, loadOlderMessages, loadingOlderMessages, callItems,
  handleApprove, handleReject, handleRetry, handleFailureAction, setEditingDraftId, setEditText, setReplyToMsg, textareaRef,
  rewriteDraft, rewritingMessageId, aiTyping, bottomRef, canSend = true, editingDraftId = null, editText = "",
}: {
  detail?: ConversationDetail; detailLoading: boolean;
  olderMessages: Message[]; hasMoreOlderMessages: boolean; loadOlderMessages: () => void; loadingOlderMessages: boolean;
  callItems: TimelineCallItem[];
  handleApprove: (id: string) => void; handleReject: (id: string) => void; handleRetry: (id: string) => void;
  handleFailureAction?: (step: "template" | "whatsapp") => void;
  setEditingDraftId: (id: string | null) => void; setEditText: (t: string) => void;
  setReplyToMsg: (m: Message | null) => void;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  rewriteDraft: Mut; rewritingMessageId: string | null;
  aiTyping: boolean; bottomRef: RefObject<HTMLDivElement | null>;
  /** False hides the controls that send to a guest (approve a draft, retry, AI rewrite). The server enforces it too. */
  canSend?: boolean;
  /** The HAIP draft being changed in place, and its words so far. */
  editingDraftId?: string | null;
  editText?: string;
}) {
  const stopEditing = () => { setEditingDraftId(null); setEditText(""); };
  const { save, saving } = useSaveEditedDraft(detail?.id, stopEditing);
  return (
            <div className="flex-1 overflow-y-auto bg-[var(--haip-app-bg)]">
              {detailLoading ? (
                <div role="status" aria-label="Loading the chat" className="flex flex-col gap-3.5 p-6">
                  <span className="h-[22px] w-[220px] max-w-full animate-pulse rounded-lg bg-muted" />
                  <span className="h-14 w-[58%] animate-pulse self-start rounded-[4px_14px_14px_14px] bg-muted" />
                  <span className="h-11 w-[48%] animate-pulse self-end rounded-[14px_4px_14px_14px] bg-muted" />
                  <span className="h-11 w-[40%] animate-pulse self-start rounded-[4px_14px_14px_14px] bg-muted" />
                </div>
              ) : (
                <div className="flex flex-col gap-2.5 px-3 pb-5 md:px-5">
                  {hasMoreOlderMessages ? (
                    <button type="button" onClick={loadOlderMessages} disabled={loadingOlderMessages}
                      className="mt-3 flex h-[34px] cursor-pointer items-center gap-1.5 self-center rounded-full border border-[var(--haip-border)] bg-card px-3.5 text-[13px] font-semibold text-[var(--haip-fg-2)] hover:bg-muted disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary pointer-coarse:h-11">
                      {loadingOlderMessages ? <><Loader2 size={13} className="animate-spin" aria-hidden /> Loading…</> : "Load older messages"}
                    </button>
                  ) : <span className="h-1" />}
                  {(() => {
                    // Real bug, reported live: a rejected AI draft
                    // (was_approved=false) fell out of isAiDraft's gate
                    // (which only checks was_approved == null) and rendered
                    // as an ordinary outbound bubble -- same green styling,
                    // same checkmark treatment -- with nothing distinguishing
                    // it from a message that was actually delivered. It was
                    // never sent to the guest at all, so showing it in the
                    // thread as if it were is actively misleading to
                    // whoever's reading the conversation. Excluded entirely
                    // rather than given a "rejected" visual treatment --
                    // there's nothing useful about seeing a reply that never
                    // reached the guest sitting in their conversation history.
                    // An expired draft (nobody acted, the server closed it) stays, collapsed: staff can still read what the AI wrote.
                    const msgs = [...olderMessages, ...(detail?.messages ?? [])]
                      .filter(m => m.draft_expired || !(m.ai_drafted && m.direction === "outbound" && m.was_approved === false));
                    // Interleave calls (ticket 2) by timestamp -- messages
                    // keep their own tested render path, calls are spliced
                    // in purely for chronological display.
                    type Row = { key: string; at: number } & (
                      | { kind: "message"; msg: Message }
                      | { kind: "call"; call: CallTimelineItem }
                      | { kind: "date"; label: string }
                    );
                    const rows: Row[] = [
                      ...msgs.map(m => ({ key: `m-${m.id}`, at: new Date(m.timestamp).getTime(), kind: "message" as const, msg: m })),
                      ...callItems.map(c => ({ key: `c-${c.call.id}`, at: new Date(c.occurred_at).getTime(), kind: "call" as const, call: c.call })),
                    ].sort((a, b) => a.at - b.at);

                    // Insert a date separator before the first row of each
                    // calendar day -- without this, a message from a week
                    // ago and one from just now show identical bare times
                    // ("10:23 am") with nothing marking the gap between
                    // them, which is exactly what read like "this whole
                    // thread happened today" for an old conversation with
                    // one recent reply spliced in.
                    const withDates: Row[] = [];
                    let lastDateKey = "";
                    for (const row of rows) {
                      const d = new Date(row.at);
                      const dateKey = d.toDateString();
                      if (dateKey !== lastDateKey) {
                        lastDateKey = dateKey;
                        const today = new Date();
                        const yesterday = new Date(today); yesterday.setDate(today.getDate() - 1);
                        const label =
                          dateKey === today.toDateString() ? "Today" :
                          dateKey === yesterday.toDateString() ? "Yesterday" :
                          d.toLocaleDateString(undefined, { day: "numeric", month: "long", year: d.getFullYear() !== today.getFullYear() ? "numeric" : undefined });
                        withDates.push({ key: `date-${dateKey}`, at: row.at, kind: "date", label });
                      }
                      withDates.push(row);
                    }

                    return withDates.map(row => row.kind === "date" ? (
                      <p key={row.key} className="mt-2.5 flex h-[26px] items-center self-center rounded-full bg-muted px-3 text-[12px] font-bold text-[var(--haip-fg-2)]">
                        {row.label}
                      </p>
                    ) : row.kind === "call" ? (
                      <CallLogCard key={row.key} call={row.call} />
                    ) : row.msg.draft_expired ? (
                      <ExpiredDraft key={row.key} msg={row.msg} />
                    ) : (
                      <MessageBubble
                        key={row.key}
                        id={row.msg.id}
                        text={row.msg.text}
                        direction={row.msg.direction}
                        status={(row.msg.delivery_state ?? row.msg.status) as any}
                        deliveryError={row.msg.delivery_error}
                        timestamp={row.msg.timestamp}
                        isAiDraft={!!(row.msg.ai_drafted && row.msg.direction === "outbound" && row.msg.was_approved == null)}
                        sentByAi={!!(row.msg.ai_drafted && row.msg.direction === "outbound" && row.msg.was_approved === true)}
                        isInternal={row.msg.is_internal}
                        aiConfidence={row.msg.ai_confidence}
                        senderName={row.msg.direction === "outbound" ? row.msg.sender_name : (row.msg.sender_name || detail?.guest_name || detail?.guest_phone)}   /* a group message names its own sender */
                        channel={row.msg.channel}
                        mediaUrl={row.msg.media_url}
                        mediaType={row.msg.media_type}
                        sharedPostUrl={row.msg.shared_post_url}
                        suggestedActions={row.msg.suggested_actions}
                        entityRefs={{ guest_id: detail?.guest_id, inquiry_id: detail?.inquiry_id ?? undefined }}
                        onApprove={canSend ? handleApprove : undefined}
                        onEdit={(id, text) => { setEditingDraftId(id); setEditText(text); }}
                        onReject={handleReject}
                        onRetry={canSend ? handleRetry : undefined}
                        onFailureAction={canSend ? handleFailureAction : undefined}
                        isTemplate={row.msg.is_template}
                        onReply={(id) => {
                          setReplyToMsg(row.msg);
                          textareaRef.current?.focus();
                        }}
                        onRewrite={canSend ? (id, opts) => rewriteDraft.mutate({ messageId: id, tone: opts.tone, targetLanguage: opts.target_language }) : undefined}
                        isRewriting={rewritingMessageId === row.msg.id}
                        editing={editingDraftId === row.msg.id}
                        editText={editText}
                        onEditText={setEditText}
                        onSaveEdit={() => save(row.msg.id, editText)}
                        onCancelEdit={stopEditing}
                        savingEdit={saving}
                      />
                    ));
                  })()}
                  {aiTyping && (
                    <div className="flex items-center gap-2 self-start text-[12.5px] text-[var(--haip-fg-subtle)]">
                      <TypingDots /> HAIP is writing a reply…
                    </div>
                  )}
                  <div ref={bottomRef} />
                </div>
              )}
            </div>
  );
}

/** An AI draft that was never sent and can no longer be: collapsed to one line, the text one tap away. No actions. */
function ExpiredDraft({ msg }: { msg: Message }) {
  const [open, setOpen] = useState(false);
  const at = new Date(msg.timestamp).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });   // same as MessageBubble
  return (
    <div className="flex max-w-[78%] flex-col items-end gap-1.5 self-end">
      <button type="button" onClick={() => setOpen(o => !o)} aria-expanded={open}
        className="h-[30px] cursor-pointer rounded-full border border-dashed border-[var(--haip-fg-subtle)] px-3 text-[12.5px] font-semibold text-[var(--haip-fg-subtle)] focus-visible:outline-2 focus-visible:outline-primary pointer-coarse:h-11">
        Expired HAIP draft · {at} · {open ? "Hide" : "Show"}
      </button>
      {open && <p className="whitespace-pre-wrap rounded-xl bg-muted px-3 py-2 text-[13.5px] leading-[1.45] text-[var(--haip-fg-2)] [overflow-wrap:anywhere]">{msg.text}</p>}
    </div>
  );
}

/** The three dots while HAIP writes. */
function TypingDots() {
  return (
    <span aria-hidden className="flex gap-1 rounded-[4px_14px_14px_14px] border border-[var(--haip-border)] bg-card px-3 py-[11px]">
      <span className="size-1.5 animate-pulse rounded-full bg-[var(--haip-fg-subtle)]" />
      <span className="size-1.5 animate-pulse rounded-full bg-[var(--haip-fg-subtle)] opacity-70 [animation-delay:150ms]" />
      <span className="size-1.5 animate-pulse rounded-full bg-[var(--haip-fg-subtle)] opacity-45 [animation-delay:300ms]" />
    </span>
  );
}
