"use client";
// Accounts › Profit and loss (design canvas "Accounts", 13 Dec 2026): five headline figures, the month's P&L as a statement
// (revenue by stream, less GST, bills on bookings, estimated fees, overheads incl. Meta ads), revenue streams with their
// margin, the last 6 months, and what is NOT in the numbers. Phones get the profit first and the statement folded into
// its totals, each opening to its lines.
import { useState } from "react";
import { Card, CardBody, CardHeader, Stat } from "@/components/ui/kit";
import { ChevronDown, ChevronRight } from "@/lib/icons";
import { cn } from "@/lib/utils";
import { amt, monthName, pct, profitChange, rs, shiftMonth, type Pnl, type StatementRow } from "@/lib/accounts";
import { TrendChart } from "./TrendChart";

function StatementTable({ rows }: { rows: StatementRow[] }) {
  return (
    <table className="w-full border-separate border-spacing-0 text-[14px]">
      <thead className="sr-only"><tr><th>Line</th><th>Amount</th><th>Share of net revenue</th></tr></thead>
      <tbody>
        {rows.map((r, i) => {
          if (r.kind === "group") {
            return (
              <tr key={`g${i}`}>
                <th colSpan={3} scope="colgroup"
                  className="border-b border-[var(--haip-border)] px-4 pb-2 pt-5 text-left text-[12px] font-semibold uppercase tracking-[0.06em] text-[var(--haip-fg-subtle)] sm:px-5">
                  {r.label}
                </th>
              </tr>
            );
          }
          const strong = r.kind !== "line";
          const result = r.kind === "result";
          const loss = (r.amount ?? 0) < 0 && r.key !== "gst";
          return (
            <tr key={r.key ?? i} className={cn(result && !r.final && "bg-[var(--haip-surface)]", r.final && "bg-[var(--haip-band-bg)]")}>
              <th scope="row" className={cn("border-b border-[var(--haip-border)] py-2.5 pl-6 pr-2 text-left font-normal sm:pl-8",
                strong && "pl-4 font-semibold sm:pl-5", result && "font-[family-name:var(--font-display)] text-[15px]",
                r.final && "text-[var(--haip-band-fg)]")}>
                {r.label}
              </th>
              <td className={cn("num border-b border-[var(--haip-border)] px-2 py-2.5 text-right tabular-nums",
                strong && "font-semibold", result && "text-[15px]", loss && "text-[var(--haip-accent-ink)]",
                r.final && "text-[var(--haip-band-fg)]")}>
                {r.key === "gst" ? amt(r.amount) : amt(r.amount, { brackets: true })}
              </td>
              <td className={cn("num w-16 border-b border-[var(--haip-border)] py-2.5 pl-2 pr-4 text-right text-[13px] tabular-nums text-[var(--haip-fg-subtle)] sm:pr-5",
                r.final && "text-[var(--haip-band-fg)]")}>
                {r.pct == null ? "" : pct(r.pct)}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function Streams({ data }: { data: Pnl }) {
  if (data.streams.length === 0) return <p className="px-5 py-6 text-[14px] text-[var(--haip-fg-subtle)]">No revenue this month.</p>;
  return (
    <>
      <table className="w-full border-separate border-spacing-0 text-[13.5px]">
        <thead>
          <tr className="text-[12px] text-[var(--haip-fg-subtle)]">
            <th className="border-b border-[var(--haip-border)] px-4 py-2 text-left font-medium sm:px-5">Stream</th>
            <th className="border-b border-[var(--haip-border)] px-2 py-2 text-right font-medium">Net</th>
            <th className="border-b border-[var(--haip-border)] px-2 py-2 text-right font-medium">Costs</th>
            <th className="border-b border-[var(--haip-border)] py-2 pl-2 pr-4 text-right font-medium sm:pr-5">Margin</th>
          </tr>
        </thead>
        <tbody>
          {data.streams.map(s => (
            <tr key={s.key}>
              <th scope="row" className="border-b border-[var(--haip-border)] px-4 py-2.5 text-left font-normal sm:px-5">
                <span className="block font-medium text-[var(--haip-fg)]">{s.label}</span>
                <span className="block text-[12px] text-[var(--haip-fg-subtle)]">{s.bookings} booking{s.bookings === 1 ? "" : "s"}</span>
              </th>
              <td className="num border-b border-[var(--haip-border)] px-2 py-2.5 text-right tabular-nums">{amt(s.net)}</td>
              <td className="num border-b border-[var(--haip-border)] px-2 py-2.5 text-right tabular-nums text-[var(--haip-fg-muted)]">{s.costs ? amt(s.costs) : "none"}</td>
              <td className="num border-b border-[var(--haip-border)] py-2.5 pl-2 pr-4 text-right font-semibold tabular-nums sm:pr-5">{pct(s.margin_pct)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="px-4 py-3 text-[12.5px] leading-relaxed text-[var(--haip-fg-subtle)] sm:px-5">
        Groceries count against food; other bills against the {data.core_label.toLowerCase()} themselves. Fees are shared by revenue.
      </p>
    </>
  );
}

function NotCounted({ data, onNoBills }: { data: Pnl; onNoBills: () => void }) {
  const n = data.not_counted;
  return (
    <ul className="divide-y divide-[var(--haip-border)] text-[14px]">
      <li className="flex items-center justify-between gap-3 px-4 py-3 sm:px-5">
        <span className="text-[var(--haip-fg-muted)]">Security deposits held <span className="text-[12.5px] text-[var(--haip-fg-subtle)]">(never revenue)</span></span>
        <span className="num font-semibold tabular-nums">{rs(n.deposits_held)}</span>
      </li>
      <li className="flex items-center justify-between gap-3 px-4 py-3 sm:px-5">
        <span className="text-[var(--haip-fg-muted)]">Still owed on these bookings</span>
        <span className={cn("num font-semibold tabular-nums", n.owed > 0 && "text-[var(--haip-accent-ink)]")}>{rs(n.owed)}</span>
      </li>
      <li className="flex items-center justify-between gap-3 px-4 py-3 sm:px-5">
        <span className="text-[var(--haip-fg-muted)]">Bookings with no bills yet</span>
        {n.no_bills > 0
          ? <button type="button" onClick={onNoBills} className="min-h-9 font-semibold text-primary underline-offset-2 hover:underline">{n.no_bills} booking{n.no_bills === 1 ? "" : "s"}</button>
          : <span className="font-semibold">None</span>}
      </li>
    </ul>
  );
}

function headline(data: Pnl) {
  const t = data.totals;
  const prev = shiftMonth(data.month, -1);
  return { t, change: profitChange(t.profit_change_pct, prev), short: monthName(data.month, "short", false) };
}

export function PnlTab({ data, onNoBills }: { data: Pnl; onNoBills: () => void }) {
  const { t, change, short } = headline(data);
  const gstRates = [...new Set(data.bookings.map(b => b.gst_percent))].sort((a, b) => a - b);
  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Stat label="Revenue (with GST)" value={rs(t.revenue)} hint={`${t.bookings} booking${t.bookings === 1 ? "" : "s"}, ${short}`} />
        <Stat label="GST inside it" value={rs(t.gst)} hint={gstRates.length ? `At each booking's rate (${gstRates.map(r => `${r}%`).join(", ")})` : "No bookings"} />
        <Stat label="Net revenue" value={rs(t.net)} hint="What you keep before costs" />
        <Stat label="Costs" value={rs(t.costs)} hint={`Bills ${rs(t.direct_costs + t.fees)} · overheads ${rs(t.overheads)}`} />
        <Stat label="Profit" variant="dark" value={rs(t.profit)} className="col-span-2 lg:col-span-1"
          hint={t.margin_pct == null ? "No net revenue yet" : `${pct(t.margin_pct)} of net revenue`} change={change} />
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)]">
        <Card className="overflow-hidden">
          <CardHeader title={`Profit and loss, ${monthName(data.month)}`} description="% = share of net revenue" />
          <StatementTable rows={data.statement} />
        </Card>
        <div className="flex min-w-0 flex-col gap-4">
          <Card className="overflow-hidden">
            <CardHeader title="By revenue stream" tone="plain" />
            <Streams data={data} />
          </Card>
          <Card>
            <CardHeader title="Last 6 months" description="Net revenue and profit, same counting rule" tone="plain" />
            <CardBody><TrendChart points={data.trend} current={data.month} /></CardBody>
          </Card>
          <Card className="overflow-hidden">
            <CardHeader title="Not in these numbers" tone="plain" />
            <NotCounted data={data} onNoBills={onNoBills} />
          </Card>
        </div>
      </div>
    </div>
  );
}

/** Phone: profit first, the statement folded into its totals (tap one to see its lines), streams, the trend. */
export function PnlPhone({ data, onNoBills }: { data: Pnl; onNoBills: () => void }) {
  const { t, change, short } = headline(data);
  const [open, setOpen] = useState<string | null>(null);
  const lines = (prefix: string) => data.statement.filter(r => r.kind === "line" && r.key?.startsWith(prefix));
  const fold = [
    { key: "rev", label: "Revenue (with GST)", amount: t.revenue, rows: lines("stream:") },
    { key: "gst", label: "Less GST", amount: -t.gst, rows: [] },
    { key: "net", label: "Net revenue", amount: t.net, rows: [], strong: true },
    { key: "bills", label: "Bills and fees", amount: -(t.direct_costs + t.fees), rows: [...lines("bill:"), ...lines("fee:")] },
    { key: "over", label: "Overheads", amount: -t.overheads, rows: lines("overhead:") },
    { key: "profit", label: "Operating profit", amount: t.profit, rows: [], strong: true },
  ];
  return (
    <div className="flex flex-col gap-3">
      <Stat label={`Profit · ${short}`} variant="dark" value={rs(t.profit)} change={change}
        hint={t.margin_pct == null ? "No net revenue yet" : `${pct(t.margin_pct)} of net revenue · ${t.bookings} bookings`} />
      <Card className="overflow-hidden">
        <ul className="divide-y divide-[var(--haip-border)]">
          {fold.map(f => {
            const can = f.rows.length > 0;
            const isOpen = open === f.key;
            return (
              <li key={f.key}>
                <button type="button" disabled={!can} aria-expanded={can ? isOpen : undefined} onClick={() => setOpen(isOpen ? null : f.key)}
                  className={cn("flex min-h-12 w-full items-center gap-2 px-4 text-left text-[15px]", f.strong && "bg-[var(--haip-surface)] font-semibold")}>
                  <span className="min-w-0 flex-1">{f.label}</span>
                  <span className={cn("num tabular-nums", f.amount < 0 && f.key !== "gst" && "text-[var(--haip-fg-muted)]")}>{amt(f.amount)}</span>
                  {can ? (isOpen ? <ChevronDown size={16} className="text-[var(--haip-fg-subtle)]" /> : <ChevronRight size={16} className="text-[var(--haip-fg-subtle)]" />)
                    : <span className="w-4" aria-hidden />}
                </button>
                {isOpen && (
                  <ul className="bg-[var(--haip-surface)] pb-2">
                    {f.rows.map(r => (
                      <li key={r.key} className="flex items-center justify-between gap-3 py-1.5 pl-7 pr-10 text-[14px] text-[var(--haip-fg-muted)]">
                        <span className="min-w-0">{r.label}</span><span className="num tabular-nums">{amt(r.amount)}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
      </Card>
      <Card className="overflow-hidden">
        <CardHeader title="By stream" tone="plain" />
        <ul className="divide-y divide-[var(--haip-border)]">
          {data.streams.map(s => (
            <li key={s.key} className="flex min-h-12 items-center justify-between gap-3 px-4 text-[15px]">
              <span className="min-w-0">{s.label}</span>
              <span className="num tabular-nums">{amt(s.net)} <span className="text-[13px] text-[var(--haip-fg-subtle)]">· {pct(s.margin_pct)}</span></span>
            </li>
          ))}
        </ul>
      </Card>
      <Card>
        <CardHeader title="Last 6 months" tone="plain" />
        <CardBody><TrendChart points={data.trend} current={data.month} height={130} /></CardBody>
      </Card>
      <Card className="overflow-hidden">
        <CardHeader title="Not in these numbers" tone="plain" />
        <NotCounted data={data} onNoBills={onNoBills} />
      </Card>
    </div>
  );
}
