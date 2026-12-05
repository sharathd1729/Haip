import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/api", () => ({ default: { get: vi.fn() } }));

import { canWith, editsForLevel, levelOf, moduleLevels, type AccessModule } from "./access";

const leads: AccessModule = {
  key: "leads", label: "Leads", switches: [], scope: "leads.scope.all",
  levels: { view: ["leads.read", "guests.read"], work: ["leads.write"], manage: ["leads.manage"] },
};
const automations: AccessModule = { key: "automations", label: "Automations", switches: [], levels: { manage: ["automations.manage"] } };

describe("module levels", () => {
  it("offers only the levels the module has", () => {
    expect(moduleLevels(leads)).toEqual(["none", "view", "work", "manage"]);
    expect(moduleLevels(automations)).toEqual(["none", "manage"]);
  });

  it("reads the highest level whose keys and every lower level's keys are all on", () => {
    expect(levelOf(leads, new Set())).toEqual({ level: "none", custom: false });
    expect(levelOf(leads, new Set(["leads.read", "guests.read", "leads.write"]))).toEqual({ level: "work", custom: false });
    expect(levelOf(automations, new Set(["automations.manage"]))).toEqual({ level: "manage", custom: false });
  });

  it("flags a mix the buttons cannot show", () => {
    // Work key on without the View keys: level stays none, and the extra key is reported.
    expect(levelOf(leads, new Set(["leads.write"]))).toEqual({ level: "none", custom: true });
    expect(levelOf(leads, new Set(["leads.read", "guests.read", "leads.manage"]))).toEqual({ level: "view", custom: true });
  });

  it("turns a level into only the cells that change", () => {
    const granted = new Set(["leads.read", "guests.read", "leads.scope.all"]);
    expect(editsForLevel(leads, "sales", "work", granted)).toEqual([{ role: "sales", capability_key: "leads.write", allowed: true }]);
    expect(editsForLevel(leads, "sales", "none", granted)).toEqual([
      { role: "sales", capability_key: "leads.read", allowed: false },
      { role: "sales", capability_key: "guests.read", allowed: false },
    ]);
    expect(editsForLevel(leads, "sales", "view", granted)).toEqual([]);
  });
});

describe("canWith", () => {
  it("assumes only the owner can while capabilities load", () => {
    expect(canWith(null, "owner", "users.manage")).toBe(true);
    expect(canWith(null, "manager", "users.manage")).toBe(false);
  });

  it("uses the loaded capabilities, any of the keys", () => {
    const caps = new Set(["ig_automations.read"]);
    expect(canWith(caps, "social_media", ["wa_campaigns.read", "ig_automations.read"])).toBe(true);
    expect(canWith(caps, "owner", "users.manage")).toBe(false);
  });
});
