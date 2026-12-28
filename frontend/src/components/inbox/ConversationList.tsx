"use client";
// Inbox chat list, desktop (mockup claude.ai/artifact/QWAms1yEpabvrc65PMGSZZ, owner OK 13 Dec 2026):
//   "Inbox" + what is shown + one Filters button, search, the folder strip, a tool row (who is online, order, row size,
//   select), then rows: avatar with the chat's channel, name / VIP / Personal / Ad / time, the last message, ONE status pill
//   (who acts next), owner initial or unread count. Hover: Call, Reply, Resolve. Bulk select, load more unchanged.
import { previewText } from "@/lib/messagePreview";
import { isBusinessWhatsApp, isPersonalChat } from "@/components/inbox/PersonalTag";
import { useState, useEffect, useMemo, useRef, type ReactNode } from "react";
import { Rows2, Rows3 } from "lucide-react";
import { cn } from "@/lib/utils";
import { avatarInitials, avatarTintClass } from "@/lib/avatarTint";
import { Check, CheckSquare, ChevronDown, Loader2, Phone, RefreshCw, Reply, Search, SlidersHorizontal, Star } from "@/lib/icons";
import type { ConversationSummary } from "@/store/inbox";
import { EMPTY_TEXT, stateBadge, type InboxFolder } from "./folders";
import { ChannelGlyph, gbtn, menuBox, mitem, pillCls, sbtn, type PillTone } from "./inboxUi";

type SortMode = "smart" | "recent" | "unread";

const SORT_LABELS: Record<SortMode, string> = {
  smart: "Smart order",
  recent: "Newest first",
  unread: "Unread first",
};

export interface ConversationSummaryExt extends ConversationSummary {
  is_vip?: boolean;
  has_active_booking?: boolean;
  needs_attention?: boolean;
  property_name?: string;
}

interface ConversationListProps {
  conversations: ConversationSummaryExt[];
  activeId: string | null;
  onSelect: (id: string) => void;
  onSortChange?: (mode: SortMode) => void;
  className?: string;
  onBulkResolve?: (ids: string[]) => void;
  onBulkMarkRead?: (ids: string[]) => void;
  /** Present whenever another page of older conversations exists. */
  onLoadMore?: () => void;
  isLoadingMore?: boolean;
  /** Resolve one conversation from the hover actions (PATCH is_open=false). */
  onArchive?: (id: string) => void;
  /** Real IVR-mediated outbound call (POST /calls/click-to-call). */
  onCall?: (guestNumber: string) => void;
  callingNumber?: string | null;
  folder: Exclude<InboxFolder, "calls">;
  /** The folder strip, shown under the search. */
  tabs?: ReactNode;
  /** "7 chats · 4 late": only numbers the page really knows. */
  summary?: string;
  /** Teammates online now (presence). */
  online?: { id: string; name: string; role?: string }[];
  filterCount: number;
  filtersOpen?: boolean;
  onOpenFilters: () => void;
  /** The filters panel, drawn over the list. */
  overlay?: ReactNode;
  isLoading?: boolean;
  isError?: boolean;
  onRetry?: () => void;
}

