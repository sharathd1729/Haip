import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, cleanup, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";

const get = vi.fn();
const put = vi.fn();
vi.mock("@/lib/api", () => ({ default: { get: (...a: unknown[]) => get(...a), put: (...a: unknown[]) => put(...a) } }));
vi.mock("@/components/ui/toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => <a href={href} {...rest}>{children}</a> }));

import { NumberCheckCard, NumberChecksPanel, numberCheckLine, type NumberCheck } from "./NumberCheck";

const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
const check = (extra: Partial<NumberCheck> = {}): NumberCheck =>
  ({ guest_id: "g1", inquiry_id: "i1", name: null, number_end: "4321", direction: "outbound", last_call_at: ago(120), calls: 1, ...extra });

function wrap(ui: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

beforeEach(() => { cleanup(); get.mockReset(); put.mockReset().mockResolvedValue({ data: {} }); });

describe("is this a lead?", () => {
  it("says which way the unanswered call went", () => {
    expect(numberCheckLine(check())).toBe("You called, no one picked up · 2h ago");
    expect(numberCheckLine(check({ direction: "inbound", calls: 3, last_call_at: ago(5) }))).toBe("They called, nobody answered (3 calls) · 5m ago");
  });

  it("keeps the person as a lead on Yes", async () => {
    wrap(<NumberCheckCard inquiryId="i1" check={check()} canEdit />);
    expect(screen.getByText(/counts as a lead/)).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Yes, a lead" }));
    await waitFor(() => expect(put).toHaveBeenCalledWith("/leads/i1/contact-type", { contact_type: "guest" }));
  });

  it("asks who it is before taking them off the leads", async () => {
    wrap(<NumberCheckCard inquiryId="i1" check={check()} canEdit />);
    await userEvent.click(screen.getByRole("button", { name: "Not a lead" }));
    expect(put).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "A supplier or business" }));
    await waitFor(() => expect(put).toHaveBeenCalledWith("/leads/i1/contact-type", { contact_type: "vendor" }));
  });

  it("shows no buttons to someone who cannot edit, and nothing when there is no question", () => {
    const { container } = wrap(<><NumberCheckCard inquiryId="i1" check={check()} canEdit={false} /><NumberCheckCard inquiryId="i2" check={null} canEdit /></>);
    expect(screen.queryByRole("button")).toBeNull();
    expect(container.querySelectorAll('[role="status"]').length).toBe(1);
  });

  it("lists My day's numbers by name or last 4 digits, scoped to mine", async () => {
    get.mockResolvedValue({ data: { count: 2, items: [check(), check({ guest_id: "g2", inquiry_id: "i2", name: "Ravi", direction: "inbound" })] } });
    wrap(<NumberChecksPanel mineOnly />);
    expect(await screen.findByText("Is this a lead? (2)")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Number ending 4321" }).getAttribute("href")).toBe("/dashboard/leads/i1");
    expect(screen.getByRole("link", { name: "Ravi" })).toBeTruthy();
    expect(get).toHaveBeenCalledWith("/work-queue/number-checks", { params: { mine_only: true } });
  });

  it("renders nothing when there is nothing to check", async () => {
    get.mockResolvedValue({ data: { count: 0, items: [] } });
    const { container } = wrap(<NumberChecksPanel />);
    await waitFor(() => expect(get).toHaveBeenCalled());
    expect(container.textContent).toBe("");
  });
});
