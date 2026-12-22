import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render, screen, cleanup, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const get = vi.fn(), put = vi.fn((..._a: unknown[]) => Promise.resolve({ data: {} }));
vi.mock("@/lib/api", () => ({ default: { get: (...a: unknown[]) => get(...a), put: (...a: unknown[]) => put(...a) } }));
vi.mock("@/components/ui/toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));

import { LeadCheck, whereLine, whyLines, type CheckRow, type LeadCheckData } from "./LeadCheck";

const row = (over: Partial<CheckRow>): CheckRow => ({
  guest_id: "g", inquiry_id: "i", name: null, state: "lead", why: "asked", kind: null, contact_type: null, place: "staff_phones", agent: "Dev",
  at: "2026-12-21T10:50:00Z", seconds: 180, quote: null, reason: null, private: false, reading: false, ...over,
});
const places = { staff_phones: "read", office_line: "talk", personal_whatsapp: "read", official_whatsapp: "asks" };
const data: LeadCheckData = {
  month: "2026-12", label: "December 2026", enabled: true, places, reads_calls: true, contacts: 5, people: 4, joined: 1, leads: 1, not_guests: 1, missed: 1, unclear: 1,
  total: 2, page: 0, example: null, rows: [
    row({ guest_id: "g1", inquiry_id: "i1", name: "Riya M.", quote: "Do you have a villa for 6 people?" }),
    row({ guest_id: "g2", inquiry_id: "i2", state: "not_guest", contact_type: "other", private: true }),
  ],
};

afterEach(cleanup);
beforeEach(() => { get.mockReset(); put.mockClear(); });

function show(over: Partial<LeadCheckData> = {}) {
  get.mockImplementation((url: string) => Promise.resolve({ data: url === "/lead-check" ? { ...data, ...over } : { enabled: true, places, recent: [] } }));
  return render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><LeadCheck /></QueryClientProvider>);
}

describe("Lead check", () => {
  it("says where someone reached you and why HAIP decided so", () => {
    expect(whereLine(row({}))).toBe("Call on Dev's phone");
    expect(whereLine(row({ state: "missed", place: "office_line" }))).toBe("Missed call, office line");
    expect(whyLines(row({ state: "missed" })).why).toBe("Becomes a lead once someone talks");
    expect(whyLines(row({ state: "unclear", quote: "Hi" })).why).toBe("HAIP reads again when they write");
    expect(whyLines(row({ state: "not_guest", kind: "personal", private: true }))).toEqual({ said: "Private, words not shown", quoted: false, why: "A personal call" });
  });

  it("corrects one person with Change", async () => {
    show();
    expect(await screen.findByText(/Do you have a villa for 6 people/)).toBeTruthy();
    expect(screen.getByText("Private, words not shown")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: /Change: Call on Dev's phone, Not a lead/ }));
    await userEvent.click(await screen.findByRole("button", { name: /A guest/ }));
    await waitFor(() => expect(put).toHaveBeenCalledWith("/leads/i2/contact-type", { contact_type: "guest" }));
  });

  it("narrows the list to one answer, and says so when the check is off", async () => {
    show({ enabled: false });
    expect(await screen.findByRole("button", { name: "Turn it on" })).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: /missed calls, nobody talked/ }));
    await waitFor(() => expect(get).toHaveBeenCalledWith("/lead-check", { params: { show: "missed", page: 0 } }));
  });
});
