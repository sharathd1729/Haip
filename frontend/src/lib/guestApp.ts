// The guest app (/r/app/<token>) and the staff phone page (/r/team/<token>): types, calls and the small words both use.
// Backend: endpoints/guest_app.py. No HAIP login here, only the private link; a phone that passed the WhatsApp code keeps its
// key in localStorage and sends it as X-Guest-Key.

// Through the page's own address (next.config.ts forwards /api/v1), so jolliday.genhaip.com needs no cross-site rules.
export const API = "/api/v1";

export type Stage = "received" | "accepted" | "on_way" | "check" | "done";
export interface Step { key: "ids" | "sign" | "details" | "balance"; done: boolean; count?: number; of?: number }
export interface Message { id: string; side: "guest" | "staff" | "note"; author: string | null; body: string | null; photo: string | null; at: string }
export interface GuestRequest {
  id: string; type: string | null; label: string; icon: string; text: string | null; stage: Stage; cancelled: boolean;
  helper: { name: string } | null; ringing: string[]; held: boolean; eta_minutes: number | null;
  asked_at: string; accepted_at: string | null; on_way_at: string | null; fixed_at: string | null;
  accept_by: string | null; fix_by: string | null; messages?: Message[]; emergency_phone?: string | null;
}
export interface Look {
  name: string; slug: string; logo: string | null; theme: string; font: string; phone: string | null; timezone: string;
  booking: string; unit: string; is_trip: boolean;
}
export interface Home {
  business: Look;
  features: { checkin: boolean; indemnity: boolean; extras: boolean; route: boolean; requests: boolean; guide: boolean; rating: boolean; scan_ids: boolean };
  phase: "before" | "now" | "after" | "cancelled";
  trip: {
    id: string; title: string; first_name: string; unit: string | null; cover: string | null; check_in: string; check_out: string;
    check_in_time: string | null; check_out_time: string | null; nights: number; guests: number; days_to_go: number; tonight: string;
  };
  crew: { name: string; role: string } | null;
  money: { total: number; paid: number; owed: number };
  checkin: { steps: Step[]; done: number; total: number };
  invoice: boolean;
  live_request: GuestRequest | null;
  request_types: { key: string; label: string; icon: string }[];
  emergency_phone: string | null;
  after?: {
    deposit: { amount: number; status: string; kept: number; reason: string | null; returned_on: string | null } | null;
    rating: { stars: number; words: string } | null; review_url: string | null; offer: string | null;
  };
}
export interface Offer {
  id: string; name: string; description: string | null; price: number; unit: string | null; default_quantity: number; max_quantity: number;
  needs_approval: boolean; available: boolean; unavailable_reason: string | null; tagline: string; includes: string[]; group: string;
  ready_time: string | null; new_time: string | null; photo: string | null; days: string[];
}
export interface Order {
  id: string; status: string; amount: number; pay_url: string | null; decline_reason?: string | null; progress: string | null;
  refund_status: string | null; wanted_on: string | null; helper: string | null; paid_at: string | null; accepted_at: string | null;
  delivered_at: string | null;
  items: { name: string; quantity: number; line_total: number; wanted_on: string | null; ready_time: string | null; category: string | null; photo: string | null }[];
}

export class ApiError extends Error {
  constructor(public status: number, message: string, public detail?: unknown) { super(message); }
}

/** The words of a refusal: the server's own sentence, or the first field problem, or a plain fallback. */
export function errorWords(detail: unknown, fallback = "Something went wrong. Please try again."): string {
  if (typeof detail === "string") return detail;
  if (Array.isArray(detail) && detail[0]?.msg) return String(detail[0].msg).replace(/^Value error, /, "");
  if (detail && typeof detail === "object" && "message" in detail) return String((detail as { message: unknown }).message);
  return fallback;
}

export async function call<T>(path: string, init: { method?: string; json?: unknown; form?: FormData; key?: string | null } = {}): Promise<T> {
  const headers: Record<string, string> = {};
  if (init.json !== undefined) headers["Content-Type"] = "application/json";
  if (init.key) headers["X-Guest-Key"] = init.key;
  let r: Response;
  try {
    r = await fetch(`${API}${path}`, {
      method: init.method ?? (init.json !== undefined || init.form ? "POST" : "GET"),
      headers, body: init.form ?? (init.json !== undefined ? JSON.stringify(init.json) : undefined),
    });
  } catch {
    throw new ApiError(0, "No connection. Check your internet and try again.");
  }
  const data = r.status === 204 ? null : await r.json().catch(() => null);
  if (!r.ok) throw new ApiError(r.status, r.status === 429 ? "Too many tries. Please wait a minute." : errorWords(data?.detail), data?.detail);
  return data as T;
}

