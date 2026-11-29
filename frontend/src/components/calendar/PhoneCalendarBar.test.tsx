import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import { addMonths, startOfMonth } from "date-fns";

vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));

import { PhoneCalendarBar } from "./PhoneCalendarBar";

afterEach(cleanup);

const UNITS = [{ value: "all", label: "All vehicles" }, { value: "p1", label: "Wanderwheel 1" }, { value: "p2", label: "Wanderwheel 2" }];

function show(patch: Partial<Parameters<typeof PhoneCalendarBar>[0]> = {}) {
  const fns = { onMonth: vi.fn(), onToday: vi.fn(), onUnit: vi.fn(), onChannel: vi.fn(), onRefresh: vi.fn() };
  render(<PhoneCalendarBar monthStart={startOfMonth(new Date())} units={UNITS} unit="all" unitWord="Vehicle" channels={[]} channel=""
    shownLabel="All vehicles" shownCount={3} countWord={{ one: "trip", many: "trips" }} filtersOn={0}
    legend={[{ dot: "bg-x", label: "Direct booking" }]} rule="A trip runs from pickup to drop." newBookingHref="/dashboard/bookings/new"
    refreshing={false} {...fns} {...patch} />);
  return fns;
}

describe("PhoneCalendarBar", () => {
  it("is one row (month arrows, filter, New booking) and a line saying what is shown; no Today on this month", () => {
    const fns = show();
    fireEvent.click(screen.getByRole("button", { name: "Next month" }));
    expect(fns.onMonth).toHaveBeenCalledWith(1);
    expect(screen.getByRole("link", { name: "New booking" }).getAttribute("href")).toBe("/dashboard/bookings/new");
    expect(screen.getByRole("button", { name: /All vehicles/ }).textContent).toContain("3");
    expect(screen.queryByRole("button", { name: "Today" })).toBeNull();
    expect(screen.queryByRole("radio")).toBeNull();                       // the picker is not on the page until the sheet opens
  });

  it("offers Today on another month, and hides New booking from roles that cannot book", () => {
    const fns = show({ monthStart: addMonths(startOfMonth(new Date()), 2), newBookingHref: undefined });
    fireEvent.click(screen.getByRole("button", { name: "Today" }));
    expect(fns.onToday).toHaveBeenCalled();
    expect(screen.queryByRole("link", { name: "New booking" })).toBeNull();
  });

  it("picks the vehicle in the sheet, which also holds the colour key and Refresh; the badge counts what is on", () => {
    const fns = show({ unit: "p1", shownLabel: "Wanderwheel 1", shownCount: 1, filtersOn: 1 });
    fireEvent.click(screen.getByRole("button", { name: "Filters, 1 on" }));
    expect(screen.getByRole("radio", { name: "Wanderwheel 1" }).getAttribute("aria-checked")).toBe("true");
    fireEvent.click(screen.getByRole("radio", { name: "Wanderwheel 2" }));
    expect(fns.onUnit).toHaveBeenCalledWith("p2");
    expect(screen.getByText("Direct booking")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Refresh calendar/ }));
    expect(fns.onRefresh).toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Show 1 trip" })).toBeTruthy();
  });
});
