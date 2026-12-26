"use client";

/**
 * Command palette (Ctrl K / ⌘K). Searches pages, actions, guests, conversations, bookings and calls, and can hand a typed
 * question to Ask HAIP. Built without cmdk: grouped results, ↑↓ Enter Esc, a combobox/listbox for screen readers.
 *
 * The shell (below) only listens for the shortcut and the command bar's button. The dialog, with its nav model and its
 * searches, is mounted only while open, so a closed palette costs no queries.
 */

import { useState, useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { useModule } from "@/components/providers/WorkspaceProvider";
import { useSession } from "next-auth/react";
import { useQuery } from "@tanstack/react-query";
import { Search, MessageSquare, Users, FileText, ArrowRight, Clock, User, AskBubble, Calendar, Phone } from "@/lib/icons";
import { useNav } from "@/components/layout/nav";
import { COMMAND_EVENT } from "@/components/shell/CommandBar";
import { cn } from "@/lib/utils";
import api from "@/lib/api";
import { useCan } from "@/lib/access";

// Pages come from the one nav model (components/layout/nav.ts), so every page the person can open is findable and
// nothing they can't open is offered. Actions follow the same rule: the page must be in their menu, and `cap` (when set)
// is the capability the action itself needs.
const ACTIONS = [
  { id: "new-inquiry",  label: "New lead",           href: "/dashboard/leads",                  icon: <FileText size={14} />,      cap: "leads.read" },
  { id: "invite-team",  label: "Invite teammate",    href: "/dashboard/settings/team",          icon: <Users size={14} />,         cap: "users.manage" },
  { id: "new-template", label: "New saved reply",    href: "/dashboard/settings/saved-replies", icon: <MessageSquare size={14} /> },
  { id: "connect-wa",   label: "Connect WhatsApp",   href: "/dashboard/settings/integrations",  icon: <MessageSquare size={14} />, cap: "settings.manage" },
];

interface ResultItem {
  id: string;
  label: string;
  subtitle?: string;
  href: string;
  icon: React.ReactNode;
  group: string;
}

function fuzzyMatch(query: string, text: string): boolean {
  if (!query) return true;
  const q = query.toLowerCase();
  const t = text.toLowerCase();
  if (t.includes(q)) return true;
  let qi = 0;   // characters in order, not necessarily next to each other
  for (let i = 0; i < t.length && qi < q.length; i++) if (t[i] === q[qi]) qi++;
  return qi === q.length;
}

/** The listener: opens the dialog on the shortcut or the command bar's button, and unmounts it on close. */
export function CommandPalette() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key?.toLowerCase() === "k") { e.preventDefault(); setOpen(v => !v); }
    };
    const show = () => setOpen(true);
    window.addEventListener("keydown", onKey);
    window.addEventListener(COMMAND_EVENT, show);
    return () => { window.removeEventListener("keydown", onKey); window.removeEventListener(COMMAND_EVENT, show); };
  }, []);
  return open ? <PaletteDialog onClose={() => setOpen(false)} /> : null;
}

function useDebounced<T>(value: T, ms = 250): T {
  const [v, setV] = useState(value);
  useEffect(() => { const t = setTimeout(() => setV(value), ms); return () => clearTimeout(t); }, [value, ms]);
  return v;
}