// ── What this phone remembers ───────────────────────────────────────────────

export interface SavedTrip { token: string; key: string; title: string; photo: string | null; check_in: string; check_out: string }
const store = (): Storage | null => { try { return window.localStorage; } catch { return null; } };
export const deviceKey = (token: string) => store()?.getItem(`haip.guest.key.${token}`) ?? null;
export function saveTrips(slug: string, name: string | null, trips: SavedTrip[]): void {
  const s = store();
  trips.forEach(t => s?.setItem(`haip.guest.key.${t.token}`, t.key));
  s?.setItem(`haip.guest.trips.${slug}`, JSON.stringify({ name, trips }));
}
export function savedTrips(slug: string): { name: string | null; trips: SavedTrip[] } | null {
  try { return JSON.parse(store()?.getItem(`haip.guest.trips.${slug}`) ?? "null"); } catch { return null; }
}
export function forgetTrips(slug: string): void {
  savedTrips(slug)?.trips.forEach(t => store()?.removeItem(`haip.guest.key.${t.token}`));
  store()?.removeItem(`haip.guest.trips.${slug}`);
}

// ── Words ───────────────────────────────────────────────────────────────────

export const rupees = (n: number) => `₹${n.toLocaleString("en-IN", { maximumFractionDigits: n % 1 ? 2 : 0 })}`;
/** "2026-12-27" -> "Sun 27 Dec" (a plain date: never shifted by a time zone). */
export const day = (iso: string, opts: Intl.DateTimeFormatOptions = { weekday: "short", day: "numeric", month: "short" }) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { ...opts, timeZone: "UTC" }).replace(",", "");
/** "16:00" -> "4 pm", "19:30" -> "7:30 pm". */
export function clock(hhmm: string | null | undefined): string | null {
  const m = /^(\d{1,2}):(\d{2})/.exec(hhmm ?? "");
  if (!m) return null;
  const h = Number(m[1]);
  return `${h % 12 || 12}${m[2] === "00" ? "" : `:${m[2]}`} ${h < 12 ? "am" : "pm"}`;
}
/** A moment, in the business's own time zone: "3:12 pm". */
export const at = (iso: string | null, tz = "Asia/Kolkata") =>
  iso ? new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: tz }).toLowerCase() : "";
export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** What to call a request: the guest's own words, cut at a word, so two broken things do not read the same. As a page heading
 *  (`heading`) long words give way to the kind of request, because the words stand right below it. */
export function requestTitle(r: Pick<GuestRequest, "text" | "label">, heading = false): string {
  const t = (r.text ?? "").trim().replace(/[.!]+$/, "").replace(/\s+/g, " ");
  if (!t) return r.label;
  if (t.length <= 34) return t;
  return heading ? r.label : `${t.slice(0, 34).replace(/\s+\S*$/, "")}…`;
}
/** The line under a request: who is on it and what happens next. Never a time nobody promised. */
export function requestLine(r: GuestRequest, tz?: string, now = Date.now()): string {
  const who = r.helper?.name;
  if (r.cancelled) return "Cancelled";
  if (r.stage === "done") return r.fixed_at ? `Done at ${at(r.fixed_at, tz)}` : "Done";
  if (r.stage === "check") return "Is it fixed? Tell us";
  if (r.stage === "on_way") {
    const left = minutesLeft(r, now);
    return left > 0 ? `${who ?? "Someone"} is ${plural(left, "minute")} away` : `${who ?? "Someone"} is almost there`;
  }
  if (r.stage === "accepted") return `${who ?? "The team"} is looking after this`;
  if (r.held) return "We have it. The team starts in the morning";
  return r.ringing[0] ? `${r.ringing[0]}'s phone is ringing` : "We have told the team";
}
export function minutesLeft(r: Pick<GuestRequest, "on_way_at" | "eta_minutes">, now = Date.now()): number {
  if (!r.on_way_at || !r.eta_minutes) return 0;
  return Math.max(0, Math.ceil(r.eta_minutes - (now - new Date(r.on_way_at).getTime()) / 60000));
}

