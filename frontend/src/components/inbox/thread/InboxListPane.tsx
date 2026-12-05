"use client";
import { useState } from "react";
import { LabelFilter } from "../LabelFilter";
import { useQueryClient } from "@tanstack/react-query";
import { cn } from "@/lib/utils";
import api from "@/lib/api";
import { ConversationList } from "@/components/inbox/ConversationList";
import { PhoneInboxList } from "@/components/inbox/phone/PhoneInboxList";
import { FolderLine, InboxFolderPicker, InboxFolderTabs } from "@/components/inbox/InboxFolderTabs";
import { PhoneMenuButton } from "@/components/inbox/phone/PhoneMenuButton";
import { InboxFilterSheet } from "@/components/inbox/InboxFilterSheet";
import { InboxCallsList, type CallsView } from "@/components/inbox/InboxCallsList";
import { activeFilterCount, type FolderCounts, type InboxFilters, type InboxFolder } from "@/components/inbox/folders";
import type { CallItem } from "@/components/calls/CallListParts";
import { useIsPhone } from "@/lib/useIsPhone";
import type { Mut } from "./types";

export function InboxListPane({
  mobileView, setMobileView, onlineUsers, savedViews, setActiveView, activeView, displayConversations,
  listLoading, listError, onRetry, activeConversationId, setActiveConversation,
  folder, setFolder, filters, setFilters, folderCounts, callsView, setCallsView, activeCallId, onSelectCall,
  hasMoreConversations, fetchNextConversationPage, isLoadingMoreConversations,
  clickToCallMutation, labelFilter, setLabelFilter,
}: {
  mobileView: "list" | "thread"; setMobileView: (v: "list" | "thread") => void;
  onlineUsers: { id: string; name: string; role: string }[];
  savedViews: any[]; setActiveView: (fn: (av: string | null) => string | null) => void; activeView: string | null;
  displayConversations: any[] | undefined;
  listLoading: boolean; listError: boolean; onRetry: () => void;
  activeConversationId: string | null; setActiveConversation: (id: string) => void;
  folder: InboxFolder; setFolder: (f: InboxFolder) => void;
  filters: InboxFilters; setFilters: (f: InboxFilters) => void;
  folderCounts: FolderCounts | undefined;
  callsView: CallsView; setCallsView: (v: CallsView) => void;
  activeCallId: string | null; onSelectCall: (c: CallItem) => void;
  hasMoreConversations: boolean | undefined; fetchNextConversationPage: () => void; isLoadingMoreConversations: boolean;
  clickToCallMutation: Mut;
  labelFilter: string; setLabelFilter: (v: string) => void;
}) {
  const queryClient = useQueryClient();
  const phone = useIsPhone();
  const [filtersOpen, setFiltersOpen] = useState(false);
  const rows = displayConversations ?? [];
  const nOn = activeFilterCount(filters, folder);
  // "Show N results" only says a number the client really knows: every chat loaded, or the server's folder count.
  const serverCount = !nOn && !labelFilter ? (folder === "needs_you" ? folderCounts?.needs_you : folder === "ai_handling" ? folderCounts?.ai_handling : folder === "other" ? folderCounts?.other : undefined) : undefined;
  const shownCount = listLoading ? undefined : !hasMoreConversations ? rows.length : serverCount;
  const tabs = <InboxFolderTabs value={folder} onChange={setFolder} counts={folderCounts} />;
  // Phones have no folder tabs: the folder is the sheet's first section, and chat labels live in the sheet too.
  const sheet = (folder === "calls" && !phone) ? null : (
    <InboxFilterSheet open={filtersOpen} onOpenChange={setFiltersOpen} folder={folder} value={filters} onChange={setFilters}
      shownCount={shownCount} approvalCount={folderCounts?.needs_approval}
      folderPicker={phone ? <InboxFolderPicker value={folder} onChange={setFolder} counts={folderCounts} /> : undefined}
      extra={phone ? <LabelFilter value={labelFilter} onChange={setLabelFilter} /> : undefined} />
  );
  const paneCls = phone
    ? cn("flex-col bg-card", mobileView === "list" ? "flex w-full" : "hidden")
    : cn("flex-col bg-card border-r border-[var(--haip-border)]", mobileView === "list" ? "flex w-full" : "hidden", "md:flex md:w-[340px] md:flex-shrink-0");

  if (folder === "calls") {
    return (
      <div className={paneCls}>
        <InboxCallsList view={callsView} onViewChange={setCallsView} counts={folderCounts} activeCallId={activeCallId}
          onSelect={c => { onSelectCall(c); setMobileView("thread"); }}
          header={phone ? (
            <div className="-ml-3 flex items-center gap-1.5">
              <PhoneMenuButton />
              <FolderLine folder="calls" onOpen={() => setFiltersOpen(true)} />
            </div>
          ) : tabs} />
        {sheet}
      </div>
    );
  }

  // Phones: WhatsApp-like rows (components/inbox/phone/PhoneInboxList.tsx). Same feed, same thread.
  if (phone) {
    return (
      <div className={paneCls}>
        <PhoneInboxList
          conversations={rows} isLoading={listLoading} isError={listError} onRetry={onRetry} folder={folder} shownCount={shownCount}
          filterCount={nOn + (labelFilter ? 1 : 0)} onOpenFilters={() => setFiltersOpen(true)}
          onSelect={id => { setActiveConversation(id); setMobileView("thread"); }}
          onLoadMore={hasMoreConversations ? () => fetchNextConversationPage() : undefined} isLoadingMore={isLoadingMoreConversations} />
        {sheet}
      </div>
    );
  }
  return (
      <div className={paneCls}>
        <LabelFilter value={labelFilter} onChange={setLabelFilter} />
        {/* W18: online agents indicator */}
        {onlineUsers.length > 0 && (
          <div className="hidden md:flex px-3 py-1.5 items-center gap-1.5" style={{ borderBottom: "1px solid var(--haip-border)" }}>
            <span className="w-1.5 h-1.5 rounded-full bg-[var(--haip-status-success-fg)] flex-shrink-0" />
            <span className="text-[11.5px]" style={{ color: "var(--haip-fg-subtle)" }}>
              {onlineUsers.length === 1
                ? `${onlineUsers[0].name.split(" ")[0]} is online`
                : `${onlineUsers.length} agents online`}
            </span>
            <div className="ml-auto flex -space-x-1">
              {onlineUsers.slice(0, 4).map(u => (
                <div
                  key={u.id}
                  title={`${u.name} (${u.role})`}
                  className="w-5 h-5 rounded-full flex items-center justify-center text-[8px] font-bold"
                  style={{ background: "var(--primary)", color: "var(--primary-foreground)", border: "1px solid var(--haip-card)" }}
                >
                  {u.name[0]?.toUpperCase()}
                </div>
              ))}
            </div>
          </div>
        )}
        {/* W15: saved views section */}
        {savedViews.length > 0 && (
          <div className="px-3 py-2" style={{ borderBottom: "1px solid var(--haip-border)" }}>
            <p className="text-[11.5px] font-medium uppercase tracking-widest mb-1.5" style={{ color: "var(--haip-fg-subtle)" }}>Saved views</p>
            <div className="space-y-0.5">
              {savedViews.map((v: any) => (
                <button
                  key={v.id}
                  onClick={() => setActiveView(av => av === v.id ? null : v.id)}
                  className="w-full text-left px-2.5 py-1.5 rounded-lg text-xs transition-colors duration-150"
                  style={activeView === v.id
                    ? { background: "color-mix(in srgb, var(--primary) 10%, transparent)", color: "var(--primary)", fontWeight: 500 }
                    : { color: "var(--haip-fg-muted)" }}
                >
                  {v.name}
                </button>
              ))}
            </div>
          </div>
        )}

        <ConversationList
            conversations={rows}
            isLoading={listLoading}
            isError={listError}
            onRetry={onRetry}
            activeId={activeConversationId}
            onSelect={id => { setActiveConversation(id); setMobileView("thread"); }}
            folder={folder}
            tabs={tabs}
            filterCount={nOn}
            onOpenFilters={() => setFiltersOpen(true)}
            className="flex-1"
            onBulkResolve={ids => {
              // W13: resolve multiple conversations
              Promise.all(ids.map(id => api.patch(`/conversations/${id}`, { is_open: false })))
                .then(() => queryClient.invalidateQueries({ queryKey: ["conversations"] }));
            }}
            onArchive={id => {
              // HAIP Inbox full-parity pass, ticket 2: hover-row Archive action
              api.patch(`/conversations/${id}`, { is_open: false })
                .then(() => queryClient.invalidateQueries({ queryKey: ["conversations"] }));
            }}
            onBulkMarkRead={ids => {
              // W13: mark multiple conversations as read
              Promise.all(ids.map(id => api.post(`/conversations/${id}/read`)))
                .then(() => queryClient.invalidateQueries({ queryKey: ["conversations"] }));
            }}
            onLoadMore={hasMoreConversations ? () => fetchNextConversationPage() : undefined}
            isLoadingMore={isLoadingMoreConversations}
            onCall={guestNumber => clickToCallMutation.mutate(guestNumber)}
            callingNumber={clickToCallMutation.isPending ? (clickToCallMutation.variables ?? null) : null}
          />
        {sheet}
      </div>
  );
}
