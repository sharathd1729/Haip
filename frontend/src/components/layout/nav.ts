"use client";
// The one navigation model for the app shell. Six AREAS plus Settings (spec docs/design/HAIP_APP_STRUCTURE_PROPOSAL.md
// section 3, Dec 2026): Today, Inbox, Leads, Bookings, Marketing, Reports, and Settings as one hub in five groups. The old
// Home, Ops, Automations and AI areas folded in: Ops into Today and Bookings, Automations into Marketing, the AI pages into
// Settings, HAIP Executive into Reports. URLs did not change, so every old link and bookmark still opens its page.
// The desktop rail and panel, the phone bottom bar and the phone menu all read this, so a page is reachable the same way
// everywhere. Visibility rules (capabilities via `cap`; a few links with no capability key yet keep their role rule;
// business type) live here only.
import { useQuery } from "@tanstack/react-query";
import { useSearchParams } from "next/navigation";
import { useAppPathname } from "@/lib/useAppPathname";
import type { ComponentType } from "react";
import api from "@/lib/api";
import {
  AtSign, BadgeCheck, IndianRupee, BarChart2, BellRing, Bot, BookOpen, BookmarkIcon, Building, Building2, Calculator, Calendar, CalendarClock, Clock,
  ClipboardList, CreditCard, FileText, Mail, FlaskConical, Globe, HelpCircle, Home, Key, KeyRound, Link2, ListChecks, MapPin, Megaphone,
  AskBubble, MessageCircle, Palette, Phone, Send, Settings, Shield, ShieldCheck, Shuffle, Sparkles, Target, TrendingUp, UserCircle,
  UsersRound, Wallet, Workflow, Zap,
} from "@/lib/icons";
import { ConciergeBell, GitBranch, UserCheck } from "lucide-react";
import { ROUTE_ICONS as I } from "./PageIcon";
import { OPS_READ_ROLES } from "@/lib/ops";
import { SOPS_READ_ROLES } from "@/lib/sops";
import { BOOKING_READ_ROLES, QUOTE_WRITE_ROLES, REVENUE_READ_ROLES, canSeeNav, navByRole, type Resource } from "@/lib/permissions";
import { useBusinessType, usePersonalMode, useWorkspace } from "@/components/providers/WorkspaceProvider";
import { OPS_BUSINESS_TYPES, segmentFor } from "@/lib/segments";
import { useInboxStore } from "@/store/inbox";
import { canWith, useCapabilities } from "@/lib/access";
import { TODAY_CAPS } from "@/components/dashboard/today/blocks";

export type NavIcon = ComponentType<{ size?: number; className?: string; strokeWidth?: number }>;

export interface NavLink {
  label: string;
  href: string;
  icon: NavIcon;
  resource: Resource;
  hideForBusinessTypes?: string[];
  /** Shown only for these business types (hidden while the type is still unknown). */
  onlyForBusinessTypes?: string[];
  onlyRoles?: string[];
  ownerOnly?: boolean;
  /** Capability keys (any of). Once the person's capabilities are loaded they decide, instead of resource/onlyRoles/
   *  ownerOnly, so an owner-made role sees exactly what its Roles page grants. Business-type rules still apply. */
  cap?: string | string[];
  /** The built-in roles keep the role rule above (what they saw before capabilities); `cap` decides only for roles the
   *  owner made. For links that had no capability before, so no built-in role gains or loses a page. */
  builtInByRole?: boolean;
  /** Workspace module code (e.g. "marketing_studio"). Hidden once workspace context loads if not in active_modules. */
  module?: string;
}
export interface NavSection {
  title: string;
  links: NavLink[];
  /** Areas: a stable key and the rail icon. */
  key?: string;
  icon?: NavIcon;
  /** Pages in named groups (Settings, Marketing); links holds them all, flattened. */
  groups?: { title: string; links: NavLink[] }[];
}

const MANAGERS = ["owner", "manager"];
const MARKETERS = ["owner", "manager", "marketing"];
const BUILT_IN_ROLES = Object.keys(navByRole);
const STAFF_TYPES = ["caravan", "villa", "villa_resort"];

