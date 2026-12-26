import { describe, expect, it } from "vitest";
import { NAV_SECTIONS, PHONE_TABS, areaFor, filterSection, isVisible, landingPage, linkActive } from "./nav";

const key = (path: string, search = "") => areaFor(NAV_SECTIONS, path, search)?.key;
const link = (href: string) => NAV_SECTIONS.flatMap(s => s.links).find(l => l.href === href)!;
/** The areas and pages a person sees once their capabilities have loaded. */
const menu = (caps: string[], businessType: string | null = "caravan", role = "custom_role", modules: string[] | null = null) =>
  NAV_SECTIONS.map(s => filterSection(s, role, businessType, new Set(caps), modules ? new Set(modules) : null)).filter(s => s.links.length > 0);

describe("six areas plus Settings (spec section 3)", () => {
  it("has Today, Inbox, Leads, Bookings, Operations, Marketing, AI, Reports and Settings, and no page in two areas", () => {
    expect(NAV_SECTIONS.map(s => s.key)).toEqual(["today", "inbox", "leads", "bookings", "operations", "marketing", "ai", "reports", "settings"]);
    const hrefs = NAV_SECTIONS.flatMap(s => s.links.map(l => l.href));
    expect(new Set(hrefs).size).toBe(hrefs.length);
  });

  it("puts each old page in its new area (section 4); every URL is unchanged", () => {
    expect(key("/dashboard")).toBe("today");
    expect(key("/dashboard/my-day")).toBe("today");
    expect(key("/dashboard/ops")).toBe("today");
    expect(key("/dashboard/ops/live/abc")).toBe("operations");
    expect(key("/dashboard/ops/files/abc")).toBe("today");
    expect(key("/dashboard/ops/money")).toBe("bookings");
    expect(key("/dashboard/ops/map")).toBe("bookings");
    expect(key("/dashboard/calls/abc")).toBe("inbox");
    expect(key("/dashboard/bookings/123")).toBe("bookings");
    expect(key("/dashboard/messaging/flows")).toBe("marketing");
    expect(key("/dashboard/automations")).toBe("marketing");
    expect(key("/dashboard/instagram-automations")).toBe("marketing");
    expect(key("/dashboard/analyst")).toBe("ai");   // Ask HAIP lives with the AI controls
    expect(key("/dashboard/overview")).toBe("reports");
    expect(key("/dashboard/settings/knowledge")).toBe("ai");
    expect(key("/dashboard/settings/ai")).toBe("ai");
    expect(key("/dashboard/properties")).toBe("settings");
  });

  it("groups Marketing in its four tabs and Settings in its five groups", () => {
    const groups = (k: string) => NAV_SECTIONS.find(s => s.key === k)!.groups!.map(g => g.title);
    expect(groups("marketing")).toEqual(["Home", "Campaigns", "Content", "Automations"]);
    expect(groups("settings")).toEqual(["Business", "Team and access", "Channels and integrations", "Privacy and security", "Billing and developers"]);
  });

  it("counts a link with a query only when the query matches", () => {
    expect(key("/dashboard/settings")).toBe("settings");
    expect(linkActive("/dashboard/inbox", "/dashboard/inbox?ch=ai", "")).toBe(false);
    expect(linkActive("/dashboard/inbox", "/dashboard/inbox?ch=ai", "ch=ai")).toBe(true);
  });

  it("puts Today, Inbox, Leads and Calendar on the phone bar", () => {
    expect(PHONE_TABS).toEqual(["/dashboard", "/dashboard/inbox", "/dashboard/leads", "/dashboard/portfolio/calendar"]);
  });
});

