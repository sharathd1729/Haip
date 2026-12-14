import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import { useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { FilterControls, LeadsFilterBar, filterChips, type LeadsFilters } from "./LeadsFilterBar";

afterEach(cleanup);
vi.mock("@/lib/api", () => ({ api: { get: vi.fn(() => Promise.resolve({ data: [] })) } }));
const wrap = (ui: React.ReactElement) => render(<QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>);

function Harness({ onFilters }: { onFilters: (f: LeadsFilters) => void }) {
  const [filters, setFilters] = useState<LeadsFilters>({});
  const set = (patch: Partial<LeadsFilters>) => { const next = { ...filters, ...patch }; setFilters(next); onFilters(next); };
  return <FilterControls filters={filters} set={set} clearAll={() => setFilters({})} activeCount={0} users={[]} properties={[]} layout="row" />;
}

const checkInSelect = () => screen.getAllByRole("combobox").find(s => s.querySelector("option")?.textContent === "Check-in date")!;

describe("check-in date filter", () => {
  it("looks ahead: next 7, 14 and 30 days, or a custom range", () => {
    wrap(<Harness onFilters={() => {}} />);
    const labels = [...checkInSelect().querySelectorAll("option")].map(o => o.textContent);
    expect(labels).toEqual(["Check-in date", "Next 7 days", "Next 14 days", "Next 30 days", "Custom range…"]);
  });

  it("custom range asks for the two dates and keeps them", () => {
    const seen = vi.fn();
    wrap(<Harness onFilters={seen} />);
    expect(screen.queryByLabelText(/Check-in from/)).toBeNull();
    fireEvent.change(checkInSelect(), { target: { value: "custom" } });
    fireEvent.change(screen.getByLabelText(/Check-in from/), { target: { value: "2026-12-20" } });
    fireEvent.change(screen.getByLabelText(/Check-in to/), { target: { value: "2026-12-31" } });
    expect(seen).toHaveBeenLastCalledWith({ checkin_date_preset: "custom", checkin_date_from: "2026-12-20", checkin_date_to: "2026-12-31" });
    fireEvent.change(checkInSelect(), { target: { value: "next_30d" } });         // a named range drops the typed dates
    expect(seen).toHaveBeenLastCalledWith({ checkin_date_preset: "next_30d", checkin_date_from: undefined, checkin_date_to: undefined });
    expect(screen.queryByLabelText(/Check-in from/)).toBeNull();
  });
});

describe("filters on, as chips", () => {
  it("says each filter in plain words", () => {
    const chips = filterChips(
      { checkin_date_preset: "next_30d", enquiry_date_preset: "custom", date_from: "2026-12-01", date_to: "2026-12-13", assigned_to: "u1", came_from: "paid" },
      [{ id: "u1", name: "Priyanka" }],
    ).map(c => c.label);
    expect(chips).toEqual(["Enquiry: 1 Dec – 13 Dec", "Check-in: Next 30 days", "Came from: Paid ad", "Owner: Priyanka"]);
    expect(filterChips({})).toEqual([]);
  });

  it("removes one filter with its chip, and the panel closes on Escape, outside click or Done", () => {
    const onChange = vi.fn(), onClose = vi.fn();
    const filters: LeadsFilters = { checkin_date_preset: "custom", checkin_date_from: "2026-12-20", checkin_date_to: "2026-12-31", source: "meta_ig" };
    const { rerender } = wrap(<LeadsFilterBar filters={filters} onChange={onChange} desktopOpen={false} onClose={onClose} />);
    fireEvent.click(screen.getByRole("button", { name: /Remove Check-in: 20 Dec – 31 Dec/ }));
    expect(onChange).toHaveBeenLastCalledWith({ source: "meta_ig", checkin_date_preset: undefined, checkin_date_from: undefined, checkin_date_to: undefined });
    expect(screen.queryByRole("dialog", { name: "Filters" })).toBeNull();

    rerender(<QueryClientProvider client={new QueryClient()}><LeadsFilterBar filters={filters} onChange={onChange} desktopOpen onClose={onClose} /></QueryClientProvider>);
    const panel = screen.getByRole("dialog", { name: "Filters" });
    fireEvent.mouseDown(panel);                                   // inside: stays open
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(document, { key: "Escape" });
    fireEvent.mouseDown(document.body);
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(onClose).toHaveBeenCalledTimes(3);
  });
});
