import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { ErrorState } from "./ErrorState";

describe("ErrorState", () => {
  it("shows the title and detail and calls onRetry", () => {
    const retry = vi.fn();
    render(<ErrorState title="Invoices did not load" detail="Your history is safe." onRetry={retry} />);
    expect(screen.getByRole("alert").textContent).toContain("Invoices did not load");
    expect(screen.getByText("Your history is safe.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /retry/i }));
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it("has no Retry button without onRetry, and disables it while retrying", () => {
    const { rerender } = render(<ErrorState inline title="x" />);
    expect(screen.queryByRole("button")).toBeNull();
    rerender(<ErrorState inline title="x" onRetry={() => {}} retrying />);
    expect(screen.getByRole("button", { name: /retry/i })).toHaveProperty("disabled", true);
  });
});
