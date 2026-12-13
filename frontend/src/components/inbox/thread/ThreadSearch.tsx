"use client";
// Search messages (More › Search in this chat): a 42px search row under the strips (mockup), the matches listed under it.
// Picking a match opens that chat.
import { Search, X } from "@/lib/icons";
import { sicon } from "@/components/inbox/inboxUi";

export function ThreadSearch({
  showSearch, searchQ, setSearchQ, setShowSearch, searchLoading, searchResults, setActiveConversation,
}: {
  showSearch: boolean; searchQ: string; setSearchQ: (v: string) => void; setShowSearch: (v: boolean) => void;
  searchLoading: boolean; searchResults: any[]; setActiveConversation: (id: string) => void;
}) {
  if (!showSearch) return null;
  const close = () => { setShowSearch(false); setSearchQ(""); };
  return (
    <div className="shrink-0 bg-[var(--haip-app-bg)] px-4 py-2.5">
      <div className="flex h-[42px] items-center gap-1 rounded-[10px] border border-[var(--haip-border)] bg-card pl-3 pr-1 text-[var(--haip-fg-subtle)] focus-within:outline-2 focus-within:outline-primary">
        <Search size={15} aria-hidden />
        <input autoFocus value={searchQ} onChange={e => setSearchQ(e.target.value)} aria-label="Search messages" placeholder="Search messages"
          onKeyDown={e => { if (e.key === "Escape") close(); }}
          className="ml-1.5 min-w-0 flex-1 border-0 bg-transparent text-[16px] text-[var(--haip-fg)] outline-none placeholder:text-[var(--haip-fg-subtle)] md:text-[14px]" />
        {searchQ.length >= 2 && !searchLoading && <span className="mr-1 whitespace-nowrap text-[12.5px]">{searchResults.length} found</span>}
        <button type="button" onClick={close} aria-label="Close search" className={sicon}><X size={15} aria-hidden /></button>
      </div>
      {searchQ.length >= 2 && (
        <div className="mt-1.5 max-h-48 overflow-y-auto rounded-[10px] border border-[var(--haip-border)] bg-card p-1">
          {searchLoading ? <p role="status" className="py-2 text-center text-[13px] text-[var(--haip-fg-subtle)]">Searching…</p>
            : searchResults.length === 0 ? <p className="py-2 text-center text-[13px] text-[var(--haip-fg-subtle)]">No messages match</p>
            : searchResults.map((r: any) => (
              <button key={r.message_id} type="button" onClick={() => { setActiveConversation(r.conversation_id); close(); }}
                className="w-full cursor-pointer rounded-lg px-2.5 py-2 text-left hover:bg-muted focus-visible:outline-2 focus-visible:outline-primary">
                <p className="truncate text-[13.5px] font-semibold text-[var(--haip-fg)]">{r.guest_name || r.guest_phone}</p>
                <p className="truncate text-[12.5px] text-[var(--haip-fg-subtle)]">{r.snippet}</p>
              </button>
            ))}
        </div>
      )}
    </div>
  );
}
