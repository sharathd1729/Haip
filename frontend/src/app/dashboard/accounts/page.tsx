"use client";
// Accounts (13 Dec 2026, design canvas claude.ai/artifact/QG9dshhv1XCJrk6trVm6Un): the money HAIP already records turned
// into a profit and loss, per booking and per month, split by revenue stream, with GST and expenses. Every number comes
// from /accounts/* (backend services/accounts_pnl.py, the one calculation); this page only lays it out.
// Tabs: Profit and loss | Bookings | Expenses | Bank | Bills | GST | Books (Books = the double-entry ledger, Bank + Bills = plan
// phases 4 and 3, 15 Dec 2026: components/accounts/{books,bank,bills}). Reading needs revenue.read; overheads and choices money.manage;
// the Excel file reports.export.
import { useState } from "react";
import { useSearchParams } from "next/navigation";
import { useSession } from "next-auth/react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import api from "@/lib/api";
import { Card, EmptyState, PageHeader, Tabs } from "@/components/ui/kit";
import { Skeleton } from "@/components/ui/skeleton";
import { Camera, ChevronLeft, ChevronRight, Download, IndianRupee, Plus, SlidersHorizontal, Upload } from "@/lib/icons";
import { useCan } from "@/lib/access";
import { useIsPhone } from "@/lib/useIsPhone";
import { DOWNLOAD_TIMEOUT_MS, downloadErrorMessage, saveBlob, toBlob } from "@/lib/download";
import { useToast } from "@/components/ui/toast";
import { BASIS_TEXT, monthName, shiftMonth, type Expense, type Expenses, type Gst, type Pnl } from "@/lib/accounts";
import { PnlPhone, PnlTab } from "@/components/accounts/PnlTab";
import { BookingsPhone, BookingsTab, type BookingFilter } from "@/components/accounts/BookingsTab";
import { BookingDrawer } from "@/components/accounts/BookingDrawer";
import { ExpensesTab } from "@/components/accounts/ExpensesTab";
import { ExpenseSheet } from "@/components/accounts/ExpenseSheet";
import { GstTab } from "@/components/accounts/GstTab";
import { SettingsSheet } from "@/components/accounts/SettingsSheet";
import { BooksTab } from "@/components/accounts/books/BooksTab";
import { BillsTab } from "@/components/accounts/bills/BillsTab";
import { BankTab } from "@/components/accounts/bank/BankTab";
import { OtaPayoutsCard } from "@/components/accounts/bank/OtaPayouts";
import { PettyCashTab } from "@/components/accounts/cash/PettyCashTab";
import { ApprovalsSheet, useApprovalsCount } from "@/components/accounts/approvals/Approvals";

type Tab = "pnl" | "bookings" | "expenses" | "bank" | "bills" | "cash" | "gst" | "books";
const TABS: Tab[] = ["pnl", "bookings", "expenses", "bank", "bills", "cash", "gst", "books"];
const TAB_LABELS: Record<Tab, string> = { pnl: "Profit and loss", bookings: "Bookings", expenses: "Expenses", bank: "Bank", bills: "Bills", cash: "Petty cash", gst: "GST", books: "Books" };

function MonthSwitch({ month, onMonth, today, compact }: { month: string | null; onMonth: (m: string) => void; today: string | null; compact?: boolean }) {
  const current = today?.slice(0, 7);
  const btn = "flex size-11 items-center justify-center rounded-full text-[var(--haip-fg)] hover:bg-[var(--hover-bg)] disabled:opacity-40";
  return (
    <div className="flex shrink-0 items-center rounded-full border border-[var(--haip-border)] bg-[var(--haip-card)]">
      <button type="button" className={btn} aria-label="Previous month" disabled={!month} onClick={() => month && onMonth(shiftMonth(month, -1))}>
        <ChevronLeft size={18} />
      </button>
      <span className={compact ? "min-w-[5.5rem] text-center text-[15px] font-semibold text-[var(--haip-fg)]" : "min-w-[8.5rem] text-center text-[15px] font-semibold text-[var(--haip-fg)]"} aria-live="polite">
        {month ? monthName(month, compact ? "short" : "long") : "…"}
      </span>
      <button type="button" className={btn} aria-label="Next month" disabled={!month || (!!current && month >= shiftMonth(current, 2))}
        onClick={() => month && onMonth(shiftMonth(month, 1))}>
        <ChevronRight size={18} />
      </button>
    </div>
  );
}

