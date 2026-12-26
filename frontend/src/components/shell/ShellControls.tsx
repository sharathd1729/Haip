"use client";
// The controls both headers share (desktop CommandBar, phone MobileHeader): theme, notifications, sign-out and the account
// menu with the workspace's name. One component each, so a fix reaches both. Sized 44px on phones, 40px on a computer.
import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { useTheme } from "next-themes";
import { signOut } from "next-auth/react";
import api, { clearTokenCache } from "@/lib/api";
import { Bell, ChevronDown, HelpCircle, LogOut, Monitor, Moon, Sun, User } from "@/lib/icons";
import { cn } from "@/lib/utils";
import { UserAvatar } from "@/components/crm/UserAvatar";
import { useNotificationsStore } from "@/store/useNotificationsStore";
import { useWorkspace } from "@/components/providers/WorkspaceProvider";

export interface ShellUser { name?: string | null; email?: string | null; role?: string; tenantId?: string }

export const ICON_BTN = "relative flex size-11 shrink-0 items-center justify-center rounded-xl text-[var(--haip-nav-fg-dim)] transition-colors hover:bg-[var(--haip-nav-hover)] hover:text-[var(--haip-nav-fg)] active:bg-[var(--haip-nav-hover)] md:size-10";

/** One sign-out for the account menu and the phone menu: drops the cached token, then leaves for the right login page. */
export function useSignOut(personal = false) {
  return () => {
    clearTokenCache();
    void signOut({ redirect: false }).then(() => window.location.assign(personal ? "/yaad/login" : "/login"));
  };
}

export function ThemeToggle() {
  const { theme: stored, setTheme } = useTheme();
  // The server cannot know the saved theme: render "System" until mounted so the first client render matches it.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const theme = mounted ? stored : undefined;
  const next = theme === "light" ? "dark" : theme === "dark" ? "system" : "light";   // light → dark → system
  const Icon = theme === "light" ? Sun : theme === "dark" ? Moon : Monitor;
  const label = theme === "light" ? "Light" : theme === "dark" ? "Dark" : "System";
  return (
    <button type="button" onClick={() => setTheme(next)} title={`Theme: ${label}, click to change`} aria-label={`Theme: ${label}`} className={ICON_BTN}>
      <Icon size={18} />
    </button>
  );
}

function timeAgo(ts: number): string {
  const secs = Math.floor((Date.now() - ts) / 1000);
  if (secs < 60) return "just now";
  if (secs < 3600) return `${Math.floor(secs / 60)}m ago`;
  if (secs < 86400) return `${Math.floor(secs / 3600)}h ago`;
  return `${Math.floor(secs / 86400)}d ago`;
}

