import { describe, expect, it } from "vitest";
import { DEFAULT_THEME, buildCSSVars, withCurrentDefaultLogo } from "./brandTheme";

describe("brand theme: resort evergreen", () => {
  it("leaves the action feeds unset for the house theme, so buttons follow --primary", () => {
    const v = buildCSSVars(DEFAULT_THEME);
    expect(v["--brand-primary"]).toBe("#145441");
    expect(v["--brand-primary-on-dark"]).toBe("#8EB69B");
    expect(v["--brand-action"]).toBe("");
    expect(v["--brand-on-action"]).toBe("");
    expect(v["--brand-action-on-dark"]).toBe("");
  });

  it("gives a tenant with its own brand colour that colour on buttons too", () => {
    const v = buildCSSVars({ ...DEFAULT_THEME, primaryColor: "#3b82f6" });
    expect(v["--brand-action"]).toBe("#3b82f6");
    expect(v["--brand-on-action"]).toBe(v["--brand-on-primary"]);
    expect(v["--brand-action-on-dark"]).toBe(v["--brand-primary-on-dark"]);
  });

  it("moves a workspace still on an earlier default (forest green, then sea green + Onest) onto the new house colours", () => {
    const forest = withCurrentDefaultLogo({ ...DEFAULT_THEME, primaryColor: "#235347", sidebarColor: "#FFFFFF", fontFamily: "Figtree" });
    expect(forest.primaryColor).toBe("#145441");
    expect(forest.fontFamily).toBe("Inter");
    const sea = withCurrentDefaultLogo({ ...DEFAULT_THEME, primaryColor: "#1E7A5A", sidebarColor: "#FFFFFF", fontFamily: "Onest" });
    expect(sea.primaryColor).toBe("#145441");
    expect(sea.fontFamily).toBe("Inter");
  });

  it("keeps a colour the workspace chose itself", () => {
    expect(withCurrentDefaultLogo({ ...DEFAULT_THEME, primaryColor: "#3b82f6", sidebarColor: "#1e3a5f" }).primaryColor).toBe("#3b82f6");
  });
});
