import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, cleanup, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const get = vi.fn();
const replace = vi.fn();
let role = "social_media";
vi.mock("@/lib/api", () => ({ default: { get: (...a: unknown[]) => get(...a), post: vi.fn() } }));
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: { name: "Asha", role, tenantId: "t1" } }, status: "authenticated" }) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace, push: vi.fn() }), useSearchParams: () => new URLSearchParams(), usePathname: () => "/dashboard" }));
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));
vi.mock("@/components/layout/nav", () => ({ useNav: () => ({ landing: "/dashboard/reports" }) }));
vi.mock("@/components/providers/WorkspaceProvider", async (orig) => ({ ...(await orig<object>()), useBusinessType: () => "caravan" }));

import { TodayPage } from "./TodayPage";

// Fixtures for the component, not product data.
const queue = { people_waiting: 1, total: 1, severity: {}, items: [{ kind: "reply", severity: "late", guest_id: "g1", title: "Meera", detail: "", action: "", href: "/dashboard/leads/g1", channels: [], since: null }] };
const ig = { kpis: { comments_answered: 14, dms_sent: 12, leads: 3 }, alerts: [{ kind: "sends_failed", count: 2 }] };

function route(caps: string[]) {
  get.mockImplementation((url: string) => {
    if (url === "/capabilities/mine") return Promise.resolve({ data: caps.map(key => ({ key })) });
    if (url === "/work-queue") return Promise.resolve({ data: queue });
    if (url === "/instagram/automations/overview") return Promise.resolve({ data: ig });
    if (url === "/messaging/analytics") return Promise.reject({ response: { status: 403 } });
    return Promise.reject(new Error(url));
  });
}

function renderToday() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><TodayPage /></QueryClientProvider>);
}

beforeEach(() => { cleanup(); get.mockReset(); replace.mockReset(); role = "social_media"; });

describe("Today", () => {
  it("shows a social-media person their queue and the Instagram block, and nothing they cannot open", async () => {
    route(["conversations.read", "conversations.send", "ig_automations.read"]);
    renderToday();
    expect(await screen.findByRole("region", { name: /Instagram automations/ })).toBeTruthy();
    expect(await screen.findByText("12")).toBeTruthy();                                 // DMs sent, from the server
    expect(screen.getAllByText("2 DMs failed to send").length).toBeGreaterThan(0);   // its line, or the header on a crowded phone
    expect(await screen.findByRole("link", { name: /1 person waiting/ })).toBeTruthy();
    expect(screen.queryByRole("region", { name: /WhatsApp campaigns/ })).toBeNull();
    expect(screen.queryByRole("region", { name: /today,/i })).toBeNull();               // no stays block
    expect(get).not.toHaveBeenCalledWith("/dashboard/business-overview", expect.anything());
  });

  it("names the cause when a block's endpoint refuses the person", async () => {
    route(["wa_campaigns.read"]);
    renderToday();
    expect(await screen.findByText(/Your access doesn't include WhatsApp campaigns yet/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });

  it("sends someone with no Today blocks to the page that matches their work", async () => {
    route(["reports.read"]);
    renderToday();
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/dashboard/reports"));
  });
});
