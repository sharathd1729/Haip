import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, cleanup, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const get = vi.fn();
const post = vi.fn();
vi.mock("@/lib/api", () => ({ default: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a) } }));
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: { id: "u1", role: "concierge" } }, status: "authenticated" }) }));
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));
vi.mock("next/dynamic", () => ({ default: () => () => null }));
vi.mock("@/components/ui/toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));

import { InboxCallsList, type CallsView } from "./InboxCallsList";
import { CallLogCard, callHeadline } from "./CallLogCard";

if (typeof window.PointerEvent === "undefined") {
  (window as unknown as { PointerEvent: typeof MouseEvent }).PointerEvent = class extends MouseEvent {} as typeof MouseEvent;
}

const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
const CALLS = [
  { id: "k1", direction: "inbound", is_missed: true, duration_seconds: 0, guest_phone: "+919900000001", guest_name: "Meera", created_at: ago(40), called_back: false },
  { id: "k2", direction: "inbound", is_missed: false, asked_callback: true, duration_seconds: 120, guest_phone: "+919900000002", guest_name: "Arjun", created_at: ago(90), called_back: false },
];

function renderIt(view: CallsView = "not_yet", over: Record<string, unknown> = {}) {
  const props = { view, onViewChange: vi.fn(), counts: { to_call_back: 2, needs_wrap_up: 1 }, activeCallId: null, onSelect: vi.fn(), header: <div>tabs</div>, ...over };
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><InboxCallsList {...props} /></QueryClientProvider>);
  return props;
}

beforeEach(() => { cleanup(); get.mockReset(); post.mockReset(); try { window.localStorage.clear(); } catch { /* none */ } });

describe("Inbox Calls tab", () => {
  it("lists calls to call back from the server's to_call_back view, says why, and opens a call on tap", async () => {
    get.mockResolvedValue({ data: { total: 2, items: CALLS } });
    const p = renderIt();
    expect(await screen.findByText("Meera")).toBeTruthy();
    expect(get).toHaveBeenCalledWith("/calls", { params: { date_preset: "last_7d", limit: 50, view: "to_call_back", callback_state: "not_yet" } });
    expect(screen.getByText("Missed")).toBeTruthy();
    expect(screen.getByText("Asked for a call back")).toBeTruthy();
    expect(screen.getAllByText("Not yet")).toHaveLength(2);
    await userEvent.click(screen.getByRole("button", { name: "Arjun, open call" }));
    expect(p.onSelect).toHaveBeenCalledWith(expect.objectContaining({ id: "k2" }));
  });

  it("call back offers My phone or Office line; Office line rings through click-to-call", async () => {
    get.mockResolvedValue({ data: { total: 2, items: CALLS } });
    post.mockResolvedValue({ data: {} });
    renderIt();
    await userEvent.click(await screen.findByRole("button", { name: "Call Meera back" }));
    expect(await screen.findByText("My phone")).toBeTruthy();
    await userEvent.click(screen.getByText("Office line"));
    await waitFor(() => expect(post).toHaveBeenCalledWith("/calls/click-to-call", { guest_number: "+919900000001" }));
  });

  it("switches list from the thin line, with empty and error states", async () => {
    get.mockResolvedValue({ data: { total: 0, items: [] } });
    const p = renderIt("needs_wrap_up");
    expect(await screen.findByText("Every answered call is wrapped up")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: /Needs wrap-up/ }));
    await userEvent.click(await screen.findByRole("radio", { name: /Called back/ }));
    expect(p.onViewChange).toHaveBeenCalledWith("called_back");
    cleanup();
    get.mockRejectedValue(new Error("down"));
    renderIt("all");
    expect(await screen.findByText("Couldn't load calls")).toBeTruthy();
  });
});

describe("Call card in the thread", () => {
  it("is one compact line: direction, connected or not, outcome, wrap-up, one-line summary, link to the call", () => {
    expect(callHeadline({ direction: "inbound", connected: false, duration_seconds: 0 })).toBe("Missed call");
    expect(callHeadline({ direction: "outbound", connected: false, duration_seconds: 20 })).toBe("Outgoing call, not picked up");
    // CallLogCard's quote button reads capabilities (useCan), so it needs a QueryClient.
    render(<QueryClientProvider client={new QueryClient()}><CallLogCard call={{ id: "k9", direction: "inbound", duration_seconds: 150,
      connected: true, outcome: "quoted", needs_wrap_up: true, ai_summary: "Wants the Coorg trip for 4.", turns: [] }} /></QueryClientProvider>);
    expect(screen.getByText("Incoming call · 2m 30s")).toBeTruthy();
    expect(screen.getByText("Quoted")).toBeTruthy();
    expect(screen.getByText("Wrap-up")).toBeTruthy();
    expect(screen.getByText("Wants the Coorg trip for 4.").className).toContain("line-clamp-1");
    expect(screen.getByRole("link", { name: "Open call" }).getAttribute("href")).toBe("/dashboard/calls/k9");
  });
});
