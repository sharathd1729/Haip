"use client";
// Phone navigation (greens + terracotta). A white bottom bar: Today, Inbox, Leads, Calendar (forest icons, the active one in a
// mint pill; Today carries how many people are waiting, Inbox the unread chats) and a Menu button that opens every page the
// person can reach. Both read the one nav model (components/layout/nav.ts),
// so nothing reachable on desktop is phone-only-by-URL or the other way round.
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import api from "@/lib/api";
import { ChevronDown, LogOut, Menu, X } from "@/lib/icons";
import { useSignOut } from "@/components/shell/ShellControls";
import { cn } from "@/lib/utils";
import { AppVersionRow } from "@/components/AppVersionRow";
import { UserAvatar } from "@/components/crm/UserAvatar";
import { useBrandTheme } from "@/components/providers/BrandThemeProvider";
import { useWorkspace } from "@/components/providers/WorkspaceProvider";
import { useNav } from "./nav";
import { YaadWordmark } from "@/components/personal/YaadMark";

interface MobileNavProps {
  user?: { name?: string | null; email?: string | null; role?: string };
}

// Tab names on the bar; the menu's page names ("All conversations", "Pipeline") are too long.
const SHORT: Record<string, string> = {
  "/dashboard": "Today", "/dashboard/inbox": "Inbox", "/dashboard/leads": "Leads", "/dashboard/portfolio/calendar": "Calendar",
  "/dashboard/me/ask": "Ask",
};
const LABEL = "text-[11px] font-semibold";

export function MobileNav({ user }: MobileNavProps) {
  const nav = useNav(user?.role ?? "");
  const [menuOpen, setMenuOpen] = useState(false);
  const tabs = nav.phoneTabs.map(h => nav.byHref.get(h)).filter(Boolean) as NonNullable<ReturnType<typeof nav.byHref.get>>[];
  useEffect(() => { setMenuOpen(false); }, [nav.pathname]);
  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setMenuOpen(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [menuOpen]);

  return (
    <>
      <nav aria-label="Primary"
        className={cn("haip-phone-nav fixed inset-x-0 bottom-0 z-50 flex items-stretch border-t border-[var(--haip-border)] bg-[var(--haip-card)] md:hidden", nav.personal && "yaad-shell")}
        style={{ paddingBottom: "env(safe-area-inset-bottom)", paddingLeft: "env(safe-area-inset-left)", paddingRight: "env(safe-area-inset-right)" }}>
        {tabs.map(slot => {
          const active = nav.isActive(slot.href);
          const n = nav.badge(slot.href);
          const name = SHORT[slot.href] ?? slot.label;
          const countWords = slot.href === "/dashboard" ? (n === 1 ? "person waiting" : "people waiting") : "unread";
          return (
            <Link key={slot.href} href={slot.href} aria-current={active ? "page" : undefined}
              aria-label={n > 0 ? `${name}, ${n} ${countWords}` : undefined}
              className="relative flex min-h-[60px] min-w-0 flex-1 flex-col items-center justify-center gap-0.5 transition-opacity active:opacity-70">
              <span className={cn("relative flex h-7 w-12 items-center justify-center rounded-full transition-colors",
                active ? "bg-[var(--haip-tabbar-active-bg)] text-[var(--haip-tabbar-active-fg)]" : "text-[var(--haip-tabbar-icon)]")}>
                <slot.icon size={21} />
                {n > 0 && <span aria-hidden className="num absolute -right-1.5 -top-1.5 min-w-4 rounded-full bg-[var(--haip-accent)] px-1 text-center text-[10px] font-bold leading-4 text-[var(--haip-on-accent)]">{n > 99 ? "99+" : n}</span>}
              </span>
              <span className={cn(LABEL, active ? "text-[var(--haip-tabbar-active-fg)]" : "text-[var(--haip-fg-muted)]")}>{name}</span>
            </Link>
          );
        })}
        <button type="button" onClick={() => setMenuOpen(true)} aria-expanded={menuOpen} aria-haspopup="dialog"
          className="relative flex min-h-[60px] min-w-0 flex-1 cursor-pointer flex-col items-center justify-center gap-0.5 transition-opacity active:opacity-70">
          <span className="flex h-7 w-12 items-center justify-center rounded-full text-[var(--haip-tabbar-icon)]"><Menu size={21} aria-hidden /></span>
          <span className={cn(LABEL, "text-[var(--haip-fg-muted)]")}>Menu</span>
        </button>
      </nav>
      <MobileMenuSheet open={menuOpen} onClose={() => setMenuOpen(false)} user={user} />
    </>
  );
}