export const SETTINGS_KEY = "settings";
export const TODAY_HREF = "/dashboard";

// Settings in the spec's five groups (section 3.7). Links with no capability key of their own yet (settings.manage is
// owner-only by default while managers use these pages today) keep their role rule until the endpoints move to capabilities.
const SETTINGS_GROUPS: { title: string; links: NavLink[] }[] = [
  { title: "Business", links: [
    { label: "Business details", href: "/dashboard/settings", icon: Settings, resource: "settings" },
    { label: "Notifications", href: "/dashboard/settings?tab=notifications", icon: BellRing, resource: "settings" },
    { label: "Branding", href: "/dashboard/settings/branding", icon: Palette, resource: "branding" },
    { label: "Invoice details", href: "/dashboard/settings/invoices", icon: FileText, resource: "settings", onlyRoles: MANAGERS },
    { label: "Properties and pricing", href: "/dashboard/properties", icon: Building, resource: "properties", hideForBusinessTypes: ["caravan"] },
    { label: "Packages and routes", href: "/dashboard/settings/quotes", icon: Calculator, resource: "settings", onlyRoles: MANAGERS, onlyForBusinessTypes: ["caravan"] },
    { label: "Guest details form", href: "/dashboard/settings/guest-form", icon: ClipboardList, resource: "settings", onlyRoles: OPS_READ_ROLES, onlyForBusinessTypes: OPS_BUSINESS_TYPES },
    { label: "Lead autopilot", href: "/dashboard/settings/lead-autopilot", icon: Bot, resource: "settings", onlyRoles: MANAGERS },
    { label: "Saved replies", href: "/dashboard/settings/saved-replies", icon: BookmarkIcon, resource: "templates" },
  ] },
  { title: "Team and access", links: [
    { label: "Team", href: "/dashboard/settings/team", icon: UsersRound, resource: "users", cap: "users.read", builtInByRole: true },
    { label: "Roles and permissions", href: "/dashboard/settings/permissions", icon: ShieldCheck, resource: "users", onlyRoles: ["owner"], cap: "users.manage" },
    { label: "Lead assignment", href: "/dashboard/settings/lead-assignment", icon: Shuffle, resource: "settings" },
    { label: "Lead rules", href: "/dashboard/settings/lead-rules", icon: BadgeCheck, resource: "settings", onlyRoles: MANAGERS },
    { label: "If nobody answers", href: "/dashboard/ops/staff/alerts", icon: BellRing, resource: "inbox", onlyRoles: MANAGERS, onlyForBusinessTypes: STAFF_TYPES, cap: "ops.manage" },
  ] },
  { title: "Channels and integrations", links: [
    { label: "Integrations", href: "/dashboard/settings/integrations", icon: Link2, resource: "integrations" },
    { label: "Calls (IVR)", href: "/dashboard/settings/ivr", icon: Phone, resource: "settings", onlyRoles: MANAGERS },
    { label: "Calls app phones", href: "/dashboard/settings/calls-app", icon: Phone, resource: "users", onlyRoles: MANAGERS },
    { label: "Email", href: "/dashboard/settings/email", icon: Mail, resource: "settings", onlyRoles: MANAGERS },
    { label: "Calendar sync", href: "/dashboard/settings/calendar-sync", icon: Calendar, resource: "settings" },
    { label: "Razorpay payments", href: "/dashboard/settings/payments", icon: CreditCard, resource: "settings" },
    { label: "GPS trackers", href: "/dashboard/settings/gps", icon: MapPin, resource: "settings", onlyRoles: MANAGERS, onlyForBusinessTypes: ["caravan"] },
  ] },
  { title: "Privacy and security", links: [
    { label: "Security and sign-in", href: "/dashboard/settings?tab=security", icon: Shield, resource: "settings" },
    { label: "Privacy and compliance", href: "/dashboard/compliance", icon: Shield, resource: "compliance", cap: "compliance.export", builtInByRole: true },
  ] },
  { title: "Billing and developers", links: [
    { label: "Billing", href: "/dashboard/billing", icon: CreditCard, resource: "billing" },
    { label: "Developers and API", href: "/dashboard/settings/developers", icon: Key, resource: "settings" },
    { label: "AI connectors (MCP)", href: "/dashboard/settings/mcp-access", icon: KeyRound, resource: "settings", onlyRoles: MANAGERS },
  ] },
];

