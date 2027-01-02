import { describe, expect, it } from "vitest";
import { NAV_SECTIONS, isVisible } from "./nav";
import { DEFAULT_CAPS } from "./builtInRoles.fixture";
import snapshot from "./builtInMenu.snapshot.json";

// builtInMenu.snapshot.json: the pages each built-in role saw in the menu before the six-area restructure (nav.ts at
// 86164b0a), per business type, with default capabilities loaded and while they load. The restructure moved pages
// between areas but must not change who reaches what. The only allowed difference: the old Dashboard now lives at
// /dashboard/overview, and its Team view got its own link, so whoever saw /dashboard also sees those two.
const MOVED_FROM_DASHBOARD = ["/dashboard/overview", "/dashboard/operations"];
// Pages added after the restructure, with the built-in roles that get them (by their default capabilities).
// Accounts (13 Dec 2026): money, so revenue.read, which owner, manager and marketing hold.
const ADDED_SINCE: { href: string; roles: string[] }[] = [
  { href: "/dashboard/accounts", roles: ["owner", "manager", "marketing"] },
  { href: "/dashboard/marketing/studio", roles: ["owner", "manager", "marketing"] },
  // Echo voice agents (26 Dec 2026): ai.read, which owner and manager hold.
  { href: "/dashboard/echo", roles: ["owner", "manager"] },
  // HAIP Playbooks: visual workflow engine (owner and manager).
  { href: "/dashboard/playbooks", roles: ["owner", "manager"] },
  // Self-Service Itinerary & Quotation Builder: quotes.write.
  { href: "/dashboard/itineraries", roles: ["owner", "manager", "reservations", "concierge"] },
];

const visible = (role: string, businessType: string, caps: Set<string> | null) =>
  [...new Set(NAV_SECTIONS.flatMap(s => s.links).filter(l => isVisible(l, role, businessType, caps)).map(l => l.href))].sort();

describe("built-in roles keep exactly the menu they had", () => {
  for (const [key, before] of Object.entries(snapshot as Record<string, string[]>)) {
    const [businessType, role, loading] = key.split("/");
    it(`${role} (${businessType}${loading ? ", capabilities loading" : ""})`, () => {
      const added = ADDED_SINCE.filter(a => a.roles.includes(role)).map(a => a.href);
      // The Operations area (25 Dec 2026): whoever saw the trip files.
      if (before.includes("/dashboard/ops")) added.push("/dashboard/ops/live");
      const expected = [...before, ...(before.includes("/dashboard") ? MOVED_FROM_DASHBOARD : []), ...added].sort();
      expect(visible(role, businessType, loading ? null : new Set(DEFAULT_CAPS[role]))).toEqual(expected);
    });
  }

  it("covers every built-in role", () => {
    expect(Object.keys(snapshot).filter(k => k.startsWith("caravan/") && !k.endsWith("/loading")).map(k => k.split("/")[1]))
      .toEqual(Object.keys(DEFAULT_CAPS));
  });
});
