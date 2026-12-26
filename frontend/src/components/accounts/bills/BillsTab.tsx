"use client";
// Accounts › Bills (plan Phase 3, canvas artboard "Bills", 15 Dec 2026): what we owe vendors, when it is due, and what
// we paid. A bill is a cost HAIP already records (an overhead typed in Accounts, or a bill the ops team photographed on a
// booking), with who it is from, its number, due date and how it was settled. Figures come from /accounts/bills*
// (backend services/payables.py); TDS is suggested, the person decides; the books post it (services/ledger_posting).
import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import api from "@/lib/api";
import { BottomSheet, Card, EmptyState, Stat, StatusPill } from "@/components/ui/kit";
import { Skeleton } from "@/components/ui/skeleton";
import { useIsPhone } from "@/lib/useIsPhone";
import { shortDate } from "@/lib/accounts";
import { FILTERS, billStatus, money, type Bill, type BillFilter, type BillList, type BillSummary } from "@/lib/payables";
import { BillPanel } from "./BillPanel";
import { AddBillSheet, VendorsSheet } from "./BillSheets";
import { AgedStrip, MailboxCard, PayManySheet } from "./PayMany";

const chip = (on: boolean) =>
  `min-h-10 rounded-full px-3.5 text-[14px] font-medium ${on ? "bg-[var(--primary)] text-primary-foreground" : "border border-[var(--haip-border)] bg-[var(--haip-card)] text-[var(--haip-fg)] hover:bg-[var(--hover-bg)]"}`;

function key(b: Pick<Bill, "bill_type" | "bill_ref">) {
  return `${b.bill_type}|${b.bill_ref}`;
}

