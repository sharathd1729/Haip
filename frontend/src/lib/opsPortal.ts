// The Operations area (/dashboard/ops/live and its neighbours): the shapes of the /ops/* answers and the words the screens share.
// Every rule (who is alerted, what is late, what is missing) is the server's: services/ops_requests.py, ops_portal.py, ops_work.py.
import { WORKSPACE_TZ } from "@/lib/opsRoster";
import type { Message, Stage } from "@/lib/guestApp";

export interface TeamMember { id: string; name: string; duties: string[]; jobs: number; can_alert: boolean; no_reply_minutes: number | null }
export interface OpsRequest {
  id: string; type: string | null; label: string; icon: string; emergency: boolean; severity: string; text: string | null; unit: string; guest_name: string | null;
  stage: Stage; step: number; held_until: string | null; ringing: string[]; next: string[]; duty: string; property_id: string | null;
  helper: { name: string; staff_id: string | null } | null; eta_minutes: number | null; late: "not_accepted" | "not_fixed" | null; reopened: boolean; cause: string | null;
  source: string; asked_at: string | null; accepted_at: string | null; on_way_at: string | null; fixed_at: string | null; accept_by: string | null; fix_by: string | null;
}
export interface RequestDetail extends OpsRequest {
  photo: string | null; messages: Message[]; events: { at: string | null; event: string; text: string }[]; causes: string[]; quick_replies: string[];
  same_before: { count: number; days: number; last_at?: string | null; last_cause?: string | null };
  stay: { id: string; check_in: string; check_out: string; guests: number; children: number; notes: string | null; extras: string[] } | null;
  location: { lat: number; lng: number } | null;
  expense_total?: number;
  expenses?: { id: string; category: string; amount: number; vendor: string | null; bill_date: string | null }[];
  compensations?: { id: string; kind: string; amount_paise: number; amount_rupees: number; reason: string; status: string; ledger_entry_id: string | null }[];
}
export interface ExtraRow {
  id: string; names: string; guest: string | null; unit: string | null; day: string; ready_time: string | null; stay_id: string; item_id: string | null;
  photo: string | null; helper: { name: string; staff_id: string | null } | null; accepted: boolean; late: boolean; days: string[];
  progress: string | null; refund_status: string | null; wanted_on: string | null; items: { name: string; quantity: number }[];
  ticks?: { id: string; label: string; done: boolean }[];
}
export interface Board {
  now: string; requests: OpsRequest[]; done: OpsRequest[]; extras: ExtraRow[]; team: TeamMember[]; coming_up: { time: string | null; text: string }[]; guest_app: boolean;
  today: { asked: number; done: number; late: number; accept_minutes: number | null };
}

export const first = (name: string | null | undefined) => (name ?? "").trim().split(" ")[0];
export const lower = (s: string) => (s ? s[0].toLowerCase() + s.slice(1) : s);
/** What the guest asked, short enough for a heading: their own words when they fit, else the kind of request. */
export function askTitle(r: Pick<OpsRequest, "text" | "label" | "source">): string {
  const t = (r.text ?? "").trim().replace(/[.!]+$/, "");
  return t && t.length <= 60 && !t.includes("\n") ? t : r.label;
}
const min = (iso: string | null, now: number) => (iso ? (new Date(iso).getTime() - now) / 60_000 : null);

