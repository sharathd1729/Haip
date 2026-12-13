"use client";
// Accounts › Expenses: the overheads that count this month (typed ones + Meta ad spend read from Meta) and, apart, the
// bills on bookings in total (those are added on each trip/stay file). GET /accounts/expenses?month=.
import { Card, CardHeader, EmptyState, StatusPill } from "@/components/ui/kit";
import { Plus } from "@/lib/icons";
import { amt, monthName, shortDate, type Expense, type Expenses } from "@/lib/accounts";
import { useSegment } from "@/lib/segments";

function repeatsText(e: Expense) {
  if (e.repeats === "monthly") return e.ends_on ? `Monthly, until ${shortDate(e.ends_on)}` : "Monthly";
  return `Once, ${shortDate(e.spent_on)}`;
}

export function ExpensesTab({ data, canEdit, onAdd, onEdit, onShowBills }: {
  data: Expenses; canEdit: boolean; onAdd: () => void; onEdit: (e: Expense) => void; onShowBills: () => void;
}) {
  const seg = useSegment();
  const add = canEdit && (
    <button type="button" onClick={onAdd} className="haip-btn-primary inline-flex min-h-11 items-center gap-1.5 px-4"><Plus size={16} />Add expense</button>
  );
  const rows = data.overheads;
  return (
    <div className="flex flex-col gap-4">
      <Card className="overflow-hidden">
        <CardHeader title="Overheads" description={`Costs that belong to no one ${seg.booking.one}, counted in ${monthName(data.month)}`} actions={add} />
        {rows.length === 0 && !data.meta_ads ? (
          <EmptyState title="No overheads this month" hint="Add rent, salaries, insurance and other running costs. A monthly one counts every month until you stop it." />
        ) : (
          <>
            {/* desktop table */}
            <div className="hidden md:block">
              <table className="w-full border-separate border-spacing-0 text-[14px]">
                <thead>
                  <tr className="text-[12px] text-[var(--haip-fg-subtle)]">
                    {["What", "Type", "For", "Repeats"].map(h => <th key={h} className="border-b border-[var(--haip-border)] px-4 py-2 text-left font-medium first:pl-5">{h}</th>)}
                    <th className="border-b border-[var(--haip-border)] px-4 py-2 text-right font-medium">GST on bill</th>
                    <th className="border-b border-[var(--haip-border)] py-2 pl-4 pr-5 text-right font-medium">Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map(e => (
                    <tr key={e.id} className={canEdit ? "cursor-pointer hover:bg-[var(--haip-surface)]" : undefined}
                      onClick={canEdit ? () => onEdit(e) : undefined}>
                      <th scope="row" className="border-b border-[var(--haip-border)] py-2.5 pl-5 pr-4 text-left font-medium">
                        {canEdit ? <button type="button" className="text-left hover:underline" onClick={ev => { ev.stopPropagation(); onEdit(e); }}>{e.label}</button> : e.label}
                        {e.vendor && <span className="block text-[12px] font-normal text-[var(--haip-fg-subtle)]">{e.vendor}</span>}
                      </th>
                      <td className="border-b border-[var(--haip-border)] px-4 py-2.5 text-[var(--haip-fg-muted)]">{e.category_label}</td>
                      <td className="border-b border-[var(--haip-border)] px-4 py-2.5 text-[var(--haip-fg-muted)]">{e.unit ?? "Whole business"}</td>
                      <td className="border-b border-[var(--haip-border)] px-4 py-2.5 text-[var(--haip-fg-muted)]">{repeatsText(e)}</td>
                      <td className="num border-b border-[var(--haip-border)] px-4 py-2.5 text-right tabular-nums text-[var(--haip-fg-muted)]">{e.gst_amount ? amt(e.gst_amount) : "—"}</td>
                      <td className="num border-b border-[var(--haip-border)] py-2.5 pl-4 pr-5 text-right font-semibold tabular-nums">{amt(e.amount)}</td>
                    </tr>
                  ))}
                  {data.meta_ads > 0 && (
                    <tr>
                      <th scope="row" className="border-b border-[var(--haip-border)] py-2.5 pl-5 pr-4 text-left font-medium">
                        Meta ads <StatusPill tone="brand" className="ml-1.5">Read from Meta</StatusPill>
                      </th>
                      <td className="border-b border-[var(--haip-border)] px-4 py-2.5 text-[var(--haip-fg-muted)]">Marketing</td>
                      <td className="border-b border-[var(--haip-border)] px-4 py-2.5 text-[var(--haip-fg-muted)]">Whole business</td>
                      <td className="border-b border-[var(--haip-border)] px-4 py-2.5 text-[var(--haip-fg-muted)]">Daily spend</td>
                      <td className="border-b border-[var(--haip-border)] px-4 py-2.5 text-right text-[var(--haip-fg-muted)]">—</td>
                      <td className="num border-b border-[var(--haip-border)] py-2.5 pl-4 pr-5 text-right font-semibold tabular-nums">{amt(data.meta_ads)}</td>
                    </tr>
                  )}
                  <tr className="bg-[var(--haip-surface)] font-semibold">
                    <th scope="row" colSpan={4} className="py-3 pl-5 pr-4 text-left">Total overheads</th>
                    <td className="num px-4 py-3 text-right tabular-nums">{amt(data.overheads_gst)}</td>
                    <td className="num py-3 pl-4 pr-5 text-right tabular-nums">{amt(data.overheads_total)}</td>
                  </tr>
                </tbody>
              </table>
            </div>
            {/* phone rows */}
            <ul className="divide-y divide-[var(--haip-border)] md:hidden">
              {rows.map(e => (
                <li key={e.id}>
                  <button type="button" disabled={!canEdit} onClick={() => onEdit(e)} className="flex min-h-14 w-full items-center gap-3 px-4 py-2.5 text-left">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-semibold text-[var(--haip-fg)]">{e.label}</span>
                      <span className="block truncate text-[13px] text-[var(--haip-fg-subtle)]">{e.category_label} · {repeatsText(e)}</span>
                    </span>
                    <span className="num shrink-0 font-semibold tabular-nums">{amt(e.amount)}</span>
                  </button>
                </li>
              ))}
              {data.meta_ads > 0 && (
                <li className="flex min-h-14 items-center gap-3 px-4 py-2.5">
                  <span className="min-w-0 flex-1"><span className="block font-semibold">Meta ads</span>
                    <span className="block text-[13px] text-[var(--haip-fg-subtle)]">Read from Meta · daily spend</span></span>
                  <span className="num shrink-0 font-semibold tabular-nums">{amt(data.meta_ads)}</span>
                </li>
              )}
              <li className="flex min-h-12 items-center justify-between bg-[var(--haip-surface)] px-4 font-semibold">
                <span>Total overheads</span><span className="num tabular-nums">{amt(data.overheads_total)}</span>
              </li>
            </ul>
          </>
        )}
      </Card>

      <Card className="overflow-hidden">
        <CardHeader tone="plain" title={`Bills on ${seg.booking.many} · ₹${amt(data.bills.total)}`}
          description={`Added on each ${seg.booking.one}'s file (photo or typed). ${data.bills.count} bill${data.bills.count === 1 ? "" : "s"} this month.`}
          actions={<button type="button" onClick={onShowBills} className="haip-btn-secondary min-h-11 px-4">See by booking</button>} />
        {data.bills.by_category.length > 0 && (
          <ul className="grid grid-cols-1 gap-x-6 px-4 pb-4 pt-1 sm:grid-cols-2 sm:px-5 lg:grid-cols-3">
            {data.bills.by_category.map(b => (
              <li key={b.key} className="flex items-center justify-between border-b border-[var(--haip-border)] py-2 text-[14px]">
                <span className="text-[var(--haip-fg-muted)]">{b.label}</span><span className="num font-semibold tabular-nums">{amt(b.amount)}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {data.other_monthly.length > 0 && (
        <Card className="overflow-hidden">
          <CardHeader tone="plain" title="Monthly costs not counting this month" description="Stopped before this month, or starting later." />
          <ul className="divide-y divide-[var(--haip-border)]">
            {data.other_monthly.map(e => (
              <li key={e.id}>
                <button type="button" disabled={!canEdit} onClick={() => onEdit(e)} className="flex min-h-12 w-full items-center gap-3 px-4 py-2 text-left sm:px-5">
                  <span className="min-w-0 flex-1 text-[14px]">{e.label} <span className="text-[var(--haip-fg-subtle)]">· from {shortDate(e.spent_on)}{e.ends_on ? ` to ${shortDate(e.ends_on)}` : ""}</span></span>
                  <span className="num text-[14px] tabular-nums text-[var(--haip-fg-muted)]">{amt(e.amount)}</span>
                </button>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}
