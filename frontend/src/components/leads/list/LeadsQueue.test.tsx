import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, cleanup, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const get = vi.fn();
const patch = vi.fn();
const toast = vi.fn();
const push = vi.fn();
vi.mock("@/lib/api", () => ({ default: { get: (...a: unknown[]) => get(...a), patch: (...a: unknown[]) => patch(...a) } }));
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: { id: "u1", tenantId: "t1", name: "Olivia", role: "owner" } }, status: "authenticated" }) }));
vi.mock("@/lib/access", async o => ({ ...(await o<object>()), ...(await import("@/test/roleCaps")).accessMock(() => "owner") }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }), usePathname: () => "/dashboard/leads" }));
vi.mock("next/dynamic", () => ({ default: () => () => null }));
vi.mock("@/components/ui/toast", () => ({ useToast: () => ({ toast }) }));

import { LeadsQueue } from "./LeadsQueue";

const STAGE = { color: "#888", is_default_entry: false, is_closed_won: false, is_closed_lost: false, is_valid_lead_entry: false, is_collab_entry: false, lead_count: 0 };
const STAGES = [
  { ...STAGE, id: "s0", key: "unqualified", label: "Unqualified", order: 0, category: "invalid", is_default_entry: true },
  { ...STAGE, id: "s1", key: "general_enquiry", label: "General Enquiry", order: 1, category: "valid", is_valid_lead_entry: true },
  { ...STAGE, id: "s2", key: "active", label: "Active", order: 2, category: "valid" },
  { ...STAGE, id: "s3", key: "sold", label: "Sold", order: 3, category: "valid", is_closed_won: true },
  { ...STAGE, id: "s4", key: "lost", label: "Lost", order: 4, category: "valid", is_closed_lost: true },
];
const ATTENTION = {
  scope: "team", totals: { late: 2, due_now: 1, due_today: 1 },
  by_stage: { general_enquiry: { late: 2, due: 1 } },
  leads: { a: { band: "late", stage_key: "general_enquiry" }, b: { band: "late", stage_key: "general_enquiry" }, c: { band: "due_now", stage_key: "general_enquiry" } },
  lists: { late: ["a", "b"], came_back: [] },
};
const lead = (id: string, name: string, extra: Record<string, unknown> = {}) => ({
  inquiry_id: id, guest_id: `g${id}`, display_name: name, profile_completeness_pct: 50, identity_signals: ["phone"], inquiry_stage: "new",
  stage_key: "general_enquiry", source: "wa_direct", check_in: "2026-12-19", check_out: "2026-12-21", assigned_agent_id: null, assigned_agent_name: null, ...extra,
});

function route() {
  get.mockImplementation((url: string, cfg?: { params?: Record<string, unknown> }) => {
    const p = cfg?.params ?? {};
    if (url === "/pipeline-stages") return Promise.resolve({ data: STAGES });
    if (url === "/leads/attention") return Promise.resolve({ data: ATTENTION });
    if (url === "/users/lite") return Promise.resolve({ data: [{ id: "u2", name: "Asha Agent" }] });
    const stages = { general_enquiry: { count: 4 }, active: { count: 2 }, sold: { count: 5 }, lost: { count: 3 }, unqualified: { count: 7 } };
    if (url === "/leads/queue-summary") return Promise.resolve({ data: { stages, fresh_valid: 2, fresh_needs: 1, unassigned: 6, ig_ads: 0, soon_not_booked: 0 } });
    if (url !== "/leads") return Promise.resolve({ data: [] });
    const page = (leads: unknown[], total = leads.length) => Promise.resolve({ data: { total, page: 1, page_size: 30, stages, leads } });
    if (p.assigned_to === "unassigned") return page([], 6);
    if (p.view === "new" && p.validity === "valid") return page([lead("n", "Meera"), lead("m", "Vikram", { stage_key: "active" })], 2);
    if (p.view === "new" && p.validity === "invalid") return page([lead("x", "Neha")], 1);
    if (p.ids === "a,b,c") return page([lead("a", "Rohan"), lead("b", "Sara"), lead("c", "Arjun", { assigned_agent_name: "Asha Agent" })]);
    if (p.ids === "a,b") return page([lead("a", "Rohan"), lead("b", "Sara")]);
    if (p.stage === "general_enquiry") return page([lead("a", "Rohan"), lead("d", "Diya", { assigned_agent_name: "Asha Agent", check_out: null })], 4);
    if (p.stage === "active") return page([lead("e", "Kavya", { stage_key: "active" })], 2);
    return page([], 0);
  });
}