// Marketing in the spec's four tabs (section 3.5); the Automations group is the old Automations area.
export const AUTOMATIONS_GROUP = "Automations";
const MARKETING_GROUPS: { title: string; links: NavLink[] }[] = [
  { title: "Home", links: [
    { label: "Overview", href: "/dashboard/marketing", icon: Megaphone, resource: "analytics", onlyRoles: MARKETERS, cap: "ads.read" },
    { label: "WhatsApp overview", href: "/dashboard/messaging", icon: Send, resource: "settings", cap: "wa_campaigns.manage" },
    { label: "Instagram insights", href: "/dashboard/instagram-insights", icon: AtSign, resource: "analytics", cap: ["marketing.read", "ads.read"], builtInByRole: true },
  ] },
  { title: "Campaigns", links: [
    { label: "Campaigns", href: "/dashboard/messaging/campaigns", icon: Megaphone, resource: "campaigns", cap: "wa_campaigns.read" },
    { label: "Templates", href: "/dashboard/messaging/templates", icon: FileText, resource: "templates", cap: "wa_campaigns.read" },
    { label: "WhatsApp contacts", href: "/dashboard/messaging/subscribers", icon: UserCheck, resource: "subscribers", cap: "wa_campaigns.read" },
    { label: "Growth tools", href: "/dashboard/messaging/growth", icon: Link2, resource: "campaigns", onlyRoles: MARKETERS, cap: "wa_campaigns.read" },
  ] },
  { title: "Content", links: [
    { label: "Marketing Studio", href: "/dashboard/marketing/studio", icon: Sparkles, resource: "analytics", onlyRoles: MARKETERS, cap: "marketing.read", module: "marketing_studio" },
    { label: "Website", href: "/dashboard/marketing/website", icon: Globe, resource: "analytics", onlyRoles: MARKETERS, cap: "website.read" },
    { label: "SEO & Growth", href: "/dashboard/marketing/sops", icon: ListChecks, resource: "inbox", onlyRoles: SOPS_READ_ROLES, cap: "sops.read" },
  ] },
  { title: AUTOMATIONS_GROUP, links: [
    { label: "WhatsApp and rules", href: "/dashboard/automations", icon: Zap, resource: "settings", cap: "automations.manage" },
    { label: "Hours and welcome", href: "/dashboard/automations/whatsapp-hours", icon: Clock, resource: "settings", onlyRoles: MANAGERS, cap: "automations.manage" },
    { label: "Instagram", href: "/dashboard/instagram-automations", icon: AtSign, resource: "settings", onlyRoles: MANAGERS, cap: "ig_automations.read" },
    { label: "Lead workflows", href: "/dashboard/workflows", icon: Workflow, resource: "settings", onlyRoles: MANAGERS, cap: "automations.manage" },
    { label: "Flows and drips", href: "/dashboard/messaging/flows", icon: GitBranch, resource: "flows", cap: "wa_campaigns.read" },
  ] },
];