export type Tone = "red" | "amber" | "sand" | "green";
/** The countdown on a card: time left to accept (new) or to fix (accepted, on the way), or how late it is. */
export function countdown(r: Pick<OpsRequest, "stage" | "accept_by" | "fix_by" | "emergency" | "late" | "eta_minutes" | "on_way_at" | "held_until">, now: number): { text: string; tone: Tone; clock: boolean } | null {
  if (!now) return null;
  if (r.stage === "check") return { text: "Asked guest", tone: "sand", clock: false };
  if (r.stage === "done") return { text: "Guest said yes", tone: "green", clock: false };
  if (r.stage === "received" && r.held_until) return { text: "Waits for morning", tone: "sand", clock: true };
  if (r.stage === "on_way" && r.on_way_at && r.eta_minutes) {
    const m = Math.ceil(r.eta_minutes + (min(r.on_way_at, now) ?? 0));
    return m > 0 ? { text: `${m} min away`, tone: "green", clock: false } : { text: "Should be there", tone: "amber", clock: false };
  }
  const left = min(r.stage === "received" ? r.accept_by : r.fix_by, now);
  if (left === null) return null;
  if (left < 0) return { text: `${span(-left)} late`, tone: "red", clock: true };
  const text = left < 5 ? `${mmss(left)} left` : `${span(left)} left`;
  return { text, tone: r.emergency || left < 2 ? "red" : left <= 10 ? "amber" : "sand", clock: true };
}
export const span = (m: number) => (m < 60 ? `${Math.max(1, Math.round(m))} min` : m < 1440 ? `${Math.round(m / 60)} h` : `${Math.round(m / 1440)} days`);
export function mmss(minutes: number): string {
  const s = Math.max(0, Math.floor(minutes * 60));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
export const timeOf = (iso: string | null, seconds = false) => iso
  ? new Date(iso).toLocaleTimeString("en-IN", { timeZone: WORKSPACE_TZ, hour: "numeric", minute: "2-digit", ...(seconds ? { second: "2-digit" } : {}), hour12: true }) : "";
export const longDate = (ms: number) => new Date(ms).toLocaleDateString("en-GB", { timeZone: WORKSPACE_TZ, weekday: "long", day: "numeric", month: "long" });
export const shortDate = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" });
/** "27 to 29 Dec" / "30 Dec to 2 Jan". */
export function dates(a: string, b: string): string {
  const f = (d: string, o: Intl.DateTimeFormatOptions) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { timeZone: "UTC", ...o });
  return a.slice(0, 7) === b.slice(0, 7) ? `${f(a, { day: "numeric" })} to ${f(b, { day: "numeric", month: "short" })}`
    : `${f(a, { day: "numeric", month: "short" })} to ${f(b, { day: "numeric", month: "short" })}`;
}
/** "19:30" -> "7:30 pm". */
export function ampm(hhmm: string | null | undefined): string {
  const [h, m] = (hhmm ?? "").split(":").map(Number);
  return Number.isNaN(h) || m === undefined ? "" : `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "am" : "pm"}`;
}
export const names = (list: string[]) => (list.length < 2 ? list[0] ?? "" : `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}`);
export const column = (x: ExtraRow): Stage => (x.progress === "on_way" ? "on_way" : x.accepted ? "accepted" : "received");

// ── Arrivals ────────────────────────────────────────────────────────────────
export interface ArrivalHere {
  stay_id: string; property_id: string | null; file_id: string | null; guest: string | null; guests: number; unit: string | null;
  check_in: string; check_out: string; check_in_time: string | null; check_out_time: string | null; open_requests: number; photo: string | null;
}
export interface ArrivalComing extends Omit<ArrivalHere, "photo"> {
  ids: [number, number] | null; signed: boolean | null; owed: number | null; balance_done: boolean; extras: string[]; opened: boolean; missing: string[];
}
export interface ArrivalsView {
  here: ArrivalHere[]; coming: ArrivalComing[]; today: string; enabled: boolean;
  checks: { file_id: string | null; guest: string | null; unit: string | null; check_in: string; check_in_time: string | null; items: { label: string; done: boolean; problem: boolean }[] } | null;
}

// ── Extras ──────────────────────────────────────────────────────────────────
export interface ExtraAsk { id: string; guest: string | null; unit: string | null; names: string; new_time: string | null; time_now: string | null; amount: number | null }
export interface ExtrasView { rows: ExtraRow[]; asks: ExtraAsk[]; sold_week: number | null }

// ── Who gets alerted ────────────────────────────────────────────────────────
export interface ChainStepSpec { type: "on_shift" | "duty" | "role" | "staff"; duty?: string | null; role?: "owner" | "manager" | "concierge" | "foh" | "reservations" | null; staff_id?: string | null; wait_minutes?: number }
export interface AlertRule {
  key: string; label: string; icon: string; duty: string; severity: string; accept_minutes: number; fix_minutes: number; on: boolean;
  emergency: boolean; own: boolean; steps: { spec: ChainStepSpec | null; names: string[]; wait_minutes: number }[];
}
export interface AlertRulesView { rules: AlertRule[]; icons: string[]; reach: { staff: number; phone: number; whatsapp: number } }

// ── How we did ──────────────────────────────────────────────────────────────
export interface ResultsView {
  from: string; to: string; asked: number; asked_before: number; accept_minutes: number | null; fix_minutes: number | null; late: number;
  rating: number | null; rated: number; ended: number;
  ticket_expenses_total?: number; compensation_total?: number;
  days: { date: string; on_time: number; late: number }[];
  people: { name: string; requests: number; accept_minutes: number | null; late: number }[];
  again: { label: string; icon: string; unit: string | null; property_id: string | null; count: number }[];
}

