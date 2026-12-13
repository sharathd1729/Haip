import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render, screen, cleanup, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const get = vi.fn();
const put = vi.fn((_url: string, body: Record<string, unknown>) => Promise.resolve({ data: { ...rule, ...body, chosen: true } }));
vi.mock("@/lib/api", () => ({
  default: {
    get: (...a: unknown[]) => get(...a),
    put: (url: string, body: Record<string, unknown>) => put(url, body),
  },
}));
vi.mock("@/components/ui/toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock("@/components/settings/DailyLeadEmailCard", () => ({ DailyLeadEmailCard: () => null }));
vi.mock("@/components/settings/AiGuestCheckCard", () => ({ AiGuestCheckCard: () => null }));

import LeadRulesPage from "./page";

const rule = {
  enabled: true, chosen: false, require_name: false, require_phone: true, require_check_in: true, require_location: false,
  allowed_locations: [], location_field: "guest_location",
  location_fields: [{ value: "guest_location", label: "Guest location" }],
};

afterEach(cleanup);
beforeEach(() => { get.mockReset(); put.mockClear(); });

function show(data = rule) {
  get.mockResolvedValue({ data });
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}><LeadRulesPage /></QueryClientProvider>);
}

describe("Lead rules", () => {
  it("always needs a phone and says when HAIP's defaults are in use", async () => {
    show();
    const phone = await screen.findByRole("checkbox", { name: /Has a phone number/ }) as HTMLInputElement;
    expect(phone.checked).toBe(true);
    expect(phone.disabled).toBe(true);
    expect(screen.getByText(/HAIP.s defaults are in use/)).toBeTruthy();
    expect(screen.queryByText("Use the automatic rule")).toBeNull();
  });

  it("saves the client's choices and never sends a phone or on/off switch", async () => {
    show();
    await userEvent.click(await screen.findByRole("checkbox", { name: /Needs a check-in or travel date/ }));
    await userEvent.click(screen.getByRole("checkbox", { name: /Needs a name/ }));
    await userEvent.click(screen.getByRole("button", { name: /Save rule/ }));
    await waitFor(() => expect(put).toHaveBeenCalled());
    const [url, body] = put.mock.calls[0];
    expect(url).toBe("/lead-validity/settings");
    expect(body).toMatchObject({ require_check_in: false, require_name: true });
    expect(body).not.toHaveProperty("require_phone");
    expect(body).not.toHaveProperty("enabled");
  });

  it("hides the defaults note once the client has chosen", async () => {
    show({ ...rule, chosen: true });
    await screen.findByRole("checkbox", { name: /Has a phone number/ });
    expect(screen.queryByText(/HAIP.s defaults are in use/)).toBeNull();
  });
});
