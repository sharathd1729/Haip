// Accounts › Bills (plan Phase 3, canvas artboard "Bills"): what we owe vendors, when, and what we paid. Every figure
// comes from /accounts/bills* and /accounts/vendors (backend services/payables.py); these helpers only word it.
import type { Tone } from "@/components/ui/kit";

export type BillStatus = "not_recorded" | "paid" | "unpaid" | "part_paid" | "draft" | "waiting_approval" | "rejected";
export type BillFilter = "all" | "unpaid" | "due_week" | "overdue" | "paid" | "not_recorded" | "drafts" | "approval";

export interface Bill {
  bill_type: "ops" | "overhead";
  bill_ref: string;
  expense_id: string;
  label: string;
  account_key: string;
  account: string;
  vendor: string | null;
  party_id: string | null;
  msme: boolean;
  tds_section: string | null;
  bill_number: string | null;
  bill_date: string;
  due_on: string | null;
  unit: string | null;
  booking_id: string | null;
  repeats: boolean;
  amount: number;
  gst: number;
  paid: number;
  open: number;
  settle: "paid" | "owed" | null;
  paid_from_account_id: string | null;
  status: BillStatus;
  overdue: boolean;
  msme_late: boolean;
  has_receipt: boolean;
  /** draft = came in by mail, not counted yet · pending = waiting for approval · rejected; null = a counted bill */
  state: "draft" | "pending" | "rejected" | null;
  receipt_amount: number | null;
}

export interface BillPaymentRow {
  payment_id: string; paid_on: string; applied: number; amount: number; tds_amount: number;
  tds_section: string | null; reference: string | null; status: "posted" | "void" | "pending" | "rejected"; account: string | null;
}

export interface BillDetail extends Bill {
  paid_from: string | null;
  payments: BillPaymentRow[];
  warnings: string[];
  posts: string;
  approval: Approval | null;
}

export interface Approval {
  id: string; doc_type: string; doc_label: string; doc_ref: string; amount: number; summary: string | null;
  status: "pending" | "approved" | "rejected" | "recalled"; step: number;
  steps: { any: string[]; who: string[]; by: string | null; at: string | null }[];
  submitted_by: string | null; mine: boolean; decided_by: string | null; decided_at: string | null; reason: string | null;
  created_at: string | null; can_decide: boolean;
}

export interface BillList { total: number; page: number; size: number; bills: Bill[]; units: string[] }

export interface BillSummary {
  today: string;
  unpaid: { amount: number; count: number };
  due_week: { amount: number; count: number; to: string };
  overdue: { amount: number; count: number };
  paid_month: { amount: number; count: number; tds: number };
  not_recorded: { count: number };
  aged: Record<"not_due" | "1_30" | "31_60" | "61_90" | "over_90", number>;
  msme_late: { bill_type: string; bill_ref: string; vendor: string | null; open: number; bill_date: string }[];
  tds_to_pay: { month: string; due_on: string; total: number; sections: { section: string; amount: number }[] }[];
  tds_ca_note: string;
}

export interface Vendor {
  id: string; name: string; gstin: string | null; pan_last4: string | null; has_pan: boolean; msme: boolean;
  tds_section: string | null; payment_terms_days: number | null; default_account: string | null; note: string | null;
  is_active: boolean; open: number | null;
  bank_holder: string | null; bank_ifsc: string | null; bank_last4: string | null; has_bank: boolean; has_upi: boolean;
  guest_id: string | null; guest_name: string | null; advance: number;
}

export interface StatementRow {
  on: string; kind: "bill" | "payment" | "advance" | "netting"; text: string; debit: number; credit: number;
  note: string | null; balance: number;
}

export interface PayFrom { id: string; code: string; name: string; group: string }

export interface TdsSuggestion {
  section: string | null; rate: number | null; amount: number; note: string | null; no_pan?: boolean; ca_note: string;
}

export interface ReceiptRead {
  status: "pending" | "stored" | "done" | "failed";
  receipt_key: string;
  reason?: string;
  fields?: {
    vendor: string | null; gstin: string | null; bill_number: string | null; bill_date: string | null; due_on: string | null;
    amount: number | null; gst_amount: number | null; category: string; label: string | null; confident: boolean;
  };
}

export const FILTERS: { value: BillFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "unpaid", label: "Unpaid" },
  { value: "due_week", label: "Due this week" },
  { value: "overdue", label: "Overdue" },
  { value: "paid", label: "Paid" },
  { value: "not_recorded", label: "Payment not recorded" },
  { value: "drafts", label: "Drafts" },
  { value: "approval", label: "Waiting approval" },
];

