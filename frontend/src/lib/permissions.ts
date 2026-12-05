/**
 * HAIP Role-Based Access Control
 *
 * Roles (match backend UserRole enum):
 *   owner        — full access
 *   manager      — everything except compliance/audit
 *   concierge    — inbox + calls (read)
 *   reservations — inquiries + guests
 *   compliance   — audit + compliance center only
 */

import React from "react";

// ─── Role enum ────────────────────────────────────────────────────────────────

export type UserRole =
  | "owner"
  | "manager"
  | "concierge"
  | "reservations"
  | "marketing"
  | "compliance"
  | "foh"
  | "read_only";

// ─── Resource keys (match sidebar nav + API resource names) ──────────────────

export type Resource =
  | "dashboard"
  | "calls"
  | "inbox"
  | "inquiries"
  | "guests"
  | "properties"
  | "analytics"
  | "qa"
  | "compliance"
  | "settings"
  // Deliberately separate from "settings" (owner/manager only) -- pairing
  // your OWN personal WhatsApp is self-service for every role, backend
  // already allows any authenticated user (whatsapp_personal.py has no
  // role gate on the self endpoints, only the owner/manager directory
  // view does). This resource exists so the nav link renders without
  // granting Team/Billing/Roles/Integrations access too.
  | "whatsapp_personal"
  | "users"
  | "integrations"
  | "messaging"
  | "templates"
  | "campaigns"
  | "subscribers"
  | "flows"
  | "reports"
  | "billing"
  | "help"
  | "profile"
  | "branding";

// ─── navByRole — which nav items each role can see ───────────────────────────
// Used in sidebar.tsx to conditionally render nav items.

export const navByRole: Record<UserRole, Resource[]> = {
  read_only: [
    "dashboard", "calls", "inbox", "inquiries", "guests", "analytics",
    "profile", "help", "whatsapp_personal",
  ],
  owner: [
    "dashboard", "calls", "inbox", "inquiries", "guests", "properties",
    "analytics", "qa", "compliance", "settings", "users", "integrations",
    "messaging", "templates", "campaigns", "subscribers", "flows",
    "reports", "billing", "profile", "help", "branding", "whatsapp_personal",
  ],
  manager: [
    "dashboard", "calls", "inbox", "inquiries", "guests", "properties",
    "analytics", "qa", "settings", "users", "messaging", "templates",
    "campaigns", "subscribers", "flows", "reports", "profile", "help", "branding",
    "whatsapp_personal",
  ],
  concierge: [
    "dashboard", "calls", "inbox", "guests", "properties", "reports", "profile", "help",
    "whatsapp_personal",
  ],
  reservations: [
    "dashboard", "calls", "inquiries", "guests", "properties", "inbox", "reports", "profile", "help",
    "whatsapp_personal",
  ],
  compliance: [
    "compliance", "analytics", "reports", "profile", "help", "whatsapp_personal",
  ],
  marketing: [
    "dashboard", "guests", "messaging", "templates", "campaigns",
    "subscribers", "flows", "analytics", "profile", "help", "whatsapp_personal",
  ],
  foh: [
    "dashboard", "inbox", "calls", "guests", "properties", "inquiries", "profile", "help",
    "whatsapp_personal",
  ],
};

// ─── Action-level permission map ─────────────────────────────────────────────

type Action = "read" | "write" | "delete" | "manage";

