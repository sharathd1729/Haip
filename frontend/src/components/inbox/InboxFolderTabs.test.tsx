import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { FolderLine, InboxFolderPicker, InboxFolderTabs } from "./InboxFolderTabs";
import { activeFilterCount, folderFromParams, folderParams, stateBadge, NO_FILTERS } from "./folders";

beforeEach(() => cleanup());

describe("Inbox folder tabs", () => {
  it("names every folder, shows icon-only channels with an accessible name, and counts in the corner", async () => {
    const onChange = vi.fn();
    render(<InboxFolderTabs value="needs_you" onChange={onChange} counts={{ needs_you: 4, ai_handling: 0, to_call_back: 2 }} />);
    expect(screen.getByRole("tab", { name: "Needs you, 4" }).getAttribute("aria-selected")).toBe("true");
    expect(screen.getByRole("tab", { name: "AI handling" })).toBeTruthy();                    // zero: no badge
    expect(screen.getByRole("tab", { name: "My WhatsApp" }).textContent).toBe("");            // a channel is its icon
    expect(screen.getByRole("tab", { name: "Other" })).toBeTruthy();
    await userEvent.click(screen.getByRole("tab", { name: "Calls, 2" }));
    expect(onChange).toHaveBeenCalledWith("calls");
  });

  it("moves with the arrow keys", () => {
    const onChange = vi.fn();
    render(<InboxFolderTabs value="done" onChange={onChange} />);
    fireEvent.keyDown(screen.getByRole("tablist"), { key: "ArrowRight" });
    expect(onChange).toHaveBeenLastCalledWith("other");
    fireEvent.keyDown(screen.getByRole("tablist"), { key: "Home" });
    expect(onChange).toHaveBeenLastCalledWith("needs_you");
  });
});

describe("phone folder picker and thin line", () => {
  it("lists every folder as a radio with counts; channel folders show the mark, not the channel word", async () => {
    const onChange = vi.fn();
    render(<InboxFolderPicker value="done" onChange={onChange} counts={{ needs_you: 14, ai_handling: 3, other: 6, to_call_back: 2 }} />);
    expect(screen.getAllByRole("radio")).toHaveLength(7);
    expect(screen.getByRole("radio", { name: "All" })).toBeTruthy();
    expect(screen.getByRole("radio", { name: "Other, 6" })).toBeTruthy();
    expect(screen.getByRole("radio", { name: "Done" }).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("radio", { name: "My WhatsApp" }).textContent).not.toMatch(/WhatsApp/);
    expect(screen.getByRole("radio", { name: "Calls, 2" }).textContent).not.toMatch(/Call/);
    await userEvent.click(screen.getByRole("radio", { name: "Needs you, 14" }));
    expect(onChange).toHaveBeenCalledWith("needs_you");
  });

  it("the thin line says what is shown and opens the sheet; no count when it is not known", async () => {
    const onOpen = vi.fn();
    render(<FolderLine folder="needs_you" count={14} onOpen={onOpen} />);
    expect(screen.getByText("Needs you")).toBeTruthy();
    expect(screen.getByText("· 14")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Folder: Needs you, 14. Change" }));
    expect(onOpen).toHaveBeenCalled();
    cleanup();
    render(<FolderLine folder="done" onOpen={onOpen} />);
    expect(screen.getByRole("button", { name: "Folder: Done. Change" })).toBeTruthy();
  });
});

describe("folder helpers", () => {
  it("builds the list params and counts active filters", () => {
    const f = { ...NO_FILTERS, owner: "mine" as const, heat: "hot" as const, needsApproval: true };
    expect(folderParams("needs_you", f)).toEqual({ folder: "needs_you", view: "mine", heat: "hot", needs_approval: true });
    expect(folderParams("done", f)).toEqual({ folder: "done", view: "mine", heat: "hot" });      // approval only inside Needs you
    expect(folderParams("all", NO_FILTERS)).toEqual({});                                         // All = no folder: every chat
    expect(activeFilterCount(f, "needs_you")).toBe(3);
    expect(activeFilterCount(f, "done")).toBe(2);
  });

  it("reads deep links, including the Reports page's ?ch=ai", () => {
    const p = (q: string) => new URLSearchParams(q);
    expect(folderFromParams(p("folder=done"))).toBe("done");
    expect(folderFromParams(p("folder=other"))).toBe("other");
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
