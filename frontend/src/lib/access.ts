"use client";
// Owner-defined access (spec section 5). The server decides; this file only reads what it decided:
//  - useCan(): the signed-in person's effective capabilities (GET /capabilities/mine), for menus, Today blocks, tabs.
//  - useAccessMap(): module -> levels -> capability keys (GET /capabilities/access-map, backend services/access_map.py
//    is the source of truth; never copy the map here).
//  - useTenantRoles(): the workspace's roles with member counts (GET /roles), for the Team page picker and Roles.
// Pure helpers below turn a role's granted keys into a level per module and back into matrix edits.
import { useQuery } from "@tanstack/react-query";
import { useSession } from "next-auth/react";
import api from "@/lib/api";

export type Level = "none" | "view" | "work" | "manage";
export interface AccessSwitch { key: string; label: string }
export interface AccessModule {
  key: string;
  label: string;
  levels: Partial<Record<Exclude<Level, "none">, string[]>>;
  scope?: string;
  channels?: string[];
  switches: AccessSwitch[];
  sensitive?: boolean;
}
export interface AccessMap { levels: Level[]; modules: AccessModule[]; sensitive: AccessSwitch[] }
export interface TenantRole {
  key: string; label: string; description: string | null; is_system: boolean; member_count: number; capabilities: string[];
}
export interface MatrixEdit { role: string; capability_key: string; allowed: boolean }

const ORDER: Exclude<Level, "none">[] = ["view", "work", "manage"];

/** The levels this module offers, "none" first (Automations has only Manage, Ads only View). */
export function moduleLevels(m: AccessModule): Level[] {
  return ["none", ...ORDER.filter(l => (m.levels[l]?.length ?? 0) > 0)];
}

/** Highest level whose keys, and every lower level's keys, are all granted. `custom` = some key above it is on too,
 *  so the role holds a mix the level buttons cannot show (an older hand-edited matrix). */
export function levelOf(m: AccessModule, granted: Set<string>): { level: Level; custom: boolean } {
  let level: Level = "none";
  for (const l of ORDER) {
    const keys = m.levels[l];
    if (!keys?.length) continue;
    if (keys.every(k => granted.has(k))) level = l; else break;
  }
  const above = ORDER.slice(level === "none" ? 0 : ORDER.indexOf(level) + 1).flatMap(l => m.levels[l] ?? []);
  return { level, custom: above.some(k => granted.has(k)) };
}

/** Matrix edits that put `role` at `level` for this module: keys up to it on, keys above it off. Only changes. */
export function editsForLevel(m: AccessModule, role: string, level: Level, granted: Set<string>): MatrixEdit[] {
  const upTo = level === "none" ? -1 : ORDER.indexOf(level);
  const edits: MatrixEdit[] = [];
  ORDER.forEach((l, i) => {
    for (const k of m.levels[l] ?? []) {
      const allowed = i <= upTo;
      if (granted.has(k) !== allowed) edits.push({ role, capability_key: k, allowed });
    }
  });
  return edits;
}

/** True when any of the keys is granted. While capabilities load, only the owner is assumed to have everything. */
export function canWith(caps: Set<string> | null, role: string | null | undefined, cap: string | string[]): boolean {
  const keys = Array.isArray(cap) ? cap : [cap];
  if (caps === null) return role === "owner";
  return keys.some(k => caps.has(k));
}

export function useCapabilities(): Set<string> | null {
  const { status } = useSession();
  const { data } = useQuery<{ key: string }[]>({
    queryKey: ["capabilities-mine"],
    queryFn: () => api.get("/capabilities/mine").then(r => r.data),
    enabled: status === "authenticated",
    staleTime: 60_000,
  });
  return data ? new Set(data.map(c => c.key)) : null;
}

/** `can("wa_campaigns.send")` or `can(["leads.read", "bookings.read"])` (any of). */
export function useCan(): (cap: string | string[]) => boolean {
  const { data: session } = useSession();
  const caps = useCapabilities();
  const role = (session?.user as { role?: string } | undefined)?.role;
  return (cap) => canWith(caps, role, cap);
}

export function useAccessMap() {
  return useQuery<AccessMap>({
    queryKey: ["access-map"],
    queryFn: () => api.get("/capabilities/access-map").then(r => r.data),
    staleTime: 3_600_000,
  });
}

export function useTenantRoles(enabled = true) {
  return useQuery<TenantRole[]>({
    queryKey: ["tenant-roles"],
    queryFn: () => api.get("/roles").then(r => r.data),
    enabled,
    staleTime: 30_000,
  });
}