export type OrderStep = { key: string; label: string; note: string | null; state: "done" | "now" | "next" };
/** Paid -> preparing -> on its way -> ready, from what the team really ticked. */
export function orderSteps(o: Order, tz?: string): OrderStep[] {
  const reached = o.progress === "delivered" ? 3 : o.progress === "on_way" ? 2 : o.progress === "preparing" ? 1 : 0;
  const ready = clock(o.items[0]?.ready_time);
  const who = o.helper;
  const rows: [string, string, string | null][] = [
    ["paid", "Paid", at(o.paid_at, tz) || null],
    ["preparing", reached >= 1 && who ? `${who} is preparing it` : "Being prepared", o.accepted_at ? `Accepted ${at(o.accepted_at, tz)}` : null],
    ["on_way", "On its way", null],
    ["delivered", "Ready for you", o.delivered_at ? at(o.delivered_at, tz) : ready],
  ];
  return rows.map(([key, label, note], i) => ({ key, label, note, state: i <= (reached === 3 ? 3 : reached - 1) || (i === 0) ? "done" : i === Math.max(1, reached) ? "now" : "next" }));
}

/** Finger strokes as an SVG path the server accepts (M and L only, one decimal). */
export const toPath = (strokes: [number, number][][]) =>
  strokes.filter(s => s.length > 1).map(s => s.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`).join(" ")).join(" ");

// ── The ID form ─────────────────────────────────────────────────────────────

export type IdField = "name" | "age" | "nationality" | "id_type" | "id_number" | "passport_number" | "passport_expires_on" | "visa_type" | "visa_number"
  | "visa_expires_on" | "arrived_india_on" | "arrived_from" | "onward_to" | "passport_photo_id" | "visa_photo_id";
type IdValues = Record<IdField, string>;

/** 123456789012 -> "1234 5678 9012", the way it is printed on the card. */
export const groupDigits = (v: string): string => v.replace(/\D/g, "").slice(0, 12).replace(/(\d{4})(?=\d)/g, "$1 ");

/** What the photo reader found, in the form's own fields. A passport from abroad fills the passport fields, not the Indian ID. */
export function fromScan(found: Record<string, unknown>, year: number): Partial<IdValues> {
  const s = (k: string) => String(found[k] ?? "").trim();
  const out: Partial<IdValues> = {}, country = s("nationality") || "IN", number = s("id_number");
  if (s("name")) out.name = s("name");
  const born = Number(found.birth_year);
  if (born > 1900 && born <= year) out.age = String(year - born);
  out.nationality = country;
  if (country === "IN") {
    if (s("id_type")) out.id_type = s("id_type");
    if (number) out.id_number = out.id_type === "aadhaar" ? groupDigits(number) : number;
  } else {
    if (number) out.passport_number = number;
    if (/^\d{4}-\d{2}-\d{2}$/.test(s("expiry"))) out.passport_expires_on = s("expiry");
  }
  return out;
}

/** What is still missing, said under the field it is about. The server has the last word on every rule. */
export function idProblems(p: IdValues, rule: { ask: "off" | "ask" | "req"; noVisa: string[] }): Partial<IdValues> {
  const bad: Partial<IdValues> = {}, abroad = p.nationality !== "IN", free = rule.noVisa.includes(p.nationality);
  const need = (k: IdField, words: string) => { if (!p[k].trim()) bad[k] = words; };
  need("name", "Write the name");
  if (!p.nationality) bad.nationality = "Choose the country";
  if (rule.ask === "req") need("age", "Write the age");
  if (!abroad || (free && !p.passport_number)) {
    const digits = p.id_number.replace(/\D/g, "");
    if (p.id_type === "aadhaar" ? digits.length !== 12 : p.id_number.trim().length < 5) bad.id_number = p.id_type === "aadhaar" ? "An Aadhaar number has 12 digits" : "This looks too short";
  }
  if (abroad) {
    if (!free || p.passport_number) { need("passport_number", "Write the passport number"); need("passport_expires_on", "Choose the date"); need("passport_photo_id", "Add this photo"); }
    if (!free) need("visa_type", "Choose the kind of visa");
    if (p.visa_type) { need("visa_number", "Write the number"); need("visa_photo_id", "Add this photo"); if (p.visa_type !== "oci") need("visa_expires_on", "Choose the date"); }
    need("arrived_india_on", "Choose the date"); need("arrived_from", "City and country"); need("onward_to", "City and country");
  }
  return bad;
}