export const NAV_SECTIONS: NavSection[] = [
  // One landing page for everyone: its blocks follow the person's capabilities (components/dashboard/today).
  { key: "today", title: "Today", icon: Home, links: [
    { label: "Today", href: TODAY_HREF, icon: Home, resource: "dashboard", cap: TODAY_CAPS },
    { label: "Everyone waiting", href: "/dashboard/my-day", icon: I["/dashboard/my-day"], resource: "inbox", cap: "conversations.read" },
    { label: "{booking} files and checks", href: "/dashboard/ops", icon: I["/dashboard/ops"], resource: "inbox", onlyRoles: OPS_READ_ROLES, onlyForBusinessTypes: OPS_BUSINESS_TYPES, cap: "ops.read" },
    { label: "Who is on duty", href: "/dashboard/ops/staff/duty", icon: CalendarClock, resource: "inbox", onlyRoles: MANAGERS, onlyForBusinessTypes: STAFF_TYPES, cap: "ops.manage" },
  ] },
  { key: "inbox", title: "Inbox", icon: I["/dashboard/inbox"], links: [
    { label: "All conversations", href: "/dashboard/inbox", icon: I["/dashboard/inbox"], resource: "inbox", cap: "conversations.read" },
    { label: "Calls", href: "/dashboard/calls", icon: I["/dashboard/calls"], resource: "calls", cap: "calls.read", builtInByRole: true },
    { label: "Personal WhatsApp", href: "/dashboard/settings/whatsapp-personal", icon: MessageCircle, resource: "whatsapp_personal", cap: "conversations.personal", builtInByRole: true },
  ] },
  { key: "leads", title: "Leads", icon: I["/dashboard/leads"], links: [
    { label: "Pipeline", href: "/dashboard/leads", icon: I["/dashboard/leads"], resource: "guests", cap: "leads.read" },
    { label: "Segments", href: "/dashboard/leads/segments", icon: UsersRound, resource: "guests", onlyRoles: MANAGERS, cap: "leads.manage" },
    { label: "Quotes", href: "/dashboard/quotes", icon: Calculator, resource: "guests", onlyRoles: QUOTE_WRITE_ROLES, onlyForBusinessTypes: ["caravan"], cap: "quotes.write" },
    { label: "Itineraries", href: "/dashboard/itineraries", icon: MapPin, resource: "guests", onlyRoles: QUOTE_WRITE_ROLES, cap: "quotes.write" },
    { label: "Rate calculator", href: "/dashboard/calculator", icon: Calculator, resource: "properties", hideForBusinessTypes: ["caravan"], cap: ["quotes.write", "bookings.read"], builtInByRole: true },
  ] },
  { key: "bookings", title: "Bookings", icon: I["/dashboard/bookings"], links: [
    { label: "Calendar", href: "/dashboard/portfolio/calendar", icon: I["/dashboard/portfolio/calendar"], resource: "properties", cap: "bookings.read", builtInByRole: true },
    { label: "Bookings", href: "/dashboard/bookings", icon: I["/dashboard/bookings"], resource: "guests", onlyRoles: BOOKING_READ_ROLES, cap: "bookings.read" },
    { label: "Money", href: "/dashboard/ops/money", icon: Wallet, resource: "inbox", onlyRoles: OPS_READ_ROLES, onlyForBusinessTypes: OPS_BUSINESS_TYPES, cap: "ops.read" },
    { label: "Vehicle map", href: "/dashboard/ops/map", icon: MapPin, resource: "inbox", onlyRoles: OPS_READ_ROLES, onlyForBusinessTypes: ["caravan"], cap: "ops.read" },
    { label: "Channel manager", href: "/dashboard/inbox/channel-manager", icon: Building2, resource: "inbox", hideForBusinessTypes: ["caravan"], cap: "bookings.read", builtInByRole: true },
  ] },
  // The Operations area has its own menu (components/ops/portal/OpsRail): one way in from here.
  { key: "operations", title: "Ops", icon: ConciergeBell, links: [
    { label: "Operations", href: "/dashboard/ops/live", icon: ConciergeBell, resource: "inbox", onlyRoles: OPS_READ_ROLES, onlyForBusinessTypes: OPS_BUSINESS_TYPES, cap: "ops.read" },
  ] },
  { key: "marketing", title: "Marketing", icon: Megaphone, groups: MARKETING_GROUPS, links: MARKETING_GROUPS.flatMap(g => g.links) },
  // One home for every AI control (Dec 2026): they used to sit in Inbox, Settings and Reports. Each link keeps its own rule.
  { key: "ai", title: "AI", icon: Bot, links: [
    { label: "AI conversations", href: "/dashboard/inbox?ch=ai", icon: Sparkles, resource: "inbox", hideForBusinessTypes: ["caravan"], cap: "conversations.read" },
    { label: "Echo voice agents", href: "/dashboard/echo", icon: I["/dashboard/echo"], resource: "calls", onlyRoles: MANAGERS, cap: "ai.read" },
    { label: "Playbooks", href: "/dashboard/playbooks", icon: Workflow, resource: "calls", onlyRoles: MANAGERS, cap: "ai.read" },
    { label: "AI agents", href: "/dashboard/settings?tab=ai", icon: Bot, resource: "settings" },
    { label: "Knowledge & training", href: "/dashboard/settings/knowledge", icon: BookOpen, resource: "settings" },
    { label: "AI learning", href: "/dashboard/settings/learning", icon: FlaskConical, resource: "settings", onlyRoles: MANAGERS },
    { label: "AI switches & costs", href: "/dashboard/settings/ai", icon: Settings, resource: "settings", onlyRoles: MANAGERS },
    // No capability key for Ask HAIP yet (GET /analyst is owner + manager by role).
    { label: "Ask HAIP", href: "/dashboard/analyst", icon: AskBubble, resource: "analytics", onlyRoles: MANAGERS },
  ] },
  { key: "reports", title: "Reports", icon: BarChart2, links: [
    { label: "Reports", href: "/dashboard/reports", icon: I["/dashboard/reports"], resource: "reports", cap: "reports.read" },
    { label: "Business overview", href: "/dashboard/overview", icon: TrendingUp, resource: "dashboard", cap: "analytics.read" },
    { label: "Team & Calls", href: "/dashboard/operations", icon: UsersRound, resource: "dashboard", cap: "analytics.read" },
    { label: "Targets", href: "/dashboard/targets", icon: Target, resource: "guests", onlyRoles: REVENUE_READ_ROLES, cap: "revenue.read" },
    { label: "Accounts", href: "/dashboard/accounts", icon: IndianRupee, resource: "guests", onlyRoles: REVENUE_READ_ROLES, cap: "revenue.read" },
    { label: "Lead activity report", href: "/dashboard/leads-activity", icon: ClipboardList, resource: "reports", cap: "reports.read" },
  ] },
  { key: SETTINGS_KEY, title: "Settings", icon: I["/dashboard/settings"], groups: SETTINGS_GROUPS,
    links: SETTINGS_GROUPS.flatMap(g => g.links) },
];

