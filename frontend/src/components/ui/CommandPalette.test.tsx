import { describe, expect, it, vi, beforeEach } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";

const push = vi.fn();
const get = vi.fn();
const useNav = vi.fn();
let caps = new Set<string>();
let askModule = true;

vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: { role: "owner" } } }) }));
vi.mock("@/lib/api", () => ({ default: { get: (...a: unknown[]) => get(...a) } }));
vi.mock("@/lib/access", () => ({ useCan: () => (c: string | string[]) => [c].flat().some(k => caps.has(k)) }));
vi.mock("@/components/providers/WorkspaceProvider", () => ({ useModule: () => askModule }));
vi.mock("@/components/shell/CommandBar", () => ({ COMMAND_EVENT: "haip:open-command" }));
vi.mock("@/components/layout/nav", () => ({ useNav: (...a: unknown[]) => useNav(...a) }));

import { CommandPalette } from "./CommandPalette";

const Icon = () => null;
const link = (label: string, href: string) => ({ label, href, icon: Icon });
const sections = [{ title: "Leads", links: [link("Pipeline", "/dashboard/leads"), link("Bookings", "/dashboard/bookings"), link("Ask HAIP", "/dashboard/analyst")] },
  { title: "Settings", links: [link("Team", "/dashboard/settings/team"), link("Saved replies", "/dashboard/settings/saved-replies")] }];
const byHref = new Map(sections.flatMap(s => s.links).map(l => [l.href, l]));

function renderPalette(ui: ReactNode = <CommandPalette />) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}
const openIt = () => act(() => { window.dispatchEvent(new Event("haip:open-command")); });

beforeEach(() => {
  push.mockReset(); get.mockReset(); useNav.mockReset();
  useNav.mockReturnValue({ sections, byHref });
  askModule = true;
  caps = new Set(["conversations.read", "bookings.read", "calls.read", "leads.read"]);
  get.mockImplementation((url: string) => {
    if (url.startsWith("/conversations/search")) return Promise.resolve({ data: [{ conversation_id: "c1", guest_name: "Meera", snippet: "hello" }] });
    if (url.startsWith("/bookings")) return Promise.resolve({ data: { data: [{ id: "b1", main_guest: { first_name: "Meera", last_name: "K" }, property: { name: "Villa" }, checkin: "2027-01-02" }] } });
    if (url.startsWith("/calls")) return Promise.resolve({ data: { items: [{ id: "k1", guest_name: "Meera", direction: "inbound", created_at: "2027-01-01T10:00:00Z" }] } });
    return Promise.resolve({ data: [] });
  });
});

describe("CommandPalette", () => {
  it("mounts nothing and fetches nothing while closed", () => {
    renderPalette();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(useNav).not.toHaveBeenCalled();
    expect(get).not.toHaveBeenCalled();
  });

  it("opens as a labelled dialog with a combobox and listbox, on the card colour", () => {
    renderPalette();
    openIt();
    const dialog = screen.getByRole("dialog");
    expect(screen.getByRole("combobox")).toBeTruthy();
    expect(screen.getByRole("listbox")).toBeTruthy();
    expect(dialog.innerHTML).toContain("bg-[var(--haip-card)]");
    expect(dialog.innerHTML).not.toContain("bg-white");
  });

  it("offers only the actions the person can use and whose page is in their menu", () => {
    renderPalette();
    openIt();
    expect(screen.getByText("New lead")).toBeTruthy();          // leads.read + page present
    expect(screen.queryByText("Invite teammate")).toBeNull();   // needs users.manage
    expect(screen.queryByText("Connect WhatsApp")).toBeNull();  // page not in their menu
  });

  it("searches bookings and calls, and a conversation opens that chat", async () => {
    renderPalette();
    openIt();
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "meera" } });
    await waitFor(() => expect(screen.getByText("Bookings")).toBeTruthy(), { timeout: 2000 });
    expect(get).toHaveBeenCalledWith("/bookings?search=meera&per_page=4");
    expect(get).toHaveBeenCalledWith("/calls?search=meera&limit=4");
    expect(screen.getByText("Calls")).toBeTruthy();
    const options = screen.getAllByRole("option");
    fireEvent.click(options.find(o => o.textContent?.includes("hello"))!);
    expect(push).toHaveBeenCalledWith("/dashboard/inbox?conversation=c1");
  });

  it("does not search what the person cannot read", async () => {
    caps = new Set(["leads.read"]);
    renderPalette();
    openIt();
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "meera" } });
    await new Promise(r => setTimeout(r, 600));            // past the debounce
    expect(get).not.toHaveBeenCalled();                    // nothing they may open, so no request at all
  });

  it("offers Ask HAIP only with the capability, the plan module and the page in the menu", () => {
    caps = new Set(["settings.manage"]);
    renderPalette(); openIt();
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "how many leads" } });
    expect(screen.getByText(/Ask HAIP: how many leads/)).toBeTruthy();
  });

  it("hides Ask HAIP when the plan lacks the module", () => {
    caps = new Set(["settings.manage"]); askModule = false;
    renderPalette(); openIt();
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "how many leads" } });
    expect(screen.queryByText(/Ask HAIP: /)).toBeNull();
  });

  it("does not search guests for someone without the Bookings page", async () => {
    caps = new Set(["conversations.read", "leads.read"]);   // no bookings.read
    renderPalette(); openIt();
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "meera" } });
    await waitFor(() => expect(get).toHaveBeenCalled(), { timeout: 2000 });
    expect(get.mock.calls.some(c => String(c[0]).startsWith("/guests"))).toBe(false);
  });

  it("gives focus back to what opened it", () => {
    const opener = document.createElement("button"); document.body.appendChild(opener); opener.focus();
    renderPalette(); openIt();
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "Escape" });
    expect(document.activeElement).toBe(opener);
    opener.remove();
  });

  it("closes on Escape and unmounts", () => {
    renderPalette();
    openIt();
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
