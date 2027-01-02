import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, cleanup, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const get = vi.fn();
const post = vi.fn();
const patch = vi.fn();
vi.mock("@/lib/api", () => ({ default: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a), patch: (...a: unknown[]) => patch(...a) } }));
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: { id: "u1", name: "Asha", role: "concierge" } }, status: "authenticated" }) }));
vi.mock("@/lib/access", async o => ({ ...(await o<object>()), ...(await import("@/test/roleCaps")).accessMock(() => "concierge") }));
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));
const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }), usePathname: () => "/dashboard/leads" }));
vi.mock("next/dynamic", () => ({ default: () => () => null }));
vi.mock("@/components/ui/toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));

import { PhoneLeads } from "./PhoneLeads";
import { leadHeat, matches, tripText, waitedText } from "./leadRow";
import { datesLine } from "@/components/leads/list/LeadsQueueParts";

if (typeof window.PointerEvent === "undefined") {
  (window as unknown as { PointerEvent: typeof MouseEvent }).PointerEvent = class extends MouseEvent {} as typeof MouseEvent;
}

const STAGES = [
  { id: "s1", key: "general_enquiry", label: "General Enquiry", color: "#888", order: 1, is_default_entry: false, is_closed_won: false, is_closed_lost: false, category: "valid", is_valid_lead_entry: true, is_collab_entry: false, lead_count: 0 },
  { id: "s2", key: "active", label: "Active", color: "#888", order: 2, is_default_entry: false, is_closed_won: false, is_closed_lost: false, category: "valid", is_valid_lead_entry: false, is_collab_entry: false, lead_count: 0 },
  { id: "s3", key: "lost", label: "Lost", color: "#888", order: 3, is_default_entry: false, is_closed_won: false, is_closed_lost: true, category: "valid", is_valid_lead_entry: false, is_collab_entry: false, lead_count: 0 },
];
function lead(id: string, patch: Record<string, unknown> = {}) {
  return { inquiry_id: id, guest_id: `g${id}`, display_name: "Monika", profile_completeness_pct: 50, identity_signals: ["phone"], inquiry_stage: "new",
    stage_key: "active", property_interest: ["Goa"], check_in: "2026-11-26", ai_summary: "Wants a Goa trip for 4; Goa is not offered, suggest Western Ghats to the Sea instead",
    assigned_agent_id: "u2", assigned_agent_name: "Jishank", ...patch };
}

const ATTENTION = {
  scope: "mine", totals: { late: 1, due_now: 0, due_today: 2 },
  by_stage: { general_enquiry: { late: 1, due: 1 } },
  leads: { "2": { band: "late", kind: "new_lead", stage_key: "general_enquiry" } },
  lists: { late: ["2"], came_back: [] },
};

function route() {
  get.mockImplementation((url: string, cfg?: { params?: Record<string, unknown> }) => {
    const p = cfg?.params ?? {};
    if (url === "/pipeline-stages") return Promise.resolve({ data: STAGES });
    if (url === "/leads/attention") return Promise.resolve({ data: ATTENTION });
    const stages = { general_enquiry: { count: 19 }, active: { count: 8 }, lost: { count: 3 } };
    // Every count above the list comes from this one call (useLeadsQueue).
    if (url === "/leads/queue-summary") return Promise.resolve({ data: { stages, fresh_valid: 0, fresh_needs: 0, unassigned: 4, ig_ads: 0, soon_not_booked: 0 } });
    const page = (leads: unknown[], total = leads.length) => Promise.resolve({ data: { total, page: 1, page_size: 30, stages, leads } });
    if (url !== "/leads") return Promise.resolve({ data: [] });
    if (p.ids === "2") return page([lead("2", { display_name: "Suleman", stage_key: "general_enquiry", source: "meta_ig", check_in: "2026-12-19", check_out: "2026-12-20", assigned_agent_id: null, assigned_agent_name: null })]);
    if (p.stage === "general_enquiry") return page([lead("1", { stage_key: "general_enquiry", check_in: null })], 19);
    if (p.stage === "active") return page([lead("9", { display_name: "Vishal" })]);
    if (p.view === "business") return page([lead("7", { display_name: "Partner Co" })]);
    return page([], 0);
  });
}

function renderIt() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><PhoneLeads /></QueryClientProvider>);
}

beforeEach(() => { cleanup(); localStorage.clear(); get.mockReset(); post.mockReset(); patch.mockReset(); push.mockReset(); route(); });