function renderIt() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><LeadsQueue /></QueryClientProvider>);
}

beforeEach(() => { cleanup(); localStorage.clear(); sessionStorage.clear(); get.mockReset(); patch.mockReset(); toast.mockReset(); push.mockReset(); route(); });

describe("Leads list (desktop)", () => {
  it("says whose leads, how many are late and open, and groups the stage Late / Due now / On track", async () => {
    renderIt();
    expect(await screen.findByRole("heading", { name: "Team leads" })).toBeTruthy();
    const sum = (await screen.findByText(/9 open/)).closest("span")!;
    expect(sum.textContent).toBe("2 late · 2 due today · 9 open");      // open stages 4 + 2 (Sold left out) + 2 new valid + 1 new needs details
    const strip = screen.getByRole("tablist", { name: "Stages and quick lists" });
    const ge = within(strip).getByRole("tab", { name: /General Enquiry/ });
    expect(ge.getAttribute("aria-selected")).toBe("true");
    expect(ge.textContent).toContain("2 late");
    expect(within(strip).queryByRole("tab", { name: /Unqualified|Lost/ })).toBeNull();    // in More lists
    expect(await screen.findByRole("region", { name: "Late, 2" })).toBeTruthy();
    expect(screen.getByRole("region", { name: "Due now, 1" })).toBeTruthy();
    expect(screen.getByRole("region", { name: "On track, 1" })).toBeTruthy();
    expect(screen.getAllByText("Not assigned").length).toBeGreaterThan(0);
    expect(screen.getByText("Not fixed")).toBeTruthy();                                    // Diya has no end date
  });

  it("asks for every count in one call and never fetches 200 cards for the check-in chip", async () => {
    renderIt();
    await screen.findByText(/9 open/);
    const summaryCalls = get.mock.calls.filter(([u]) => u === "/leads/queue-summary");
    expect(summaryCalls.length).toBe(1);
    expect(get.mock.calls.some(([u, c]) => u === "/leads" && c?.params?.page_size === 200 && c?.params?.checkin_date_preset === "next_14d")).toBe(false);
    expect(get.mock.calls.some(([u, c]) => u === "/leads" && c?.params?.page_size === 1)).toBe(false);   // no more count-only calls
  });

  it("opens a quick list with its rule, grouped by stage, and opens a lead", async () => {
    renderIt();
    await userEvent.click(await screen.findByRole("tab", { name: /Late now/ }));
    expect(await screen.findByText("Past the time you promise to reply or call.")).toBeTruthy();
    expect(await screen.findByRole("region", { name: "General Enquiry, 2" })).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: /Rohan/ }));
    expect(push).toHaveBeenCalledWith("/dashboard/leads/a");
  });

  it("shows the leads nobody has attended yet first, split by the lead rules", async () => {
    renderIt();
    const strip = await screen.findByRole("tablist", { name: "Stages and quick lists" });
    const tabs = within(strip).getAllByRole("tab").map(t => t.textContent ?? "");
    expect(tabs[0]).toMatch(/^New, valid/);
    expect(tabs[1]).toMatch(/^New, needs details/);
    const needs = await within(strip).findByRole("tab", { name: /New, needs details/ });
    await waitFor(() => expect(needs.textContent).toContain("1"));
    const tab = await within(strip).findByRole("tab", { name: /New, valid/ });
    await waitFor(() => expect(tab.textContent).toContain("2"));
    await userEvent.click(tab);
    expect(await screen.findByText(/Nobody from the team has replied or called yet, and they meet/)).toBeTruthy();
    expect(await screen.findByRole("region", { name: "General Enquiry, 1" })).toBeTruthy();
    expect(screen.getByRole("region", { name: "Active, 1" })).toBeTruthy();
    expect(get.mock.calls.some(([u, c]) => u === "/leads" && c?.params?.view === "new" && c?.params?.validity === "valid" && c?.params?.page_size === 50)).toBe(true);
  });

  it("keeps the picked list and filters after opening a lead and coming back", async () => {
    renderIt();
    await userEvent.click(await screen.findByRole("tab", { name: /Late now/ }));
    expect(await screen.findByText("Past the time you promise to reply or call.")).toBeTruthy();
    cleanup();                                                                           // went to the lead page
    renderIt();                                                                          // and came back
    const tab = await screen.findByRole("tab", { name: /Late now/ });
    await waitFor(() => expect(tab.getAttribute("aria-selected")).toBe("true"));
    expect(await screen.findByText("Past the time you promise to reply or call.")).toBeTruthy();
  });

  it("assigns the ticked leads one PATCH each", async () => {
    patch.mockResolvedValue({ data: {} });
    renderIt();
    await screen.findByRole("region", { name: "Late, 2" });
    await userEvent.click(screen.getByRole("checkbox", { name: "Select Rohan" }));
    await userEvent.click(screen.getByRole("checkbox", { name: "Select Arjun" }));
    const bar = screen.getByRole("region", { name: "Selected leads" });
    expect(bar.textContent).toContain("2 selected");
    await userEvent.click(within(bar).getByRole("button", { name: "Assign to" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: /Asha Agent/ }));
    await waitFor(() => expect(patch).toHaveBeenCalledTimes(2));
    expect(patch).toHaveBeenCalledWith("/inquiries/a", { assigned_to: "u2" });
    expect(patch).toHaveBeenCalledWith("/inquiries/c", { assigned_to: "u2" });
    expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: "2 leads assigned to Asha Agent" }));
  });

  it("offers only open stages for a bulk move", async () => {
    renderIt();
    await screen.findByRole("region", { name: "Late, 2" });
    await userEvent.click(screen.getByRole("checkbox", { name: "Select Rohan" }));
    await userEvent.click(screen.getByRole("button", { name: "Move to stage" }));
    const menu = await screen.findByRole("menu", { name: "Move to stage" });
    expect(within(menu).getAllByRole("menuitem").map(m => m.textContent)).toEqual(["General Enquiry", "Active"]);
  });

  it("shows the open stages as board columns", async () => {
    renderIt();
    await userEvent.click(await screen.findByRole("button", { name: "Board" }));
    expect(await screen.findByRole("region", { name: "General Enquiry" })).toBeTruthy();
    expect(screen.getByRole("region", { name: "Active" })).toBeTruthy();
    expect(await screen.findByText("Kavya")).toBeTruthy();
    // New comes first in two columns; the stage columns ask for everyone else, so each lead shows once
    const columns = screen.getAllByRole("region").map(r => r.getAttribute("aria-label"));
    expect(columns.slice(0, 4)).toEqual(["New, valid", "New, needs details", "General Enquiry", "Active"]);
    expect(await within(screen.getByRole("region", { name: "New, valid" })).findByText("Vikram")).toBeTruthy();
    expect(await within(screen.getByRole("region", { name: "New, needs details" })).findByText("Neha")).toBeTruthy();
    const stageCalls = get.mock.calls.filter(([u, c]) => u === "/leads" && c?.params?.stage);
    expect(stageCalls.length).toBeGreaterThan(0);
    expect(stageCalls.every(([, c]) => c.params.view === "attended")).toBe(true);
    // every board column asks for the newest lead first
    const newest = (match: (p: Record<string, unknown>) => boolean) => get.mock.calls.some(([u, c]) => u === "/leads" && c?.params?.sort === "newest" && match(c.params));
    expect(newest(p => p.stage === "general_enquiry" && p.view === "attended")).toBe(true);
    expect(newest(p => p.view === "new" && p.validity === "invalid")).toBe(true);
  });

  it("says when a stage could not load", async () => {
    get.mockImplementation((url: string) => url === "/leads" ? Promise.reject(new Error("down"))
      : Promise.resolve({ data: url === "/pipeline-stages" ? STAGES : url === "/leads/attention" ? ATTENTION : [] }));
    renderIt();
    expect(await screen.findByText("Couldn't load these leads")).toBeTruthy();
  });
});
