"use client";
// The Inbox list on a phone: chats like WhatsApp. ONE header row: menu, search, one Filters button (the folder is the first
// section of that sheet). Under it one thin line says what is shown ("Needs you · 14") and opens the same sheet. The header
// hides on scroll down and returns on scroll up (usePhoneTopHide). Each row: who, the last message, who acts next (Needs you /
// AI / Waiting on guest, from the server), when, and how many unread. A chat with an AI draft waiting is marked and its
// Review button opens the thread, where approve / edit / reject live: nothing is approved or sent from this list.
import { previewText } from "@/lib/messagePreview";
import { PersonalTag, isPersonalChat } from "@/components/inbox/PersonalTag";
import { useMemo, useRef, useState } from "react";
import { usePhoneTopHide } from "@/hooks/usePhoneTopHide";
import { MessagesSquare } from "@/lib/icons";
import { Skeleton } from "@/components/ui/skeleton";
import { GuestAvatar } from "@/components/crm/GuestAvatar";
import { AvatarChannelBadges, toGuestChannel } from "@/components/inbox/ChannelBadges";
import { FilterButton } from "@/components/inbox/InboxFilterSheet";
import { FolderLine } from "@/components/inbox/InboxFolderTabs";
import { PhoneMenuButton } from "@/components/inbox/phone/PhoneMenuButton";
import { EMPTY_TEXT, stateBadge, type InboxFolder } from "@/components/inbox/folders";
import type { ConversationSummary, GuestChannel } from "@/store/inbox";
import { CompactRow, EmptyState, FilterSearch, RowAction, RowList, RowTag } from "@/components/ui/kit";
import { shortAgo } from "@/lib/waitText";

export function PhoneInboxList({
  conversations, isLoading, isError, onRetry, folder, shownCount, filterCount, onOpenFilters, onSelect, onLoadMore, isLoadingMore,
}: {
  conversations: ConversationSummary[];
  isLoading: boolean;
  isError?: boolean;
  onRetry?: () => void;
  folder: Exclude<InboxFolder, "calls">;
  /** How many chats this folder shows, only when really known. */
  shownCount?: number;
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
    <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
      <div className="haip-phone-row flex items-center gap-1.5 bg-card pb-2 pl-1 pr-4 pt-[max(0.5rem,env(safe-area-inset-top))]">
        <PhoneMenuButton />
        <FilterSearch value={q} onChange={setQ} placeholder="Name, phone or message" label="Search chats" className="min-w-0 max-w-none" />
        <FilterButton count={filterCount} onClick={onOpenFilters} />
      </div>
      <FolderLine folder={folder} count={isLoading || isError ? undefined : shownCount} onOpen={onOpenFilters} />
      <div className="px-4 pb-6 pt-1">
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