describe("Phone Leads", () => {
  it("shows the first stage as one button, the late line, and the leads grouped Late / On track", async () => {
    renderIt();
    const picker = await screen.findByRole("button", { name: /Showing General Enquiry, 19, 1 late/ });
    expect(picker.textContent).toContain("19 leads");
    expect(await screen.findByText("1 late")).toBeTruthy();                                   // the line under the row
    expect(screen.getByText(/2 due today/)).toBeTruthy();
    expect(await screen.findByText(/4 not assigned/)).toBeTruthy();
    expect(await screen.findByRole("region", { name: "Late, 1" })).toBeTruthy();              // from the work queue, whatever page
    expect(screen.getByRole("region", { name: "On track, 1" })).toBeTruthy();
    expect(screen.getByRole("button", { name: /^Suleman, 19 Dec → 20 Dec · 1 night, not assigned$/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /^Monika, No dates yet, owner Jishank$/ })).toBeTruthy();
    expect(screen.getByRole("img", { name: "Source: Instagram" })).toBeTruthy();
    expect(screen.queryByRole("tablist")).toBeNull();                                         // no chip row on a phone
    // the labelled New lead button sits in the top row
    expect(screen.getByRole("button", { name: "New lead" }).textContent).toContain("New lead");
  });

  it("opens the lead when a row is tapped", async () => {
    renderIt();
    await userEvent.click(await screen.findByRole("button", { name: /^Monika,/ }));
    expect(push).toHaveBeenCalledWith("/dashboard/leads/1");
  });

  it("picks a stage or a quick list from the sheet", async () => {
    renderIt();
    await userEvent.click(await screen.findByRole("button", { name: /Showing General Enquiry/ }));
    const stages = await screen.findByRole("region", { name: "Your stages" });
    expect(stages.textContent).toContain("Active8");
    expect(screen.getByRole("region", { name: "More lists" }).textContent).toContain("Lost");   // closed stages out of the way
    await userEvent.click(screen.getByRole("button", { name: /^Active/ }));
    expect(await screen.findByRole("button", { name: /^Vishal,/ })).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: /Showing Active/ }));
    await userEvent.click(await screen.findByRole("button", { name: /^Late now/ }));
    expect(await screen.findByText("Past the time you promise to reply or call.")).toBeTruthy();
    expect(await screen.findByRole("region", { name: "General Enquiry, 1" })).toBeTruthy();     // a quick list groups by stage
    expect(get).toHaveBeenCalledWith("/leads", { params: expect.objectContaining({ ids: "2", page: 1, page_size: 50 }) });
  });

  it("opens an older list (Partners) with the backend's own view", async () => {
    renderIt();
    await userEvent.click(await screen.findByRole("button", { name: /Showing General Enquiry/ }));
    await userEvent.click(await screen.findByRole("button", { name: /^Partners/ }));
    expect(await screen.findByRole("button", { name: /^Partner Co,/ })).toBeTruthy();
    await waitFor(() => expect(get).toHaveBeenCalledWith("/leads", { params: expect.objectContaining({ view: "business", people: "all" }) }));
  });

  it("searches what is loaded", async () => {
    renderIt();
    await screen.findByRole("button", { name: /^Monika,/ });
    await userEvent.click(screen.getByRole("button", { name: "Search leads" }));
    await userEvent.type(screen.getByRole("textbox", { name: "Search leads" }), "kerala");
    expect(await screen.findByText("No leads match")).toBeTruthy();
  });

  it("says when the list could not load", async () => {
    get.mockImplementation((url: string) => url === "/leads" ? Promise.reject(new Error("down"))
      : Promise.resolve({ data: url === "/pipeline-stages" ? STAGES : url === "/leads/attention" ? ATTENTION : [] }));
    renderIt();
    expect(await screen.findByText("Couldn't load the leads")).toBeTruthy();
  });
});

describe("dates line", () => {
  it("says the dates, an open end, or none", () => {
    expect(datesLine({ check_in: "2026-12-19", check_out: "2026-12-20" })).toBe("19 Dec → 20 Dec · 1 night");
    expect(datesLine({ check_in: "2026-12-19" })).toBe("19 Dec · end not fixed");
    expect(datesLine({})).toBe("No dates yet");
  });
});

describe("lead row helpers", () => {
  it("formats trip, wait and search", () => {
    const l = lead("1") as never;
    expect(tripText(l)).toBe("Goa, 26 Nov");
    expect(matches(l, "goa")).toBe(true);
    expect(matches(l, "kerala")).toBe(false);
    expect(waitedText(2 * 86400)).toBe(" 2d");
    expect(waitedText(null)).toBe("");
  });

  it("reads a lead's heat from when the guest last wrote, and gives closed leads none", () => {
    const now = new Date("2026-11-28T06:00:00Z");
    const open = { key: "active", is_closed_won: false, is_closed_lost: false };
    const at = (iso: string | null, created = "2026-10-01T00:00:00Z") => lead("1", { last_inbound_at: iso, created_at: created }) as never;
    expect(leadHeat(at("2026-11-27T06:00:00Z"), open, now)).toBe("hot");          // yesterday
    expect(leadHeat(at("2026-11-24T06:00:00Z"), open, now)).toBe("warm");         // four days ago
    expect(leadHeat(at("2026-11-01T06:00:00Z"), open, now)).toBe("cold");
    expect(leadHeat(at(null, "2026-11-28T01:00:00Z"), open, now)).toBe("hot");    // no message yet: when the lead arrived
    expect(leadHeat(at("2026-11-27T06:00:00Z"), { key: "lost", is_closed_won: false, is_closed_lost: true }, now)).toBeNull();
    expect(leadHeat(at("2026-11-27T06:00:00Z"), { key: "sold", is_closed_won: true, is_closed_lost: false }, now)).toBeNull();
    expect(leadHeat(at("2026-11-27T06:00:00Z"), null, now)).toBeNull();           // stage not loaded yet
  });
});