function PaletteDialog({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const role = (useSession().data?.user as { role?: string } | undefined)?.role ?? "";
  const can = useCan();
  const nav = useNav(role);
  // Same rule as the Ask HAIP button: the capability, the plan's module, and the page in this person's menu.
  const canAsk = can("settings.manage") && useModule("ask_haip") && nav.byHref.has("/dashboard/analyst");
  const [query, setQuery] = useState("");
  const [cursor, setCursor] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const term = useDebounced(query.trim());

  const PAGES: ResultItem[] = nav.sections.flatMap(section => section.links.map(link => ({
    id: `page-${link.href}`, label: link.label, subtitle: section.title, href: link.href,
    icon: <link.icon size={14} />, group: "Pages",
  })));
  const actions: ResultItem[] = ACTIONS
    .filter(a => nav.byHref.has(a.href) && (!a.cap || can(a.cap)))
    .map(a => ({ id: a.id, label: a.label, href: a.href, icon: a.icon, group: "Actions" }));

  const canConv = can("conversations.read"), canCalls = can("calls.read");
  // Guests and bookings both open the Bookings page: offer them only to someone who has it in their menu.
  const canBook = can("bookings.read") && nav.byHref.has("/dashboard/bookings");
  const { data: found = [], isFetching } = useQuery<ResultItem[]>({
    queryKey: ["cmd-search", term, canConv, canBook, canCalls],
    queryFn: async () => {
      const q = encodeURIComponent(term);
      const [guests, convs, books, calls] = await Promise.allSettled([
        canBook ? api.get(`/guests?q=${q}&limit=4`).then(r => r.data) : Promise.resolve([]),
        canConv ? api.get(`/conversations/search?q=${q}&limit=4`).then(r => r.data) : Promise.resolve([]),
        canBook ? api.get(`/bookings?search=${q}&per_page=4`).then(r => r.data?.data ?? []) : Promise.resolve([]),
        canCalls ? api.get(`/calls?search=${q}&limit=4`).then(r => r.data?.items ?? []) : Promise.resolve([]),
      ]);
      const out: ResultItem[] = [];
      const rows = (r: PromiseSettledResult<unknown>) => (r.status === "fulfilled" && Array.isArray(r.value) ? r.value as Record<string, any>[] : []);   // eslint-disable-line @typescript-eslint/no-explicit-any
      for (const g of rows(guests)) {
        out.push({ id: `guest-${g.id}`, label: g.name || g.phone, subtitle: g.phone, href: `/dashboard/bookings?guest=${g.id}`, icon: <User size={14} />, group: "Guests" });
      }
      for (const c of rows(convs)) {
        out.push({ id: `conv-${c.conversation_id}`, label: c.guest_name || c.guest_phone, subtitle: c.snippet?.slice(0, 60),
          href: `/dashboard/inbox?conversation=${c.conversation_id}`, icon: <MessageSquare size={14} />, group: "Conversations" });
      }
      for (const b of rows(books)) {
        const who = [b.main_guest?.first_name, b.main_guest?.last_name].filter(Boolean).join(" ") || "Booking";
        out.push({ id: `booking-${b.id}`, label: who, subtitle: [b.property?.name, b.checkin].filter(Boolean).join(" · "),
          href: `/dashboard/bookings?b=${b.id}`, icon: <Calendar size={14} />, group: "Bookings" });
      }
      for (const c of rows(calls)) {
        out.push({ id: `call-${c.id}`, label: c.guest_name || c.guest_phone || "Call", subtitle: [c.direction, c.created_at?.slice(0, 10)].filter(Boolean).join(" · "),
          href: `/dashboard/calls/${c.id}`, icon: <Phone size={14} />, group: "Calls" });
      }
      return out;
    },
    enabled: term.length >= 2,
    staleTime: 5_000,
  });

  // Ask HAIP (owner, POST /analyst/ask-haip): any typed question can go straight to it.
  const askItem: ResultItem[] = canAsk && query.trim().length >= 3 ? [{
    id: "ask-haip", label: `Ask HAIP: ${query.trim()}`, subtitle: "Answers from your live leads, calls, bookings and revenue",
    href: `/dashboard/analyst?tab=ask&q=${encodeURIComponent(query.trim())}`, icon: <AskBubble size={14} />, group: "Ask HAIP",
  }] : [];
  const staticResults: ResultItem[] = query
    ? [...PAGES.filter(p => fuzzyMatch(query, p.label)), ...actions.filter(a => fuzzyMatch(query, a.label))]
    : [...PAGES.slice(0, 6), ...actions];

  const grouped: Record<string, ResultItem[]> = {};
  for (const item of [...askItem, ...(term.length >= 2 ? found : []), ...staticResults]) {
    (grouped[item.group] ??= []);
    if (!grouped[item.group].some(r => r.id === item.id)) grouped[item.group].push(item);
  }
  const flat = Object.values(grouped).flat();
  const go = (href: string) => { router.push(href); onClose(); };

  // Focus the box on open and give focus back to what opened the palette on close.
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    inputRef.current?.focus();
    return () => opener?.focus?.();
  }, []);
  useEffect(() => { setCursor(0); }, [query]);
  // Keep the highlighted row on screen as ↑↓ move past the edge of the list.
  useEffect(() => { listRef.current?.querySelector(`[data-idx="${cursor}"]`)?.scrollIntoView?.({ block: "nearest" }); }, [cursor]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") { onClose(); return; }
    if (e.key === "ArrowDown") { e.preventDefault(); setCursor(c => Math.min(c + 1, flat.length - 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setCursor(c => Math.max(c - 1, 0)); }
    else if (e.key === "Enter" && flat[cursor]) { e.preventDefault(); go(flat[cursor].href); }
    else if (e.key === "Tab") e.preventDefault();   // the input is the one control; the rows are chosen with the arrows
  };

  let flatIdx = 0;
  return (
    <>
      <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm" onClick={onClose} />
      <div role="dialog" aria-modal="true" aria-label="Search and commands" onKeyDown={onKeyDown}
        className="fixed left-1/2 top-[20dvh] z-50 w-full max-w-xl -translate-x-1/2 px-4">
        <div className="overflow-hidden rounded-2xl border border-[var(--haip-border)] bg-[var(--haip-card)] shadow-[var(--haip-shadow-lg)]">
          <div className="flex items-center gap-3 border-b border-[var(--haip-border)] px-4 py-3.5">
            <Search size={16} className="flex-shrink-0 text-[var(--haip-fg-subtle)]" />
            <input
              ref={inputRef}
              value={query}
              onChange={e => setQuery(e.target.value)}
              placeholder={canAsk ? "Ask HAIP, or search pages, guests, bookings, calls…" : "Search pages, guests, bookings, calls…"}
              role="combobox" aria-expanded={flat.length > 0} aria-controls="cmd-list" aria-autocomplete="list"
              aria-activedescendant={flat[cursor] ? `cmd-opt-${cursor}` : undefined}
              aria-label="Ask HAIP or search"
              className="flex-1 bg-transparent text-sm text-[var(--haip-fg)] outline-none placeholder:text-[var(--haip-fg-subtle)]"
            />
            <kbd className="hidden items-center gap-0.5 rounded bg-[var(--haip-status-neutral-bg)] px-1.5 py-0.5 font-mono text-[11.5px] text-[var(--haip-fg-subtle)] sm:flex">Esc</kbd>
          </div>

          <div ref={listRef} id="cmd-list" role="listbox" aria-label="Results" className="max-h-80 overflow-y-auto py-2">
            {flat.length === 0 ? (
              <p className="py-8 text-center text-sm text-[var(--haip-fg-subtle)]">{isFetching ? "Searching…" : <>No results for &quot;{query}&quot;</>}</p>
            ) : (
              Object.entries(grouped).map(([group, items]) => (
                <div key={group} role="group" aria-label={group}>
                  <p className="px-4 py-1.5 text-[11.5px] font-bold uppercase tracking-wider text-[var(--haip-fg-subtle)]">{group}</p>
                  {items.map(item => {
                    const idx = flatIdx++;
                    const isActive = cursor === idx;
                    return (
                      <div key={item.id} id={`cmd-opt-${idx}`} data-idx={idx} role="option" aria-selected={isActive}
                        onClick={() => go(item.href)} onMouseEnter={() => setCursor(idx)}
                        className={cn("flex w-full cursor-pointer items-center gap-3 px-4 py-2.5 text-left transition-colors", isActive ? "bg-[var(--haip-primary-tint)]" : "hover:bg-[var(--haip-surface)]")}>
                        <span className={cn("flex-shrink-0", isActive ? "text-primary" : "text-[var(--haip-fg-subtle)]")}>{item.icon}</span>
                        <div className="min-w-0 flex-1">
                          <p className={cn("truncate text-sm font-medium", isActive ? "text-primary" : "text-[var(--haip-fg)]")}>{item.label}</p>
                          {item.subtitle && <p className="truncate text-xs text-[var(--haip-fg-subtle)]">{item.subtitle}</p>}
                        </div>
                        {isActive && <ArrowRight size={13} className="flex-shrink-0 text-primary" />}
                      </div>
                    );
                  })}
                </div>
              ))
            )}
          </div>

          <div className="flex items-center gap-4 border-t border-[var(--haip-border)] px-4 py-2.5 text-[11.5px] text-[var(--haip-fg-subtle)]">
            <span className="flex items-center gap-1"><kbd className="rounded bg-[var(--haip-status-neutral-bg)] px-1 py-0.5 font-mono">↑↓</kbd> navigate</span>
            <span className="flex items-center gap-1"><kbd className="rounded bg-[var(--haip-status-neutral-bg)] px-1 py-0.5 font-mono">↵</kbd> open</span>
            <span className="flex items-center gap-1"><kbd className="rounded bg-[var(--haip-status-neutral-bg)] px-1 py-0.5 font-mono">Esc</kbd> close</span>
            <span className="ml-auto flex items-center gap-1" aria-live="polite">
              <Clock size={10} />
              {isFetching ? "Searching…" : `${flat.length} result${flat.length !== 1 ? "s" : ""}`}
            </span>
          </div>
        </div>
      </div>
    </>
  );
}
