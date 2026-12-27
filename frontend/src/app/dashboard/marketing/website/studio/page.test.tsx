import "@testing-library/jest-dom/vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mockSave = vi.fn();
const mockPost = vi.fn();
const mockRefetch = vi.fn();

vi.mock("next/link", () => ({
  default: ({ href, children, ...p }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...p}>{children}</a>
  ),
}));
vi.mock("next-auth/react", () => ({
  useSession: () => ({ data: { user: { id: "u1", role: "owner" } } }),
}));
vi.mock("@/lib/api", () => ({
  default: { post: (url: string, body?: unknown) => mockPost(url, body) },
}));
vi.mock("@/lib/website", () => ({
  webApi: {
    site: () => Promise.resolve({ id: "s1", name: "Hilltop", url: "https://hilltop.example" }),
    draft: () =>
      Promise.resolve({
        version: { id: "v1", number: 1, sha256: "abc123", status: "draft" },
        doc: { spec_version: 1, site: { name: "Hilltop" }, pages: [] }, // legacy v1 draft
      }),
    live: () => Promise.resolve(null),
    media: () => Promise.resolve([]),
    save: (...args: unknown[]) => mockSave(...args),
  },
  webError: (_e: unknown, fallback: string) => fallback,
}));
vi.mock("@/components/website/design/PuckDesignStudio", () => ({
  PuckDesignStudio: ({ onSave }: { onSave: (doc: unknown) => Promise<void> }) => (
    <button
      type="button"
      onClick={() => {
        onSave({ spec_version: 2, engine: "puck-design" }).catch(() => {});
      }}
    >
      Trigger Save
    </button>
  ),
}));

import WebsiteStudioPage from "./page";

describe("WebsiteStudioPage legacy draft guard", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockPost.mockResolvedValue({ data: { draftId: "v2-new" } });
    mockRefetch.mockResolvedValue({});
  });

  it("shows non-destructive banner and blocks silent overwrite of legacy drafts", async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <WebsiteStudioPage />
      </QueryClientProvider>,
    );

    expect(await screen.findByTestId("legacy-draft-banner")).toBeInTheDocument();
    expect(screen.getByText(/Legacy draft detected/i)).toBeInTheDocument();

    // Attempting to save while legacy draft is active MUST NOT call webApi.save
    fireEvent.click(screen.getByRole("button", { name: "Trigger Save" }));
    await waitFor(() => expect(mockSave).not.toHaveBeenCalled());

    // Explicit convert creates a NEW v2 draft via /website/generate
    fireEvent.click(screen.getByRole("button", { name: /Convert to new v2 draft/i }));
    await waitFor(() => expect(mockPost).toHaveBeenCalledWith("/website/generate", { preserveDesign: false }));
  });
});