const permissions: Record<UserRole, Record<Resource, Action[]>> = {
  owner: {
    dashboard:    ["read"],
    calls:        ["read", "write", "delete"],
    inbox:        ["read", "write"],
    inquiries:    ["read", "write", "delete", "manage"],
    guests:       ["read", "write", "delete"],
    properties:   ["read", "write", "delete", "manage"],
    analytics:    ["read"],
    qa:           ["read", "write", "manage"],
    compliance:   ["read", "manage"],
    settings:     ["read", "write", "manage"],
    whatsapp_personal: ["read", "write"],
    users:        ["read", "write", "delete", "manage"],
    integrations: ["read", "write", "manage"],
    messaging:    ["read", "write", "manage"],
    templates:    ["read", "write", "delete", "manage"],
    campaigns:    ["read", "write", "delete", "manage"],
    subscribers:  ["read", "write", "manage"],
    flows:        ["read", "write", "delete", "manage"],
    reports:      ["read", "write", "manage"],
    billing:      ["read", "write", "manage"],
    help:         ["read"],
    profile:      ["read", "write"],
    branding:     ["read", "write", "manage"],
  },
  manager: {
    dashboard:    ["read"],
    calls:        ["read", "write"],
    inbox:        ["read", "write"],
    inquiries:    ["read", "write", "manage"],
    guests:       ["read", "write"],
    properties:   ["read", "write"],
    analytics:    ["read"],
    qa:           ["read", "write"],
    compliance:   [],
    settings:     ["read", "write"],
    whatsapp_personal: ["read", "write"],
    users:        ["read", "write"],
    integrations: ["read"],
    messaging:    ["read", "write", "manage"],
    templates:    ["read", "write", "manage"],
    campaigns:    ["read", "write", "manage"],
    subscribers:  ["read", "write"],
    flows:        ["read", "write", "manage"],
    reports:      ["read", "write"],
    billing:      ["read"],
    help:         ["read"],
    profile:      ["read", "write"],
    branding:     ["read", "write"],
  },
  concierge: {
    dashboard:    ["read"],
    calls:        ["read"],
    inbox:        ["read", "write"],
    inquiries:    [],
    guests:       ["read"],
    properties:   ["read"],
    analytics:    [],
    qa:           [],
    compliance:   [],
    settings:     [],
    whatsapp_personal: ["read", "write"],
    users:        [],
    integrations: [],
    messaging:    [],
    templates:    [],
    campaigns:    [],
    subscribers:  [],
    flows:        [],
    reports:      ["read"],
    billing:      [],
    help:         ["read"],
    profile:      ["read", "write"],
    branding:     [],
  },
  reservations: {
    dashboard:    ["read"],
    calls:        ["read"],
    inbox:        ["read", "write"],
    inquiries:    ["read", "write"],
    guests:       ["read", "write"],
    properties:   ["read"],
    analytics:    [],
    qa:           [],
    compliance:   [],
    settings:     [],
    whatsapp_personal: ["read", "write"],
    users:        [],
    integrations: [],
    messaging:    [],
    templates:    [],
    campaigns:    [],
    subscribers:  [],
    flows:        [],
    reports:      ["read"],
    billing:      [],
    help:         ["read"],
    profile:      ["read", "write"],
    branding:     [],
  },
  compliance: {
    dashboard:    [],
    calls:        ["read"],
    inbox:        [],
    inquiries:    ["read"],
    guests:       ["read"],
    properties:   [],
    analytics:    ["read"],
    qa:           ["read"],
    compliance:   ["read", "manage"],
    settings:     [],
    whatsapp_personal: ["read", "write"],
    users:        ["read"],
    integrations: [],
    messaging:    [],
    templates:    ["read"],
    campaigns:    ["read"],
    subscribers:  ["read"],
    flows:        [],
    reports:      ["read"],
    billing:      [],
    help:         ["read"],
    profile:      ["read", "write"],
    branding:     [],
  },
  marketing: {
    dashboard:    ["read"],
    calls:        [],
    inbox:        [],
    inquiries:    ["read"],
    guests:       ["read"],
    properties:   ["read"],
    analytics:    ["read"],
    qa:           [],
    compliance:   [],
    settings:     [],
    whatsapp_personal: ["read", "write"],
    users:        [],
    integrations: [],
    messaging:    ["read", "write", "manage"],
    templates:    ["read", "write", "manage"],
    campaigns:    ["read", "write", "manage"],
    subscribers:  ["read", "write"],
    flows:        ["read", "write"],
    reports:      ["read"],
    billing:      [],
    help:         ["read"],
    profile:      ["read", "write"],
    branding:     [],
  },
  foh: {
    dashboard:    ["read"],
    calls:        ["read"],
    inbox:        ["read", "write"],
    inquiries:    ["read", "write"],
    guests:       ["read"],
    properties:   ["read"],
    analytics:    [],
    qa:           [],
    compliance:   [],
    settings:     [],
    whatsapp_personal: ["read", "write"],
    users:        [],
    integrations: [],
    messaging:    [],
    templates:    [],
    campaigns:    [],
    subscribers:  [],
    flows:        [],
    reports:      [],
    billing:      [],
    help:         ["read"],
    profile:      ["read", "write"],
    branding:     [],
  },
  read_only: {
    dashboard:    ["read"],
    calls:        ["read"],
    inbox:        ["read"],
    inquiries:    ["read"],
    guests:       ["read"],
    properties:   ["read"],
    analytics:    ["read"],
    qa:           ["read"],
    compliance:   ["read"],
    settings:     [],
    whatsapp_personal: ["read", "write"],
    users:        ["read"],
    integrations: [],
    messaging:    ["read"],
    templates:    ["read"],
    campaigns:    ["read"],
    subscribers:  ["read"],
    flows:        ["read"],
    reports:      ["read"],
    billing:      [],
    help:         ["read"],
    profile:      ["read", "write"],
    branding:     [],
  },
};

// ─── Helper functions ─────────────────────────────────────────────────────────

/**
 * Check if a role can perform `action` on `resource`.
 * @example hasPermission("manager", "compliance", "read") // false
 */
export function hasPermission(
  role: UserRole | string | undefined | null,
  resource: Resource,
  action: Action = "read"
): boolean {
  if (!role) return false;
  const rolePerms = permissions[role as UserRole];
  if (!rolePerms) return false;
  return (rolePerms[resource] ?? []).includes(action);
}

