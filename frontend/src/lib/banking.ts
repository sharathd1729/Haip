// Accounts › Bank (plan Phase 4, canvas artboard "Bank"): statement lines matched to what HAIP already knows, rules,
// and the month's reconciliation. Every figure comes from /accounts/bank/* (backend services/bank_*.py).
import type { Tone } from "@/components/ui/kit";

export type LineState = "to_check" | "suggested" | "matched" | "excluded";
export type MatchKind =
  | "payment" | "deposit_in" | "deposit_out" | "settlement" | "bill_payment" | "pay_bill" | "account" | "transfer" | "transfer_pair"
  | "records" | "ota_payout";
export type RecordKind = "payment" | "deposit_in" | "deposit_out" | "settlement" | "bill_payment" | "ota_payout";
export interface RecordRef { kind: RecordKind; ref: string; amount?: number }

export interface BankAccount {
  id: string; name: string; bank: string | null; bank_label: string | null; last4: string | null;
  kind: "current" | "savings" | "card" | "cash"; ledger_account_id: string; ledger_code: string | null;
  has_mapping: boolean; is_active: boolean; books_balance?: number; to_check?: number;
}

export interface BankAccounts {
  accounts: BankAccount[];
  razorpay_unsettled: number | null;
  razorpay_connected: boolean;
  banks: Record<string, string>;
  ledger_choices: { id: string; code: string; name: string }[];
}

export interface Suggestion {
  kind: MatchKind; ref: string; label: string; stay_id?: string; rule_id?: string; auto?: boolean;
  /** kind records: what the line is made of, and the bank's fee taken from it */
  refs?: RecordRef[]; fee?: number; split?: "nights" | null;
}

export interface BankLine {
  id: string; date: string; description: string; reference: string | null; amount: number; balance: number | null;
  state: LineState; match_kind: MatchKind | null; match_ref: string | null; match_label: string | null;
  suggestion: Suggestion | null; reason: string | null; locked: boolean;
}

export interface Reconcile {
  period_end: string; last_reconciled: string | null; last_id: string | null; opening: number | null;
  statement_closing: number | null; printed_closing: number | null; books: number; difference: number | null;
  open_lines: number; can_save: boolean; problems: string[];
}

export interface Statement {
  account: BankAccount;
  from: string;
  to: string;
  lines: BankLine[];
  counts: { all: number; to_check: number; suggested: number; matched: number; auto_matched: number; excluded: number };
  to_check_net: number;
  money_in: number;
  money_out: number;
  opening: number | null;
  closing: number | null;
  last_import: { at: string | null; filename: string | null; added: number; duplicates: number } | null;
  reconcile: Reconcile | null;
  history: { id: string; period_end: string; opening: number; closing: number; status: "done" | "undone"; note: string | null }[];
}

export interface EntryRow { account: string; debit: number | null; credit: number | null }

export interface LineDetail extends BankLine {
  account_name: string;
  posts: { rows: EntryRow[]; debit?: number; credit?: number; balanced?: boolean; note: string | null };
  settlement?: {
    id: string; utr: string | null; settled_on: string | null; amount: number; fees: number; tax: number;
    payments: { stay_id: string; guest: string; unit: string | null; check_in: string | null; amount: number; fee: number; tax: number }[];
  } | null;
  candidates: {
    records: { kind: MatchKind; ref: string; label: string; stay_id?: string }[];
    open_bills: { bill_type: "ops" | "overhead"; bill_ref: string; label: string; vendor: string | null; open: number; due_on: string | null; tds_section: string | null; party_id: string | null }[];
    other_banks: { id: string; name: string }[];
    near?: { kind: RecordKind; ref: string; amount: number; label: string; stay_id?: string }[];
  } | null;
}

export interface Rule {
  id: string; name: string; contains: string; direction: "in" | "out" | "any"; account_id: string; account: string | null;
  auto: boolean; bank_account_id: string | null; is_active: boolean; position: number; split?: "nights" | null;
}

export interface Preview {
  columns: Record<string, string>; lines: number; new: number; duplicates: number; from: string; to: string;
  money_in: number; money_out: number;
  sample: { date: string; description: string; reference: string | null; amount: number; balance: number | null }[];
  skipped: string[];
}

export const KIND_LABELS: Record<MatchKind, string> = {
  payment: "Guest payment",
  deposit_in: "Security deposit taken",
  deposit_out: "Security deposit given back",
  settlement: "Razorpay payout",
  bill_payment: "Vendor payment",
  pay_bill: "Pay an open bill",
  account: "An account",
  transfer: "Transfer between your accounts",
  transfer_pair: "Transfer between your accounts",
  records: "Several records",
  ota_payout: "OTA payout",
};

/** Picked records against a bank line: what they add up to and what the bank took or added beyond them. */
export function recordsGap(lineAmount: number, picked: { amount: number }[]): { total: number; diff: number } {
  const total = Math.round(picked.reduce((a, p) => a + p.amount, 0) * 100) / 100;
  return { total, diff: Math.round((Math.abs(lineAmount) - total) * 100) / 100 };
}

export const COLUMN_FIELDS: { key: string; label: string; required?: boolean }[] = [
  { key: "date", label: "Date", required: true },
  { key: "description", label: "Narration / description" },
  { key: "reference", label: "Reference / cheque no." },
  { key: "debit", label: "Withdrawal (money out)" },
  { key: "credit", label: "Deposit (money in)" },
  { key: "amount", label: "One amount column (− for money out)" },
  { key: "balance", label: "Balance" },
];

/** A line's second row on the list: "Suggested: …", "Rule: …", "Matched: …", "Left out: …", "No match yet". */
export function lineHint(l: Pick<BankLine, "state" | "suggestion" | "match_label" | "reason">): { text: string; tone: Tone } {
  if (l.state === "matched") return { text: `Matched: ${l.match_label ?? "done"}`, tone: "success" };
  if (l.state === "excluded") return { text: `Left out: ${l.reason ?? "no reason given"}`, tone: "neutral" };
  if (l.suggestion) {
    return { text: `Suggested: ${l.suggestion.label}`, tone: "brand" };
  }
  return { text: "No match yet", tone: "warning" };
}

/** The account chip's label: "HDFC current ··4821". */
export function accountLabel(a: Pick<BankAccount, "name" | "last4">): string {
  return a.last4 ? `${a.name} ··${a.last4}` : a.name;
}

/** The import sheet's error, when the columns could not be found: the headings to map, else null. */
export function mappingNeeded(err: unknown): string[] | null {
  const d = (err as { response?: { data?: { detail?: { code?: string; headers?: string[] } } } })?.response?.data?.detail;
  return d && typeof d === "object" && d.code === "map_columns" ? d.headers ?? [] : null;
}

/** A column map is usable when it names a date and some money column. */
export function mapReady(m: Record<string, string>): boolean {
  return !!m.date && !!(m.amount || m.debit || m.credit);
}

/** Accounts a person may post a bank line or a rule to: not the books' own automatic ones (bookings post those). */
export const AUTO_KEYS = /^(income:|clearing:|advances$|deposits_held$|receivable:|bills_pending$|tax:output_gst$|paid_unrecorded$)/;
