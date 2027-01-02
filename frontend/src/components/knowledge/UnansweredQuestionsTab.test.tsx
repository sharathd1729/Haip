import { describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { UnansweredQuestionsTab } from "./UnansweredQuestionsTab";

const getMock = vi.fn().mockResolvedValue({
  data: {
    pending_count: 1,
    items: [
      {
        id: "uq-1",
        channel: "whatsapp",
        guest_question: "Are pets allowed on the caravan?",
        occurrence_count: 3,
        sample_thread_id: "conv-1",
        suggested_answer: "Yes, small pets are welcome.",
        status: "pending",
      },
    ],
  },
});
const postMock = vi.fn().mockResolvedValue({ data: { kb_entry_id: "kb-1" } });

vi.mock("@/lib/api", () => ({
  default: {
    get: (...args: unknown[]) => getMock(...args),
    post: (...args: unknown[]) => postMock(...args),
  },
}));

vi.mock("@/components/ui/toast", () => ({
  useToast: () => ({ toast: vi.fn() }),
}));

describe("UnansweredQuestionsTab", () => {
  it("renders pre-filled answer and approves to KB in 1 click", async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <UnansweredQuestionsTab />
      </QueryClientProvider>
    );

    await waitFor(() => {
      expect(screen.getByText("Are pets allowed on the caravan?")).toBeInTheDocument();
    });
    expect(screen.getByText("Asked 3×")).toBeInTheDocument();
    expect(screen.getByDisplayValue("Yes, small pets are welcome.")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Approve & Add to KB/i }));
    await waitFor(() => {
      expect(postMock).toHaveBeenCalledWith("/kb/unanswered/uq-1/approve", {
        title: "Are pets allowed on the caravan?",
        answer: "Yes, small pets are welcome.",
        category: "faq",
        property_id: null,
      });
    });

    fireEvent.click(screen.getByRole("button", { name: /^Dismiss$/i }));
    await waitFor(() => {
      expect(postMock).toHaveBeenCalledWith("/kb/unanswered/uq-1/dismiss");
    });
  });
});
