import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

let path = "/dashboard/leads";
let workspace: { tenant_name?: string } | null = { tenant_name: "Ratha Caravans" };
let mac = false;

vi.mock("next/link", () => ({ default: ({ href, children, ...p }: { href: string; children: React.ReactNode }) => <a href={href} {...p}>{children}</a> }));
vi.mock("@/components/layout/nav", () => ({ useNav: () => ({ personal: false, activeArea: { title: "Leads" } }) }));
vi.mock("@/lib/access", () => ({ useCan: () => () => true }));
vi.mock("@/lib/useAppPathname", () => ({ useAppPathname: () => path }));
vi.mock("@/components/providers/WorkspaceProvider", () => ({ useWorkspace: () => workspace }));
vi.mock("@/components/ops/portal/OpsRail", () => ({ inOps: (p: string) => p.startsWith("/dashboard/ops") }));
vi.mock("./RailNav", () => ({ PANEL_EVENT: "haip:toggle-panel" }));
vi.mock("./ShellControls", () => ({
  NotificationBell: () => <button aria-label="Notifications" />,
  ThemeToggle: () => <button aria-label="Theme" />,
  UserMenu: () => <button aria-label="Account menu" />,
  useShortcutLabel: () => (mac ? "⌘K" : "Ctrl K"),
}));

import { CommandBar, COMMAND_EVENT } from "./CommandBar";

beforeEach(() => { path = "/dashboard/leads"; workspace = { tenant_name: "Ratha Caravans" }; mac = false; });

describe("CommandBar", () => {
  it("shows the workspace name, the pages toggle, the search box and the account controls", () => {
    render(<CommandBar user={{ role: "owner" }} />);
    expect(screen.getByText("Ratha Caravans")).toBeTruthy();
    expect(screen.getByRole("button", { name: /show or hide leads pages/i })).toBeTruthy();
    expect(screen.getByText("Ctrl K")).toBeTruthy();
    for (const n of ["Notifications", "Theme", "Account menu"]) expect(screen.getByRole("button", { name: n })).toBeTruthy();
  });

  it("uses ⌘K on a Mac", () => {
    mac = true;
    render(<CommandBar user={{ role: "owner" }} />);
    expect(screen.getByText("⌘K")).toBeTruthy();
  });

  it("stays on the Operations screens, with a way back instead of the pages toggle", () => {
    path = "/dashboard/ops/live";
    render(<CommandBar user={{ role: "owner" }} />);
    expect(screen.getByRole("link", { name: /back to haip/i }).getAttribute("href")).toBe("/dashboard");
    expect(screen.queryByRole("button", { name: /show or hide/i })).toBeNull();
    expect(screen.getByRole("button", { name: "Account menu" })).toBeTruthy();   // global controls remain
  });

  it("opens the command palette from the search box", () => {
    const seen = vi.fn();
    window.addEventListener(COMMAND_EVENT, seen);
    render(<CommandBar user={{ role: "owner" }} />);
    fireEvent.click(screen.getByText(/ask haip, or find a guest/i));
    expect(seen).toHaveBeenCalledTimes(1);
    window.removeEventListener(COMMAND_EVENT, seen);
  });

  it("shows no workspace name until the context has loaded", () => {
    workspace = null;
    render(<CommandBar user={{ role: "owner" }} />);
    expect(screen.queryByText("Ratha Caravans")).toBeNull();
  });
});
