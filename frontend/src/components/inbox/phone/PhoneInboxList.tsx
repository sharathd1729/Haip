"use client";
// The Inbox list on a phone (mockup claude.ai/artifact/QWAms1yEpabvrc65PMGSZZ): under the app's own green top bar, one search
// row (search + Filters, the folder is the first section of that sheet) and one line naming the folder ("Needs you 7 ▾",
// "4 late") that opens the same sheet. The rows hide the top on scroll down (usePhoneTopHide). Each row: who, the last
// message, ONE status pill (who acts next, from the server), when, owner or unread count. A chat with a HAIP draft waiting
// says so in place of the message; approve / edit / reject live in the chat, nothing is sent from this list.
import { previewText } from "@/lib/messagePreview";
import { isBusinessWhatsApp, isPersonalChat } from "@/components/inbox/PersonalTag";
import { useMemo, useRef, useState, type ReactNode } from "react";
import { usePhoneTopHide } from "@/hooks/usePhoneTopHide";
import { cn } from "@/lib/utils";
import { avatarInitials, avatarTintClass } from "@/lib/avatarTint";
import { Check, RefreshCw, Search, SlidersHorizontal, Smartphone, Star } from "@/lib/icons";
import { FolderLine } from "@/components/inbox/InboxFolderTabs";
import { statusFor, type ConversationSummaryExt } from "@/components/inbox/ConversationList";
import { ChannelGlyph, pillCls } from "@/components/inbox/inboxUi";
import { EMPTY_TEXT, type InboxFolder } from "@/components/inbox/folders";
import type { ConversationSummary } from "@/store/inbox";
import { shortAgo } from "@/lib/waitText";

/** The search row + folder line on top of every phone list in the Inbox (chats and calls). */
export function PhoneListTop({ q, onQ, filterCount, onOpenFilters, folder, count, late, searchable = true, children }: {
  q: string; onQ: (v: string) => void; filterCount: number; onOpenFilters: () => void;
  folder: InboxFolder; count?: number; late?: number; searchable?: boolean; children?: ReactNode;
}) {
  return (
    <div className="bg-card px-3 pt-2">
      <div className="flex items-center gap-2">
        {searchable ? (
          <label className="flex h-11 min-w-0 flex-1 items-center gap-2 rounded-xl border border-[var(--haip-border)] bg-[var(--haip-app-bg)] px-3 text-[var(--haip-fg-subtle)] focus-within:outline-2 focus-within:outline-offset-1 focus-within:outline-primary">
            <Search size={17} aria-hidden />
            <input value={q} onChange={e => onQ(e.target.value)} aria-label="Search chats" placeholder="Search chats" type="search"
              className="min-w-0 flex-1 bg-transparent text-[16px] text-[var(--haip-fg)] outline-none placeholder:text-[var(--haip-fg-subtle)]" />
          </label>
        ) : <span className="flex-1" />}
        <button type="button" onClick={onOpenFilters} aria-label={filterCount ? `Filters, ${filterCount} on` : "Filters"}
          className="relative flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-[var(--haip-border)] bg-card text-[var(--haip-fg)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
          <SlidersHorizontal size={18} aria-hidden />
          {filterCount > 0 && <span aria-hidden className="absolute -right-[5px] -top-[5px] flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-primary px-1 text-[11px] font-bold text-primary-foreground">{filterCount}</span>}
        </button>
      </div>
      <div className="-mx-3"><FolderLine folder={folder} count={count} late={late} onOpen={onOpenFilters}>{children}</FolderLine></div>
    </div>
  );
}