/**
 * Whether a role may reply to guests and use the AI-rewrite buttons in the inbox.
 *
 * This only decides which controls the UI shows. The server is authoritative: every send and rewrite route requires
 * the `conversations.send` capability (backend/app/services/authz_service.py), whose default holders are exactly the
 * roles that have inbox "write" here: owner, manager, reservations, concierge and foh.
 */
export function canSendMessages(role: UserRole | string | undefined | null): boolean {
  return hasPermission(role, "inbox", "write");
}

/**
 * Which roles the UI treats as holding the money capabilities. Display only: the server decides, per workspace, from
 * the `bookings.read` and `revenue.read` capabilities (backend/app/services/authz_service.py). These lists are those
 * capabilities' DEFAULT holders; an owner who edits a workspace's matrix will see a 403 state rather than a hidden link.
 */
export const BOOKING_READ_ROLES: UserRole[] = ["owner", "manager", "reservations", "concierge", "foh", "read_only"];
export const REVENUE_READ_ROLES: UserRole[] = ["owner", "manager", "marketing"];

/**
 * Quote builder (display only; the server decides from the workspace's capability matrix, migration 140):
 * `quotes.write` prices and saves quotes, `business_data.draft` drafts routes and packages, `business_data.publish` approves
 * them (never one's own draft, unless owner). These are the capabilities' DEFAULT holders.
 */
export const QUOTE_WRITE_ROLES: UserRole[] = ["owner", "manager", "reservations", "concierge"];
export const BUSINESS_DATA_DRAFT_ROLES: UserRole[] = ["owner", "manager", "reservations"];
export const BUSINESS_DATA_PUBLISH_ROLES: UserRole[] = ["owner", "manager"];

export function canWriteQuotes(role: UserRole | string | undefined | null): boolean {
  return !!role && QUOTE_WRITE_ROLES.includes(role as UserRole);
}

export function canViewBookings(role: UserRole | string | undefined | null): boolean {
  return !!role && BOOKING_READ_ROLES.includes(role as UserRole);
}

/** Who may make a booking (POST /bookings and /bookings/compose: owner, manager, reservations). Display only. */
export const BOOKING_CREATE_ROLES: UserRole[] = ["owner", "manager", "reservations"];

export function canCreateBookings(role: UserRole | string | undefined | null): boolean {
  return !!role && BOOKING_CREATE_ROLES.includes(role as UserRole);
}

export function canViewRevenue(role: UserRole | string | undefined | null): boolean {
  return !!role && REVENUE_READ_ROLES.includes(role as UserRole);
}

/**
 * Check if a role can see a nav section.
 * @example canSeeNav("concierge", "compliance") // false
 */
export function canSeeNav(
  role: UserRole | string | undefined | null,
  resource: Resource
): boolean {
  if (!role) return false;
  return (navByRole[role as UserRole] ?? OWN_ROLE_BASE).includes(resource);
}

/** An owner-made role (not one of the eight above) gets only personal pages from here; everything else it sees comes
 *  from its capabilities through nav.ts `cap` (lib/access.ts). */
const OWN_ROLE_BASE: Resource[] = ["dashboard", "profile", "help", "whatsapp_personal"];

// ─── React Gate Components ────────────────────────────────────────────────────

interface RoleGateProps {
  role: string | undefined | null;
  /** Resources the user must have read access to (any one of them). */
  allowed: Resource[];
  /** Action to check (default: "read"). */
  action?: Action;
  /** Rendered when access is denied. Defaults to null (render nothing). */
  fallback?: React.ReactNode;
  children: React.ReactNode;
}

/**
 * Render children only when the user's role has the required permission.
 *
 * @example
 * <RoleGate role={session?.user.role} allowed={["compliance"]}>
 *   <ComplianceCenter />
 * </RoleGate>
 */
export function RoleGate({
  role,
  allowed,
  action = "read",
  fallback = null,
  children,
}: RoleGateProps): React.ReactElement | null {
  const permitted = allowed.some(resource =>
    hasPermission(role, resource, action)
  );
  return (permitted ? children : fallback) as React.ReactElement | null;
}

interface PropertyGateProps {
  /** The property ID from the current context (URL param, store, etc.) */
  propertyId: string | undefined | null;
  /** The user's assigned property IDs (empty array = all properties). */
  userPropertyIds: string[];
  fallback?: React.ReactNode;
  children: React.ReactNode;
}

/**
 * Render children only when the user has access to the given property.
 * Owners/managers with an empty `userPropertyIds` array get full access.
 *
 * @example
 * <PropertyGate propertyId={params.id} userPropertyIds={session.user.propertyIds ?? []}>
 *   <PropertyDetail />
 * </PropertyGate>
 */
export function PropertyGate({
  propertyId,
  userPropertyIds,
  fallback = null,
  children,
}: PropertyGateProps): React.ReactElement | null {
  // Empty array = wildcard (owner/manager with all-property access)
  const permitted =
    !propertyId ||
    userPropertyIds.length === 0 ||
    userPropertyIds.includes(propertyId);
  return (permitted ? children : fallback) as React.ReactElement | null;
}
