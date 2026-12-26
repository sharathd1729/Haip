"use client";
// Accounts › Books (plan Phase 1, owner approved 15 Dec 2026): the double-entry ledger under the P&L. HAIP posts every
// payment, booking, bill, overhead, deposit and Meta ad spend itself (services/ledger_posting.py); people add only
// journal entries and opening balances. Views: Overview (balances, the P&L-vs-books check, things to know) | Entries
// (the day book) | Trial balance | Chart of accounts | Opening balances. GET/POST /accounts/ledger/*.
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import api from "@/lib/api";
import { errorMessage } from "@/lib/bookings";
import { Card, CardHeader, EmptyState, StatusPill, Stat, Tabs } from "@/components/ui/kit";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/components/ui/toast";
import { cn } from "@/lib/utils";
import { BookOpen, Plus, RefreshCw } from "@/lib/icons";
import { amt, monthName, rs, shortDate } from "@/lib/accounts";
import {
  SOURCE_FILTERS, chartSections, entrySourceLabel, longDate, moneyBalance,
  type BooksStatus, type Chart, type EntriesPage, type LedgerAccount, type LedgerPnl, type TrialBalance,
} from "@/lib/ledger";
import { AccountDrawer, AccountSheet, EntryDrawer, JournalSheet } from "./BooksSheets";

type View = "overview" | "entries" | "trial" | "chart" | "opening";
const VIEWS: { value: View; label: string }[] = [
  { value: "overview", label: "Overview" }, { value: "entries", label: "Entries" }, { value: "trial", label: "Trial balance" },
  { value: "chart", label: "Chart of accounts" }, { value: "opening", label: "Opening balances" },
];
const input = "min-h-11 rounded-xl border border-[var(--haip-border)] bg-[var(--haip-card)] px-3 text-[16px] text-[var(--haip-fg)]";
const th = "border-b border-[var(--haip-border)] px-3 py-2 text-[12px] font-medium text-[var(--haip-fg-subtle)]";
const td = "border-b border-[var(--haip-border)] px-3 py-2.5";

function Loading() {
  return <div className="flex flex-col gap-3" aria-busy="true"><Skeleton className="h-28" /><Skeleton className="h-72" /></div>;
}
function Failed({ what, onRetry }: { what: string; onRetry: () => void }) {
  return <Card><EmptyState title={`${what} didn't load`} hint="Check your connection and try again."
    action={<button type="button" className="haip-btn-primary min-h-12 px-5" onClick={onRetry}>Try again</button>} /></Card>;
}

function StartBooks({ status, canEdit, onDone }: { status: BooksStatus; canEdit: boolean; onDone: () => void }) {
  const { toast } = useToast();
  const [start, setStart] = useState((status.suggested_start ?? status.today).slice(0, 7));
  const go = useMutation({
    mutationFn: () => api.post("/accounts/ledger/start", { start_on: `${start}-01` }),
    onSuccess: () => { toast({ title: "Your books are started", variant: "success" }); onDone(); },
    onError: e => toast({ title: errorMessage(e, "Couldn't start the books."), variant: "error" }),
  });
  return (
    <div className="grid items-start gap-4 lg:grid-cols-[2fr_1fr]">
    <Card className="overflow-hidden">
      <CardHeader title="Keep your books in HAIP" icon={BookOpen}
        description="Double-entry books built from what HAIP already records. Nobody types a booking or a payment twice." />
      <div className="flex flex-col gap-4 px-4 pb-5 sm:px-5">
        <ul className="grid gap-2 text-[14px] text-[var(--haip-fg-muted)] sm:grid-cols-2">
          <li>Every payment, refund and security deposit goes to bank, cash or Razorpay.</li>
          <li>Each booking's income, GST and costs post in the month your accounting choice says.</li>
          <li>Bills, overheads and Meta ad spend post as costs.</li>
          <li>You add journal entries and opening balances. A posted entry is never edited, only reversed.</li>
        </ul>
        <p className="text-[13px] text-[var(--haip-fg-subtle)]">
          Money kept from a cancelled booking and deposit money kept for damage are not counted as income yet: they stay in the books
          as money held. Your profit and loss stays exactly as it is; the books sit beside it until the two agree.
        </p>
        {canEdit ? (
          <div className="flex flex-wrap items-end gap-3">
            <label className="flex flex-col gap-1.5 text-[14px] font-semibold">Start the books from
              <span className="text-[12.5px] font-normal text-[var(--haip-fg-subtle)]">The 1st of a month, usually the start of the financial year (1 April)</span>
              <input type="month" className={input} value={start} max={status.today.slice(0, 7)} onChange={e => setStart(e.target.value)} />
            </label>
            <button type="button" className="haip-btn-primary min-h-11 px-5" disabled={!start || go.isPending} onClick={() => go.mutate()}>
              {go.isPending ? "Posting…" : "Start the books"}
            </button>
          </div>
        ) : <p className="text-[14px]">An owner or manager can start the books.</p>}
      </div>
    </Card>
    <Card className="overflow-hidden">
      <CardHeader tone="plain" title="What happens next" />
      <div className="flex flex-col gap-3 px-4 pb-4 sm:px-5">
        <ol className="flex list-decimal flex-col gap-1.5 pl-5 text-[13.5px] text-[var(--haip-fg-muted)]">
          <li>HAIP posts everything from the start date to today. It takes about a minute.</li>
          <li>From then on it posts every 15 minutes, and you can press Post now.</li>
          <li>Type your opening balances from your accountant's last trial balance.</li>
          <li>Check the books against your profit and loss on the Overview.</li>
        </ol>
        <p className="text-[12.5px] text-[var(--haip-fg-subtle)]">An owner can start again with another date while setting up.</p>
      </div>
    </Card>
    </div>
  );
}