describe("the menu follows capabilities, not job titles (spec 5.3)", () => {
  it("shows a social-media role Today, Inbox and Marketing content / automations only", () => {
    const m = menu(["conversations.read", "conversations.send", "conversations.instagram", "ig_automations.read", "marketing.read", "sops.read"]);
    expect(m.map(s => s.key)).toEqual(["today", "inbox", "marketing"]);
    const marketing = m.find(s => s.key === "marketing")!;
    expect(marketing.links.map(l => l.href)).toEqual([
      "/dashboard/instagram-insights",
      "/dashboard/marketing/studio",
      "/dashboard/marketing/sops",
      "/dashboard/instagram-automations",
    ]);
  });

  it("hides Marketing Studio when the workspace lacks the marketing_studio module", () => {
    const studio = link("/dashboard/marketing/studio");
    expect(isVisible(studio, "owner", "caravan", new Set(["marketing.read"]), new Set())).toBe(false);
    expect(isVisible(studio, "owner", "caravan", new Set(["marketing.read"]), new Set(["marketing_studio"]))).toBe(true);
    expect(isVisible(studio, "owner", "caravan", new Set(["marketing.read"]), null)).toBe(true);
    expect(menu(["marketing.read"], "caravan", "custom_role", []).find(s => s.key === "marketing")!.links.map(l => l.href))
      .not.toContain("/dashboard/marketing/studio");
    expect(menu(["marketing.read"], "caravan", "custom_role", ["marketing_studio"]).find(s => s.key === "marketing")!.links.map(l => l.href))
      .toContain("/dashboard/marketing/studio");
  });

  it("shows a WhatsApp campaigns role the campaign pages and nothing of bookings", () => {
    const m = menu(["wa_campaigns.read", "wa_campaigns.send"]);
    expect(m.map(s => s.key)).toEqual(["today", "marketing"]);
    expect(m.find(s => s.key === "marketing")!.groups!.map(g => g.title)).toEqual(["Campaigns", "Automations"]);
  });

  it("shows an operations role Today and Bookings with the ops pages for its business type", () => {
    const m = menu(["bookings.read", "ops.read", "ops.write", "ops.manage"]);
    expect(m.map(s => s.key)).toContain("bookings");
    expect(m.find(s => s.key === "today")!.links.map(l => l.label)).toEqual(["Today", "Trip files and checks", "Who is on duty"]);
    const villa = menu(["bookings.read", "ops.read"], "villa").find(s => s.key === "bookings")!;
    expect(villa.links.map(l => l.href)).not.toContain("/dashboard/ops/map");      // the vehicle map is caravans only
  });

  it("hides Today from someone none of its blocks apply to", () => {
    expect(menu(["reports.read"]).map(s => s.key)).toEqual(["reports"]);
  });

  it("lets an owner-made role see a link its capabilities grant, and falls back to role rules while they load", () => {
    const ig = link("/dashboard/instagram-automations");
    expect(isVisible(ig, "social_media", null, new Set(["ig_automations.read"]))).toBe(true);
    expect(isVisible(ig, "manager", null, new Set())).toBe(false);
    expect(isVisible(ig, "manager", null, null)).toBe(true);
    expect(isVisible(ig, "social_media", null, null)).toBe(false);
  });

  it("keeps the role rule on links with no capability key yet", () => {
    const exec = link("/dashboard/analyst");
    expect(isVisible(exec, "manager", null, new Set())).toBe(true);
    expect(isVisible(exec, "reservations", null, new Set(["analytics.read"]))).toBe(false);
  });
});

describe("where someone with nothing on Today lands (spec 5b)", () => {
  const land = (caps: string[], businessType: string | null = "caravan") =>
    landingPage(menu(caps, businessType), keys => keys.some(k => caps.includes(k)));

  it("follows the person's work, by capability", () => {
    expect(land(["conversations.read", "leads.read"])).toBe("/dashboard/inbox");
    expect(land(["leads.read", "conversations.read", "wa_campaigns.read"])).toBe("/dashboard/inbox");
    expect(land(["wa_campaigns.read", "analytics.read"])).toBe("/dashboard/messaging/campaigns");
    expect(land(["ads.read"])).toBe("/dashboard/marketing");
    expect(land(["ops.read", "bookings.read"])).toBe("/dashboard/ops/live");
    expect(land(["leads.read"])).toBe("/dashboard/leads");
    expect(land(["reports.read"])).toBe("/dashboard/reports");
    expect(land(["analytics.read"])).toBe("/dashboard/overview");
  });

  it("skips a match whose page is not offered, then falls back to the first page in the menu", () => {
    expect(land(["ops.read", "leads.read"], null)).toBe("/dashboard/leads");   // no ops pages without an ops pack
    expect(land(["compliance.export"])).toBe("/dashboard/compliance");
    expect(land([])).toBe("/dashboard/profile");
  });
});
