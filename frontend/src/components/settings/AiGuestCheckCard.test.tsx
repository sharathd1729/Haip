import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render, screen, cleanup, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const get = vi.fn();
const post = vi.fn((_url: string, body: { apply: boolean }) =>
  Promise.resolve({ data: { checked: 100, stay: 70, missed: 20, unclear: 10, applied: body.apply } }));
const put = vi.fn((url: string, body: Record<string, unknown>) =>
  Promise.resolve({ data: url.startsWith("/ai-guest-check") ? { ...cfg, ...body } : {} }));
vi.mock("@/lib/api", () => ({
  default: { get: (...a: unknown[]) => get(...a), put: (url: string, body: Record<string, unknown>) => put(url, body),
             post: (url: string, body: { apply: boolean }) => post(url, body) },
}));
vi.mock("@/components/ui/toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));

import { AiGuestCheckCard } from "./AiGuestCheckCard";

const cfg = {
  enabled: false,
  places: { staff_phones: "read", office_line: "talk", personal_whatsapp: "read", official_whatsapp: "asks" },
  recent: [{ guest_id: "g1", inquiry_id: "i1", name: "Gas supplier", kind: "vendor", label: "Vendor or another business",
             reason: "Talks about weekly cylinder deliveries.", at: "2026-12-13T10:00:00Z" }],
};

afterEach(cleanup);
beforeEach(() => { get.mockReset(); put.mockClear(); post.mockClear(); });

function show(data = cfg) {
  get.mockResolvedValue({ data });
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}><AiGuestCheckCard /></QueryClientProvider>);
}

describe("AI guest check card", () => {
  it("turns the check on with one tap", async () => {
    show();
    await userEvent.click(await screen.findByRole("checkbox", { name: /Check every new number before it counts/ }));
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
    show({ ...cfg, enabled: true, recent: [] });
    expect(await screen.findByText("Nobody yet.")).toBeTruthy();
  });

  it("saves the rule for one line", async () => {
    show({ ...cfg, enabled: true });
    await userEvent.selectOptions(await screen.findByRole("combobox", { name: "Calls on the office line" }), "read");
    await waitFor(() => expect(put).toHaveBeenCalledWith("/ai-guest-check/settings", { enabled: true, places: { office_line: "read" } }));
  });

  it("shows what would change before it takes anybody off the count", async () => {
    show({ ...cfg, enabled: true });
    await userEvent.click(await screen.findByRole("button", { name: /Check leads since 1/ }));
    expect(await screen.findByText(/Of 100 leads, 70 stay/)).toBeTruthy();
    expect(post.mock.calls.map(c => c[1].apply)).toEqual([false]);
    await userEvent.click(screen.getByRole("button", { name: "Take 30 off the count" }));
    expect(await screen.findByText(/30 came off the count/)).toBeTruthy();
    expect(post.mock.calls.map(c => c[1].apply)).toEqual([false, true]);
  });
});