/** Pages reached from the avatar menu, not the rail (one entry point each). */
export const ACCOUNT_LINKS: NavLink[] = [
  { label: "Profile", href: "/dashboard/profile", icon: UserCircle, resource: "profile" },
  { label: "Help and support", href: "/dashboard/help", icon: HelpCircle, resource: "help" },
];

/** Phone bottom bar: Today, Inbox, Leads, Calendar, then the Menu button (MobileNav). */
export const PHONE_TABS = [TODAY_HREF, "/dashboard/inbox", "/dashboard/leads", "/dashboard/portfolio/calendar"];

// Personal workspace (one person's own calls, services/personal_calls.py): only Calls and Reminders, no company screens.
export const PERSONAL_HOME = "/dashboard/me";
export const PERSONAL_SECTIONS: NavSection[] = [
  { title: "Yaad", links: [
    { label: "Memories", href: PERSONAL_HOME, icon: Phone, resource: "profile" },
    { label: "Reminders", href: "/dashboard/me/reminders", icon: ListChecks, resource: "profile" },
    { label: "Calendar", href: "/dashboard/me/calendar", icon: Calendar, resource: "profile" },
    { label: "Ask Yaad", href: "/dashboard/me/ask", icon: AskBubble, resource: "profile" },
  ] },
  { title: "Settings", links: [
    { label: "Yaad settings", href: "/dashboard/me/settings", icon: Settings, resource: "profile" },
    { label: "Calls app phones", href: "/dashboard/settings/calls-app", icon: Phone, resource: "users", onlyRoles: MANAGERS },
    { label: "Profile", href: "/dashboard/profile", icon: UserCircle, resource: "profile" },
    { label: "Help & support", href: "/dashboard/help", icon: HelpCircle, resource: "help" },
  ] },
];
const PERSONAL_TABS = [PERSONAL_HOME, "/dashboard/me/ask", "/dashboard/me/reminders", "/dashboard/me/calendar"];

