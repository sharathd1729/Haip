import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render, screen, cleanup, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const get = vi.fn();
const put = vi.fn((url: string, body: Record<string, unknown>) =>
  Promise.resolve({ data: url.startsWith("/ai-guest-check") ? { ...cfg, ...body } : {} }));
vi.mock("@/lib/api", () => ({
  default: { get: (...a: unknown[]) => get(...a), put: (url: string, body: Record<string, unknown>) => put(url, body) },
}));
vi.mock("@/components/ui/toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));

import { AiGuestCheckCard } from "./AiGuestCheckCard";

const cfg = {
  enabled: false,
  recent: [{ guest_id: "g1", inquiry_id: "i1", name: "Gas supplier", kind: "vendor", label: "Vendor or another business",
             reason: "Talks about weekly cylinder deliveries.", at: "2026-12-13T10:00:00Z" }],
};

afterEach(cleanup);
beforeEach(() => { get.mockReset(); put.mockClear(); });

function show(data = cfg) {
  get.mockResolvedValue({ data });
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}><AiGuestCheckCard /></QueryClientProvider>);
}

describe("AI guest check card", () => {
  it("turns the check on with one tap", async () => {
    show();
    await userEvent.click(await screen.findByRole("checkbox", { name: /Take non-guests off the leads/ }));
    await waitFor(() => expect(put).toHaveBeenCalledWith("/ai-guest-check/settings", { enabled: true }));
  });

  it("lists who was taken off with the reason and puts them back as a guest", async () => {
    show();
    expect(await screen.findByText("Talks about weekly cylinder deliveries.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Gas supplier" }).getAttribute("href")).toBe("/dashboard/leads/i1");
    await userEvent.click(screen.getByRole("button", { name: "This is a guest" }));
    await waitFor(() => expect(put).toHaveBeenCalledWith("/leads/i1/contact-type", { contact_type: "guest" }));
  });

  it("says nobody yet when the list is empty", async () => {
    show({ enabled: true, recent: [] });
    expect(await screen.findByText("Nobody yet.")).toBeTruthy();
  });
});
