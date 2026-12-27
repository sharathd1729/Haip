import "@testing-library/jest-dom/vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { BODY_FONTS, DISPLAY_FONTS, defaultDesign, type SiteDesignConfig } from "@/site-blocks/design/tokens";
import { AiStyleGenerator, type GenerateResponse } from "./AiStyleGenerator";

const MOCK_RESPONSE: GenerateResponse = {
  mode: "prompt",
  source: "heuristic",
  directions: [
    {
      id: "closest-match",
      label: "Closest Match",
      rationale: "Balanced terracotta warmth.",
      design: {
        ...defaultDesign("light"),
        bg: "#F8F2EA",
        surface: "#FFFFFF",
        ink: "#251C17",
        accent: "#9E4B2E",
        fontDisplay: "cormorant",
        fontBody: "dm-sans",
        radius: "soft",
      },
    },
    {
      id: "editorial-twist",
      label: "Editorial Twist",
      rationale: "High-contrast serif magazine style.",
      design: {
        ...defaultDesign("light"),
        bg: "#F7F4EE",
        surface: "#FFFFFF",
        ink: "#1A1917",
        accent: "#6B3E2E",
        fontDisplay: "instrument-serif",
        fontBody: "source-sans",
        radius: "sharp",
      },
    },
    {
      id: "dark-evening",
      label: "Dark / Evening",
      rationale: "Atmospheric dark mode.",
      design: {
        ...defaultDesign("dark"),
        bg: "#101211",
        surface: "#191C1A",
        ink: "#F3F0EA",
        accent: "#D4B07A",
        fontDisplay: "playfair",
        fontBody: "manrope",
        radius: "soft",
      },
    },
  ],
};

describe("AiStyleGenerator", () => {
  it("keeps frontend Google Fonts allowlist aligned (20 display, 10 body)", () => {
    expect(DISPLAY_FONTS.length).toBe(20);
    expect(BODY_FONTS.length).toBe(10);
  });

  it("live-previews generated directions without committing until Apply Style, and reverts on Cancel", async () => {
    const onPreview = vi.fn<(d: SiteDesignConfig) => void>();
    const onApply = vi.fn<(d: SiteDesignConfig) => void>();
    const onCancel = vi.fn();
    const generateFn = vi.fn(async () => MOCK_RESPONSE);

    render(
      <AiStyleGenerator
        currentDesign={defaultDesign("light")}
        onPreview={onPreview}
        onApply={onApply}
        onCancel={onCancel}
        generateFn={generateFn}
      />,
    );

    // Tabs render
    expect(screen.getByRole("tab", { name: /Describe/i })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /Reference URL/i })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /Brand Kit/i })).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Describe your style"), {
      target: { value: "Warm desert villa" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Generate 3 styles/i }));

    await waitFor(() => expect(screen.getByText("Closest Match")).toBeInTheDocument());
    expect(onPreview).toHaveBeenCalledTimes(1);
    expect(onPreview.mock.calls[0][0].accent).toBe("#9E4B2E");
    expect(onApply).not.toHaveBeenCalled();

    // Switch preview to Dark / Evening — still NOT applied
    fireEvent.click(screen.getByRole("radio", { name: /Dark \/ Evening/i }));
    expect(onPreview).toHaveBeenCalledTimes(2);
    expect(onPreview.mock.calls[1][0].mode).toBe("dark");
    expect(onApply).not.toHaveBeenCalled();

    // Cancel reverts cleanly
    fireEvent.click(screen.getByRole("button", { name: /Cancel/i }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onApply).not.toHaveBeenCalled();
    expect(screen.queryByText("Closest Match")).not.toBeInTheDocument();

    // Generate again and Apply Style commits chosen direction
    fireEvent.click(screen.getByRole("button", { name: /Generate 3 styles/i }));
    await waitFor(() => expect(screen.getByText("Editorial Twist")).toBeInTheDocument());
    fireEvent.click(screen.getByRole("radio", { name: /Editorial Twist/i }));
    fireEvent.click(screen.getByRole("button", { name: /Apply Style/i }));
    expect(onApply).toHaveBeenCalledTimes(1);
    expect(onApply.mock.calls[0][0].fontDisplay).toBe("instrument-serif");
  });
});
