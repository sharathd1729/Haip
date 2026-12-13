import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const get = vi.fn();
const post = vi.fn();
vi.mock("@/lib/api", () => ({ default: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a), patch: vi.fn() } }));
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: { id: "u1", name: "Jishanth", role: "reservations" } }, status: "authenticated" }) }));
vi.mock("@/lib/access", async o => ({ ...(await o<object>()), ...(await import("@/test/roleCaps")).accessMock(() => "reservations") }));
const push = vi.fn();
vi.mock("next/navigation", () => ({ useParams: () => ({ inquiryId: "i1" }), useRouter: () => ({ push, back: vi.fn() }), usePathname: () => "/dashboard/leads/i1" }));
vi.mock("@/components/ui/toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
const openQuote = vi.fn();
vi.mock("@/components/quotes/QuoteSheetProvider", () => ({ useQuoteSheet: () => ({ open: openQuote, close: vi.fn() }) }));
vi.mock("@/components/providers/WorkspaceProvider", () => ({ useBusinessType: () => "caravan" }));

import LeadDetailPage from "./page";

const lead = {
  inquiry_id: "i1", guest_id: "g1", display_name: "Sharath N", source: "organic_call", stage_key: "general_enquiry", inquiry_stage: "new",
  check_in: "2026-11-01", check_out: "2026-11-02", adults: 8, children: 0, assigned_agent_name: "Jishanth", assigned_agent_id: "u1",
  // The old contradiction: a summary written when the lead was lost, while the stage is now a fresh enquiry.
  ai_summary: "Sharath was marked lost after asking for a discount.", ai_analysis: { written_stage_key: "lost" },
  quote_history: [], identity_signals: ["phone"], recommended_actions: [], autopilot: null,
};
const feed = {
  inquiry_id: "i1", guest_id: "g1", capped: false, total_available: 1, messages_restricted: false, bookings: [], tasks: [], merges: [], availability: [],
  items: [{ id: "call-1", kind: "call", at: "2026-10-17T13:12:00Z", call_id: "c1", direction: "inbound", answered: true, duration_seconds: 120, summary: "Asked about Kabini." }],
  channels: [{ conversation_id: "cwa", channel: "whatsapp", last_inbound_at: null, can_send: true, ai_enabled: true }],
  contact: { phone_masked: "+91 ••••• ••321", has_phone: true, has_whatsapp: true, has_instagram: false },
  trip: { route: "Kabini, via Mysuru", pickup: null, special_requests: null, lost_reason: null },
  facts: { unanswered_outbound_calls: 0, missed_inbound_unreturned: false, pending_drafts: 0, last_inbound_at: null, last_outbound_at: null },
};
const journey = {
  inquiry_id: "i1", outcome: "active", owner_name: "Jishanth", auto_messages: 1, auto_skipped: 0, paused: false, automations: [],
  steps: [
    { key: "received", label: "Received", at: "2026-10-20T04:40:00Z", done: true, warn: false, detail: "From meta ig" },
    { key: "spoke", label: "Spoke on a call", at: null, done: false, warn: true, detail: "2 calls, no answer" },
    { key: "proposal", label: "Proposal", at: null, done: false, warn: false, detail: "No proposal yet" },
  ],
};
const stages = [
  { id: "s1", key: "general_enquiry", label: "General Enquiry", order: 1, category: "invalid", is_closed_won: false, is_closed_lost: false, is_default_entry: true },
  { id: "s2", key: "active", label: "Active", order: 3, category: "valid", is_closed_won: false, is_closed_lost: false, is_default_entry: false },
  { id: "s3", key: "lost", label: "Lost", order: 5, category: "valid", is_closed_won: false, is_closed_lost: true, is_default_entry: false },
];

function routes(url: string) {
  if (url === "/leads/i1") return Promise.resolve({ data: lead });
  if (url === "/leads/i1/feed") return Promise.resolve({ data: feed });
  if (url === "/pipeline-stages") return Promise.resolve({ data: stages });
  if (url === "/users/me") return Promise.resolve({ data: { id: "u1" } });
  if (url === "/leads/i1/journey") return Promise.resolve({ data: journey });
  return Promise.resolve({ data: [] });
}

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><LeadDetailPage /></QueryClientProvider>);
}

