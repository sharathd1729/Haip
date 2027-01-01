import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { PromptEditBar } from "./PromptEditBar";
import type { ItineraryDraft } from "@/lib/itinerary";

describe("PromptEditBar", () => {
  it("dispatches async job, polls until ready, and emits updated itinerary", async () => {
    const updatedDraft = {
      title: "Udupi Coastal Escape",
      subtitle: "Updated",
      route_label: "Bengaluru → Udupi → Bengaluru",
      departure_date: "",
      duration_days: 3,
      guest_count: 4,
      caravan_key: "black-ratha",
      caravan_name: "Black Ratha — Recreate",
      stops: [],
      route_geometry: null,
      days: [],
      selected_kits: ["entertainment"],
      pricing_overrides: {
        include_second_driver: false,
        include_parking_estimate: false,
        discount_amount: 0,
        discount_label: "",
        day_rates: {},
      },
      custom_notes: {
        stay_type: "partner_estate" as const,
        stay_parking_note: "",
        interstate_permit: false,
        interstate_note: "",
        jlr_applicable: false,
        jlr_note: "",
        negotiable_note: "",
        show_negotiable: false,
        prepared_by: "",
        footer_note: "",
      },
      computed_quote: {} as ItineraryDraft["computed_quote"],
      config_snapshot: {} as ItineraryDraft["config_snapshot"],
    };

    const onStartJob = vi.fn().mockResolvedValue({ job_id: "job-123" });
    const onPollJob = vi
      .fn()
      .mockResolvedValueOnce({ status: "pending" })
      .mockResolvedValueOnce({ status: "ready", summary: "Added Entertainment kit", itinerary: updatedDraft });
    const onApplied = vi.fn();

    render(<PromptEditBar onStartJob={onStartJob} onPollJob={onPollJob} onApplied={onApplied} />);

    const input = screen.getByPlaceholderText(/Make Day 2 kid-friendly/i);
    fireEvent.change(input, { target: { value: "Add Entertainment kit" } });
    fireEvent.click(screen.getByRole("button", { name: /Apply Edit/i }));

    await waitFor(
      () => {
        expect(onApplied).toHaveBeenCalledWith(updatedDraft, "Added Entertainment kit");
      },
      { timeout: 5000 }
    );
    expect(onStartJob).toHaveBeenCalledWith("Add Entertainment kit");
    expect(onPollJob).toHaveBeenCalledWith("job-123");
  });
});