export function isVisible(link: NavLink, role: string, businessType: string | null | undefined,
                          caps: Set<string> | null = null, modules: Set<string> | null = null): boolean {
  if (link.module && modules && !modules.has(link.module)) return false;
  const allowed = link.cap && caps && !(link.builtInByRole && BUILT_IN_ROLES.includes(role))
    ? canWith(caps, role, link.cap)
    : canSeeNav(role, link.resource) && (!link.onlyRoles || link.onlyRoles.includes(role)) && (!link.ownerOnly || role === "owner");
  return allowed
    && (!businessType || !link.hideForBusinessTypes?.includes(businessType))
    && (!link.onlyForBusinessTypes || (!!businessType && link.onlyForBusinessTypes.includes(businessType)));
}

/** A link with a query (`/dashboard/settings?tab=ai`) is that page only when the query matches; without `search` the query
 *  is ignored (old behaviour, used for plain highlighting). */
export function linkActive(pathname: string, href: string, search?: string): boolean {
  const [path, query] = href.split("?");
  if (query !== undefined && search !== undefined) {
    const want = new URLSearchParams(query), have = new URLSearchParams(search);
    for (const [k, v] of want) if (have.get(k) !== v) return false;
  }
  if (path === "/dashboard") return pathname === "/dashboard";
  if (path === PERSONAL_HOME) return pathname === PERSONAL_HOME || pathname.startsWith(PERSONAL_HOME + "/calls");
  return pathname === path || pathname.startsWith(path + "/");
}

/** The area a page belongs to: the one holding the longest matching link (/dashboard/ops/money is Bookings, not Today). */
export function areaFor(sections: NavSection[], pathname: string, search = ""): NavSection | undefined {
  let best: { section: NavSection; len: number } | undefined;
  for (const section of sections) {
    for (const link of section.links) {
      if (!linkActive(pathname, link.href, search)) continue;
      const len = link.href.length;      // a matching query makes the link more specific
      if (!best || len > best.len) best = { section, len };
    }
  }
  return best?.section;
}

export function filterSection(s: NavSection, role: string, businessType: string | null | undefined,
                              caps: Set<string> | null, modules: Set<string> | null = null): NavSection {
  const booking = segmentFor(businessType).booking.one;   // "{booking}" in a label = the segment's word: trip | stay
  const keep = (l: NavLink) => isVisible(l, role, businessType, caps, modules);
  const word = (l: NavLink) => {
    if (!l.label.includes("{booking}")) return l;
    const label = l.label.replace("{booking}", booking);
    return { ...l, label: label.charAt(0).toUpperCase() + label.slice(1) };
  };
  const groups = s.groups?.map(g => ({ ...g, links: g.links.filter(keep).map(word) })).filter(g => g.links.length > 0);
  return { ...s, links: s.links.filter(keep).map(word), ...(groups ? { groups } : {}) };
}

// Where someone whose Today has nothing for them starts (spec 5b): the first area that matches their work, by capability,
// then the first page their menu offers. `area` = that area's first visible page.
const LANDING: { caps: string[]; href?: string; area?: string }[] = [
  { caps: ["conversations.read"], href: "/dashboard/inbox" },
  { caps: ["ads.read", "wa_campaigns.read", "marketing.read", "ig_automations.read", "website.read"], area: "marketing" },
  { caps: ["ops.read"], href: "/dashboard/ops/live" },
  { caps: ["leads.read"], href: "/dashboard/leads" },
  { caps: ["bookings.read"], href: "/dashboard/bookings" },
  { caps: ["reports.read", "analytics.read"], area: "reports" },
];