export function PhoneInboxList({
  conversations, isLoading, isError, onRetry, folder, shownCount, late, filterCount, onOpenFilters, onSelect, onLoadMore, isLoadingMore,
}: {
  conversations: ConversationSummary[];
  isLoading: boolean;
  isError?: boolean;
  onRetry?: () => void;
  folder: Exclude<InboxFolder, "calls">;
  /** How many chats this folder shows, only when really known. */
  shownCount?: number;
  /** Late chats in Needs you, only when really known. */
  late?: number;
  filterCount: number;
  onOpenFilters: () => void;
  onSelect: (id: string) => void;
  onLoadMore?: () => void;
  isLoadingMore?: boolean;
}) {
  const [q, setQ] = useState("");
  const scroller = useRef<HTMLDivElement>(null);
  usePhoneTopHide(scroller);
  const rows = useMemo(() => {
    const t = q.trim().toLowerCase();
    return t ? conversations.filter(c => [c.guest_name, c.guest_phone, c.last_message].some(v => (v ?? "").toLowerCase().includes(t))) : conversations;
  }, [conversations, q]);
  const empty = EMPTY_TEXT[folder];

  return (
    <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto overscroll-contain bg-card">
      <div className="haip-phone-row sticky top-0 z-10 border-b border-[var(--haip-border)]">
        <PhoneListTop q={q} onQ={setQ} filterCount={filterCount} onOpenFilters={onOpenFilters} folder={folder}
          count={isLoading || isError ? undefined : shownCount} late={late} />
      </div>
      {isLoading ? (
        <div role="status" aria-busy="true" aria-label="Loading chats">
          {["w-[64%]", "w-[48%]", "w-[72%]", "w-[56%]", "w-[40%]", "w-[60%]"].map((w, i) => (
            <div key={i} className="flex gap-3 border-b border-[var(--haip-border)] px-4 py-3.5">
              <span className="size-[42px] shrink-0 rounded-full bg-muted" />
              <span className="flex flex-1 flex-col gap-2 pt-1"><span className={cn("h-3 rounded-md bg-muted", w)} /><span className="h-2.5 w-3/4 rounded-md bg-muted" /></span>
            </div>
          ))}
        </div>
      ) : isError ? (
        <div role="alert" className="m-4 rounded-[14px] bg-[var(--haip-accent-light)] p-4">
          <p className="text-[15px] font-bold text-[var(--haip-fg)]">Couldn’t load your chats</p>
          <p className="mb-3 mt-1 text-[14px] leading-[1.45] text-[var(--haip-fg-2)]">Check your connection. Nothing was lost.</p>
          {onRetry && (
            <button type="button" onClick={onRetry}
              className="inline-flex h-[46px] cursor-pointer items-center gap-2 rounded-xl border border-[var(--haip-border)] bg-card px-4 text-[15px] font-semibold text-[var(--haip-fg)]">
              <RefreshCw size={16} aria-hidden /> Try again
            </button>
          )}
        </div>
      ) : rows.length === 0 ? (
        <div className="flex flex-col items-center gap-2.5 px-7 py-14 text-center">
          <span aria-hidden className="flex size-[52px] items-center justify-center rounded-full bg-[var(--haip-status-info-bg)] text-[var(--haip-status-info-fg)]"><Check size={24} /></span>
          <p className="text-[16px] font-bold text-[var(--haip-fg)]">{q ? "No chats match" : filterCount ? "No chats match these filters" : empty.title}</p>
          <p className="text-[14px] leading-normal text-[var(--haip-fg-subtle)]">{q ? "Search covers the chats loaded so far." : filterCount ? "Clear a filter to see more." : empty.hint}</p>
        </div>
      ) : (
        <ul aria-label="Chats">
          {rows.map(c => {
            const ext = c as ConversationSummaryExt;
            const status = statusFor(ext);
            const name = c.guest_name || c.guest_phone || "Guest";
            const unread = c.unread_count ?? 0;
            const draftLeft = c.has_ai_draft && c.inbox_state === "needs_you";
            const owner = c.assigned_owner_name;
            return (
              <li key={c.id}>
                <button type="button" onClick={() => onSelect(c.id)} aria-label={`${name}, open chat`}
                  className="flex w-full cursor-pointer items-start gap-3 border-b border-[var(--haip-border)] px-4 py-3 text-left text-[var(--haip-fg)] active:bg-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary">
                  <span className={cn("relative flex size-[42px] shrink-0 items-center justify-center rounded-full text-[14px] font-bold", avatarTintClass(name))}>
                    {avatarInitials(name)}
                    <span aria-hidden className="absolute -bottom-1 -right-1 flex size-[21px] items-center justify-center rounded-full border-[1.5px] border-[var(--haip-border)] bg-card text-[var(--haip-fg-2)]">
                      <ChannelGlyph channel={c.channel} source={c.source} size={11} />
                    </span>
                  </span>
                  <span className="flex min-w-0 flex-1 flex-col gap-[3px]">
                    <span className="flex min-w-0 items-center gap-1.5">
                      <span className={cn("min-w-0 truncate text-[15.5px]", unread > 0 ? "font-bold" : "font-semibold")}>{name}</span>
                      {ext.is_vip && <span role="img" aria-label="VIP" className="flex text-[var(--haip-status-warning-fg)]"><Star size={13} /></span>}
                      {isPersonalChat(c.source) && <span role="img" aria-label="Personal WhatsApp" className="flex text-[var(--haip-status-warning-fg)]"><Smartphone size={13} /></span>}
                      {isBusinessWhatsApp(c.channel, c.source) && <span className="inline-flex h-[18px] shrink-0 items-center rounded-full bg-[var(--haip-status-success-bg)] px-1.5 text-[11px] font-bold text-[var(--haip-status-success-fg)]">Business</span>}
                      <span className="flex-1" />
                      <span className={cn("shrink-0 text-[12.5px] tabular-nums", unread > 0 ? "font-bold text-[var(--haip-status-info-fg)]" : "text-[var(--haip-fg-subtle)]")}>{shortAgo(c.last_message_at)}</span>
                    </span>
                    <span className={cn("truncate text-[14px]", draftLeft ? "font-semibold text-[var(--haip-status-info-fg)]" : unread > 0 ? "font-semibold text-[var(--haip-fg)]" : "text-[var(--haip-fg-2)]")}>
                      {draftLeft ? "HAIP draft ready to check" : previewText(c.last_message)}
                    </span>
                    <span className="mt-0.5 flex items-center gap-1.5">
                      {status && <span className={cn(pillCls(status.tone), "h-[22px] px-2 text-[12.5px]")}>{status.label}</span>}
                      <span className="flex-1" />
                      {unread > 0 ? (
                        <span role="img" aria-label={`${unread} new`} className="flex h-[21px] min-w-[21px] items-center justify-center rounded-full bg-primary px-[5px] text-[12px] font-bold tabular-nums text-primary-foreground">{unread > 99 ? "99+" : unread}</span>
                      ) : owner ? (
                        <span role="img" aria-label={`Owner: ${owner}`} className={cn("inline-flex size-[22px] items-center justify-center rounded-full text-[10.5px] font-bold", avatarTintClass(owner))}>{owner[0]?.toUpperCase()}</span>
                      ) : null}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {onLoadMore && !isLoading && !isError && (
        <button type="button" onClick={onLoadMore} disabled={isLoadingMore}
          className="flex h-[52px] w-full cursor-pointer items-center justify-center text-[14.5px] font-semibold text-[var(--haip-status-info-fg)] disabled:opacity-60">
          {isLoadingMore ? "Loading…" : "Show older chats"}
        </button>
      )}
    </div>
  );
}