function Overview({ status, month, canEdit }: { status: BooksStatus; month: string | null; canEdit: boolean }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const chart = useQuery<Chart>({ queryKey: ["ledger-chart"], queryFn: () => api.get("/accounts/ledger/accounts").then(r => r.data) });
  const check = useQuery<LedgerPnl>({
    queryKey: ["ledger-pnl", month], enabled: !!month,
    queryFn: () => api.get("/accounts/ledger/pnl", { params: { month } }).then(r => r.data),
  });
  const sync = useMutation({
    mutationFn: () => api.post("/accounts/ledger/sync"),
    onSuccess: r => {
      const res = r.data.result ?? {};
      toast({ title: res.posted || res.reversed ? `${res.posted} posted, ${res.reversed} corrected` : "The books are up to date", variant: "success" });
      for (const k of ["ledger-status", "ledger-chart", "ledger-pnl", "ledger-entries", "ledger-tb"]) qc.invalidateQueries({ queryKey: [k] });
    },
    onError: e => toast({ title: errorMessage(e, "Couldn't post now."), variant: "error" }),
  });
  if (chart.isPending) return <Loading />;
  if (chart.isError || !chart.data) return <Failed what="The books" onRetry={() => chart.refetch()} />;
  const by = (key: string) => chart.data.accounts.filter(a => a.group === key).reduce((s, a) => s + (a.balance ?? 0), 0);
  const money = moneyBalance(chart.data.accounts);
  const banks = chart.data.accounts.filter(a => (a.group === "bank" || a.group === "cash") && a.balance);
  const errors = status.last_sync?.errors ?? [];
  const c = check.data?.check;
  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Bank and cash" value={rs(money)} variant="dark" hint={banks.length ? banks.map(b => `${b.name} ${rs(b.balance)}`).join(" · ") : `as of ${shortDate(chart.data.as_of)}`} />
        <Stat label="Money on its way" value={rs(by("clearing"))} hint="Razorpay paid, not yet in the bank" />
        <Stat label="Guest money held" value={rs(by("advances") + by("deposits_held"))} hint={`Advances ${rs(by("advances"))} · deposits ${rs(by("deposits_held"))}`} />
        <Stat label="Output GST" value={rs(by("tax_output"))} hint="On income posted so far. Filing comes in a later phase" />
      </div>

      <div className="grid gap-4 lg:grid-cols-[1.2fr_1fr]">
        <Card className="overflow-hidden">
          <CardHeader tone="plain" title={month ? `${monthName(month)}: your P&L beside the books` : "Your P&L beside the books"}
            description="The Profit and loss tab switches to the books only once they agree everywhere." />
          {check.isPending ? <div className="p-5"><Skeleton className="h-40" /></div> : check.isError || !c ? (
            <EmptyState title="The check didn't load" action={<button type="button" className="haip-btn-secondary min-h-11 px-4" onClick={() => check.refetch()}>Try again</button>} />
          ) : (
            <div className="flex flex-col gap-3 px-4 pb-4 sm:px-5">
              <div className="flex flex-wrap items-center gap-2">
                <StatusPill tone={c.ok ? "success" : "highlight"}>{c.ok ? "They agree" : "They differ"}</StatusPill>
                {c.waiting > 0 && <span className="text-[13px] text-[var(--haip-fg-subtle)]">{c.waiting} booking{c.waiting === 1 ? "" : "s"} post on a later day this month</span>}
              </div>
              {c.rows.length === 0 ? <p className="text-[14px] text-[var(--haip-fg-subtle)]">Nothing counted this month yet.</p> : (
                <div className="overflow-x-auto">
                  <table className="w-full border-separate border-spacing-0 text-[13.5px]">
                    <thead><tr><th className={cn(th, "pl-0 text-left")}>Line</th><th className={cn(th, "text-right")}>P&L</th><th className={cn(th, "text-right max-sm:hidden")}>Books</th><th className={cn(th, "pr-0 text-right")}>Diff.</th></tr></thead>
                    <tbody>
                      {c.rows.map(r => (
                        <tr key={r.key}>
                          <td className={cn(td, "pl-0")}>{r.label}</td>
                          <td className={cn(td, "num text-right tabular-nums")}>{amt(r.pnl)}</td>
                          <td className={cn(td, "num text-right tabular-nums max-sm:hidden")}>{amt(r.ledger)}</td>
                          <td className={cn(td, "num pr-0 text-right tabular-nums", !r.ok && "font-semibold text-[var(--haip-accent-ink)]")}>{r.ok ? "0" : amt(r.difference)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {c.bookings.filter(b => b.status === "different").map(b => (
                <p key={b.booking_id} className="text-[13px] text-[var(--haip-accent-ink)]">{b.guest}: the books differ from the P&L. Press Post now; if it stays, tell HAIP support.</p>
              ))}
              {c.person_entries.length > 0 && (
                <p className="text-[13px] text-[var(--haip-fg-subtle)]">Your own journal entries this month (not in the P&L): {c.person_entries.map(p => `${p.account} ${rs(p.amount)}`).join(" · ")}</p>
              )}
            </div>
          )}
        </Card>

        <div className="flex flex-col gap-4">
          <Card className="overflow-hidden">
            <CardHeader tone="plain" title="Posting"
              description={status.last_sync_at ? `Last posted ${new Date(status.last_sync_at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", hour: "numeric", minute: "2-digit" })} · every 15 minutes` : "Every 15 minutes"}
              actions={canEdit ? (
                <button type="button" className="haip-btn-secondary inline-flex min-h-11 items-center gap-1.5 px-4" disabled={sync.isPending} onClick={() => sync.mutate()}>
                  <RefreshCw size={16} />{sync.isPending ? "Posting…" : "Post now"}
                </button>
              ) : undefined} />
            <div className="px-4 pb-4 text-[13.5px] text-[var(--haip-fg-muted)] sm:px-5">
              Books from {status.start_on ? longDate(status.start_on) : "—"}.
              {errors.length > 0 && <span className="mt-2 block font-semibold text-[var(--haip-accent-ink)]">{errors.length} record{errors.length === 1 ? "" : "s"} could not post: {errors[0].error}</span>}
            </div>
          </Card>
          <Card className="overflow-hidden">
            <CardHeader tone="plain" title="Good to know" description="Held in the books on purpose. None of these is an error." />
            {(status.to_check ?? []).length === 0 ? <p className="px-5 pb-4 text-[14px] text-[var(--haip-fg-subtle)]">Nothing to know right now.</p> : (
              <ul className="divide-y divide-[var(--haip-border)] px-4 pb-2 sm:px-5">
                {status.to_check!.map(t => (
                  <li key={t.key} className="flex gap-3 py-2.5">
                    <span aria-hidden className="mt-1.5 size-2 shrink-0 rounded-full bg-[var(--haip-fg-subtle)]" />
                    <span className="min-w-0 flex-1"><span className="block text-[14px] font-semibold">{t.label}</span><span className="block text-[12.5px] text-[var(--haip-fg-subtle)]">{t.detail}</span></span>
                    <span className="num shrink-0 text-right tabular-nums">{rs(t.amount)}</span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>
      {check.data && <LedgerStatement data={check.data} />}
    </div>
  );
}

function LedgerStatement({ data }: { data: LedgerPnl }) {
  const rows = data.statement.rows;
  if (!rows.some(r => r.kind === "line")) return null;
  return (
    <Card className="overflow-hidden">
      <CardHeader tone="plain" title={`Profit and loss from the books, ${monthName(data.month)}`} description="Read from the ledger: income without GST, costs, then profit." />
      <div className="px-4 pb-4 sm:px-5">
        {rows.map((r, i) => r.kind === "group" ? (
          <div key={i} className="mt-3 border-b border-[var(--haip-border)] pb-1 text-[12px] font-semibold uppercase tracking-[0.06em] text-[var(--haip-fg-subtle)]">{r.label}</div>
        ) : (
          <div key={i} className={cn("flex gap-3 border-b border-[var(--haip-border)] py-2 text-[14px] last:border-b-0", r.kind !== "line" && "font-semibold", r.final && "text-[16px]")}>
            <span className="min-w-0 flex-1">{r.code && <span className="mr-2 text-[var(--haip-fg-subtle)]">{r.code}</span>}{r.label}</span>
            <span className="num tabular-nums">{r.kind === "result" ? rs(r.amount) : amt(r.amount)}</span>
          </div>
        ))}
      </div>
    </Card>
  );
}

function Entries({ onOpen }: { onOpen: (id: string) => void }) {
  const [source, setSource] = useState("");
  const [corrections, setCorrections] = useState(false);
  const [page, setPage] = useState(1);
  const q = useQuery<EntriesPage>({
    queryKey: ["ledger-entries", source, corrections, page],
    queryFn: () => api.get("/accounts/ledger/entries", { params: { source: source || undefined, corrections, page } }).then(r => r.data),
  });
  const pages = q.data ? Math.max(1, Math.ceil(q.data.total / q.data.size)) : 1;
  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-center gap-2 px-4 py-3 sm:px-5">
        <label className="flex items-center gap-2 text-[13px] text-[var(--haip-fg-subtle)]">Show
          <select className={input} value={source} onChange={e => { setSource(e.target.value); setPage(1); }}>
            {SOURCE_FILTERS.map(f => <option key={f.value} value={f.value}>{f.label}</option>)}
          </select>
        </label>
        <label className="flex min-h-11 items-center gap-2 text-[14px]">
          <input type="checkbox" className="size-5" checked={corrections} onChange={e => { setCorrections(e.target.checked); setPage(1); }} />Show corrections
        </label>
        {q.data && <span className="ml-auto text-[13px] text-[var(--haip-fg-subtle)]">{q.data.total} entr{q.data.total === 1 ? "y" : "ies"}</span>}
      </div>
      {q.isPending ? <div className="p-5"><Skeleton className="h-64" /></div> : q.isError || !q.data ? (
        <EmptyState title="Entries didn't load" action={<button type="button" className="haip-btn-secondary min-h-11 px-4" onClick={() => q.refetch()}>Try again</button>} />
      ) : q.data.entries.length === 0 ? <EmptyState title="No entries yet" hint="They appear within 15 minutes of a payment, booking or bill." /> : (
        <ul className="divide-y divide-[var(--haip-border)] border-t border-[var(--haip-border)]">
          {q.data.entries.map(e => (
            <li key={e.id}>
              <button type="button" onClick={() => onOpen(e.id)} className="flex min-h-14 w-full items-center gap-3 px-4 py-2 text-left hover:bg-[var(--hover-bg)] sm:px-5">
                <span className="hidden w-20 shrink-0 text-[13px] text-[var(--haip-fg-subtle)] sm:block">{shortDate(e.date)}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[14px] font-medium">{e.memo ?? entrySourceLabel(e)}</span>
                  <span className="block truncate text-[12.5px] text-[var(--haip-fg-subtle)]">
                    <span className="sm:hidden">{shortDate(e.date)} · </span>{e.number ?? "Draft"} · {entrySourceLabel(e)}{e.status === "reversed" ? " · reversed" : ""}
                  </span>
                </span>
                <span className="num shrink-0 text-right tabular-nums">{amt(e.amount ?? 0)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {pages > 1 && (
        <div className="flex items-center justify-between gap-2 border-t border-[var(--haip-border)] px-4 py-2 sm:px-5">
          <button type="button" className="haip-btn-secondary min-h-11 px-4" disabled={page <= 1} onClick={() => setPage(p => p - 1)}>Newer</button>
          <span className="text-[13px] text-[var(--haip-fg-subtle)]">Page {page} of {pages}</span>
          <button type="button" className="haip-btn-secondary min-h-11 px-4" disabled={page >= pages} onClick={() => setPage(p => p + 1)}>Older</button>
        </div>
      )}
    </Card>
  );
}

function Trial({ status, onAccount }: { status: BooksStatus; onAccount: (a: LedgerAccount, from: string, to: string) => void }) {
  const [from, setFrom] = useState(status.start_on ?? status.today);
  const [to, setTo] = useState(status.today);
  const q = useQuery<TrialBalance>({
    queryKey: ["ledger-tb", from, to], enabled: !!from && !!to && from <= to,
    queryFn: () => api.get("/accounts/ledger/trial-balance", { params: { from, to } }).then(r => r.data),
  });
  const t = q.data?.totals;
  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-end gap-3 px-4 py-3 sm:px-5">
        <label className="flex flex-col gap-1 text-[13px] font-semibold">From<input type="date" className={input} value={from} min={status.start_on} onChange={e => setFrom(e.target.value)} /></label>
        <label className="flex flex-col gap-1 text-[13px] font-semibold">To<input type="date" className={input} value={to} min={from} onChange={e => setTo(e.target.value)} /></label>
        {q.data && <StatusPill tone={q.data.balanced ? "success" : "highlight"}>{q.data.balanced ? "Debits equal credits" : "Does not balance"}</StatusPill>}
        <span className="ml-auto text-[13px] text-[var(--haip-fg-subtle)] max-sm:hidden">Tap an account to see its lines</span>
      </div>
      {q.isPending ? <div className="p-5"><Skeleton className="h-64" /></div> : q.isError || !q.data ? (
        <EmptyState title="The trial balance didn't load" action={<button type="button" className="haip-btn-secondary min-h-11 px-4" onClick={() => q.refetch()}>Try again</button>} />
      ) : q.data.rows.length === 0 ? <EmptyState title="Nothing posted in these dates" /> : (
        <div className="overflow-x-auto border-t border-[var(--haip-border)]">
          <table className="w-full min-w-[640px] border-separate border-spacing-0 text-[13.5px]">
            <thead><tr>
              <th className={cn(th, "pl-4 text-left sm:pl-5")}>Account</th>
              {["Opening", "Debit", "Credit", "Closing"].map(h => <th key={h} className={cn(th, "text-right last:pr-4 sm:last:pr-5")}>{h}</th>)}
            </tr></thead>
            <tbody>
              {q.data.rows.map(r => {
                const open = r.opening_dr - r.opening_cr, close = r.closing_dr - r.closing_cr;
                const side = (n: number) => (n === 0 ? "0" : `${amt(Math.abs(n))} ${n > 0 ? "Dr" : "Cr"}`);
                return (
                  <tr key={r.id} className="cursor-pointer hover:bg-[var(--hover-bg)]" onClick={() => onAccount(r, from, to)}>
                    <th scope="row" className={cn(td, "pl-4 text-left font-normal sm:pl-5")}><span className="mr-2 text-[var(--haip-fg-subtle)]">{r.code}</span>{r.name}</th>
                    <td className={cn(td, "num text-right tabular-nums")}>{side(open)}</td>
                    <td className={cn(td, "num text-right tabular-nums")}>{amt(r.debit)}</td>
                    <td className={cn(td, "num text-right tabular-nums")}>{amt(r.credit)}</td>
                    <td className={cn(td, "num pr-4 text-right font-medium tabular-nums sm:pr-5")}>{side(close)}</td>
                  </tr>
                );
              })}
              {t && (
                <tr className="bg-[var(--haip-surface)] font-semibold">
                  <th scope="row" className="py-3 pl-4 text-left sm:pl-5">Total</th>
                  <td className="num px-3 py-3 text-right tabular-nums">{amt(t.opening_dr)} / {amt(t.opening_cr)}</td>
                  <td className="num px-3 py-3 text-right tabular-nums">{amt(t.debit)}</td>
                  <td className="num px-3 py-3 text-right tabular-nums">{amt(t.credit)}</td>
                  <td className="num py-3 pl-3 pr-4 text-right tabular-nums sm:pr-5">{amt(t.closing_dr)} / {amt(t.closing_cr)}</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

function ChartView({ status, canEdit, onAccount, onAdd }: { status: BooksStatus; canEdit: boolean; onAccount: (a: LedgerAccount, from: string, to: string) => void; onAdd: () => void }) {
  const q = useQuery<Chart>({ queryKey: ["ledger-chart"], queryFn: () => api.get("/accounts/ledger/accounts").then(r => r.data) });
  if (q.isPending) return <Loading />;
  if (q.isError || !q.data) return <Failed what="The chart of accounts" onRetry={() => q.refetch()} />;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        {canEdit && <button type="button" className="haip-btn-secondary inline-flex min-h-11 items-center gap-1.5 px-4" onClick={onAdd}><Plus size={16} />Add an account</button>}
        <span className="text-[13px] text-[var(--haip-fg-subtle)]">HAIP makes the accounts it posts to. Add your own bank accounts, loans and kinds of cost. An account HAIP posts to cannot be switched off.</span>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        {chartSections(q.data.accounts).map(s => (
          <Card key={s.section} className="overflow-hidden">
            <CardHeader tone="plain" title={s.section} />
            <ul className="divide-y divide-[var(--haip-border)] px-1 pb-1">
              {s.accounts.map(a => (
                <li key={a.id}>
                  <button type="button" onClick={() => onAccount(a, status.start_on ?? status.today, status.today)}
                    className={cn("flex min-h-12 w-full items-center gap-3 rounded-lg px-3 text-left hover:bg-[var(--hover-bg)]", !a.is_active && "opacity-50")}>
                    <span className="w-12 shrink-0 text-[13px] text-[var(--haip-fg-subtle)]">{a.code}</span>
                    <span className="min-w-0 flex-1 truncate text-[14px]">{a.name}</span>
                    <span className="num shrink-0 tabular-nums">{a.balance ? amt(a.balance) : "—"}</span>
                  </button>
                </li>
              ))}
            </ul>
          </Card>
        ))}
      </div>
    </div>
  );
}

interface OpeningLine { account_id: string; debit: string; credit: string }

function Opening({ status, canEdit }: { status: BooksStatus; canEdit: boolean }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const chart = useQuery<Chart>({ queryKey: ["ledger-chart"], queryFn: () => api.get("/accounts/ledger/accounts").then(r => r.data) });
  const saved = useQuery<{ entry_id: string | null; lines: { account_id: string; debit: number; credit: number }[] }>({
    queryKey: ["ledger-opening"], queryFn: () => api.get("/accounts/ledger/opening").then(r => r.data),
  });
  const [edit, setEdit] = useState<Record<string, OpeningLine> | null>(null);
  const save = useMutation({
    mutationFn: (lines: OpeningLine[]) => api.put("/accounts/ledger/opening", {
      lines: lines.map(l => ({ account_id: l.account_id, debit: Number(l.debit) || 0, credit: Number(l.credit) || 0 })),
    }),
    onSuccess: () => {
      toast({ title: "Opening balances saved", variant: "success" });
      setEdit(null);
      for (const k of ["ledger-opening", "ledger-chart", "ledger-tb", "ledger-entries"]) qc.invalidateQueries({ queryKey: [k] });
    },
    onError: e => toast({ title: errorMessage(e, "Couldn't save the balances."), variant: "error" }),
  });
  if (chart.isPending || saved.isPending) return <Loading />;
  if (chart.isError || saved.isError || !chart.data || !saved.data) return <Failed what="Opening balances" onRetry={() => { chart.refetch(); saved.refetch(); }} />;
  // Balance-sheet accounts only (income and costs start at zero); the difference account is HAIP's to fill.
  const accounts = chart.data.accounts.filter(a => a.is_active && !["income", "expense"].includes(a.kind) && a.system_key !== "equity:opening_difference");
  const current: Record<string, OpeningLine> = edit ?? Object.fromEntries(saved.data.lines.map(l => [l.account_id, { account_id: l.account_id, debit: l.debit ? String(l.debit) : "", credit: l.credit ? String(l.credit) : "" }]));
  const lines = Object.values(current).filter(l => Number(l.debit) || Number(l.credit));
  const gap = lines.reduce((s, l) => s + (Number(l.debit) || 0) - (Number(l.credit) || 0), 0);
  const set = (id: string, p: Partial<OpeningLine>) => setEdit({ ...current, [id]: { ...(current[id] ?? { account_id: id, debit: "", credit: "" }), ...p } });
  return (
    <div className="grid items-start gap-4 lg:grid-cols-[2fr_1fr]">
    <Card className="overflow-hidden">
      <CardHeader tone="plain" title={`Balances on ${status.start_on ? longDate(status.start_on) : ""}`}
        description="What each account held when the books started: bank balances, loans, money guests had already paid, deposits held. Your accountant's last trial balance has them." />
      <div className="flex flex-col gap-1 px-4 pb-4 sm:px-5">
        <div aria-hidden className="grid grid-cols-[1fr_6.5rem_6.5rem] gap-2 border-b border-[var(--haip-border)] pb-1 text-[12px] font-medium text-[var(--haip-fg-subtle)]">
          <span>Account</span><span className="text-right">Debit</span><span className="text-right">Credit</span>
        </div>
        {accounts.map(a => (
          <div key={a.id} className="grid grid-cols-[1fr_6.5rem_6.5rem] items-center gap-2 border-b border-[var(--haip-border)] py-1.5">
            <span className="min-w-0 truncate text-[14px]"><span className="mr-2 text-[var(--haip-fg-subtle)]">{a.code}</span>{a.name}</span>
            <input aria-label={`${a.name} debit`} inputMode="decimal" disabled={!canEdit} placeholder="Debit" className={cn(input, "w-full text-right")}
              value={current[a.id]?.debit ?? ""} onChange={e => set(a.id, { debit: e.target.value, credit: e.target.value ? "" : current[a.id]?.credit ?? "" })} />
            <input aria-label={`${a.name} credit`} inputMode="decimal" disabled={!canEdit} placeholder="Credit" className={cn(input, "w-full text-right")}
              value={current[a.id]?.credit ?? ""} onChange={e => set(a.id, { credit: e.target.value, debit: e.target.value ? "" : current[a.id]?.debit ?? "" })} />
          </div>
        ))}
        <div className="grid grid-cols-[1fr_6.5rem_6.5rem] gap-2 py-2 text-[14px] font-semibold">
          <span>Total</span>
          <span className="num text-right tabular-nums">{amt(lines.reduce((t, l) => t + (Number(l.debit) || 0), 0))}</span>
          <span className="num text-right tabular-nums">{amt(lines.reduce((t, l) => t + (Number(l.credit) || 0), 0))}</span>
        </div>
        <p className={cn("text-[13px]", gap ? "font-semibold text-[var(--haip-accent-ink)]" : "text-[var(--haip-fg-subtle)]")}>
          {gap ? `Debits and credits differ by ${rs(Math.abs(gap))}. It goes to "Opening balance difference" for your accountant to clear.` : "Debits equal credits."}
        </p>
        {canEdit && (
          <button type="button" className="haip-btn-primary mt-2 min-h-11 self-start px-5" disabled={!lines.length || save.isPending || !edit} onClick={() => save.mutate(lines)}>
            {save.isPending ? "Saving…" : "Save opening balances"}
          </button>
        )}
      </div>
    </Card>
    <Card className="overflow-hidden">
      <CardHeader tone="plain" title="How it is saved" />
      <div className="flex flex-col gap-2 px-4 pb-4 text-[13.5px] text-[var(--haip-fg-muted)] sm:px-5">
        <p>One entry dated {status.start_on ? longDate(status.start_on) : "the start of the books"}. Saving again replaces it with a reversal and a new entry, so the old figures stay on record.</p>
        <p>Income and cost accounts are left out: they start at zero on the first day of the books.</p>
      </div>
    </Card>
    </div>
  );
}

export function BooksTab({ month, canEdit, isOwner }: { month: string | null; canEdit: boolean; isOwner: boolean }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [view, setView] = useState<View>("overview");
  const [entry, setEntry] = useState<string | null>(null);
  const [account, setAccount] = useState<{ a: LedgerAccount; from: string; to: string } | null>(null);
  const [journal, setJournal] = useState(false);
  const [adding, setAdding] = useState(false);
  const status = useQuery<BooksStatus>({ queryKey: ["ledger-status"], queryFn: () => api.get("/accounts/ledger/status").then(r => r.data) });
  const chart = useQuery<Chart>({ queryKey: ["ledger-chart"], enabled: journal || adding, queryFn: () => api.get("/accounts/ledger/accounts").then(r => r.data) });
  const refresh = () => { for (const k of ["ledger-status", "ledger-chart", "ledger-pnl", "ledger-entries", "ledger-tb", "ledger-entry", "ledger-account", "ledger-opening"]) qc.invalidateQueries({ queryKey: [k] }); };
  const reset = useMutation({
    mutationFn: () => api.post("/accounts/ledger/reset", { confirm: "RESET" }),
    onSuccess: () => { toast({ title: "The books were cleared", variant: "success" }); refresh(); },
    onError: e => toast({ title: errorMessage(e, "Couldn't clear the books."), variant: "error" }),
  });

  if (status.isPending) return <Loading />;
  if (status.isError || !status.data) return <Failed what="The books" onRetry={() => status.refetch()} />;
  const s = status.data;
  if (!s.on) return <StartBooks status={s} canEdit={canEdit} onDone={refresh} />;
  const openAccount = (a: LedgerAccount, from: string, to: string) => setAccount({ a, from, to });

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <Tabs items={VIEWS} value={view} onChange={v => setView(v as View)} label="Books views" />
        {canEdit && (
          <button type="button" className="haip-btn-primary ml-auto inline-flex min-h-11 items-center gap-1.5 px-4" onClick={() => setJournal(true)}>
            <Plus size={16} />Journal entry
          </button>
        )}
      </div>
      {view === "overview" && <Overview status={s} month={month} canEdit={canEdit} />}
      {view === "entries" && <Entries onOpen={setEntry} />}
      {view === "trial" && <Trial status={s} onAccount={openAccount} />}
      {view === "chart" && <ChartView status={s} canEdit={canEdit} onAccount={openAccount} onAdd={() => setAdding(true)} />}
      {view === "opening" && <Opening status={s} canEdit={canEdit} />}
      {isOwner && view === "overview" && (
        <details className="text-[13px] text-[var(--haip-fg-subtle)]">
          <summary className="min-h-11 cursor-pointer py-2">Setting up? Start the books again</summary>
          <p className="mb-2">Removes every entry (your journal entries and opening balances too) so you can pick another start date. The chart of accounts stays.</p>
          <button type="button" className="haip-btn-secondary min-h-11 px-4" disabled={reset.isPending}
            onClick={() => { if (window.confirm("Remove every entry in the books? This cannot be undone.")) reset.mutate(); }}>Start again</button>
        </details>
      )}

      <EntryDrawer entryId={entry} canEdit={canEdit} onOpenChange={o => { if (!o) setEntry(null); }} onChanged={refresh} />
      <AccountDrawer account={account?.a ?? null} from={account?.from ?? s.today} to={account?.to ?? s.today}
        onOpenChange={o => { if (!o) setAccount(null); }} onOpenEntry={id => { setAccount(null); setEntry(id); }} />
      {journal && chart.data && (
        <JournalSheet open accounts={chart.data.accounts} startOn={s.start_on ?? s.today} today={s.today}
          onOpenChange={o => { if (!o) setJournal(false); }} onDone={refresh} />
      )}
      {adding && chart.data && <AccountSheet open groups={chart.data.groups} onOpenChange={o => { if (!o) setAdding(false); }} onDone={refresh} />}
    </div>
  );
}
