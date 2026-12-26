import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const signOutNow = vi.fn();
vi.mock("next/link", () => ({ default: ({ href, children, ...p }: { href: string; children: React.ReactNode }) => <a href={href} {...p}>{children}</a> }));
vi.mock("@/lib/api", () => ({ default: { get: () => Promise.resolve({ data: {} }) } }));
vi.mock("@/components/shell/ShellControls", () => ({ useSignOut: () => signOutNow }));
vi.mock("@/components/providers/BrandThemeProvider", () => ({ useBrandTheme: () => ({ theme: { companyName: "Test Co" } }) }));
vi.mock("@/components/providers/WorkspaceProvider", () => ({ useWorkspace: () => ({ tenant_name: "Ratha Caravans" }) }));
vi.mock("@/components/AppVersionRow", () => ({ AppVersionRow: () => null }));
vi.mock("@/components/crm/UserAvatar", () => ({ UserAvatar: () => null }));
vi.mock("@/components/personal/YaadMark", () => ({ YaadWordmark: () => null }));

const Icon = () => null;
const link = (label: string, href: string) => ({ label, href, icon: Icon });
const today = { key: "today", title: "Today", icon: Icon, links: [link("Today", "/dashboard")] };
const leads = { key: "leads", title: "Leads", icon: Icon, links: [link("Pipeline", "/dashboard/leads"), link("Segments", "/dashboard/leads/segments")] };
const ai = { key: "ai", title: "AI", icon: Icon, links: [link("Echo voice agents", "/dashboard/echo")] };
vi.mock("./nav", () => ({
  useNav: () => ({
    sections: [today, leads, ai], activeArea: leads, personal: false, account: [link("Profile", "/dashboard/profile")],
    badge: () => 0, areaBadge: () => 0, isCurrent: (h: string) => h === "/dashboard/leads",
  }),
}));

import { MobileMenuSheet } from "./MobileNav";

const renderSheet = (open = true, onClose = vi.fn()) =>
  render(<QueryClientProvider client={new QueryClient()}><MobileMenuSheet open={open} onClose={onClose} user={{ name: "A", role: "owner" }} /></QueryClientProvider>);

describe("MobileMenuSheet", () => {
  it("renders nothing while closed", () => {
    renderSheet(false);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("opens only the current area; the others are collapsed headings", () => {
    renderSheet();
    expect(screen.getByRole("dialog", { name: "Menu" })).toBeTruthy();
    expect(screen.getByText("Pipeline")).toBeTruthy();
    expect(screen.queryByText("Echo voice agents")).toBeNull();
    expect(screen.getByRole("button", { name: /^AI/ }).getAttribute("aria-expanded")).toBe("false");
    expect(screen.getByRole("button", { name: /^Leads/ }).getAttribute("aria-expanded")).toBe("true");
  });

  it("expands another area on tap and collapses it again", () => {
    renderSheet();
    fireEvent.click(screen.getByRole("button", { name: /^AI/ }));
    expect(screen.getByText("Echo voice agents")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /^AI/ }));
    expect(screen.queryByText("Echo voice agents")).toBeNull();
  });

  it("puts focus on Close, keeps Tab inside, and Escape closes", () => {
    const onClose = vi.fn();
    renderSheet(true, onClose);
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Close menu");
    const dialog = screen.getByRole("dialog");
    const signOut = screen.getByRole("button", { name: /sign out/i });
    signOut.focus();
    fireEvent.keyDown(dialog, { key: "Tab" });              // last control: wraps to the first one
    expect(document.activeElement).not.toBe(signOut);
    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(onClose).toHaveBeenCalled();
  });

  it("names the workspace, not just the brand", () => {
    renderSheet();
    expect(screen.getByText("Ratha Caravans")).toBeTruthy();
  });

  it("signs out through the one shared sign-out", () => {
    renderSheet();
    fireEvent.click(screen.getByRole("button", { name: /sign out/i }));
    expect(signOutNow).toHaveBeenCalledTimes(1);
  });
});
