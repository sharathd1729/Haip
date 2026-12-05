import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { InboxFolderTabs } from "./InboxFolderTabs";
import { activeFilterCount, folderFromParams, folderParams, stateBadge, NO_FILTERS } from "./folders";

beforeEach(() => cleanup());

describe("Inbox folder tabs", () => {
  it("names every folder, shows icon-only channels with an accessible name, and counts in the corner", async () => {
    const onChange = vi.fn();
    render(<InboxFolderTabs value="needs_you" onChange={onChange} counts={{ needs_you: 4, ai_handling: 0, to_call_back: 2 }} />);
    expect(screen.getByRole("tab", { name: "Needs you, 4" }).getAttribute("aria-selected")).toBe("true");
    expect(screen.getByRole("tab", { name: "AI handling" })).toBeTruthy();                    // zero: no badge
    expect(screen.getByRole("tab", { name: "My WhatsApp" }).textContent).toBe("");            // a channel is its icon
    await userEvent.click(screen.getByRole("tab", { name: "Calls, 2" }));
    expect(onChange).toHaveBeenCalledWith("calls");
  });

  it("moves with the arrow keys", () => {
    const onChange = vi.fn();
    render(<InboxFolderTabs value="done" onChange={onChange} />);
    fireEvent.keyDown(screen.getByRole("tablist"), { key: "ArrowRight" });
    expect(onChange).toHaveBeenLastCalledWith("calls");
    fireEvent.keyDown(screen.getByRole("tablist"), { key: "Home" });
    expect(onChange).toHaveBeenLastCalledWith("needs_you");
  });
});

describe("folder helpers", () => {
  it("builds the list params and counts active filters", () => {
    const f = { ...NO_FILTERS, owner: "mine" as const, heat: "hot" as const, needsApproval: true };
    expect(folderParams("needs_you", f)).toEqual({ folder: "needs_you", view: "mine", heat: "hot", needs_approval: true });
    expect(folderParams("done", f)).toEqual({ folder: "done", view: "mine", heat: "hot" });      // approval only inside Needs you
    expect(activeFilterCount(f, "needs_you")).toBe(3);
    expect(activeFilterCount(f, "done")).toBe(2);
  });

  it("reads deep links, including the Reports page's ?ch=ai", () => {
    const p = (q: string) => new URLSearchParams(q);
    expect(folderFromParams(p("folder=done"))).toBe("done");
    expect(folderFromParams(p("ch=ai"))).toBe("ai_handling");
    expect(folderFromParams(p("folder=nope"))).toBeNull();
  });

  it("badges who acts next", () => {
    expect(stateBadge({ inbox_state: "ai", status: "open" })).toEqual({ label: "AI", tone: "info" });
    expect(stateBadge({ inbox_state: "waiting", status: "open" })?.label).toBe("Waiting on guest");
    expect(stateBadge({ inbox_state: "needs_you", status: "open", is_waiting_reply: true, waiting_since: new Date(Date.now() - 5 * 60_000).toISOString() })?.tone).toBe("warning");
    expect(stateBadge({ inbox_state: "done", status: "resolved" })?.label).toBe("Resolved");
  });
});
