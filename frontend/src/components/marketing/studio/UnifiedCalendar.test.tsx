import "@testing-library/jest-dom/vitest";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const mockGet = vi.fn();
const mockPost = vi.fn();

vi.mock("next/link", () => ({
  default: ({ href, children, ...p }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...p}>{children}</a>
  ),
}));
vi.mock("next-auth/react", () => ({
  useSession: () => ({ data: { user: { id: "owner-1", role: "owner" } } }),
}));
vi.mock("@/lib/access", () => ({
  useCan: () => () => true,
}));
vi.mock("@/components/ui/toast", () => ({
  useToast: () => ({ toast: vi.fn() }),
}));
vi.mock("@/lib/api", () => ({
  default: { get: (u: string) => mockGet(u), post: (u: string, b?: unknown) => mockPost(u, b) },
}));
vi.mock("./ContentDrawer", () => ({ ContentDrawer: () => null }));

import { UnifiedCalendar } from "./UnifiedCalendar";

const EVENTS = [
  {
    id: "pub:1",
    source_id: "1",
    channel: "instagram",
    kind: "reel",
    title: "Monsoon misty reel",
    date: "2026-12-28",
    status: "in_review",
    subtitle: "Waiting for approval",
    item_id: "item-1",
    version_id: "ver-1",
    created_by: "editor-2",
  },
  {
    id: "wa:2",
    source_id: "2",
    channel: "whatsapp",
    kind: "campaign",
    title: "Studio: NYE Broadcast",
    date: "2026-12-29",
    status: "scheduled",
    subtitle: "Sent 0 · Delivered 0",
    item_id: null,
    version_id: null,
    created_by: null,
    link: "/dashboard/messaging/campaigns",
  },
  {
    id: "creator:3",
    source_id: "3",
    channel: "creator",
    kind: "barter_stay",
    title: "@wanderer creator stay",
    date: "2026-12-30",
    status: "booked",
    subtitle: "Barter stay (2026-12-30 → 2027-01-01)",
    item_id: null,
    version_id: null,
    created_by: "owner-1",
    link: "/dashboard/marketing/studio?tab=partners",
  },
];

function renderCal() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <UnifiedCalendar />
    </QueryClientProvider>,
  );
}

describe("UnifiedCalendar & IgHealthStrip", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGet.mockImplementation((url: string) => {
      if (url === "/marketing/studio/calendar/all") {
        return Promise.resolve({ data: { from_date: "2026-11-28", to_date: "2027-02-26", events: EVENTS } });
      }
      if (url === "/instagram/automations/pause") {
        return Promise.resolve({
          data: {
            paused_until: null,
            auto_paused_until: "2099-01-01T00:00:00+00:00",
            auto_pause_reason: "Rate limit hit",
            hourly_cap: 20,
            daily_cap: 150,
            warm_up: true,
            sent_last_hour: 18,
            sent_today: 75,
          },
        });
      }
      return Promise.reject(new Error(`Unexpected GET ${url}`));
    });
  });

  it("renders IG automation health strip with warmup caps and active 24h auto-pause alert", async () => {
    renderCal();
    expect(await screen.findByText("24h auto-pause active")).toBeInTheDocument();
    expect(screen.getByText("7-day warmup caps")).toBeInTheDocument();
    expect(screen.getByText("18 / 20")).toBeInTheDocument();
    expect(screen.getByText("75 / 150")).toBeInTheDocument();
  });

  it("filters events by channel and shows quick Approve on in_review posts", async () => {
    renderCal();
    expect(await screen.findByText("Monsoon misty reel")).toBeInTheDocument();
    expect(screen.getByText("Studio: NYE Broadcast")).toBeInTheDocument();
    expect(screen.getByText("@wanderer creator stay")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Approve" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /WhatsApp/i }));
    expect(screen.getByText("Studio: NYE Broadcast")).toBeInTheDocument();
    expect(screen.queryByText("Monsoon misty reel")).toBeNull();
    expect(screen.queryByText("@wanderer creator stay")).toBeNull();
  });
});
