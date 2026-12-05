import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PhoneInboxList } from "./PhoneInboxList";
import type { ConversationSummary } from "@/store/inbox";

const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
function conv(id: string, patch: Partial<ConversationSummary> = {}): ConversationSummary {
  return { id, guest_name: "Chandu", guest_phone: "+919800000001", channel: "whatsapp", last_message: "Talk to us", last_message_at: ago(30),
    unread_count: 0, has_ai_draft: false, status: "open", is_waiting_reply: false, ...patch };
}
const CONVS = [
  conv("c1", { is_waiting_reply: true, waiting_since: ago(90), unread_count: 2, inbox_state: "needs_you", stage_label: "Site visit" }),
  conv("c2", { guest_name: "Shubham", has_ai_draft: true, last_message: "A multi-day trip to Mysore?", inbox_state: "needs_you" }),
  conv("c3", { guest_name: "Anita", last_message: "You: Sending the Coorg plan now", inbox_state: "waiting" }),
  conv("c4", { guest_name: "Ravi", inbox_state: "ai" }),
];

function renderIt(over: Partial<Parameters<typeof PhoneInboxList>[0]> = {}) {
  const props = {
    conversations: CONVS, isLoading: false, folder: "needs_you" as const, tabs: <div>folder tabs</div>,
    filterCount: 0, onOpenFilters: vi.fn(), onSelect: vi.fn(), ...over,
  };
  render(<PhoneInboxList {...props} />);
  return props;
}

beforeEach(() => cleanup());

describe("Phone Inbox list", () => {
  it("badges who acts next, shows unread, no stage chip, and a Review button that only opens the thread", async () => {
    const p = renderIt();
    expect(screen.getAllByText("Needs you")[0].className).toContain("danger");     // waited 90 min
    expect(screen.getByText("Waiting on guest")).toBeTruthy();
    expect(screen.getByText("AI")).toBeTruthy();
    expect(screen.getByText("2 new")).toBeTruthy();
    expect(screen.queryByText("Site visit")).toBeNull();
    expect(screen.getByText("AI draft ready to review")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Review the AI draft for Shubham" }));
    expect(p.onSelect).toHaveBeenCalledWith("c2");
    await userEvent.click(screen.getByRole("button", { name: "Anita, open chat" }));
    expect(p.onSelect).toHaveBeenLastCalledWith("c3");
  });

  it("puts the folder control under the search row and opens the filter sheet from one button with a count badge", async () => {
    const p = renderIt({ filterCount: 2 });
    expect(screen.getByText("folder tabs")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Filters, 2 on" }));
    expect(p.onOpenFilters).toHaveBeenCalled();
  });

  it("searches loaded chats and has loading, empty and error states that say what to do", async () => {
    renderIt();
    await userEvent.type(screen.getByRole("textbox", { name: "Search chats" }), "zzz");
    expect(screen.getByText("No chats match")).toBeTruthy();
    cleanup();
    renderIt({ isLoading: true });
    expect(document.querySelector("[aria-busy=true]")).toBeTruthy();
    cleanup();
    renderIt({ conversations: [], folder: "ai_handling" });
    expect(screen.getByText("The AI is not replying to anyone right now")).toBeTruthy();
    cleanup();
    const onRetry = vi.fn();
    renderIt({ isError: true, onRetry });
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(onRetry).toHaveBeenCalled();
  });
});
