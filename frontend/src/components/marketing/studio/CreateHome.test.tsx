import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

let fail = new Set<string>();
const data: Record<string, unknown> = {
  "/marketing/studio/radar": { top: [{ theme: "Long weekend escape", kind: "festival", dates: { from: "2027-01-23", to: "2027-01-26" }, score: 80, shoot_by: "2027-01-10",
    evidence: [{ kind: "google", text: "3 Google signals in 30 days" }, { kind: "own", text: "27 guest messages in 60 days mention it" }] }] },
  "/marketing/studio/content": [{ id: "c1", kind: "reel", channel: "instagram", title: "Forest weekend reel", status: "in_review" }],
  "/marketing/studio/media": [],
  "/marketing/studio/approvals": { count: 3, items: [] },
  "/instagram/automations/pause": null,
};
vi.mock("next/link", () => ({ default: ({ href, children, ...p }: { href: string; children: React.ReactNode }) => <a href={href} {...p}>{children}</a> }));
vi.mock("@/lib/api", () => ({ default: { get: (url: string) => (fail.has(url) ? Promise.reject(new Error("boom")) : Promise.resolve({ data: data[url] })) } }));
vi.mock("@/lib/segments", () => ({ useSegment: () => ({ unit: { one: "stay" } }) }));
vi.mock("./ContentDrawer", () => ({ ContentDrawer: () => null }));

import { CreateHome } from "./CreateHome";

const renderHome = () => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}><CreateHome onOpenTab={() => {}} /></QueryClientProvider>);
};

describe("CreateHome", () => {
  it("shows the idea with guests first, what is on the table and the waiting count", async () => {
    fail = new Set();
    renderHome();
    expect(await screen.findByText("Long weekend escape")).toBeTruthy();
    expect(screen.getByText(/27 guest messages/)).toBeTruthy();
    expect(screen.getByText("Forest weekend reel")).toBeTruthy();
    expect(await screen.findByText("Check the 3 waiting for you")).toBeTruthy();
  });

  it("says so, with Retry, when ideas, posts or the approval count fail to load", async () => {
    fail = new Set(["/marketing/studio/radar", "/marketing/studio/content", "/marketing/studio/approvals"]);
    renderHome();
    await waitFor(() => expect(screen.getAllByRole("alert").length).toBe(3));
    expect(screen.getAllByText("Retry").length).toBe(3);
    expect(screen.queryByText("Nothing on the table yet")).toBeNull();
    expect(screen.queryByText("No ideas yet")).toBeNull();
  });
});
