import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const get = vi.fn(), put = vi.fn((..._a: unknown[]) => Promise.resolve({ data: {} })), post = vi.fn((..._a: unknown[]) => Promise.resolve({ data: {} }));
vi.mock("@/lib/api", () => ({ default: { get: (...a: unknown[]) => get(...a), put: (...a: unknown[]) => put(...a), post: (...a: unknown[]) => post(...a) } }));
vi.mock("@/components/ui/toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));

import { LeadSources, adLinesResult, previewLine, type SourceSettings } from "./LeadSources";

const settings: SourceSettings = {
  sources: [{ key: "campaign", name: "Campaign", rules: ["ad"] }, { key: "calls", name: "Calls", rules: ["call"] }],
  ad_lines: [], rules: [{ key: "ad", label: "An ad was clicked" }, { key: "call", label: "The first contact was a phone call" }, { key: "airbnb", label: "Came from Airbnb" }],
};

function wrap(ui: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}
afterEach(() => { cleanup(); put.mockClear(); });

describe("Lead sources", () => {
  it("says what a change does", () => {
    expect(previewLine({ key: "g", name: "G", count: 8, moved_from: [{ name: "Website", count: 6 }] })).toBe("8 leads this month match. 6 of them are under Website now and will move here.");
    expect(adLinesResult(1, 0)).toBe("1 past chat now counts as ad leads.");
  });

  it("adds a source from the ready ones and saves it at the end of the list", async () => {
    get.mockResolvedValue({ data: settings });
    post.mockResolvedValue({ data: { sources: [{ key: "campaign", name: "Campaign", count: 2, moved_from: [] }], not_sorted: 0 } });
    wrap(<LeadSources onBack={vi.fn()} />);
    await userEvent.click(await screen.findByRole("button", { name: "Add Airbnb" }));
    await userEvent.click(screen.getByRole("button", { name: "Save source" }));
    await waitFor(() => expect(put).toHaveBeenCalledWith("/reports/lead-source-daily/settings", {
      sources: [...settings.sources, { key: "", name: "Airbnb", rules: ["airbnb"] }],
    }));
  });

  it("moves a source up and removes one", async () => {
    get.mockResolvedValue({ data: settings });
    wrap(<LeadSources onBack={vi.fn()} />);
    await userEvent.click(await screen.findByRole("button", { name: "Edit Calls" }));
    await userEvent.click(screen.getByRole("button", { name: "Move up" }));
    await waitFor(() => expect(put).toHaveBeenCalledWith("/reports/lead-source-daily/settings", { sources: [settings.sources[1], settings.sources[0]] }));
  });
});