function timeAgo(iso: string) {
  const diff = Date.now() - new Date(iso).getTime();
  const m = Math.floor(diff / 60000);
  if (m < 1) return "now";
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h`;
  const d = Math.floor(h / 24);
  if (d < 7) return `${d}d`;
  return new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" });
}

/** The single most important status for a row -- never a pile of badges. Who acts next wins (server inbox_state). */
export function statusFor(c: ConversationSummaryExt): { label: string; tone: PillTone } | null {
  const s = stateBadge(c);
  if (s?.label === "Needs you") {
    // A reply the AI held back (price / fact / escalation guard) still needs a person; say how long a guest has waited.
    if (c.has_ai_draft) return { label: "Draft to check", tone: "draft" };
    const late = s.tone === "danger";
    if (c.is_waiting_reply && c.waiting_since) return { label: `Needs you · ${timeAgo(c.waiting_since)}`, tone: late ? "late" : "soon" };
    return { label: "Needs you", tone: late ? "late" : "soon" };
  }
  if (s?.label === "AI") return { label: "HAIP is replying", tone: "ai" };
  if (s?.label === "Waiting on guest") return { label: s.label, tone: "wait" };
  if (s?.label === "Resolved") return { label: s.label, tone: "ok" };
  if (c.has_phone_decline_alert) return { label: "No phone shared", tone: "soon" };
  if (c.has_active_booking) return { label: "Booked", tone: "ok" };
  return null;
}

const SKELETON = ["w-[64%]", "w-[48%]", "w-[72%]", "w-[56%]", "w-[40%]", "w-[60%]"];
const hovBtn = "flex size-[30px] cursor-pointer items-center justify-center rounded-lg border border-[var(--haip-border)] bg-card text-[var(--haip-fg-2)] hover:bg-muted disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary";
const densityBtn = "flex h-[30px] w-8 cursor-pointer items-center justify-center text-[var(--haip-fg-2)] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary";

export function ConversationList({
  conversations, activeId, onSelect, onSortChange, className,
  onBulkResolve, onBulkMarkRead, onLoadMore, isLoadingMore, onArchive, onCall, callingNumber,
  folder, tabs, summary, online = [], filterCount, filtersOpen, onOpenFilters, overlay, isLoading, isError, onRetry,
}: ConversationListProps) {
  // Read after mount: the first client render must match the server's (React #418).
  const [sort, setSort] = useState<SortMode>("recent");
  useEffect(() => {
    try { const saved = localStorage.getItem("inbox_sort") as SortMode | null; if (saved && saved in SORT_LABELS) setSort(saved); } catch { /* storage unavailable */ }
  }, []);
  const [showSortMenu, setShowSortMenu] = useState(false);
  const sortRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!showSortMenu) return;
    const close = (e: MouseEvent) => { if (!sortRef.current?.contains(e.target as Node)) setShowSortMenu(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setShowSortMenu(false); };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", close); document.removeEventListener("keydown", esc); };
  }, [showSortMenu]);
  // Compact rows fit more conversations on screen (no message line). Remembered on this device.
  const [compact, setCompact] = useState(false);
  useEffect(() => {
    try { setCompact(localStorage.getItem("inbox_density") === "compact"); } catch { /* storage unavailable */ }
  }, []);
  const setDensity = (next: boolean) => {
    setCompact(next);
    try { localStorage.setItem("inbox_density", next ? "compact" : "comfortable"); } catch { /* ignore */ }
  };
  const [selectMode, setSelectMode] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [searchQuery, setSearchQuery] = useState("");

  const toggleSelect = (id: string) => {
    setSelected(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  useEffect(() => {
    try { localStorage.setItem("inbox_sort", sort); } catch { /* private mode */ }
    onSortChange?.(sort);
  }, [sort, onSortChange]);

  // Search runs over the conversations already loaded (name/phone, last message, property). Filters are server-side.
  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return conversations;
    return conversations.filter(c =>
      (c.guest_name ?? "").toLowerCase().includes(q) ||
      (c.guest_phone ?? "").toLowerCase().includes(q) ||
      (c.last_message ?? "").toLowerCase().includes(q) ||
      (c.property_name ?? "").toLowerCase().includes(q)
    );
  }, [conversations, searchQuery]);

  const sorted = useMemo(() => [...filtered].sort((a, b) => {
    if (sort === "unread") {
      const diff = (b.unread_count ?? 0) - (a.unread_count ?? 0);
      if (diff !== 0) return diff;
    } else if (sort === "smart") {
      if (!!a.is_vip !== !!b.is_vip) return a.is_vip ? -1 : 1;
      if (!!a.is_waiting_reply !== !!b.is_waiting_reply) return a.is_waiting_reply ? -1 : 1;
      const aUnread = (a.unread_count ?? 0) > 0 ? 0 : 1;
      const bUnread = (b.unread_count ?? 0) > 0 ? 0 : 1;
      if (aUnread !== bUnread) return aUnread - bUnread;
    }
    return new Date(b.last_message_at).getTime() - new Date(a.last_message_at).getTime();
  }), [filtered, sort]);

  const stopSelecting = () => { setSelected(new Set()); setSelectMode(false); };
  const picked = Array.from(selected);
  const onlineNames = online.map(u => u.name.split(" ")[0]).join(", ");

  return (
    <section aria-label="Chats" className={cn("relative flex min-h-0 flex-col bg-card", className)}>
      <div className="shrink-0 px-4 pt-4">
        <div className="flex items-center gap-2">
          <h1 className="font-display text-[22px] font-semibold text-[var(--haip-fg)]">Inbox</h1>
          <span className="min-w-0 flex-1 truncate text-[13px] text-[var(--haip-fg-subtle)]">{summary}</span>
          <button type="button" onClick={onOpenFilters} aria-expanded={!!filtersOpen} aria-label={filterCount ? `Filters, ${filterCount} on` : "Filters"}
            className={cn(sbtn, "h-9 gap-1.5 rounded-[10px] px-2.5 text-[13.5px]")}>
            <SlidersHorizontal size={16} aria-hidden /><span aria-hidden>Filters</span>
            {filterCount > 0 && <span aria-hidden className="flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-primary px-[5px] text-[11.5px] font-bold text-primary-foreground">{filterCount}</span>}
          </button>
        </div>
        <label className="mt-3 flex h-10 items-center gap-2 rounded-[10px] border border-[var(--haip-border)] bg-[var(--haip-app-bg)] px-3 text-[var(--haip-fg-subtle)] focus-within:outline-2 focus-within:outline-offset-1 focus-within:outline-primary">
          <Search size={16} aria-hidden />
          <input type="text" value={searchQuery} onChange={e => setSearchQuery(e.target.value)}
            placeholder="Search name, number or message" aria-label="Search conversations"
            className="min-w-0 flex-1 bg-transparent text-[14px] text-[var(--haip-fg)] outline-none placeholder:text-[var(--haip-fg-subtle)]" />
        </label>
      </div>

      {tabs}

      {!selectMode ? (
        <div className="flex shrink-0 items-center gap-1 border-b border-[var(--haip-border)] pb-2 pl-4 pr-2.5">
          <span role="group" aria-label={online.length ? `Online now: ${onlineNames}` : "Nobody else online"} title={online.length ? `Online now: ${onlineNames}` : undefined}
            className="flex min-w-0 flex-1 items-center gap-1">
            {online.slice(0, 5).map(u => (
              <span key={u.id} role="img" aria-label={`${u.name} is online`} title={`${u.name} is online`}
                className={cn("relative inline-flex size-[22px] items-center justify-center rounded-full text-[10.5px] font-bold", avatarTintClass(u.name || "?"))}>
                {u.name[0]?.toUpperCase()}
                <span aria-hidden className="absolute -bottom-px -right-px size-2 rounded-full border-[1.5px] border-card bg-[var(--haip-status-success-fg)]" />
              </span>
            ))}
            {online.length > 5 && <span className="text-[12px] font-semibold text-[var(--haip-fg-subtle)]">+{online.length - 5}</span>}
          </span>
          <div ref={sortRef} className="relative">
            <button type="button" onClick={() => setShowSortMenu(v => !v)} aria-haspopup="menu" aria-expanded={showSortMenu}
              aria-label={`Order: ${SORT_LABELS[sort]}`} className={cn(gbtn, "gap-[3px] px-1.5")}>
              {SORT_LABELS[sort]}<ChevronDown size={14} aria-hidden />
            </button>
            {showSortMenu && (
              <div role="menu" aria-label="Order" className={cn(menuBox, "absolute right-0 top-full z-40 mt-1 w-[200px]")}>
                {(Object.keys(SORT_LABELS) as SortMode[]).map(m => (
                  <button key={m} type="button" role="menuitemradio" aria-checked={sort === m}
                    onClick={() => { setSort(m); setShowSortMenu(false); }} className={mitem}>
                    <span className="flex-1">{SORT_LABELS[m]}</span>
                    {sort === m && <Check size={15} aria-hidden className="text-[var(--haip-status-info-fg)]" />}
                  </button>
                ))}
              </div>
            )}
          </div>
          <div role="group" aria-label="Row size" className="flex overflow-hidden rounded-lg border border-[var(--haip-border)]">
            <button type="button" aria-label="Comfortable rows" aria-pressed={!compact} onClick={() => setDensity(false)}
              className={cn(densityBtn, !compact ? "bg-muted" : "bg-card hover:bg-muted")}>
              <Rows2 size={15} aria-hidden />
            </button>
            <button type="button" aria-label="Compact rows" aria-pressed={compact} onClick={() => setDensity(true)}
              className={cn(densityBtn, "border-l border-[var(--haip-border)]", compact ? "bg-muted" : "bg-card hover:bg-muted")}>
              <Rows3 size={15} aria-hidden />
            </button>
          </div>
          {(onBulkResolve || onBulkMarkRead) && (
            <button type="button" aria-label="Select chats" title="Select chats" onClick={() => setSelectMode(true)} className={cn(gbtn, "w-[34px] px-0")}>
              <CheckSquare size={17} aria-hidden />
            </button>
          )}
        </div>
      ) : (
        <div className="flex min-h-[42px] shrink-0 items-center gap-1.5 border-b border-[var(--haip-border)] pb-2 pl-4 pr-2.5">
          <span className="min-w-0 flex-1 truncate text-[13.5px] font-semibold text-[var(--haip-fg)]">
            {picked.length ? `${picked.length} selected` : "Pick chats"}
          </span>
          {picked.length < sorted.length && <button type="button" onClick={() => setSelected(new Set(sorted.map(c => c.id)))} className={cn(gbtn, "px-1.5")}>All</button>}
          {onBulkMarkRead && <button type="button" disabled={!picked.length} onClick={() => { onBulkMarkRead(picked); stopSelecting(); }} className={sbtn}>Mark read</button>}
          {onBulkResolve && <button type="button" disabled={!picked.length} onClick={() => { onBulkResolve(picked); stopSelecting(); }} className={sbtn}>Resolve</button>}
          <button type="button" onClick={stopSelecting} className={gbtn}>Cancel</button>
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto [scrollbar-width:thin]">
        {isLoading ? (
          <div role="status" aria-busy="true" aria-label="Loading chats" className="flex flex-col">
            {SKELETON.map((w, i) => (
              <div key={i} className="flex gap-3 border-b border-[var(--haip-border)] px-4 py-3.5">
                <span className="size-10 shrink-0 rounded-full bg-muted" />
                <span className="flex flex-1 flex-col gap-2 pt-[3px]">
                  <span className={cn("h-[11px] rounded-md bg-muted", w)} />
                  <span className="h-2.5 w-3/4 rounded-md bg-muted" />
                  <span className="h-[18px] w-[84px] rounded-full bg-muted" />
                </span>
              </div>
            ))}
          </div>
        ) : isError ? (
          <div role="alert" className="m-4 flex flex-col items-start gap-2.5 rounded-xl bg-[var(--haip-accent-light)] p-4">
            <p className="text-[14px] font-bold text-[var(--haip-fg)]">Couldn’t load your chats</p>
            <p className="text-[13px] leading-[1.45] text-[var(--haip-fg-2)]">Check your connection. Nothing was lost.</p>
            {onRetry && <button type="button" onClick={onRetry} className={sbtn}><RefreshCw size={15} aria-hidden /> Try again</button>}
          </div>
        ) : sorted.length === 0 ? (
          <div className="flex flex-col items-center gap-2.5 px-6 py-10 text-center">
            <span aria-hidden className="flex size-12 items-center justify-center rounded-full bg-[var(--haip-status-info-bg)] text-[var(--haip-status-info-fg)]"><Check size={22} /></span>
            <p className="text-[15px] font-bold text-[var(--haip-fg)]">
              {searchQuery ? "No matches" : filterCount ? "No chats match these filters" : EMPTY_TEXT[folder].title}
            </p>
            <p className="max-w-[240px] text-[13.5px] leading-normal text-[var(--haip-fg-subtle)]">
              {searchQuery ? "Search covers the chats loaded so far." : filterCount ? "Clear a filter to see more." : EMPTY_TEXT[folder].hint}
            </p>
          </div>
        ) : (
          <>
            {sorted.map(conv => {
              const isActive = conv.id === activeId;
              const isChecked = selected.has(conv.id);
              const displayName = conv.guest_name || conv.guest_phone || "Guest";
              const status = statusFor(conv);
              const unread = conv.unread_count ?? 0;
              const draftLeft = conv.has_ai_draft && conv.inbox_state === "needs_you";
              const owner = conv.assigned_owner_name;
              return (
                <div key={conv.id} className={cn("group relative border-b border-[var(--haip-border)]",
                  isActive ? "bg-[var(--haip-status-info-bg)]" : "hover:bg-muted")}>
                  <button type="button" onClick={() => selectMode ? toggleSelect(conv.id) : onSelect(conv.id)} aria-current={isActive ? "true" : undefined}
                    className={cn("flex w-full cursor-pointer items-start gap-3 text-left text-[var(--haip-fg)] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary",
                      selectMode ? "py-3 pl-[46px] pr-4" : compact ? "px-4 py-[9px]" : "px-4 py-3")}>
                    <span className={cn("relative flex size-10 shrink-0 items-center justify-center rounded-full text-[13.5px] font-bold", avatarTintClass(displayName))}>
                      {avatarInitials(displayName)}
                      <span aria-hidden className="absolute -bottom-1 -right-1 flex size-5 items-center justify-center rounded-full border-[1.5px] border-[var(--haip-border)] bg-card text-[var(--haip-fg-2)]">
                        <ChannelGlyph channel={conv.channel} source={conv.source} size={11} />
                      </span>
                    </span>
                    <span className="flex min-w-0 flex-1 flex-col gap-[3px]">
                      <span className="flex min-w-0 items-center gap-1.5">
                        <span className={cn("min-w-0 truncate text-[14.5px]", unread > 0 ? "font-bold" : "font-semibold")}>{displayName}</span>
                        {conv.is_vip && <span role="img" aria-label="VIP" className="flex text-[var(--haip-status-warning-fg)]"><Star size={13} /></span>}
                        {isPersonalChat(conv.source) && <span className="inline-flex h-[18px] shrink-0 items-center rounded-full bg-[var(--haip-status-warning-bg)] px-1.5 text-[11px] font-bold text-[var(--haip-status-warning-fg)]">Personal</span>}
                        {isBusinessWhatsApp(conv.channel, conv.source) && <span title="On the business number" className="inline-flex h-[18px] shrink-0 items-center rounded-full bg-[var(--haip-status-success-bg)] px-1.5 text-[11px] font-bold text-[var(--haip-status-success-fg)]">Business</span>}
                        {conv.ad_title && <span title={`From ad: ${conv.ad_title}`} className="inline-flex h-[18px] shrink-0 items-center rounded-full bg-muted px-1.5 text-[11px] font-bold text-[var(--haip-fg-2)]">Ad</span>}
                        <span className="flex-1" />
                        <span className={cn("shrink-0 text-[12px] tabular-nums", unread > 0 ? "font-bold text-[var(--haip-status-info-fg)]" : "text-[var(--haip-fg-subtle)]")}>
                          {conv.last_message_at ? timeAgo(conv.last_message_at) : ""}
                        </span>
                      </span>
                      {!compact && (
                        <span className={cn("truncate text-[13.5px]", draftLeft ? "font-semibold text-[var(--haip-status-info-fg)]" : unread > 0 ? "font-semibold text-[var(--haip-fg)]" : "text-[var(--haip-fg-2)]")}>
                          {draftLeft ? "HAIP draft ready to check" : previewText(conv.last_message)}
                        </span>
                      )}
                      <span className="mt-0.5 flex items-center gap-1.5">
                        {status && <span className={cn(pillCls(status.tone), "h-[22px] px-2")}>{status.label}</span>}
                        <span className="flex-1" />
                        {unread > 0 ? (
                          <span role="img" aria-label={`${unread} new`} className="flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-[5px] text-[11.5px] font-bold tabular-nums text-primary-foreground">
                            {unread > 99 ? "99+" : unread}
                          </span>
                        ) : owner ? (
                          <span role="img" aria-label={`Owner: ${owner}`} title={`Owner: ${owner}`}
                            className={cn("inline-flex size-[22px] items-center justify-center rounded-full text-[10.5px] font-bold", avatarTintClass(owner))}>
                            {owner[0]?.toUpperCase()}
                          </span>
                        ) : null}
                      </span>
                    </span>
                  </button>
                  {selectMode && (
                    <button type="button" role="checkbox" aria-checked={isChecked} aria-label={`Select ${displayName}`} onClick={() => toggleSelect(conv.id)}
                      className="absolute left-1.5 top-3.5 flex size-[34px] cursor-pointer items-center justify-center focus-visible:outline-2 focus-visible:outline-primary">
                      <span className={cn("flex size-[18px] items-center justify-center rounded-[5px] border-[1.5px] text-primary-foreground",
                        isChecked ? "border-primary bg-primary" : "border-[var(--haip-fg-subtle)] bg-card")}>
                        {isChecked && <Check size={12} aria-hidden />}
                      </span>
                    </button>
                  )}
                  {!selectMode && (
                    <div className="absolute right-3 top-[9px] hidden gap-1 group-focus-within:flex group-hover:flex">
                      {conv.guest_phone && onCall && (
                        <button type="button" onClick={() => onCall(conv.guest_phone)} disabled={callingNumber === conv.guest_phone}
                          aria-label={`Call ${displayName}`} title="Call" className={hovBtn}>
                          {callingNumber === conv.guest_phone ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <Phone size={14} aria-hidden />}
                        </button>
                      )}
                      <button type="button" onClick={() => onSelect(conv.id)} aria-label={`Reply to ${displayName}`} title="Reply" className={hovBtn}>
                        <Reply size={14} aria-hidden />
                      </button>
                      {onArchive && (
                        <button type="button" onClick={() => onArchive(conv.id)} aria-label={`Resolve the chat with ${displayName}`} title="Resolve" className={hovBtn}>
                          <Check size={14} aria-hidden />
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
            {onLoadMore && (
              <button type="button" onClick={onLoadMore} disabled={isLoadingMore}
                className="flex h-12 w-full cursor-pointer items-center justify-center gap-1.5 text-[13.5px] font-semibold text-[var(--haip-status-info-fg)] hover:bg-muted disabled:opacity-60">
                {isLoadingMore ? <><Loader2 size={14} className="animate-spin" aria-hidden /> Loading…</> : "Show older chats"}
              </button>
            )}
          </>
        )}
      </div>
      {overlay}
    </section>
  );
}
