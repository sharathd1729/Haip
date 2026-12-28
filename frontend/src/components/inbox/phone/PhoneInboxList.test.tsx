import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: { name: "Asha", role: "concierge" } } }) }));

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
    conversations: CONVS, isLoading: false, folder: "needs_you" as const, shownCount: 4,
    filterCount: 0, onOpenFilters: vi.fn(), onSelect: vi.fn(), ...over,
  };
  render(<PhoneInboxList {...props} />);
  return props;
}

beforeEach(() => cleanup());

describe("Phone Inbox list", () => {
  it("says who acts next in a pill, shows unread, no stage chip, and each row opens its chat", async () => {
    const p = renderIt();
    const late = screen.getByText(/^Needs you · /);                                    // c1 waited 90 min
    expect(late.className).toContain("accent");
    expect(screen.getByText("Draft to check")).toBeTruthy();
    expect(screen.getByText("Waiting on guest")).toBeTruthy();
    expect(screen.getByText("HAIP is replying")).toBeTruthy();
    expect(screen.getByRole("img", { name: "2 new" })).toBeTruthy();
    expect(screen.queryByText("Site visit")).toBeNull();
    expect(screen.getByText("HAIP draft ready to check")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Shubham, open chat" }));
    expect(p.onSelect).toHaveBeenCalledWith("c2");
    await userEvent.click(screen.getByRole("button", { name: "Anita, open chat" }));
    expect(p.onSelect).toHaveBeenLastCalledWith("c3");
  });

  it("tags a chat on the business number, and only that one", () => {
    renderIt({ conversations: [conv("b"), conv("p", { source: "personal_bridge" }), conv("i", { channel: "instagram" })] });
    expect(screen.getAllByText("Business")).toHaveLength(1);
    expect(screen.getAllByRole("img", { name: "Personal WhatsApp" })).toHaveLength(1);
  });

  it("has ONE row (search + filters) under the app's own header, no folder tabs, and one line that names the folder", async () => {
    const p = renderIt({ filterCount: 2, late: 1 });
    expect(screen.queryByRole("tablist")).toBeNull();
    const row = screen.getByRole("searchbox", { name: "Search chats" }).closest(".haip-phone-row") as HTMLElement;
    expect(row).toBeTruthy();
    expect(row.querySelectorAll("button[aria-label='Filters, 2 on']")).toHaveLength(1);
    expect(screen.getByText("1 late")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Folder: Needs you, 4. Change" }));
    await userEvent.click(screen.getByRole("button", { name: "Filters, 2 on" }));
    expect(p.onOpenFilters).toHaveBeenCalledTimes(2);
  });

  it("searches loaded chats and has loading, empty and error states that say what to do", async () => {
    renderIt();
    await userEvent.type(screen.getByRole("searchbox", { name: "Search chats" }), "zzz");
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