export function BillsTab({ month, canEdit, sheet, onSheet }: {
  month: string | null; canEdit: boolean; sheet: "add" | "snap" | "vendors" | null; onSheet: (s: "add" | "snap" | "vendors" | null) => void;
}) {
  const qc = useQueryClient();
  const phone = useIsPhone();
  const [filter, setFilter] = useState<BillFilter>("unpaid");
  const [unit, setUnit] = useState("");
  const [q, setQ] = useState("");
  const [picked, setPicked] = useState<string | null>(null);
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [payMany, setPayMany] = useState(false);
  const payable = (b: Bill) => b.settle === "owed" && b.open > 0 && !b.state;

  const summary = useQuery<BillSummary>({
    queryKey: ["accounts-bills-summary"], staleTime: 30_000,
    queryFn: () => api.get("/accounts/bills/summary").then(r => r.data),
  });
  const list = useQuery<BillList>({
    queryKey: ["accounts-bills", filter, unit, q], staleTime: 30_000,
    queryFn: () => api.get("/accounts/bills", { params: { status: filter, ...(unit ? { unit } : {}), ...(q.trim() ? { q: q.trim() } : {}) } }).then(r => r.data),
  });
  const bills = useMemo(() => list.data?.bills ?? [], [list.data]);
  // Desktop: the first bill opens beside the list, like the canvas; phones open a bill only when tapped.
  useEffect(() => {
    if (!phone && bills.length && (!picked || !bills.some(b => key(b) === picked))) setPicked(key(bills[0]));
  }, [bills, phone, picked]);
  const current = bills.find(b => key(b) === picked) ?? null;
  const tickedBills = bills.filter(b => ticked.has(key(b)) && payable(b));
  const tick = (b: Bill) => setTicked(prev => { const n = new Set(prev); if (n.has(key(b))) n.delete(key(b)); else n.add(key(b)); return n; });
  const tickBox = (b: Bill) => canEdit && payable(b) ? (
    <input type="checkbox" aria-label={`Pick ${b.vendor ?? b.label}`} className="size-5 shrink-0 accent-[var(--primary)]"
      checked={ticked.has(key(b))} onChange={() => tick(b)} onClick={e => e.stopPropagation()} />
  ) : <span className="size-5 shrink-0" />;
  const refresh = () => {
    for (const k of ["accounts-bills", "accounts-bills-summary", "accounts-bill", "accounts-vendors", "accounts-pnl", "accounts-expenses", "ledger-status"]) {
      qc.invalidateQueries({ queryKey: [k] });
    }
  };
  const today = summary.data?.today ?? new Date().toISOString().slice(0, 10);
  const s = summary.data;

  const stats = (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <Stat label="Unpaid" loading={summary.isPending} value={money(s?.unpaid.amount)} hint={s ? `${s.unpaid.count} bill${s.unpaid.count === 1 ? "" : "s"}` : undefined} />
      <Stat label="Due this week" loading={summary.isPending} value={money(s?.due_week.amount)}
        hint={s ? (s.due_week.count ? <span className="font-semibold text-[var(--haip-accent-ink)]">{s.due_week.count} bill{s.due_week.count === 1 ? "" : "s"} · to {shortDate(s.due_week.to)}</span> : "Nothing due") : undefined} />
      <Stat label="Overdue" loading={summary.isPending} value={money(s?.overdue.amount)}
        hint={s ? (s.overdue.count ? <span className="font-semibold text-[var(--haip-status-danger-fg)]">{s.overdue.count} late</span> : "Nothing late") : undefined} />
      <Stat label={`Paid in ${new Date(`${today.slice(0, 7)}-01T00:00:00Z`).toLocaleDateString("en-IN", { month: "long", timeZone: "UTC" })}`} loading={summary.isPending}
        value={money(s?.paid_month.amount)} hint={s ? `${s.paid_month.count} payment${s.paid_month.count === 1 ? "" : "s"}${s.paid_month.tds ? ` · TDS held ${money(s.paid_month.tds)}` : ""}` : undefined} />
    </div>
  );

  const filters = (
    <div className="flex flex-wrap items-center gap-2">
      {phone ? (
        <select aria-label="Show" value={filter} onChange={e => setFilter(e.target.value as BillFilter)}
          className="min-h-11 min-w-0 flex-1 rounded-full border border-[var(--haip-border)] bg-[var(--haip-card)] px-4 text-[16px] text-[var(--haip-fg)]">
          {FILTERS.map(f => <option key={f.value} value={f.value}>{f.label}</option>)}
        </select>
      ) : (
        FILTERS.map(f => <button key={f.value} type="button" aria-pressed={filter === f.value} className={chip(filter === f.value)} onClick={() => setFilter(f.value)}>{f.label}</button>)
      )}
      <span className="hidden flex-1 lg:block" />
      <input aria-label="Search bills" placeholder="Vendor, bill no." value={q} onChange={e => setQ(e.target.value)}
        className="min-h-11 w-full rounded-full border border-[var(--haip-border)] bg-[var(--haip-card)] px-4 text-[16px] text-[var(--haip-fg)] sm:w-56" />
      {(list.data?.units.length ?? 0) > 1 && (
        <select aria-label="Unit" value={unit} onChange={e => setUnit(e.target.value)}
          className="min-h-11 rounded-full border border-[var(--haip-border)] bg-[var(--haip-card)] px-4 text-[16px] text-[var(--haip-fg)]">
          <option value="">Every unit</option>
          {list.data?.units.map(u => <option key={u} value={u}>{u}</option>)}
        </select>
      )}
    </div>
  );

  let table;
  if (list.isPending) table = <Card><div className="flex flex-col gap-3 p-4" aria-busy="true">{[0, 1, 2, 3].map(i => <Skeleton key={i} className="h-12" />)}</div></Card>;
  else if (list.isError) table = <Card><EmptyState title="Bills didn't load" action={<button type="button" className="haip-btn-secondary min-h-11 px-4" onClick={() => list.refetch()}>Try again</button>} /></Card>;
  else if (!bills.length) {
    table = (
      <Card>
        <EmptyState title={filter === "unpaid" ? "Nothing owed to vendors" : "No bills here"}
          hint={filter === "unpaid" ? "Mark a bill as owed (or add one) and it shows here until it is paid." : "Try another filter."}
          action={canEdit ? <button type="button" className="haip-btn-primary min-h-11 px-4" onClick={() => onSheet("add")}>Add bill</button> : undefined} />
      </Card>
    );
  } else if (phone) {
    table = (
      <Card className="overflow-hidden">
        <ul className="divide-y divide-[var(--haip-border)]">
          {bills.map(b => {
            const st = billStatus(b, today);
            return (
              <li key={key(b)} className="flex items-center pl-4">
                {tickBox(b)}
                <button type="button" onClick={() => setPicked(key(b))} className="flex min-h-16 w-full items-center gap-3 px-4 py-3 text-left">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[15px] font-semibold text-[var(--haip-fg)]">{b.vendor ?? b.label}</span>
                    <span className="block truncate text-[13px] text-[var(--haip-fg-subtle)]">{[b.bill_number, shortDate(b.bill_date), b.unit ?? b.account].filter(Boolean).join(" · ")}</span>
                  </span>
                  <span className="flex shrink-0 flex-col items-end gap-1">
                    <span className="text-[15px] font-semibold tabular-nums text-[var(--haip-fg)]">{money(b.open > 0 ? b.open : b.amount)}</span>
                    <StatusPill tone={st.tone}>{st.text}</StatusPill>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </Card>
    );
  } else {
    table = (
      <Card className="overflow-hidden">
        <table className="w-full border-separate border-spacing-0 text-[14px]">
          <thead>
            <tr className="text-left text-[12.5px] text-[var(--haip-fg-subtle)]">
              <th className="w-10 py-3 pl-4"><span className="sr-only">Pick</span></th>
              <th className="px-3 py-3 font-medium">Vendor and bill</th>
              <th className="px-3 py-3 font-medium">Unit and account</th>
              <th className="px-3 py-3 font-medium">Due</th>
              <th className="px-3 py-3 text-right font-medium">Amount</th>
              <th className="px-4 py-3 font-medium">Status</th>
            </tr>
          </thead>
          <tbody>
            {bills.map(b => {
              const st = billStatus(b, today);
              const on = key(b) === picked;
              return (
                <tr key={key(b)} onClick={() => setPicked(key(b))} aria-selected={on}
                  className={`cursor-pointer ${on ? "bg-[var(--haip-primary-tint)]" : "hover:bg-[var(--hover-bg)]"}`}>
                  <td className="border-t border-[var(--haip-border)] py-3 pl-4">{tickBox(b)}</td>
                  <td className="border-t border-[var(--haip-border)] px-3 py-3">
                    <button type="button" className="text-left font-semibold text-[var(--haip-fg)]" onClick={() => setPicked(key(b))}>{b.vendor ?? b.label}</button>
                    <div className="mt-0.5 text-[12.5px] text-[var(--haip-fg-subtle)]">{[b.bill_number ?? (b.vendor ? b.label : null), shortDate(b.bill_date)].filter(Boolean).join(" · ")}</div>
                  </td>
                  <td className="border-t border-[var(--haip-border)] px-3 py-3 text-[var(--haip-fg)]">
                    {b.unit ?? "Whole business"}
                    <div className="mt-0.5 text-[12.5px] text-[var(--haip-fg-subtle)]">{b.account}</div>
                  </td>
                  <td className="whitespace-nowrap border-t border-[var(--haip-border)] px-3 py-3 text-[var(--haip-fg)]">{b.due_on ? shortDate(b.due_on) : "—"}</td>
                  <td className="border-t border-[var(--haip-border)] px-3 py-3 text-right font-semibold tabular-nums text-[var(--haip-fg)]">
                    {money(b.amount)}
                    {b.status === "part_paid" && <div className="mt-0.5 text-[12.5px] font-normal text-[var(--haip-fg-subtle)]">{money(b.open)} left</div>}
                  </td>
                  <td className="border-t border-[var(--haip-border)] px-4 py-3">
                    <div className="flex flex-wrap gap-1.5">
                      <StatusPill tone={st.tone}>{st.text}</StatusPill>
                      {b.msme && <StatusPill tone="neutral">MSME</StatusPill>}
                      {b.receipt_amount != null && Math.abs(b.receipt_amount - b.amount) > 1 && <StatusPill tone="danger">Receipt differs</StatusPill>}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <p className="border-t border-[var(--haip-border)] px-4 py-3 text-[12.5px] text-[var(--haip-fg-subtle)]">
          {bills.length} of {list.data?.total ?? bills.length} bills shown. Bills on a booking come from its
          file; overheads from Accounts › Expenses. Overdue bills to an MSME vendor are flagged after 45 days.
        </p>
      </Card>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {stats}
      {s && s.msme_late.length > 0 && (
        <Card className="border-[var(--haip-status-danger-border)] px-4 py-3 text-[14px] text-[var(--haip-fg)]">
          <strong>{s.msme_late.length} MSME bill{s.msme_late.length === 1 ? "" : "s"} unpaid after 45 days.</strong>{" "}
          The cost may not count against this year&apos;s income tax until paid (rule 43B(h)). Your CA confirms.
        </Card>
      )}
      {s && <AgedStrip aged={s.aged} />}
      {filters}
      {tickedBills.length > 0 && (
        <div className="sticky top-2 z-10 flex flex-wrap items-center gap-3 rounded-2xl border border-[var(--haip-border)] bg-[var(--haip-card)] px-4 py-2 shadow-sm">
          <span className="flex-1 text-[14px] text-[var(--haip-fg)]">{tickedBills.length} bill{tickedBills.length === 1 ? "" : "s"} picked · {money(tickedBills.reduce((a, b) => a + b.open, 0))}</span>
          <button type="button" className="haip-btn-secondary min-h-11 px-4" onClick={() => setTicked(new Set())}>Clear</button>
          <button type="button" className="haip-btn-primary min-h-11 px-5" onClick={() => setPayMany(true)}>Pay them</button>
        </div>
      )}
      {phone || !bills.length ? table : (
        <div className="grid items-start gap-3 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
          {table}
          <div className="lg:sticky lg:top-4">
            {current && <BillPanel bill={current} today={today} canEdit={canEdit} onChanged={refresh} />}
          </div>
        </div>
      )}
      <TdsCard s={s} />
      <MailboxCard canEdit={canEdit} />
      <PayManySheet bills={tickedBills} today={today} open={payMany} onOpenChange={setPayMany} onDone={() => { setTicked(new Set()); refresh(); }} />
      {phone && (
        <BottomSheet open={!!current} onOpenChange={o => { if (!o) setPicked(null); }} title={current ? (current.vendor ?? current.label) : "Bill"}>
          {current && <BillPanel bill={current} today={today} canEdit={canEdit} onChanged={refresh} bare />}
        </BottomSheet>
      )}
      <AddBillSheet open={sheet === "add" || sheet === "snap"} snap={sheet === "snap"} month={month} today={today}
        onOpenChange={o => { if (!o) onSheet(null); }} onDone={refresh} />
      <VendorsSheet open={sheet === "vendors"} canEdit={canEdit} today={today} onOpenChange={o => { if (!o) onSheet(null); }} onDone={refresh} />
      <p className="text-[12.5px] text-[var(--haip-fg-subtle)]">
        TDS sections and rates, and which GST credit can be claimed, are for your CA to confirm.
      </p>
    </div>
  );
}

function TdsCard({ s }: { s: BillSummary | undefined }) {
  if (!s || !s.tds_to_pay.length) return null;
  return (
    <Card className="flex flex-col gap-2 px-4 py-4">
      <h2 className="font-[family-name:var(--font-display)] text-[19px] font-semibold text-[var(--haip-fg)]">TDS to pay the government</h2>
      {s.tds_to_pay.map(t => (
        <div key={t.month} className="flex items-baseline justify-between gap-3 border-t border-[var(--haip-border)] pt-2 text-[14px]">
          <span className="text-[var(--haip-fg)]">
            Held in {new Date(`${t.month}-01T00:00:00Z`).toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" })}
            <span className="block text-[12.5px] text-[var(--haip-fg-subtle)]">{t.sections.map(x => `${x.section} ${money(x.amount)}`).join(" · ")} · pay by {shortDate(t.due_on)}</span>
          </span>
          <span className="font-semibold tabular-nums">{money(t.total)}</span>
        </div>
      ))}
      <p className="text-[12.5px] text-[var(--haip-fg-subtle)]">{s.tds_ca_note}</p>
    </Card>
  );
}
