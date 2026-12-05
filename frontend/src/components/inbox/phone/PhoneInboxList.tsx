"use client";
// The Inbox list on a phone: chats like WhatsApp. The search bar is the header with one Filters button; the folder control
// (Needs you / AI / My WhatsApp / Done / Calls) sits under it. Each row: who, the last message, who acts next (Needs you /
// AI / Waiting on guest, from the server), when, and how many unread. A chat with an AI draft waiting is marked and its
// Review button opens the thread, where approve / edit / reject live: nothing is approved or sent from this list.
import { previewText } from "@/lib/messagePreview";
import { PersonalTag, isPersonalChat } from "@/components/inbox/PersonalTag";
import { useMemo, useRef, useState, type ReactNode } from "react";
import { usePhoneTopHide } from "@/hooks/usePhoneTopHide";
import { MessagesSquare } from "@/lib/icons";
import { Skeleton } from "@/components/ui/skeleton";
import { GuestAvatar } from "@/components/crm/GuestAvatar";
import { AvatarChannelBadges, toGuestChannel } from "@/components/inbox/ChannelBadges";
import { FilterButton } from "@/components/inbox/InboxFilterSheet";
import { EMPTY_TEXT, stateBadge, type InboxFolder } from "@/components/inbox/folders";
import type { ConversationSummary, GuestChannel } from "@/store/inbox";
import { CompactRow, EmptyState, FilterSearch, RowAction, RowList, RowTag } from "@/components/ui/kit";
import { shortAgo } from "@/lib/waitText";

export function PhoneInboxList({
  conversations, isLoading, isError, onRetry, folder, tabs, filterCount, onOpenFilters, onSelect, onLoadMore, isLoadingMore,
}: {
  conversations: ConversationSummary[];
  isLoading: boolean;
  isError?: boolean;
  onRetry?: () => void;
  folder: Exclude<InboxFolder, "calls">;
  /** The folder control, shown under the search row. */
  tabs: ReactNode;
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
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="grid gap-2 border-b border-[var(--haip-border)] px-4 pb-2 pt-3">
        <div className="flex items-center gap-2">
          <FilterSearch value={q} onChange={setQ} placeholder="Name, phone or message" label="Search chats" className="min-w-0 max-w-none" />
          <FilterButton count={filterCount} onClick={onOpenFilters} />
        </div>
        {tabs}
      </div>
      {/* the app's top bar hides while this list is scrolled down (usePhoneTopHide); the search row above stays */}
      <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-6 pt-3">
        {isLoading ? (
          <div className="grid gap-1.5" aria-busy="true" aria-label="Loading chats">{[0, 1, 2, 3, 4, 5].map(i => <Skeleton key={i} className="h-[64px] rounded-xl" />)}</div>
        ) : isError ? (
          <div className="haip-card"><EmptyState title="Couldn't load chats" hint="Check your connection, then try again."
            action={onRetry ? <button type="button" onClick={onRetry} className="haip-btn-secondary min-h-11 cursor-pointer px-4">Try again</button> : undefined} /></div>
        ) : rows.length === 0 ? (
          <div className="haip-card"><EmptyState
            title={q ? "No chats match" : filterCount ? "No chats match these filters" : empty.title}
            hint={q ? "Search covers the chats loaded so far." : filterCount ? "Clear a filter to see more." : empty.hint} /></div>
        ) : (
          <RowList label="Chats">
            {rows.map(c => {
              const badge = stateBadge(c);
              const channels = (c.guest_channels?.length ? c.guest_channels : [toGuestChannel(c.channel)].filter(Boolean)) as GuestChannel[];
              const name = c.guest_name || c.guest_phone || "Guest";
              return (
                <CompactRow key={c.id} onClick={() => onSelect(c.id)} label={`${name}, open chat`}
                  avatar={<span className="relative inline-flex"><GuestAvatar name={c.guest_name} phone={c.guest_phone} /><AvatarChannelBadges channels={channels} size={14} /></span>}
                  title={name}
                  subtitle={c.has_ai_draft ? "AI draft ready to review" : previewText(c.last_message)}
                  meta={badge?.label} metaTone={badge?.tone}
                  metaSub={shortAgo(c.last_message_at)}
                  extra={c.unread_count > 0 || isPersonalChat(c.source) ? <>
                    {isPersonalChat(c.source) && <PersonalTag />}
                    {c.unread_count > 0 && <RowTag tone="highlight">{c.unread_count > 99 ? "99+" : c.unread_count} new</RowTag>}
                  </> : undefined}
                  actions={c.has_ai_draft ? <RowAction icon={MessagesSquare} label={`Review the AI draft for ${name}`} onClick={() => onSelect(c.id)} /> : undefined} />
              );
            })}
          </RowList>
        )}
        {onLoadMore && !isLoading && !isError && (
          <button type="button" onClick={onLoadMore} disabled={isLoadingMore} className="haip-btn-secondary mt-3 min-h-11 w-full cursor-pointer">
            {isLoadingMore ? "Loading…" : "Load older chats"}
          </button>
        )}
      </div>
    </div>
  );
}
