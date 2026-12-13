"use client";
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { cn } from "@/lib/utils";
import api from "@/lib/api";
import { ConversationList } from "@/components/inbox/ConversationList";
import { PhoneInboxList, PhoneListTop } from "@/components/inbox/phone/PhoneInboxList";
import { InboxFolderPicker, InboxFolderTabs } from "@/components/inbox/InboxFolderTabs";
import { InboxFilterSheet } from "@/components/inbox/InboxFilterSheet";
import { InboxFilterPanel } from "@/components/inbox/InboxFilterPanel";
import { InboxCallsList, type CallsView } from "@/components/inbox/InboxCallsList";
import { activeFilterCount, stateBadge, type FolderCounts, type InboxFilters, type InboxFolder } from "@/components/inbox/folders";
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
  // "Show N chats" only says a number the client really knows: every chat loaded, or the server's folder count.
  const serverCount = !nOn && !labelFilter ? (folder === "needs_you" ? folderCounts?.needs_you : folder === "ai_handling" ? folderCounts?.ai_handling : folder === "other" ? folderCounts?.other : undefined) : undefined;
  const shownCount = listLoading ? undefined : !hasMoreConversations ? rows.length : serverCount;
  // Late = a guest waiting an hour or more (folders.stateBadge). Only counted once every chat in Needs you is loaded.
  const late = folder === "needs_you" && !listLoading && !listError && !hasMoreConversations
    ? rows.filter(c => stateBadge(c)?.tone === "danger").length : undefined;
  const summary = folder === "calls"
    ? (folderCounts?.to_call_back != null ? `${folderCounts.to_call_back} to call back` : undefined)
    : shownCount != null ? `${shownCount} ${shownCount === 1 ? "chat" : "chats"}${late ? ` · ${late} late` : ""}` : undefined;
  const tabs = <InboxFolderTabs value={folder} onChange={f => { setFiltersOpen(false); setFolder(f); }} counts={folderCounts} late={late} />;
  const allFilters = nOn + (labelFilter ? 1 : 0);

  // Phones: the folder is the sheet's first section, and chat labels live in the sheet too.
  const sheet = phone ? (
    <InboxFilterSheet open={filtersOpen} onOpenChange={setFiltersOpen} folder={folder} value={filters} onChange={setFilters}
      shownCount={shownCount} approvalCount={folderCounts?.needs_approval}
      folderPicker={<InboxFolderPicker value={folder} onChange={setFolder} counts={folderCounts} />}
      label={labelFilter} onLabel={setLabelFilter}
      savedViews={savedViews as { id: string; name: string }[]} activeView={activeView} onView={id => setActiveView(av => av === id ? null : id)} />
  ) : null;
  const paneCls = phone
    ? cn("flex-col bg-card", mobileView === "list" ? "flex w-full" : "hidden")
    : cn("flex-col bg-card border-r border-[var(--haip-border)]", mobileView === "list" ? "flex w-full" : "hidden",
      "md:flex md:w-[320px] md:shrink-0 md:@max-[1080px]/ibx:w-[296px]");

  if (folder === "calls") {
    return (
      <div className={paneCls}>
        <InboxCallsList view={callsView} onViewChange={setCallsView} counts={folderCounts} activeCallId={activeCallId}
          onSelect={c => { onSelectCall(c); setMobileView("thread"); }}
          header={phone ? (
            <PhoneListTop q="" onQ={() => {}} searchable={false} filterCount={0} onOpenFilters={() => setFiltersOpen(true)} folder="calls" count={folderCounts?.to_call_back} />
          ) : (
            <>
              <div className="flex items-center gap-2 px-4 pt-4">
                <h1 className="font-display text-[22px] font-semibold text-[var(--haip-fg)]">Inbox</h1>
                <span className="min-w-0 flex-1 truncate text-[13px] text-[var(--haip-fg-subtle)]">{summary}</span>
              </div>
              {tabs}
            </>
          )} />
        {sheet}
      </div>
    );
  }

  if (phone) {
    return (
      <div className={paneCls}>
        <PhoneInboxList
          conversations={rows} isLoading={listLoading} isError={listError} onRetry={onRetry} folder={folder} shownCount={shownCount} late={late}
          filterCount={allFilters} onOpenFilters={() => setFiltersOpen(true)}
          onSelect={id => { setActiveConversation(id); setMobileView("thread"); }}
          onLoadMore={hasMoreConversations ? () => fetchNextConversationPage() : undefined} isLoadingMore={isLoadingMoreConversations} />
        {sheet}
      </div>
    );
  }
  return (
    <div className={paneCls}>
      <ConversationList
        conversations={rows}
        isLoading={listLoading}
        isError={listError}
        onRetry={onRetry}
        activeId={activeConversationId}
        onSelect={id => { setActiveConversation(id); setMobileView("thread"); }}
        folder={folder}
        tabs={tabs}
        summary={summary}
        online={onlineUsers}
        filterCount={allFilters}
        filtersOpen={filtersOpen}
        onOpenFilters={() => setFiltersOpen(o => !o)}
        overlay={
          <InboxFilterPanel open={filtersOpen} onClose={() => setFiltersOpen(false)} folder={folder} value={filters} onChange={setFilters}
            shownCount={shownCount} approvalCount={folderCounts?.needs_approval} label={labelFilter} onLabel={setLabelFilter}
            savedViews={savedViews as { id: string; name: string }[]} activeView={activeView} onView={id => setActiveView(av => av === id ? null : id)} />
        }
        className="flex-1"
        onBulkResolve={ids => {
          Promise.all(ids.map(id => api.patch(`/conversations/${id}`, { is_open: false })))
            .then(() => queryClient.invalidateQueries({ queryKey: ["conversations"] }));
        }}
        onArchive={id => {
          api.patch(`/conversations/${id}`, { is_open: false })
            .then(() => queryClient.invalidateQueries({ queryKey: ["conversations"] }));
        }}
        onBulkMarkRead={ids => {
          Promise.all(ids.map(id => api.post(`/conversations/${id}/read`)))
            .then(() => queryClient.invalidateQueries({ queryKey: ["conversations"] }));
        }}
        onLoadMore={hasMoreConversations ? () => fetchNextConversationPage() : undefined}
        isLoadingMore={isLoadingMoreConversations}
        onCall={guestNumber => clickToCallMutation.mutate(guestNumber)}
        callingNumber={clickToCallMutation.isPending ? (clickToCallMutation.variables ?? null) : null}
      />
    </div>
  );
}
