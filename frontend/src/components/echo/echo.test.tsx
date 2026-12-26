import { render, screen, fireEvent } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AgentCard } from "./AgentCard";
import { ToolToggleRow } from "./ToolToggleRow";
import { Waveform } from "./Waveform";
import { TranscriptInspector } from "./TranscriptInspector";
import type { EchoCallDetail, EchoFleetAgent } from "@/lib/echo";

describe("Echo components", () => {
  it("renders not-set-up Fleet cards with disabled Set up button", () => {
    const agent: EchoFleetAgent = {
      key: "concierge",
      label: "Echo Concierge",
      state: "not_set_up",
      enabled: false,
      gear: "manual",
      vobiz_number: "",
      escalation_number: "",
      voice: { name: "", language: "", status: "none" },
      calls_24h: 0,
      escalations_24h: 0,
      last_call_at: null,
      hourly_24h: [],
    };
    render(<AgentCard agent={agent} />);
    expect(screen.getByText("Echo Concierge is not set up yet")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Set up" })).toHaveProperty("disabled", true);
  });

  it("renders ToolToggleRow switch and dependency note", () => {
    const onToggle = vi.fn();
    render(
      <ToolToggleRow
        tool={{ key: "availability_quote", label: "Check availability & quote", why: "Reads live pricing.", enabled: false }}
        onToggle={onToggle}
        note="Negotiate and Send hold link were turned off too."
      />,
    );
    fireEvent.click(screen.getByRole("switch", { name: "Check availability & quote" }));
    expect(onToggle).toHaveBeenCalledWith("availability_quote", true);
    expect(screen.getByText(/turned off too/i)).toBeTruthy();
  });

  it("supports keyboard seek on Waveform slider", () => {
    const onTimeChange = vi.fn();
    render(<Waveform peaks={[0.2, 0.5, 0.8, 0.3]} src="/test.wav" durationSeconds={20} onTimeChange={onTimeChange} />);
    const slider = screen.getByRole("slider");
    fireEvent.keyDown(slider, { key: "ArrowRight" });
    expect(onTimeChange).toHaveBeenCalledWith(2);
    fireEvent.keyDown(slider, { key: "ArrowLeft" });
    expect(onTimeChange).toHaveBeenCalledWith(0);
  });

  it("highlights active turn and seeks when a transcript turn is clicked", () => {
    const call: EchoCallDetail = {
      id: "c1",
      agent: "sales",
      guest_name: "Priya",
      guest_phone_masked: "••••1234",
      lead_id: null,
      started_at: "2026-12-26T09:00:00Z",
      duration_s: 60,
      outcome: "quoted",
      escalated: false,
      tool_call_count: 1,
      summary: "March booking",
      turns: [
        { speaker: "guest", text: "Is 10 March available?", start: 2, end: 5 },
        { speaker: "echo", text: "Yes, ₹25,000 per day.", start: 8, end: 12 },
      ],
      tool_calls: [{ name: "availability_quote", at: 6, ok: true, summary: "Available · ₹25,000" }],
      recording: { exists: false, url: null },
      peaks: [0.3, 0.6, 0.4],
      transfer_reason: null,
    };
    render(<TranscriptInspector call={call} audioUrl={null} />);
    expect(screen.getByText("availability_quote")).toBeTruthy();
    const secondTurnBtn = screen.getByText("Yes, ₹25,000 per day.").closest("button")!;
    fireEvent.click(secondTurnBtn);
    expect(secondTurnBtn.closest("li")?.getAttribute("aria-current")).toBe("true");
  });
});
