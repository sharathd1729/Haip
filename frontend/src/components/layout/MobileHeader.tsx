"use client";
// Phone top bar (greens + terracotta): a forest bar with a search button (opens the command palette), the page's name, then
// theme, notifications (terracotta dot) and the account. The bottom bar's Menu tab opens every page, so there is no second
// menu button here. 52px plus the device's top inset; globals.css hides the in-page title under 640px because this bar
// already names the page, so every route needs a ROUTE_LABELS entry.
import Link from "next/link";
import { useAppPathname } from "@/lib/useAppPathname";
import { useSegment } from "@/lib/segments";
import { useQuery } from "@tanstack/react-query";
import { Search } from "@/lib/icons";
import api from "@/lib/api";
import { UserAvatar } from "@/components/crm/UserAvatar";
import { COMMAND_EVENT } from "@/components/shell/CommandBar";
import { ICON_BTN, NotificationBell, ThemeToggle } from "@/components/shell/ShellControls";

const ROUTE_LABELS: Record<string, string> = {
  dashboard:    "Today",
  overview:     "Business overview",
  "my-day":     "Everyone waiting",
  ops:          "Files",
  live:         "Live requests",
  arrivals:     "Arrivals and returns",
  jobs:         "Jobs",
  checklists:   "Checklists",
  extras:       "Extras",
  reviews:      "Reviews",
  results:      "How we did",
  "guest-app":  "Your guest app",
  money:        "Money",
  "guest-form": "Guest details form",
  files:        "Trip",
  fleet:        "Fleet",
  staff:        "Staff",
  duty:         "Who is on duty",
  alerts:       "Who gets alerted",
  map:          "Vehicle map",
  portfolio:    "Portfolio",
  calendar:     "Calendar",
  marketing:    "Marketing",
  studio:       "Marketing Studio",
  website:      "Website",
  sops:         "SEO & Growth",
  inbox:        "Inbox",
  calls:        "Calls",
  leads:        "Leads",
  segments:     "Segments",
  inquiries:    "Inquiries",
  guests:       "Bookings",
  bookings:     "Bookings",
  properties:   "Properties",
  analytics:    "Analytics",
  reports:      "Reports",
  compliance:   "Compliance",
  settings:     "Settings",
  integrations: "Integrations",
  team:         "Team",
  branding:     "Branding",
  billing:      "Billing",
  profile:      "Profile",
  help:         "Help",
  messaging:    "Messaging",
  templates:    "Templates",
  campaigns:    "Campaigns",
  subscribers:  "WhatsApp contacts",
  flows:        "Flow Builder",
  growth:       "Growth tools",
  // Static page titles are hidden on phones (this bar names the page), so every route needs its own name here.
  automations:  "Automations",
  "whatsapp-hours": "Hours and welcome",
  calculator:   "Rate calculator",
  "calendar-sync": "Calendar sync",
  "channel-manager": "Channel manager",
  email:        "Email",
  developers:   "Developers",
  "instagram-insights": "Instagram insights",
  "instagram-automations": "Instagram automations",
  invoices:     "Invoice details",
  ivr:          "Call routing",
  knowledge:    "AI knowledge base",
  ai:           "AI switches",
  "lead-assignment": "Lead assignment",
  "lead-autopilot": "Lead autopilot",
  "lead-rules":   "Lead rules",
  gps:          "GPS trackers",
  me:           "Memories",
  reminders:    "Reminders",
  ask:          "Ask Yaad",
  "calls-app":  "Calls app phones",
  workflows:    "Lead workflows",
  "platform-leads": "Website leads",
  "leads-activity": "Lead activity",
  "mcp-access": "AI assistants",
  "meta-quality": "Meta quality",
  operations:   "Team & Calls",
  payments:     "Payments",
  permissions:  "Roles & permissions",
  "saved-replies": "Saved replies",
  targets:      "Targets",
  accounts:     "Accounts",
  analyst:      "Ask HAIP",
  echo:         "Echo voice agents",
  learning:     "AI learning",
  quotes:       "Quotes",
  "whatsapp-personal": "Personal WhatsApp",
};

// Whole paths whose name is not their last segment's ("/new" alone says nothing).
const PATH_LABELS: Record<string, string> = {
  "/dashboard/bookings/new": "New booking",
  "/dashboard/marketing/website/edit": "Edit website",
  "/dashboard/marketing/website/launch": "Launch report",
  "/dashboard/marketing/website/builder": "Art director",
  "/dashboard/marketing/website/grow": "Grow",
};

function PageTitle() {
  const pathname = useAppPathname();
  const segments = pathname.split("/").filter(Boolean);
  const tripFlow = useSegment().ops.flow === "trip";   // an ops file is a trip only for caravans; villas and rooms keep a stay
  // Dynamic-id routes (/dashboard/leads/{inquiryId}, /dashboard/calls/{id}, ...) have no label for their last segment
  // (a raw id); walk back to the nearest labelled ancestor instead of showing the id. The page body names the record.
  let label: string | undefined = PATH_LABELS[pathname.replace(/\/$/, "")]
    ?? (pathname.startsWith("/dashboard/me/calls/") ? "Memory" : undefined);  // Yaad: one memory, not HAIP's Calls
  for (let i = segments.length - 1; i >= 0 && !label; i--) {
    label = segments[i] === "files" && !tripFlow ? "Stay" : ROUTE_LABELS[segments[i]];
    if (label) break;
  }
  if (!label) {
    const last = segments[segments.length - 1] ?? "dashboard";
    label = last.charAt(0).toUpperCase() + last.slice(1);
  }
  return (
    <span className="min-w-0 truncate font-[family-name:var(--font-display)] text-[17px] font-semibold tracking-[-0.01em] text-[var(--haip-nav-fg)]">
      {label}
    </span>
  );
}

interface MobileHeaderProps {
  user?: { name?: string | null; email?: string | null; role?: string };
}

export function MobileHeader({ user }: MobileHeaderProps) {
  const { data: me } = useQuery({
    queryKey: ["users", "me"],
    queryFn: () => api.get("/users/me").then(r => r.data),
    staleTime: 60_000,
  });

  return (
    <header
      className="flex flex-shrink-0 items-center gap-0.5 border-b border-[var(--haip-nav-border)] bg-[var(--haip-nav-bg)]"
      style={{
        // Fixed (does not scroll). The top inset (notch, cut-out) is added to the 52px bar instead of eating into it.
        minHeight: "calc(3.25rem + env(safe-area-inset-top))",
        paddingTop: "env(safe-area-inset-top)",
        paddingLeft: "max(0.25rem, env(safe-area-inset-left))",
        paddingRight: "max(0.25rem, env(safe-area-inset-right))",
      }}
    >
      <button type="button" onClick={() => window.dispatchEvent(new Event(COMMAND_EVENT))} aria-label="Search" aria-haspopup="dialog" className={ICON_BTN}>
        <Search size={19} />
      </button>
      <div className="flex min-w-0 flex-1 items-center pl-0.5"><PageTitle /></div>
      <ThemeToggle />
      <NotificationBell />
      <Link href="/dashboard/profile" aria-label="Your profile" className="flex size-11 shrink-0 items-center justify-center">
        <UserAvatar name={user?.name} photoUrl={me?.avatar_url} size="sm" className="size-8" />
      </Link>
    </header>
  );
}