beforeEach(() => {
  get.mockReset(); post.mockReset(); push.mockReset();
  get.mockImplementation(routes);
  window.matchMedia = vi.fn().mockReturnValue({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }) as never;
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(cleanup);

describe("Lead page (C · Chat)", () => {
  it("Call offers My phone or Office line; Office line posts click-to-call and the page holds no tel: or wa.me link", async () => {
    post.mockResolvedValue({ data: { status: "initiated", provider_call_id: "req-1" } });
    renderPage();
    expect(await screen.findByText("Asked about Kabini.")).toBeTruthy();

    await userEvent.click(screen.getAllByRole("button", { name: /^Call$/ })[0]);
    expect(await screen.findByRole("button", { name: /My phone/ })).toBeTruthy();
    // nothing dials, and no number is fetched, until the person chooses
    expect(post).not.toHaveBeenCalledWith("/calls/click-to-call", expect.anything());
    expect(post).not.toHaveBeenCalledWith("/leads/i1/contact/reveal");
    await userEvent.click(screen.getByRole("button", { name: /Office line/ }));

    await waitFor(() => expect(post).toHaveBeenCalledWith("/calls/click-to-call", { inquiry_id: "i1" }));
    const panel = await screen.findByTestId("call-panel");
    expect(within(panel).getByText("Ringing your phone…")).toBeTruthy();
    expect(within(panel).queryByRole("button", { name: /hang up/i })).toBeNull();
    expect(document.querySelector("a[href^='tel:'], a[href*='wa.me']")).toBeNull();
  });

  it("derives one next step from the stage and flags a summary written at another stage", async () => {
    renderPage();
    const bar = await screen.findByTestId("next-step-bar");
    expect(within(bar).getByText("Call Sharath to qualify")).toBeTruthy();
    // the step is said once (the bar), and the old "marked lost" summary in the Trip section is flagged, not believed
    expect(screen.getAllByText("Call Sharath to qualify")).toHaveLength(1);
    expect(screen.getByTestId("summary-stale").textContent).toContain("Written when the lead was Lost");
  });

  it("Add booking goes to the new booking flow for this lead", async () => {
    renderPage();
    await screen.findByTestId("next-step-bar");
    await userEvent.click(screen.getByRole("button", { name: "Book" }));
    expect(push).toHaveBeenCalledWith("/dashboard/bookings/new?inquiry=i1");
  });

  it("shows the lead's journey in the timeline: steps so far, what has not happened yet, and when the lead came in", async () => {
    renderPage();
    expect(await screen.findByText("Steps so far")).toBeTruthy();
    expect(await screen.findByText("Lead received")).toBeTruthy();
    expect(await screen.findByText("2 calls, no answer")).toBeTruthy();
    expect(screen.getByText("No proposal yet")).toBeTruthy();
    expect(screen.getByLabelText("Needs attention")).toBeTruthy();
  });

  it("the canvas layout: header actions, stage track, Do this now, ONE trip section, the timeline with its reply box, then person and automatic help", async () => {
    renderPage();
    const trip = await screen.findByRole("region", { name: "Trip" });
    expect(within(trip).getByText("Sharath was marked lost after asking for a discount.")).toBeTruthy();
    expect(within(trip).getByRole("button", { name: "Adults: 8, edit" })).toBeTruthy();
    expect(within(trip).getByRole("region", { name: "Quote and booking" })).toBeTruthy();
    expect(screen.getAllByRole("region", { name: "Trip", hidden: true })).toHaveLength(1);   // in one place only
    expect(screen.getByRole("list", { name: "Stage" })).toBeTruthy();
    for (const name of ["Call", "WhatsApp", "Send quote", "More actions"]) expect((await screen.findAllByRole("button", { name })).length).toBeGreaterThan(0);
    // the reply box sits inside the timeline card
    const timeline = screen.getByRole("region", { name: "Timeline" });
    expect(within(timeline).getByTestId("lead-composer")).toBeTruthy();
    // person and automatic help are on the page (no hidden sheet any more), after the timeline in reading order
    const person = screen.getByRole("region", { name: "Person and source" });
    expect(person.compareDocumentPosition(screen.getByRole("region", { name: "Automatic help" })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(person).getByText("Valid enquiry?")).toBeTruthy();
  });
});