export function landingPage(sections: NavSection[], can: (keys: string[]) => boolean): string {
  const links = sections.flatMap(s => s.links);
  for (const l of LANDING) {
    if (!can(l.caps)) continue;
    const href = l.area ? sections.find(s => s.key === l.area)?.links[0]?.href : links.find(x => x.href === l.href)?.href;
    if (href) return href;
  }
  return links.find(l => l.href !== TODAY_HREF)?.href ?? "/dashboard/profile";
}

/** Everything the shell needs: visible areas, a lookup by href, live badge counts, the active area and the active test. */
export function useNav(role: string) {
  const workspace = useWorkspace();
  const businessType = useBusinessType();
  const pathname = useAppPathname();
  const search = useSearchParams()?.toString() ?? "";
  // Yaad's own pages are personal by definition: no flash of the business tabs while the workspace context loads.
  const personal = usePersonalMode() || pathname === PERSONAL_HOME || pathname.startsWith(PERSONAL_HOME + "/");
  const { conversations } = useInboxStore();
  const caps = useCapabilities();
  const modules = workspace ? new Set(workspace.active_modules) : null;
  const canSeeQueue = (caps ? canWith(caps, role, "conversations.read") : canSeeNav(role, "inbox")) && !personal;
  // Same source and query key as Today's queue block and Everyone waiting, so the badge and the lists always agree.
  const { data: queue } = useQuery<{ total: number; people_waiting?: number; severity?: { stale?: number } }>({
    queryKey: ["work-queue", ""],
    queryFn: () => api.get("/work-queue").then(r => r.data),
    staleTime: 30_000,
    refetchInterval: 60_000,
    enabled: canSeeQueue,
  });
  const sections = (personal ? PERSONAL_SECTIONS : NAV_SECTIONS)
    .map(s => filterSection(s, role, businessType, caps, modules))
    .filter(s => s.links.length > 0);
  const account = ACCOUNT_LINKS.filter(l => isVisible(l, role, businessType, caps, modules));
  const byHref = new Map([...sections.flatMap(s => s.links), ...account].map(l => [l.href, l]));
  const unread = conversations.filter(c => (c as { unread_count?: number }).unread_count! > 0).length;
  // People, not rows (one person with a missed call and a task is one), and not the cold tail: work_queue_service
  // `people_waiting`. Today's waiting strip and the phone's Today tab read this same number.
  const waiting = canSeeQueue ? queue?.people_waiting ?? Math.max(0, (queue?.total ?? 0) - (queue?.severity?.stale ?? 0)) : 0;
  // On the rail an unread chat that is also waiting for a reply is already one of Today's "people waiting": count it once.
  // Only when the Today link is on their menu (it carries the waiting count) and someone is waiting.
  const todayShown = waiting > 0 && sections.some(s => s.links.some(l => l.href === TODAY_HREF));
  const unreadNotWaiting = todayShown ? conversations.filter(c => c.unread_count > 0 && !c.is_waiting_reply).length : unread;
  const badge = (href: string): number => (href === "/dashboard/inbox" ? unread : href === TODAY_HREF && !personal ? waiting : 0);
  /** An area's count on the rail: the badges of its pages (Today carries who is waiting, Inbox carries unread chats). */
  const areaBadge = (s: NavSection): number =>
    s.links.reduce((n, l) => n + (l.href === "/dashboard/inbox" ? unreadNotWaiting : badge(l.href)), 0);
  const phoneTabs = personal ? PERSONAL_TABS : PHONE_TABS;
  const activeArea = personal ? undefined : areaFor(sections, pathname, search);
  const landing = landingPage(sections, keys => canWith(caps, role, keys));
  return { sections, byHref, account, badge, areaBadge, waiting, phoneTabs, personal, activeArea, landing,
    isActive: (href: string) => linkActive(pathname, href),
    /** Exact match for a panel: a page with a query only when the query matches, and the plain page not when one does. */
    isCurrent: (href: string, siblings: string[] = []) => linkActive(pathname, href, search)
      && !siblings.some(o => o !== href && o.length > href.length && linkActive(pathname, o, search)),
    pathname };
}
