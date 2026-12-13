// Accounts (profit and loss per booking and per month). Types for /accounts/* (backend services/accounts_pnl.py is the
// one calculation; nothing here adds or splits money) and the small formatting rules the screens share.

export type Basis = "check_in" | "nights" | "payment";

export interface AccountsSettings {
  basis: Basis;
  claims_itc: boolean;
  channel_fees: Record<string, string>;
  gateway_fee_percent: string | null;
  overhead_share: boolean;
}

export interface StatementRow {
  kind: "group" | "line" | "total" | "result";
  key?: string;
  label: string;
  amount?: number;
  pct?: number | null;
  estimate?: boolean;
  final?: boolean;
}

export interface StreamRow {
  key: string; label: string; bookings: number; revenue: number; gst: number; net: number; costs: number;
  margin: number; margin_pct: number | null;
}

export interface BookingRow {
  booking_id: string; guest: string; unit: string; check_in: string; check_out: string; nights: number; status: string;
  channel: string; invoice: string | null; gst_percent: number; share: number | null;
  revenue: number; gst: number; net: number; bills: number; fees: number; profit: number; margin_pct: number | null;
  overhead_share: number | null; after_overheads: number | null; no_bills: boolean; has_file: boolean; file_id: string | null;
  streams: string[];
}

export interface Pnl {
  month: string; from: string; to: string; today: string; settings: AccountsSettings; core_label: string;
  totals: {
    bookings: number; revenue: number; gst: number; net: number; direct_costs: number; fees: number; overheads: number;
    costs: number; gross_profit: number; profit: number; margin_pct: number | null; profit_change_pct: number | string | null;
    meta_ads: number;
  };
  statement: StatementRow[];
  streams: StreamRow[];
  bookings: BookingRow[];
  trend: { month: string; revenue: number; net: number; costs: number; profit: number; bookings: number }[];
  not_counted: { deposits_held: number; deposits_held_count: number; owed: number; no_bills: number };
}

export interface BookingPnl extends BookingRow {
  month: string;
  lines: { stream: string; stream_label: string; label: string; gross: number; net: number; gst: number }[];
  bills_list: { category: string; label: string; amount: number; gst_amount: number | null; cost: number; vendor: string | null; on: string }[];
  commission: number; gateway: number; paid: number; owed: number;
  deposit: { amount: number; status: string } | null;
}

export interface Expense {
  id: string; label: string; category: string; category_label: string; amount: number; gst_amount: number | null;
  spent_on: string; repeats: "none" | "monthly"; ends_on: string | null; property_id: string | null; unit: string | null;
  vendor: string | null; note: string | null;
}

export interface Expenses {
  month: string; settings: AccountsSettings;
  categories: { key: string; label: string }[];
  units: { id: string; name: string }[];
  overheads: Expense[];
  meta_ads: number; overheads_total: number; overheads_gst: number; other_monthly: Expense[];
  bills: { total: number; count: number; gst: number; by_category: { key: string; label: string; amount: number }[] };
}

export interface Gst {
  month: string; settings: AccountsSettings;
  output: {
    invoices: number; taxable: number; cgst: number; sgst: number; igst: number; tax: number; total: number; superseded: number;
    by_rate: { rate: number; count: number; taxable: number; tax: number }[];
  };
  input: { tax: number; bills: number; overheads: number; without_gst_typed: number };
  payable_with_credit: number; payable_without_credit: number;
  invoices: { id: string; number: string; status: string; stay_id: string | null; issued_on: string; guest: string; rate: number;
    taxable: number; cgst: number; sgst: number; igst: number; total: number }[];
  not_invoiced: { booking_id: string; guest: string; check_in: string; total: number }[];
}

export interface SettingsOut {
  settings: AccountsSettings; channels: string[]; channels_in_bookings: string[]; bookings_per_channel: Record<string, number>;
}

const IN = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });

/** A table figure in lakh groups, no symbol: 1,25,000. A cost passed as negative prints in brackets: (1,11,600). */
export function amt(v: number | null | undefined, opts: { brackets?: boolean } = {}): string {
  if (v == null || !Number.isFinite(v)) return "—";
  const r = Math.round(v);
  if (r < 0 && opts.brackets !== false) return `(${IN.format(-r)})`;
  return IN.format(r);
}

/** A headline figure: ₹1,25,000, a loss as −₹40,000. */
export function rs(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return "—";
  const r = Math.round(v);
  return r < 0 ? `−₹${IN.format(-r)}` : `₹${IN.format(r)}`;
}

export function pct(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return "—";
  return `${Number(v).toFixed(Math.abs(v) >= 10 ? 0 : 1)}%`;
}

/** "YYYY-MM" n months away. */
export function shiftMonth(month: string, n: number): string {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

export function monthName(month: string, style: "long" | "short" = "long", year = true): string {
  return new Date(`${month}-01T00:00:00Z`).toLocaleDateString("en-IN", { month: style, ...(year ? { year: "numeric" } : {}), timeZone: "UTC" });
}

/** "8–10 Nov" (same month) or "30 Nov – 2 Dec". */
export function dateRange(from: string, to: string): string {
  const f = new Date(`${from}T00:00:00Z`), t = new Date(`${to}T00:00:00Z`);
  const mon = (d: Date) => d.toLocaleDateString("en-IN", { month: "short", timeZone: "UTC" });
  if (from === to) return `${f.getUTCDate()} ${mon(f)}`;
  if (f.getUTCMonth() === t.getUTCMonth()) return `${f.getUTCDate()}–${t.getUTCDate()} ${mon(t)}`;
  return `${f.getUTCDate()} ${mon(f)} – ${t.getUTCDate()} ${mon(t)}`;
}

export function shortDate(iso: string): string {
  return new Date(`${iso.slice(0, 10)}T00:00:00Z`).toLocaleDateString("en-IN", { day: "2-digit", month: "short", timeZone: "UTC" });
}

/** How a month's revenue is picked, in the owner's words (the subtitle under the page title). */
export const BASIS_TEXT: Record<Basis, string> = {
  check_in: "Counted in the month the guest checks in.",
  nights: "Split across months by the nights in each.",
  payment: "Counted when the money comes in.",
};

export const BASIS_OPTIONS: { value: Basis; label: string; hint: string }[] = [
  { value: "check_in", label: "Check-in month", hint: "The whole booking counts in the month the guest arrives." },
  { value: "nights", label: "Split by nights", hint: "A stay over two months is shared by its nights in each." },
  { value: "payment", label: "When money comes in", hint: "Cash basis: each month counts what was received in it." },
];

/** The profit change pill, only against a real previous month (no "+3,000%" against a near-zero baseline). */
export function profitChange(change: number | string | null | undefined, prevMonth: string): { text: string; tone: "success" | "danger" } | null {
  if (change == null) return null;
  const c = Number(change);
  if (!Number.isFinite(c) || Math.abs(c) > 500) return null;
  const sign = c > 0 ? "+" : c < 0 ? "−" : "";
  return { text: `${sign}${Math.abs(c).toFixed(0)}% vs ${monthName(prevMonth, "short", false)}`, tone: c >= 0 ? "success" : "danger" };
}

const CHANNEL_NAMES: Record<string, string> = {
  direct: "Direct", website: "Website", instagram: "Instagram", referral: "Referral", whatsapp: "WhatsApp", airbnb: "Airbnb",
  bookingcom: "Booking.com", makemytrip: "MakeMyTrip", agoda: "Agoda", goibibo: "Goibibo", vrbo: "Vrbo", creator: "Creator",
  ical: "Calendar feed", meta: "Meta ad",
};

export function channelName(key: string | null | undefined): string {
  const k = (key ?? "direct").toLowerCase().replace(/[^a-z0-9]/g, "") || "direct";
  return CHANNEL_NAMES[k] ?? (key ? key.charAt(0).toUpperCase() + key.slice(1) : "Direct");
}
