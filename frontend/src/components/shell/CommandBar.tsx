"use client";
// Desktop top bar: the pages toggle, the workspace's name, ONE box for both asking HAIP and finding a guest, booking or page
// (opens the command palette, components/ui/CommandPalette.tsx), then theme, notifications and the one account menu.
// It stays on the Operations screens too (search, alerts and the account menu are global); there the pages toggle gives
// way to a link back to HAIP, because Operations has its own rail.
import Link from "next/link";
import { PanelLeft } from "lucide-react";
import { ArrowLeft, Search } from "@/lib/icons";
import { useNav } from "@/components/layout/nav";
import { useAppPathname } from "@/lib/useAppPathname";
import { useWorkspace } from "@/components/providers/WorkspaceProvider";
import { inOps } from "@/components/ops/portal/OpsRail";
import { NotificationBell, ThemeToggle, UserMenu, useShortcutLabel, type ShellUser } from "./ShellControls";
import { PANEL_EVENT } from "./RailNav";
import { useCan } from "@/lib/access";

export const COMMAND_EVENT = "haip:open-command";

export function CommandBar({ user }: { user?: ShellUser }) {
  const nav = useNav(user?.role ?? "");
  const can = useCan();
  const workspace = useWorkspace();
  const shortcut = useShortcutLabel();
  const ops = inOps(useAppPathname());
  if (nav.personal) return null;
  const canAsk = can("settings.manage");
  return (
    <header className="sticky top-0 z-30 flex h-14 shrink-0 items-center gap-3 border-b border-[var(--haip-nav-border)] bg-[var(--haip-nav-bg)] px-4 text-[var(--haip-nav-fg)] lg:px-6">
      {ops ? (
        <Link href="/dashboard" className="flex min-h-10 shrink-0 items-center gap-1.5 rounded-xl px-2.5 text-[13.5px] font-semibold text-[var(--haip-nav-fg-dim)] hover:bg-[var(--haip-nav-hover)] hover:text-[var(--haip-nav-fg)]">
          <ArrowLeft size={16} />Back to HAIP
        </Link>
      ) : (
        <button type="button" onClick={() => window.dispatchEvent(new Event(PANEL_EVENT))}
          aria-label={`Show or hide ${nav.activeArea?.title ?? ""} pages`} title="Show or hide pages"
          className="flex size-10 shrink-0 items-center justify-center rounded-xl text-[var(--haip-nav-fg-dim)] hover:bg-[var(--haip-nav-hover)] hover:text-[var(--haip-nav-fg)]">
          <PanelLeft size={18} />
        </button>
      )}
      {workspace?.tenant_name && (
        <span className="hidden max-w-[200px] shrink-0 truncate font-[family-name:var(--font-display)] text-[15px] font-semibold xl:block" title={workspace.tenant_name}>
          {workspace.tenant_name}
        </span>
      )}
      <button type="button" onClick={() => window.dispatchEvent(new Event(COMMAND_EVENT))}
        className="mx-auto flex h-10 w-full max-w-[640px] min-w-0 items-center gap-2.5 rounded-2xl border border-[var(--haip-nav-border)] bg-[var(--haip-nav-field)] px-3.5 text-left text-[15px] text-[var(--haip-nav-field-placeholder)] transition-colors hover:border-[var(--haip-btn-secondary-border,var(--haip-nav-border))]">
        <Search size={18} className={canAsk ? "shrink-0 text-primary" : "shrink-0"} />
        <span className="min-w-0 flex-1 truncate">{canAsk ? "Ask HAIP, or find a guest, booking or page" : "Find a guest, booking or page"}</span>
        <kbd className="hidden shrink-0 rounded-md border border-[var(--haip-nav-border)] bg-[var(--haip-card)] px-1.5 py-0.5 font-mono text-[12px] sm:block">{shortcut}</kbd>
      </button>
      <div className="flex shrink-0 items-center gap-1">
        <ThemeToggle />
        <NotificationBell />
        <UserMenu user={user} />
      </div>
    </header>
  );
}
