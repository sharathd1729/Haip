import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { NodeInspector } from "./NodeInspector";
import { PlaybooksHub } from "./PlaybooksHub";
import type { PlaybookNode } from "@/lib/playbooks";

const pushMock = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: pushMock }),
}));

vi.mock("@/lib/playbooks", async () => {
  const actual = await vi.importActual<typeof import("@/lib/playbooks")>("@/lib/playbooks");
  return {
    ...actual,
    playbooksApi: {
      list: vi.fn().mockResolvedValue({ items: [], count: 0 }),
      templates: vi.fn().mockResolvedValue({
        items: [
          {
            key: "instant_lead_to_echo_call",
            name: "Instant Lead-to-Echo Call",
            category: "sales",
            trigger_type: "lead.created",
            description: "Call new Meta or Website leads within 2 minutes.",
            preview_steps: ["Lead Created", "Wait 2m", "Echo Call"],
            graph: { nodes: [], edges: [] },
          },
        ],
        count: 1,
      }),
      cloneTemplate: vi.fn().mockResolvedValue({ id: "pb-new-1" }),
      toggle: vi.fn(),
      remove: vi.fn(),
      promptGenerate: vi.fn(),
      pollPromptGenerate: vi.fn(),
    },
  };
});

describe("HAIP Playbooks UI", () => {
  it("renders template gallery and clones template on click", async () => {
    render(<PlaybooksHub />);
    await waitFor(() => {
      expect(screen.getByText("Instant Lead-to-Echo Call")).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole("button", { name: /Use Template/i }));
    await waitFor(() => {
      expect(pushMock).toHaveBeenCalledWith("/dashboard/playbooks/pb-new-1");
    });
  });

  it("edits wait node delay and stop guards in NodeInspector", () => {
    const onChange = vi.fn();
    const onDelete = vi.fn();
    const node: PlaybookNode = {
      id: "n2",
      type: "wait",
      position: { x: 100, y: 100 },
      data: { label: "Wait 15m", config: { amount: 15, unit: "minutes", stop_on_reply: false, stop_on_booked: true } },
    };
    render(<NodeInspector node={node} onChange={onChange} onDelete={onDelete} />);
    const checkbox = screen.getByLabelText(/Stop if guest replies/i);
    fireEvent.click(checkbox);
    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          config: expect.objectContaining({ stop_on_reply: true, stop_on_booked: true }),
        }),
      })
    );
    fireEvent.click(screen.getByRole("button", { name: /Remove block/i }));
    expect(onDelete).toHaveBeenCalledWith("n2");
  });
});