function Loading() {
  return (
    <div className="flex flex-col gap-4" aria-busy="true">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">{[0, 1, 2, 3, 4].map(i => <Skeleton key={i} className="h-28" />)}</div>
      <Skeleton className="h-96" />
    </div>
  );
}

function Failed({ what, onRetry }: { what: string; onRetry: () => void }) {
  return (
    <Card><EmptyState title={`${what} didn't load`} hint="Check your connection and try again."
      action={<button type="button" className="haip-btn-primary min-h-12 px-5" onClick={onRetry}>Try again</button>} /></Card>
  );
}

export default function AccountsPage() {
  const params = useSearchParams();
  const qc = useQueryClient();
  const can = useCan();
  const phone = useIsPhone();
  const { toast } = useToast();
  const { data: session } = useSession();
  const isOwner = (session?.user as { role?: string } | undefined)?.role === "owner";
  const canEdit = can("money.manage");
  const [approvalsOpen, setApprovalsOpen] = useState(false);
  const approvals = useApprovalsCount();
  const forMe = approvals.data?.for_me ?? 0;
  const canExport = can("reports.export");
  const askedTab = params.get("tab") as Tab | null;
  const askedMonth = params.get("month");
  const [tab, setTab] = useState<Tab>(askedTab && TABS.includes(askedTab) ? askedTab : "pnl");
  const [monthPick, setMonthPick] = useState<string | null>(askedMonth && /^\d{4}-\d{2}$/.test(askedMonth) ? askedMonth : null);
  const [filter, setFilter] = useState<BookingFilter>({ unit: null, noBills: false });
  const [booking, setBooking] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ expense: Expense | null } | null>(null);
  const [choices, setChoices] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [billSheet, setBillSheet] = useState<"add" | "snap" | "vendors" | null>(null);
  const [bankSheet, setBankSheet] = useState<"add" | "import" | null>(null);

  // No month picked = the workspace's current month (the server decides "today" in its timezone).
  const pnl = useQuery<Pnl>({
    queryKey: ["accounts-pnl", monthPick], staleTime: 30_000,
    queryFn: () => api.get("/accounts/pnl", { params: monthPick ? { month: monthPick } : {} }).then(r => r.data),
  });
  const month = monthPick ?? pnl.data?.month ?? null;
  const expenses = useQuery<Expenses>({
    queryKey: ["accounts-expenses", month], enabled: !!month && (tab === "expenses" || !!editing), staleTime: 30_000,
    queryFn: () => api.get("/accounts/expenses", { params: { month } }).then(r => r.data),
  });
  const gst = useQuery<Gst>({
    queryKey: ["accounts-gst", month], enabled: !!month && tab === "gst", staleTime: 30_000,
    queryFn: () => api.get("/accounts/gst", { params: { month } }).then(r => r.data),
  });
  const refresh = () => {
    for (const k of ["accounts-pnl", "accounts-expenses", "accounts-gst", "accounts-booking", "accounts-settings"]) qc.invalidateQueries({ queryKey: [k] });
  };
  const showNoBills = () => { setFilter({ unit: null, noBills: true }); setTab("bookings"); };

  const download = async () => {
    if (!month) return;
    setDownloading(true);
    try {
      const r = await api.get("/accounts/export.xlsx", { params: { month }, responseType: "blob", timeout: DOWNLOAD_TIMEOUT_MS });
      await saveBlob(toBlob(r.data, String(r.headers?.["content-type"] ?? "") || null), `accounts-${month}.xlsx`);
    } catch (e) {
      toast({ title: await downloadErrorMessage(e, "The download failed. Please try again."), variant: "error" });
    } finally {
      setDownloading(false);
    }
  };

  const data = pnl.data;
  const basis = data?.settings.basis ?? "check_in";
  const actions = (
    <div className="flex flex-wrap items-center gap-2">
      <MonthSwitch month={month} onMonth={m => { setMonthPick(m); setFilter({ unit: null, noBills: false }); }} today={data?.today ?? null} />
      {!phone && canEdit && tab === "bills" && (
        <>
          <button type="button" className="haip-btn-secondary inline-flex min-h-11 items-center px-4" onClick={() => setBillSheet("vendors")}>Vendors</button>
          <button type="button" className="haip-btn-secondary inline-flex min-h-11 items-center gap-1.5 px-4" onClick={() => setBillSheet("snap")}><Camera size={16} />Snap a receipt</button>
          <button type="button" className="haip-btn-primary inline-flex min-h-11 items-center gap-1.5 px-4" onClick={() => setBillSheet("add")}><Plus size={16} />Add bill</button>
        </>
      )}
      {!phone && canEdit && tab === "bank" && (
        <>
          <button type="button" className="haip-btn-secondary inline-flex min-h-11 items-center gap-1.5 px-4" onClick={() => setBankSheet("add")}><Plus size={16} />Add bank account</button>
          <button type="button" className="haip-btn-primary inline-flex min-h-11 items-center gap-1.5 px-4" onClick={() => setBankSheet("import")}><Upload size={16} />Import statement</button>
        </>
      )}
      {!phone && (isOwner || forMe > 0) && (
        <button type="button" className="haip-btn-secondary inline-flex min-h-11 items-center gap-1.5 px-4" onClick={() => setApprovalsOpen(true)}>
          Approvals{forMe > 0 && <span className="rounded-full bg-[var(--haip-accent-light)] px-2 text-[13px] font-semibold text-[var(--haip-accent-ink)]">{forMe}</span>}
        </button>
      )}
      {!phone && canEdit && !["expenses", "books", "bills", "bank", "cash"].includes(tab) && (
        <button type="button" className="haip-btn-secondary inline-flex min-h-11 items-center gap-1.5 px-4" onClick={() => setEditing({ expense: null })}>
          <Plus size={16} />Add expense
        </button>
      )}
      {!phone && canExport && !["bills", "bank", "cash"].includes(tab) && (
        <button type="button" className="haip-btn-primary inline-flex min-h-11 items-center gap-1.5 px-4" disabled={!month || downloading} onClick={download}>
          <Download size={16} />{downloading ? "Preparing…" : "Download for accountant"}
        </button>
      )}
      <button type="button" aria-label="Accounting choices" title="Accounting choices" onClick={() => setChoices(true)}
        className="flex size-11 items-center justify-center rounded-full border border-[var(--haip-border)] bg-[var(--haip-card)] text-[var(--haip-fg)] hover:bg-[var(--hover-bg)]">
        <SlidersHorizontal size={18} />
      </button>
    </div>
  );

  const tabItems = TABS.map(t => ({ value: t, label: TAB_LABELS[t], ...(t === "bookings" && data ? { count: data.bookings.length } : {}) }));

  let body;
  if (tab === "pnl" || tab === "bookings") {
    body = pnl.isPending ? <Loading /> : pnl.isError || !data ? <Failed what="Accounts" onRetry={() => pnl.refetch()} />
      : tab === "pnl" ? (phone ? <PnlPhone data={data} onNoBills={showNoBills} /> : <PnlTab data={data} onNoBills={showNoBills} />)
      : phone ? <BookingsPhone data={data} filter={filter} onFilter={setFilter} onOpen={setBooking} />
      : <BookingsTab data={data} filter={filter} onFilter={setFilter} onOpen={setBooking} />;
  } else if (tab === "expenses") {
    body = !month || expenses.isPending ? <Loading /> : expenses.isError || !expenses.data ? <Failed what="Expenses" onRetry={() => expenses.refetch()} />
      : <ExpensesTab data={expenses.data} canEdit={canEdit} onAdd={() => setEditing({ expense: null })}
          onEdit={e => setEditing({ expense: e })} onShowBills={() => setTab("bookings")} />;
  } else if (tab === "bills") {
    body = <BillsTab month={month} canEdit={canEdit} sheet={billSheet} onSheet={setBillSheet} />;
  } else if (tab === "bank") {
    body = (
      <div className="flex flex-col gap-4">
        <BankTab month={month} canEdit={canEdit} sheet={bankSheet} onSheet={setBankSheet} />
        <OtaPayoutsCard month={month} canEdit={canEdit} />
      </div>
    );
  } else if (tab === "cash") {
    body = <PettyCashTab canEdit={canEdit} today={data?.today ?? new Date().toISOString().slice(0, 10)} />;
  } else if (tab === "books") {
    body = <BooksTab month={month} canEdit={canEdit} isOwner={isOwner} />;
  } else {
    body = !month || gst.isPending ? <Loading /> : gst.isError || !gst.data ? <Failed what="GST" onRetry={() => gst.refetch()} /> : <GstTab data={gst.data} />;
  }

  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-4 p-4 sm:p-6">
      <PageHeader title="Accounts" icon={IndianRupee}
        subtitle={`Profit and loss from your bookings, bills and ads. ${BASIS_TEXT[basis]}`} actions={phone ? undefined : actions} />
      {phone ? (
        <div className="flex items-center gap-2">
          <MonthSwitch compact month={month} onMonth={m => { setMonthPick(m); setFilter({ unit: null, noBills: false }); }} today={data?.today ?? null} />
          <select aria-label="Show" value={tab} onChange={e => setTab(e.target.value as Tab)}
            className="min-h-11 min-w-0 flex-1 rounded-full border border-[var(--haip-border)] bg-[var(--haip-card)] px-4 text-[16px] font-semibold text-[var(--haip-fg)]">
            {TABS.map(t => <option key={t} value={t}>{t === "pnl" ? "P&L" : TAB_LABELS[t]}</option>)}
          </select>
          <button type="button" aria-label="Accounting choices" onClick={() => setChoices(true)}
            className="flex size-11 shrink-0 items-center justify-center rounded-full border border-[var(--haip-border)] bg-[var(--haip-card)] text-[var(--haip-fg)]">
            <SlidersHorizontal size={18} />
          </button>
        </div>
      ) : (
        <Tabs items={tabItems} value={tab} onChange={v => setTab(v as Tab)} label="Accounts views" />
      )}

      {phone && forMe > 0 && (
        <button type="button" onClick={() => setApprovalsOpen(true)}
          className="flex min-h-12 items-center justify-between rounded-2xl bg-[var(--haip-accent-light)] px-4 text-left text-[14px] font-semibold text-[var(--haip-accent-ink)]">
          <span>{forMe} waiting for your approval</span><span>Open</span>
        </button>
      )}
      {body}

      {phone && canEdit && tab === "bills" && (
        <div className="grid grid-cols-2 gap-2">
          <button type="button" className="haip-btn-secondary inline-flex min-h-12 items-center justify-center gap-1.5" onClick={() => setBillSheet("snap")}><Camera size={16} />Snap a receipt</button>
          <button type="button" className="haip-btn-primary inline-flex min-h-12 items-center justify-center gap-1.5" onClick={() => setBillSheet("add")}><Plus size={16} />Add bill</button>
          <button type="button" className="haip-btn-secondary col-span-2 min-h-12" onClick={() => setBillSheet("vendors")}>Vendors</button>
        </div>
      )}
      {phone && canEdit && tab === "bank" && (
        <div className="grid grid-cols-2 gap-2">
          <button type="button" className="haip-btn-secondary inline-flex min-h-12 items-center justify-center gap-1.5" onClick={() => setBankSheet("add")}><Plus size={16} />Add account</button>
          <button type="button" className="haip-btn-primary inline-flex min-h-12 items-center justify-center gap-1.5" onClick={() => setBankSheet("import")}><Upload size={16} />Import</button>
        </div>
      )}
      {phone && isOwner && forMe === 0 && (
        <button type="button" className="haip-btn-secondary min-h-12" onClick={() => setApprovalsOpen(true)}>Approvals</button>
      )}
      {phone && (canEdit || canExport) && !["bills", "bank", "cash"].includes(tab) && (
        <div className="grid grid-cols-2 gap-2">
          {canEdit && <button type="button" className="haip-btn-secondary inline-flex min-h-12 items-center justify-center gap-1.5" onClick={() => setEditing({ expense: null })}><Plus size={16} />Add expense</button>}
          {canExport && <button type="button" className="haip-btn-primary inline-flex min-h-12 items-center justify-center gap-1.5" disabled={!month || downloading} onClick={download}><Download size={16} />{downloading ? "Preparing…" : "Download"}</button>}
        </div>
      )}

      <BookingDrawer bookingId={booking} onOpenChange={o => { if (!o) setBooking(null); }} />
      {editing && month && (
        <ExpenseSheet key={editing.expense?.id ?? "new"} open expense={editing.expense} month={month}
          meta={expenses.data ?? { categories: CATEGORY_FALLBACK, units: [] }}
          onOpenChange={o => { if (!o) setEditing(null); }} onDone={refresh} />
      )}
      <ApprovalsSheet open={approvalsOpen} isOwner={isOwner} onOpenChange={setApprovalsOpen} />
      <SettingsSheet open={choices} canEdit={canEdit} onOpenChange={setChoices} onSaved={refresh} />
    </div>
  );
}

// Used only when "Add expense" is pressed before the Expenses tab has loaded its list (same keys as the backend's).
const CATEGORY_FALLBACK = [
  { key: "salaries", label: "Salaries" }, { key: "rent", label: "Rent" }, { key: "maintenance", label: "Maintenance and servicing" },
  { key: "insurance", label: "Insurance" }, { key: "utilities", label: "Electricity and water" },
  { key: "software_phone", label: "Software and phone" }, { key: "marketing", label: "Other marketing" }, { key: "other", label: "Other" },
];