// ── Your guest app ──────────────────────────────────────────────────────────
export interface GuestAppFeatures { checkin: boolean; indemnity: boolean; extras: boolean; route: boolean; requests: boolean; guide: boolean; rating: boolean }
export interface GuestAppSettings {
  enabled: boolean; features: GuestAppFeatures; theme: string; font: string; logo_key: string | null; cover_key: string | null;
  phone: string; emergency_phone: string; code_on_new_phone: boolean; scan_ids: boolean; send_link_on_booking: boolean;
  remind_missing: boolean; tell_on_whatsapp: boolean; next_offer: string; indemnity_title: string;
  indemnity: { icon: string; title: string; text: string }[]; sign_with: "name" | "draw";
  request_types: { key: string; label: string; icon: string; duty: string; severity: string; accept_minutes: number; fix_minutes: number; on: boolean }[];
  guides: Record<string, { wifi_name: string; wifi_password: string; card: { icon: string; label: string; value: string; hint: string } | null; pages: { icon: string; title: string; hint: string; body: string }[] }>;
  quick_replies: string[];
}
export interface GuestAppSettingsView {
  settings: GuestAppSettings;
  look: { name: string; logo_url: string | null; theme: string; font: string; colors?: Record<string, string> };
  cover: string | null; sign_in_url: string;
  choices: { themes: string[]; fonts: string[]; icons: string[] };
  properties: { id: string; name: string }[];
}

/** Formats rupees without decimals, e.g. 18500 -> "₹18,500". */
export const inr = (n: number | null | undefined) => (n === null || n === undefined ? "" : `₹${Math.round(n).toLocaleString("en-IN")}`);
/** Add N days to a YYYY-MM-DD date string in UTC. */
export function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
/** Returns "Today", "Tomorrow", or short formatted date relative to `today`. */
export function dayWord(iso: string, today: string): string {
  if (iso === today) return "Today";
  if (iso === addDays(today, 1)) return "Tomorrow";
  return shortDate(iso);
}

// ── Jobs and checklists (GET /ops/work) ─────────────────────────────────────
export type Phase = "before" | "during" | "after";
export interface Line { key: string; label: string; critical: boolean; source: "staff" | "system" | "manager"; status: "pending" | "green" | "red"; note: string | null; photo: string | null; by: string | null; at: string | null }
export interface Job {
  id: string; kind: string; name: string; title?: string | null; note?: string | null; phase: Phase; file_id: string | null; stay_id: string | null; guest: string | null; check_in: string | null; check_out: string | null;
  unit: string | null; property_id: string | null; helper: { name: string; staff_id: string } | null; due_at: string | null; late: boolean; status: "open" | "done" | "cancelled";
  completed_at: string | null; done: number; total: number; must_left: number; problems: number; items: Line[];
}
export interface Ticket {
  id: string; title: string; summary: string | null; category: string | null; severity: string; duty: string; unit: string | null; property_id: string | null;
  stage: "new" | "doing" | "done"; helper: { name: string; staff_id: string | null } | null; ringing: string[]; step: number; late: boolean; created_at: string; done_at: string | null;
}
export interface Work { today: string; jobs: Job[]; tickets: Ticket[]; units: { id: string; name: string }[]; kinds: { kind: string; name: string; phase: Phase }[] }
const dayOf = (iso: string) => new Date(iso).toLocaleDateString("en-CA", { timeZone: WORKSPACE_TZ });
/** When a job is for, in words: "Today, 11:00 am", "Arrives Tue 29 Dec". */
export function jobWhen(j: Pick<Job, "due_at" | "kind" | "check_in" | "check_out">, today: string): string {
  if (j.due_at) { const d = dayOf(j.due_at); return `${d === today ? "Today" : shortDate(d)}, ${timeOf(j.due_at)}`; }
  if (j.kind === "readiness" && j.check_in) return j.check_in === today ? "Arrives today" : `Arrives ${shortDate(j.check_in)}`;
  return j.check_out ? (j.check_out === today ? "Left today" : `Left ${shortDate(j.check_out)}`) : "Any time";
}
/** After a list was given to someone: say so when their phone could not be told (alerts are off on their page). */
export const givenText = (d: unknown, name: string) => ((d as { told?: boolean } | null)?.told ? `Given to ${name}` : `Given to ${name}. Their phone alerts are off, so tell them yourself`);