/** The full menu on phones: every page the person can open, by area like the desktop rail (Settings in its groups), plus their
 *  account. Each area is a collapsible section and only the current one starts open. Focus stays inside while it is open and
 *  goes back to the button that opened it. Mounted only while open, so it starts fresh every time. */
export function MobileMenuSheet({ open, onClose, user }: { open: boolean; onClose: () => void; user?: MobileNavProps["user"] }) {
  return open ? <MenuSheet onClose={onClose} user={user} /> : null;
}

function MenuSheet({ onClose, user }: { onClose: () => void; user?: MobileNavProps["user"] }) {
  const nav = useNav(user?.role ?? "");
  const { theme } = useBrandTheme();
  const workspaceName = useWorkspace()?.tenant_name ?? theme.companyName ?? "HAIP";
  const signOutNow = useSignOut(nav.personal);
  const { data: me } = useQuery({ queryKey: ["users", "me"], queryFn: () => api.get("/users/me").then(r => r.data), staleTime: 60_000 });
  const dialogRef = useRef<HTMLDivElement>(null);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set(nav.activeArea?.key ? [nav.activeArea.key] : []));
  const toggle = (key: string) => setExpanded(prev => { const n = new Set(prev); if (n.has(key)) n.delete(key); else n.add(key); return n; });

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    dialogRef.current?.querySelector<HTMLElement>("button[aria-label='Close menu']")?.focus();
    return () => opener?.focus?.();
  }, []);
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") { onClose(); return; }
    if (e.key !== "Tab") return;
    // Collapsed sections are not mounted, so everything found here can take focus. The dismiss backdrop has tabIndex -1.
    const items = [...(dialogRef.current?.querySelectorAll<HTMLElement>("a[href], button:not([disabled])") ?? [])];
    if (!items.length) return;
    const first = items[0], last = items[items.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  };

  return (
    <div className="fixed inset-0 z-[60] flex md:hidden">
      <button type="button" aria-label="Dismiss menu" tabIndex={-1} onClick={onClose} className="absolute inset-0 bg-[rgb(28_25_23/0.45)] backdrop-blur-[2px]" />
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-label="Menu" onKeyDown={onKeyDown}
        className={cn("relative flex h-full w-[min(21rem,88vw)] flex-col overflow-y-auto overscroll-contain bg-[var(--haip-card)] shadow-[var(--haip-shadow-lg)] animate-in slide-in-from-left duration-200", nav.personal && "yaad yaad-shell")}
        style={{ paddingTop: "env(safe-area-inset-top)" }}>
        <div className="flex items-center justify-between bg-[var(--haip-nav-bg)] px-5 py-3 text-[var(--haip-nav-fg)]">
          {nav.personal ? <YaadWordmark /> : (
          <span className="flex items-center gap-2.5 font-[family-name:var(--font-display)] text-[18px] font-semibold">
            <span aria-hidden className="flex size-8 items-center justify-center rounded-lg bg-[var(--haip-logo-bg)] text-[15px] font-bold text-[var(--haip-logo-fg)]">{workspaceName.slice(0, 1).toUpperCase()}</span>
            {workspaceName}
          </span>
          )}
          <button type="button" onClick={onClose} aria-label="Close menu" className="flex size-11 items-center justify-center rounded-xl text-[var(--haip-nav-fg-dim)] hover:bg-[var(--haip-nav-hover)]"><X size={19} /></button>
        </div>
        <nav aria-label="All pages" className="flex-1 px-3 pb-3 pt-1">
          {nav.sections.map(section => {
            const key = section.key ?? section.title;
            const isOpen = expanded.has(key);
            const area = nav.areaBadge(section);
            return (
              <div key={key} className="border-b border-[var(--haip-border)] last:border-b-0">
                <button type="button" onClick={() => toggle(key)} aria-expanded={isOpen} aria-controls={`menu-${key}`}
                  className="flex min-h-12 w-full items-center gap-2.5 px-2 text-left text-[15px] font-semibold text-[var(--haip-fg)] active:bg-[var(--hover-bg)]">
                  {section.icon && <section.icon size={18} className="text-[var(--haip-icon-neutral)]" />}
                  <span className="flex-1">{section.title}</span>
                  {area > 0 && !isOpen && <span className="num rounded-full bg-[var(--haip-accent)] px-2 text-[11px] font-bold leading-5 text-[var(--haip-on-accent)]">{area > 99 ? "99+" : area}</span>}
                  <ChevronDown size={16} className={cn("text-[var(--haip-icon-neutral)] transition-transform", isOpen && "rotate-180")} />
                </button>
                {isOpen && (
                  <div id={`menu-${key}`} className="pb-2">
                    {(section.groups ?? [{ title: "", links: section.links }]).map(group => (
                      <div key={group.title || "pages"}>
                        {group.title && <p className="px-3 pb-0.5 pt-1.5 text-[11.5px] font-medium text-[var(--haip-fg-subtle)]">{group.title}</p>}
                        {group.links.map(link => {
                          const active = nav.isCurrent(link.href, section.links.map(l => l.href));
                          const n = nav.badge(link.href);
                          return (
                            <Link key={link.href} href={link.href} onClick={onClose} aria-current={active ? "page" : undefined}
                              className={cn("mb-0.5 flex min-h-11 items-center gap-3 rounded-xl px-3 text-[15px] transition-colors",
                                active ? "bg-[var(--haip-tabbar-active-bg)] font-semibold text-[var(--haip-tabbar-active-fg)]" : "text-[var(--haip-fg)] active:bg-[var(--hover-bg)]")}>
                              <link.icon size={18} className={active ? "text-primary" : "text-[var(--haip-icon-neutral)]"} />
                              <span className="flex-1">{link.label}</span>
                              {n > 0 && <span className="num rounded-full bg-[var(--haip-accent)] px-2 text-[11px] font-bold leading-5 text-[var(--haip-on-accent)]">{n > 99 ? "99+" : n}</span>}
                            </Link>
                          );
                        })}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </nav>
        <div className="border-t border-[var(--haip-border)] p-4" style={{ paddingBottom: "calc(1rem + env(safe-area-inset-bottom))" }}>
          <div className="mb-3 flex items-center gap-3">
            <UserAvatar name={user?.name} photoUrl={me?.avatar_url} size="md" className="size-10" />
            <div className="min-w-0 flex-1"><p className="truncate text-[15px] font-semibold">{user?.name ?? "User"}</p><p className="truncate text-[12.5px] text-[var(--haip-fg-subtle)]">{user?.email ?? ""}</p></div>
          </div>
          {!nav.personal && nav.account.map(link => (
            <Link key={link.href} href={link.href} onClick={onClose}
              className="flex min-h-11 w-full items-center gap-2.5 rounded-xl px-3 text-[15px] text-[var(--haip-fg)] active:bg-[var(--hover-bg)]">
              <link.icon size={17} className="text-[var(--haip-icon-neutral)]" />{link.label}
            </Link>
          ))}
          <button type="button" onClick={signOutNow}
            className="flex min-h-11 w-full items-center gap-2.5 rounded-xl px-3 text-[15px] font-semibold text-[var(--haip-status-danger-fg)] hover:bg-[var(--haip-status-danger-bg)]">
            <LogOut size={17} />Sign out
          </button>
          <div className="mt-1 border-t border-[var(--haip-border)] pt-2"><AppVersionRow /></div>
        </div>
      </div>
    </div>
  );
}
