import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import { LoadFailed, loadFailureText, failedText } from "./page";

afterEach(cleanup);
const err = (status?: number, detail?: unknown) => (status === undefined ? new Error("Network Error") : { response: { status, data: { detail } } });

describe("a failed load is never shown as 'nothing here'", () => {
  it("says why, by what the server answered", () => {
    expect(loadFailureText("your team", err(403))).toMatchObject({ title: "You don't have access to your team", retry: false });
    expect(loadFailureText("your team", err(401))).toMatchObject({ title: "You've been signed out", retry: false });
    expect(loadFailureText("your team", err())).toMatchObject({ title: "Couldn't load your team", retry: true });
    expect(loadFailureText("your team", err(500)).hint).toBe("The server answered with an error (500). Try again in a moment.");
  });

  it("offers Try again only when trying again can help", () => {
    const retry = vi.fn();
    const { unmount } = render(<LoadFailed what="your API keys" error={err(503)} onRetry={retry} />);
    expect(screen.getByRole("alert").textContent).toContain("Couldn't load your API keys");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(retry).toHaveBeenCalled();
    unmount();
    render(<LoadFailed what="your API keys" error={err(403)} onRetry={retry} />);
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("a failed save uses the server's own words when it gave some", () => {
    expect(failedText(err(422, "That name is taken."), "Try again.")).toBe("That name is taken.");
    expect(failedText(err(500), "Try again.")).toBe("Try again.");
  });
});