// Kept in step with backend services/tds.py SECTIONS (the CA confirms).
export const TDS_SECTIONS: { value: string; label: string }[] = [
  { value: "194C", label: "194C · Contractors (repairs, housekeeping, transport)" },
  { value: "194J", label: "194J · Professional fees (CA, lawyer, designer)" },
  { value: "194J-T", label: "194J · Technical services" },
  { value: "194I-B", label: "194I · Rent of land, building, furniture" },
  { value: "194I-A", label: "194I · Rent of plant, equipment" },
  { value: "194H", label: "194H · Commission (agents)" },
];

export const OVERHEAD_CATEGORIES: { value: string; label: string }[] = [
  { value: "maintenance", label: "Maintenance and servicing" },
  { value: "utilities", label: "Electricity and water" },
  { value: "rent", label: "Rent" },
  { value: "salaries", label: "Salaries" },
  { value: "insurance", label: "Insurance" },
  { value: "software_phone", label: "Software and phone" },
  { value: "marketing", label: "Other marketing" },
  { value: "other", label: "Other" },
];

function days(from: string, to: string): number {
  return Math.round((Date.parse(`${to.slice(0, 10)}T00:00:00Z`) - Date.parse(`${from.slice(0, 10)}T00:00:00Z`)) / 86_400_000);
}

/** The Status column: "Due in 3 days", "Due today", "4 days late", "Paid 4 Nov", "Part paid", "How paid?". */
export function billStatus(b: Pick<Bill, "status" | "due_on" | "open" | "overdue">, today: string): { text: string; tone: Tone } {
  if (b.status === "draft") return { text: "Draft, check it", tone: "neutral" };
  if (b.status === "waiting_approval") return { text: "Waiting approval", tone: "highlight" };
  if (b.status === "rejected") return { text: "Not approved", tone: "danger" };
  if (b.status === "not_recorded") return { text: "How was it paid?", tone: "neutral" };
  if (b.status === "paid") return { text: "Paid", tone: "success" };
  const part = b.status === "part_paid" ? "Part paid · " : "";
  if (!b.due_on) return { text: `${part}Unpaid`, tone: "warning" };
  const n = days(today, b.due_on);
  if (n < 0) return { text: `${part}${-n} day${n === -1 ? "" : "s"} late`, tone: "danger" };
  if (n === 0) return { text: `${part}Due today`, tone: "highlight" };
  if (n <= 7) return { text: `${part}Due in ${n} day${n === 1 ? "" : "s"}`, tone: "highlight" };
  return { text: `${part}Unpaid`, tone: "warning" };
}

/** What TDS is worked out on: the bill before GST when the GST is shown on it. */
export function tdsBase(open: number, amount: number, gst: number): number {
  if (!amount) return 0;
  const share = open / amount;
  return Math.round((amount - gst) * share * 100) / 100;
}

const IN2 = new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const IN0 = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });

/** Money with paise only when there are any: ₹7,080 · ₹48,605.19 · −₹59. */
export function money(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return "—";
  const a = Math.abs(v);
  const s = Math.round(a * 100) % 100 === 0 ? IN0.format(Math.round(a)) : IN2.format(a);
  return v < 0 ? `−₹${s}` : `₹${s}`;
}

/** A bank line's amount with its direction: +₹25,000 · −₹14,820. */
export function signed(v: number): string {
  return v > 0 ? `+${money(v)}` : money(v);
}

/** "Pay the vendor": what leaves the bank after TDS. */
export function netPay(amount: number, tds: number): number {
  return Math.round((amount - tds) * 100) / 100;
}

/** The receipt's own total differs from what was saved (more than ₹1): worth a second look. */
export function receiptDiffers(b: Pick<Bill, "receipt_amount" | "amount">): boolean {
  return b.receipt_amount != null && Math.abs(b.receipt_amount - b.amount) > 1;
}

/** One vendor's selected bills -> one payment body each (Pay several at once). */
export function groupForPay(bills: Pick<Bill, "bill_type" | "bill_ref" | "party_id" | "open">[]): Map<string, { bill_type: string; bill_ref: string; amount: number }[]> {
  const out = new Map<string, { bill_type: string; bill_ref: string; amount: number }[]>();
  for (const b of bills) {
    const k = b.party_id ?? "";
    out.set(k, [...(out.get(k) ?? []), { bill_type: b.bill_type, bill_ref: b.bill_ref, amount: b.open }]);
  }
  return out;
}

export const APPROVER_ROLES: { value: string; label: string }[] = [
  { value: "role:owner", label: "An owner" },
  { value: "role:manager", label: "A manager" },
  { value: "role:compliance", label: "Compliance" },
  { value: "role:reservations", label: "Reservations" },
];
