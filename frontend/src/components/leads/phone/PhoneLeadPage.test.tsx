import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const get = vi.fn();
const post = vi.fn();
vi.mock("@/lib/api", () => ({ default: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a), patch: vi.fn(), put: vi.fn() } }));
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: { id: "u1", name: "Jishanth", role: "reservations" } }, status: "authenticated" }) }));
vi.mock("@/lib/access", async o => ({ ...(await o<object>()), ...(await import("@/test/roleCaps")).accessMock(() => "reservations") }));
vi.mock("next/navigation", () => ({ useParams: () => ({ inquiryId: "i1" }), useRouter: () => ({ push: vi.fn(), back: vi.fn() }), usePathname: () => "/dashboard/leads/i1" }));
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));
vi.mock("@/components/ui/toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock("@/components/quotes/QuoteSheetProvider", () => ({ useQuoteSheet: () => ({ open: vi.fn(), close: vi.fn() }) }));
vi.mock("@/components/providers/WorkspaceProvider", () => ({ useBusinessType: () => "caravan" }));

import LeadDetailPage from "@/app/dashboard/leads/[inquiryId]/page";

// Fixtures for the component, not product data.
const lead = {
  inquiry_id: "i1", guest_id: "g1", display_name: "Monika Rao", source: "wa_direct", stage_key: "active", inquiry_stage: "new",
  check_in: "2026-11-26", check_out: null, adults: 4, children: 0, assigned_agent_name: "Jishank", assigned_agent_id: "u2",
  ai_summary: "Wants a Goa trip for 4; Goa isn't offered, so suggest Western Ghats to the Sea instead of a custom route.",
  quote_history: [], identity_signals: ["phone"], recommended_actions: [], autopilot: null, property_interest: ["Goa"],
};
const feed = {
  inquiry_id: "i1", guest_id: "g1", capped: false, total_available: 1, messages_restricted: false, bookings: [], tasks: [], merges: [], availability: [],
  items: [{ id: "m1", kind: "message", at: "2026-10-22T10:00:00Z", direction: "inbound", channel: "whatsapp", text: "Can you share details of renting a caravan?" }],
  channels: [{ conversation_id: "cwa", channel: "whatsapp", last_inbound_at: "2026-10-22T10:00:00Z", can_send: true, ai_enabled: true }],
  contact: { phone_masked: "+91 ••••• ••321", has_phone: true, has_whatsapp: true, has_instagram: false, first_touch_channel: "whatsapp" },
  trip: { route: null, pickup: null, special_requests: null, lost_reason: null },
  facts: { unanswered_outbound_calls: 0, missed_inbound_unreturned: false, pending_drafts: 0, last_inbound_at: "2026-10-22T10:00:00Z", last_outbound_at: null },
};
const stages = [
  { id: "s2", key: "active", label: "Active", order: 3, category: "valid", is_closed_won: false, is_closed_lost: false, is_default_entry: false },
  { id: "s3", key: "lost", label: "Lost", order: 5, category: "valid", is_closed_won: false, is_closed_lost: true, is_default_entry: false },
];

function routes(url: string) {
  if (url === "/leads/i1") return Promise.resolve({ data: lead });
  if (url === "/leads/i1/feed") return Promise.resolve({ data: feed });
  if (url === "/pipeline-stages") return Promise.resolve({ data: stages });
  if (url === "/users/me") return Promise.resolve({ data: { id: "u1" } });
  if (url === "/leads/i1/evidence") return Promise.resolve({ data: { items: [] } });
  return Promise.resolve({ data: [] });
}

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><LeadDetailPage /></QueryClientProvider>);
}

beforeEach(() => {
  get.mockReset(); post.mockReset();
  get.mockImplementation(routes);
  post.mockResolvedValue({ data: {} });
  // A phone: below 768px every query matches (the desktop page's own "wide" query is never asked on this path).
  window.matchMedia = vi.fn().mockReturnValue({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }) as never;
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(cleanup);

describe("Phone lead page", () => {
  it("shows who, stage · owner, the stage track, ONE 'Do this now' card and Call / WhatsApp / Quote at the bottom", async () => {
    renderPage();
    expect(await screen.findByRole("heading", { name: "Monika Rao" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Stage: Active" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Owner: Jishank" })).toBeTruthy();
    expect(screen.getByRole("list", { name: "Stage" })).toBeTruthy();
    const contact = screen.getByRole("group", { name: "Contact" });              // pinned at the bottom
    expect(within(contact).getAllByRole("button").map(x => x.textContent)).toEqual(["Call", "WhatsApp", "Quote"]);
    expect(await screen.findByRole("button", { name: /Send package/ })).toBeTruthy();
    expect(within(await screen.findByTestId("next-step-bar")).getByText("Do this now")).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Timeline" }).getAttribute("aria-selected")).toBe("true");
    expect(await screen.findByText("Can you share details of renting a caravan?")).toBeTruthy();
  });

  it("Call offers My phone or Office line; Office line uses click-to-call, and the stage chip opens the audited stage sheet", async () => {
    renderPage();
    await screen.findByRole("heading", { name: "Monika Rao" });
    await userEvent.click(within(screen.getByRole("group", { name: "Contact" })).getByRole("button", { name: "Call" }));
    expect(await screen.findByRole("button", { name: /My phone/ })).toBeTruthy();
    expect(post).not.toHaveBeenCalledWith("/calls/click-to-call", expect.anything());   // nothing dials until the person chooses
    await userEvent.click(screen.getByRole("button", { name: /Office line/ }));
    expect(post).toHaveBeenCalledWith("/calls/click-to-call", { inquiry_id: "i1" });
    await userEvent.click(screen.getByRole("button", { name: "Stage: Active" }));
    expect(await screen.findByText("Move stage")).toBeTruthy();
  });

  it("has three tabs: Timeline, the segment's word (Trip for caravans) and Person", async () => {
    renderPage();
    await screen.findByRole("heading", { name: "Monika Rao" });
    expect(screen.getAllByRole("tab").map(t => t.textContent)).toEqual(["Timeline", "Trip", "Person"]);
    await userEvent.click(screen.getByRole("tab", { name: "Trip" }));
    expect(screen.getByRole("tab", { name: "Trip" }).getAttribute("aria-selected")).toBe("true");
    // ONE section holds the trip: summary, fields, what is still to find out, quote and booking
    const trip = screen.getByRole("region", { name: "Trip" });
    expect(within(trip).getByText(/Goa isn't offered/)).toBeTruthy();
    expect(within(trip).getByRole("button", { name: "Adults: 4, edit" })).toBeTruthy();
    expect(within(trip).getByText("Drop date")).toBeTruthy();
    expect(within(trip).getByRole("region", { name: "Quote and booking" })).toBeTruthy();
    await userEvent.click(screen.getByRole("tab", { name: "Person" }));
    expect(screen.getByRole("region", { name: "Person and source" })).toBeTruthy();
    expect(screen.getByRole("region", { name: "Automatic help" })).toBeTruthy();
  });

  it("says when the lead is not found", async () => {
    get.mockImplementation((url: string) => url === "/leads/i1" ? Promise.reject({ response: { status: 404 } }) : routes(url));
    renderPage();
    expect(await screen.findByText("Lead not found")).toBeTruthy();
  });
});

describe("Log a call", () => {
  it("is a visible button on the lead (not only in the ⋯ menu) and opens the existing log-a-call sheet", async () => {
    renderPage();
    const btn = await screen.findByRole("button", { name: "Log a call" });
    expect(btn.className).toContain("min-h-11");
    await userEvent.click(btn);
    expect(await screen.findByRole("dialog")).toBeTruthy();
  });
});