export function NotificationBell() {
  const [open, setOpen] = useState(false);
  const router = useRouter();
  const items = useNotificationsStore(s => s.items);
  const markAllRead = useNotificationsStore(s => s.markAllRead);
  const unread = useNotificationsStore(s => s.unreadCount)();
  return (
    <div className="relative">
      <button type="button" onClick={() => setOpen(o => !o)} aria-expanded={open} aria-haspopup="true"
        aria-label={unread ? `Notifications, ${unread} new` : "Notifications"} className={ICON_BTN}>
        <Bell size={18} />
        {unread > 0 && <span className="absolute right-2.5 top-2.5 size-2 rounded-full bg-[var(--haip-accent)] ring-2 ring-[var(--haip-nav-bg)] md:right-2 md:top-2" />}
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-30" onClick={() => setOpen(false)} />
          <div onKeyDown={e => { if (e.key === "Escape") setOpen(false); }} className="absolute right-0 top-full z-40 mt-2 w-80 max-w-[calc(100vw-1rem)] overflow-hidden rounded-2xl border border-[var(--haip-border)] bg-[var(--haip-card)] text-[var(--haip-fg)] shadow-[var(--haip-shadow-lg)]">
            <div className="flex items-center justify-between border-b border-[var(--haip-border)] px-4 py-3">
              <span className="font-[family-name:var(--font-display)] text-[15px] font-semibold">Notifications</span>
              {unread > 0 && <span className="rounded-full bg-[var(--haip-primary-tint)] px-2 py-0.5 text-[11px] font-semibold text-primary">{unread} new</span>}
            </div>
            {items.length === 0 ? (
              <p className="px-4 py-6 text-center text-[13px] text-[var(--haip-fg-subtle)]">No notifications yet</p>
            ) : (
              <div className="max-h-[60dvh] overflow-y-auto">
                {items.map(n => (
                  <button type="button" key={n.id} onClick={() => { setOpen(false); router.push(n.url); }}
                    className={cn("block w-full border-b border-[var(--haip-border)] px-4 py-3 text-left hover:bg-[var(--hover-bg)]", !n.read && "bg-[var(--haip-primary-tint)]")}>
                    <p className="mb-0.5 text-[13px] font-semibold">{n.title}</p>
                    <p className="mb-1 text-[13px] leading-relaxed text-[var(--haip-fg-2)]">{n.body}</p>
                    <p className="text-[11.5px] text-[var(--haip-fg-subtle)]">{timeAgo(n.ts)}</p>
                  </button>
                ))}
              </div>
            )}
            {items.length > 0 && (
              <div className="px-4 py-1 text-center">
                <button type="button" onClick={markAllRead} className="min-h-11 px-3 text-[13px] font-semibold text-primary">Mark all read</button>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}

/** The account menu: who is signed in, which workspace they are in, Profile, Help and Sign out. */
export function UserMenu({ user }: { user?: ShellUser }) {
  const [open, setOpen] = useState(false);
  const workspace = useWorkspace();
  const signOutNow = useSignOut(workspace?.mode === "personal");
  const { data: me } = useQuery({ queryKey: ["users", "me"], queryFn: () => api.get("/users/me").then(r => r.data), staleTime: 60_000 });
  const item = "flex min-h-11 w-full items-center gap-2.5 rounded-lg px-3 text-[13.5px] text-[var(--haip-fg-2)] hover:bg-[var(--hover-bg)] hover:text-[var(--haip-fg)]";
  return (
    <div className="relative">
      <button type="button" onClick={() => setOpen(o => !o)} aria-label="Account menu" aria-expanded={open} aria-haspopup="true"
        className="flex min-h-11 items-center gap-1.5 rounded-xl px-1.5 transition-colors hover:bg-[var(--haip-nav-hover)] md:min-h-10">
        <UserAvatar name={user?.name} photoUrl={me?.avatar_url} size="sm" />
        <ChevronDown size={12} className="text-[var(--haip-nav-fg-dim)]" />
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-30" onClick={() => setOpen(false)} />
          <div onKeyDown={e => { if (e.key === "Escape") setOpen(false); }} className="absolute right-0 top-full z-40 mt-2 w-64 overflow-hidden rounded-xl border border-[var(--haip-border)] bg-[var(--haip-card)] text-[var(--haip-fg)] shadow-[var(--haip-shadow-lg)]">
            {workspace?.tenant_name && (
              <div className="border-b border-[var(--haip-border)] bg-[var(--haip-surface)] px-4 py-2.5">
                <p className="text-[11.5px] font-medium text-[var(--haip-fg-subtle)]">Workspace</p>
                <p className="truncate text-[14px] font-semibold">{workspace.tenant_name}</p>
                {workspace.tenant_slug && <p className="truncate text-[12px] tabular-nums text-[var(--haip-fg-subtle)]">{workspace.tenant_slug}</p>}
              </div>
            )}
            <div className="border-b border-[var(--haip-border)] px-4 py-3">
              <p className="truncate text-[13.5px] font-semibold">{user?.name ?? "User"}</p>
              <p className="truncate text-[12px] text-[var(--haip-fg-subtle)]">{user?.email}</p>
              <span className="mt-1.5 inline-flex rounded-full bg-[var(--haip-primary-tint)] px-2 py-0.5 text-[11.5px] font-medium capitalize text-primary">{user?.role ?? "member"}</span>
            </div>
            <div className="p-1.5">
              <Link href="/dashboard/profile" onClick={() => setOpen(false)} className={item}><User size={15} />Profile</Link>
              <Link href="/dashboard/help" onClick={() => setOpen(false)} className={item}><HelpCircle size={15} />Help &amp; support</Link>
              <div className="my-1 h-px bg-[var(--haip-border)]" />
              <button type="button" onClick={signOutNow} className={cn(item, "text-[var(--haip-status-danger-fg)] hover:bg-[var(--haip-status-danger-bg)] hover:text-[var(--haip-status-danger-fg)]")}>
                <LogOut size={15} />Sign out
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

/** "⌘K" on a Mac, "Ctrl K" elsewhere. Starts as "Ctrl K" so the first client render matches the server's. */
export function useShortcutLabel(): string {
  const [mac, setMac] = useState(false);
  useEffect(() => { setMac(/Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent)); }, []);
  return mac ? "⌘K" : "Ctrl K";
}
