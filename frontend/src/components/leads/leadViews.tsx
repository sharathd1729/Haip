// Saved views on the Leads list (spec 3.3) and the contact progress tag. One definition for desktop tabs and the phone sheet.
// Each view is only query params on GET /leads (backend lead_list_extras: view=new|booked|business, people=all,
// assigned_to=<me>|unassigned), so a view never needs its own endpoint.
import { RowTag } from "@/components/ui/kit";

export type LeadView = "leads" | "new" | "mine" | "unassigned" | "booked" | "all" | "business";

export const LEAD_VIEWS: { value: LeadView; label: string }[] = [
  { value: "leads", label: "Leads" },
  { value: "new", label: "New" },
  { value: "mine", label: "Assigned to me" },
  { value: "unassigned", label: "Unassigned" },
  { value: "booked", label: "Booked / past guests" },
  { value: "all", label: "All people" },
  { value: "business", label: "Partners" },
];

const STORAGE_KEY = "haip_leads_list_view";

/** Pipeline views show as the board; the rest are one flat list across every stage. */
export const isBoardView = (v: LeadView) => v === "leads" || v === "mine" || v === "unassigned";

/** Whoever may see everyone's leads (leads.scope.all: owners and managers by default) starts on the whole pipeline;
 *  everyone else starts on their own leads. */
export const defaultView = (seesAll: boolean): LeadView => (seesAll ? "leads" : "mine");

export function savedView(seesAll: boolean): LeadView {
  try {
    const v = localStorage.getItem(STORAGE_KEY);
    if (v && LEAD_VIEWS.some(x => x.value === v)) return v as LeadView;
  } catch { /* storage unavailable */ }
  return defaultView(seesAll);
}

export function saveView(v: LeadView) {
  try { localStorage.setItem(STORAGE_KEY, v); } catch { /* storage unavailable */ }
}

/** Query params for a view. Spread AFTER the user's filters: the view decides owner and people. */
export function viewParams(view: LeadView, userId?: string): Record<string, string> {
  switch (view) {
    case "new": return { view: "new" };
    case "mine": return userId ? { assigned_to: userId } : {};
    case "unassigned": return { assigned_to: "unassigned" };
    case "booked": return { view: "booked", people: "all" };
    case "all": return { people: "all" };
    case "business": return { view: "business", people: "all" };
    default: return {};
  }
}

export const VIEW_EMPTY: Record<LeadView, { title: string; hint: string }> = {
  leads: { title: "No leads yet", hint: "Leads appear here once a guest shares a phone number." },
  new: { title: "Everyone has been contacted", hint: "A lead nobody on the team has called or written to shows here." },
  mine: { title: "No leads assigned to you", hint: "Leads you own appear here. Unassigned ones are one tab away." },
  unassigned: { title: "Every lead has an owner", hint: "New leads without an owner show here." },
  booked: { title: "No bookings yet", hint: "Guests with a booking or a Sold enquiry show here." },
  all: { title: "Nobody here yet", hint: "Everyone who has contacted you shows here, with or without a phone number." },
  business: { title: "No partners yet", hint: "Mark a person as Partner on their page and they move here. Vendors leave Leads completely." },
};

export type ContactProgress = "new" | "tried" | "in_touch" | "unreachable";

const PROGRESS: Record<ContactProgress, { label: string; tone: "warning" | "neutral" | "success" | "danger"; hint: string }> = {
  new: { label: "Not contacted", tone: "warning", hint: "Nobody on the team has called or written yet" },
  tried: { label: "Tried", tone: "neutral", hint: "Called or written to, no answer yet" },
  in_touch: { label: "In touch", tone: "success", hint: "Answered a call or replied to the team" },
  unreachable: { label: "Unreachable", tone: "danger", hint: "Three or more tries with no answer" },
};

export const progressLabel = (p?: string | null) => (p && p in PROGRESS ? PROGRESS[p as ContactProgress].label : null);

/** System-set (backend contact_progress): the AI's own replies never count as contact. */
export function ContactProgressTag({ progress }: { progress?: string | null }) {
  if (!progress || !(progress in PROGRESS)) return null;
  const p = PROGRESS[progress as ContactProgress];
  return <span title={p.hint} className="inline-flex"><RowTag tone={p.tone}>{p.label}</RowTag></span>;
}
