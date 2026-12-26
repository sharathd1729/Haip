// Accounts › Books: types for /accounts/ledger/* (backend services/ledger_*; the books are posted by code, people type
// only manual journals and opening balances) and the small pure rules the screens share.

export interface LedgerAccount {
  id: string; code: string; name: string; kind: "asset" | "liability" | "equity" | "income" | "expense";
  group: string; section: string; system: boolean; system_key: string | null; is_active: boolean; balance: number | null;
}

export interface ToCheck { key: string; label: string; amount: number; detail: string }

export interface BooksStatus {
  on: boolean; today: string; suggested_start?: string; start_on?: string; status?: string;
  last_sync_at?: string | null;
  last_sync?: { posted: number; reversed: number; unchanged: number; errors: { source_type: string; source_id: string; error: string }[]; seconds: number } | null;
  basis?: string; to_check?: ToCheck[];
}

export interface Chart { as_of: string; accounts: LedgerAccount[]; groups: string[] }

export interface EntryRow {
  id: string; number: string | null; date: string; journal: string | null; status: "draft" | "posted" | "reversed";
  source_type: string; source_id: string; memo: string | null; reversal_of: string | null; reversed_by: string | null;
  reverse_on: string | null; by_person: boolean; amount?: number | null;
}

export interface EntryDetail extends EntryRow {
  link: string | null;
  lines: { account_id: string; account: string; debit: number; credit: number; property_id: string | null; unit: string | null; stay_id: string | null; text: string | null }[];
}

export interface EntriesPage { total: number; page: number; size: number; entries: EntryRow[] }

export interface TbRow extends LedgerAccount {
  opening_dr: number; opening_cr: number; debit: number; credit: number; closing_dr: number; closing_cr: number;
}
export interface TrialBalance {
  from: string; to: string; rows: TbRow[]; balanced: boolean;
  totals: { opening_dr: number; opening_cr: number; debit: number; credit: number; closing_dr: number; closing_cr: number };
}

export interface AccountLedger {
  account: LedgerAccount; from: string; to: string; opening: number; closing: number; capped: boolean;
  lines: (EntryRow & { debit: number; credit: number; balance: number; text: string | null; stay_id: string | null; link: string | null })[];
}

export interface PnlRow { kind: "group" | "line" | "total" | "result"; key?: string; label: string; code?: string; amount?: number; final?: boolean }
export interface CheckRow { key: string; label: string; pnl: number; ledger: number; difference: number; ok: boolean }
export interface LedgerPnl {
  month: string;
  statement: { from: string; to: string; rows: PnlRow[]; values: Record<string, number> };
  check: {
    month: string; ok: boolean; rows: CheckRow[]; waiting: number;
    bookings: ({ booking_id: string; guest: string; status: "waiting"; posts_on: string } |
      { booking_id: string; guest: string; status: "different"; pnl: Record<string, number>; ledger: Record<string, number> })[];
    person_entries: { account: string; amount: number }[];
  };
}

export interface DraftLine { account_id: string; debit: string; credit: string; text: string }

/** Where an automatic entry came from, in plain words. */
export const SOURCE_LABELS: Record<string, string> = {
  payment: "Guest payment",
  booking_month: "Booking",
  bill: "Bill",
  overhead: "Overhead",
  meta_ads: "Meta ads",
  deposit_in: "Deposit taken",
  deposit_out: "Deposit given back",
  bill_payment: "Vendor payment",
  bank_line: "Bank line",
  manual: "Your entry",
  opening: "Opening balances",
};

export const SOURCE_FILTERS: { value: string; label: string }[] = [
  { value: "", label: "All" },
  { value: "booking_month", label: "Bookings" },
  { value: "payment", label: "Payments" },
  { value: "bill", label: "Bills" },
  { value: "overhead", label: "Overheads" },
  { value: "bill_payment", label: "Vendor payments" },
  { value: "bank_line", label: "Bank lines" },
  { value: "person", label: "Your entries" },
];

export const GROUP_LABELS: Record<string, string> = {
  bank: "Bank account", cash: "Cash", current_asset: "Other current asset", fixed_asset: "Fixed asset",
  payable: "Someone we owe", loans: "Loan", equity: "Owner's money", income: "Income", other_income: "Other income",
  direct_cost: "Direct cost", running_cost: "Running cost", other_cost: "Other cost", below_ebitda: "Depreciation, interest or tax",
};

export const SECTION_ORDER = [
  "Bank and cash", "Money on its way", "Owed to us", "Tax", "Other current assets", "Fixed assets",
  "Guest money", "Costs not yet billed", "Owed by us", "To sort", "Loans", "Owner's money",
  "Income", "Other income", "Direct costs", "Running costs", "Other costs", "Below EBITDA",
];

const paise = (s: string) => Math.round((Number(s) || 0) * 100);

/** Debits minus credits of typed lines, in rupees (0 = balanced). Works in paise so 0.1 + 0.2 never misleads. */
export function journalGap(lines: Pick<DraftLine, "debit" | "credit">[]): number {
  return lines.reduce((s, l) => s + paise(l.debit) - paise(l.credit), 0) / 100;
}

/** A line counts when it has an account and exactly one side filled. */
export function usableLines<T extends DraftLine>(lines: T[]): T[] {
  return lines.filter(l => l.account_id && (paise(l.debit) > 0) !== (paise(l.credit) > 0));
}

/** The chart grouped by its section, in the statement's order; empty sections left out. */
export function chartSections(accounts: LedgerAccount[]): { section: string; accounts: LedgerAccount[] }[] {
  const by = new Map<string, LedgerAccount[]>();
  for (const a of accounts) by.set(a.section, [...(by.get(a.section) ?? []), a]);
  const order = [...SECTION_ORDER, ...[...by.keys()].filter(s => !SECTION_ORDER.includes(s))];
  return order.filter(s => by.has(s)).map(s => ({ section: s, accounts: by.get(s)! }));
}

/** Sum of balances for the system keys' accounts that are bank, cash or clearing (the "money" card). */
export function moneyBalance(accounts: LedgerAccount[]): number {
  return accounts.filter(a => a.group === "bank" || a.group === "cash").reduce((s, a) => s + (a.balance ?? 0), 0);
}

export function entrySourceLabel(e: Pick<EntryRow, "source_type" | "reversal_of">): string {
  const base = SOURCE_LABELS[e.source_type] ?? e.source_type;
  return e.reversal_of ? `Correction · ${base}` : base;
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** "2026-04-01" -> "1 April 2026" (the books' start date, written out). */
export function longDate(iso: string): string {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  return y && m && d ? `${d} ${MONTHS[m - 1]} ${y}` : iso;
}

/** The entry panel's link to the HAIP record an automatic entry came from. */
export function openLabel(source: string): string {
  if (source === "booking_month" || source === "payment" || source.startsWith("deposit")) return "Open the booking";
  if (source === "bill") return "Open the bill";
  if (source === "overhead") return "Open the expense";
  if (source === "bill_payment") return "Open the payment";
  if (source === "bank_line") return "Open the bank line";
  return "Open the record";
}
