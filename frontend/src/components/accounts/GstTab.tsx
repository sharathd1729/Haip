"use client";
// Accounts › GST: GST on tax invoices ISSUED in the month (what gets filed), GST typed on bills and overheads (input
// credit), and what is left to pay with and without claiming it. GET /accounts/gst?month=. The accountant confirms.
import Link from "next/link";
import { Card, CardHeader, EmptyState, Stat } from "@/components/ui/kit";
import { amt, monthName, rs, shortDate, type Gst } from "@/lib/accounts";

export function GstTab({ data }: { data: Gst }) {
  const o = data.output, i = data.input;
  const claims = data.settings.claims_itc;
  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-3 md:grid-cols-3">
        <Stat label={`GST on invoices issued in ${monthName(data.month, "long", false)}`} value={rs(o.tax)}
          hint={`${o.invoices} invoice${o.invoices === 1 ? "" : "s"} · CGST ${amt(o.cgst)} · SGST ${amt(o.sgst)} · IGST ${amt(o.igst)}`} />
        <Stat label="GST on your bills (input)" value={rs(i.tax)}
          hint={`Bills ${amt(i.bills)} · overheads ${amt(i.overheads)}${i.without_gst_typed ? ` · ${i.without_gst_typed} bills had no GST typed` : ""}`} />
        <Stat label={claims ? "To pay, after input credit" : "To pay, if you claim input credit"} variant="olive"
          value={rs(data.payable_with_credit)}
          hint={`Without the credit: ${rs(data.payable_without_credit)}. Your accountant confirms.`} />
      </div>

      <Card className="overflow-hidden">
        <CardHeader title="Tax invoices issued" tone="plain"
          description={data.not_invoiced.length
            ? `${data.not_invoiced.length} booking${data.not_invoiced.length === 1 ? "" : "s"} paid this month ${data.not_invoiced.length === 1 ? "has" : "have"} no invoice yet`
            : o.superseded ? `${o.superseded} reissued (old numbers not counted)` : undefined} />
        {data.invoices.length === 0 ? (
          <EmptyState title="No invoices issued this month" hint="Tax invoices are made when a booking's first payment comes in." />
        ) : (
          <>
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full border-separate border-spacing-0 text-[13.5px]">
                <thead>
                  <tr className="text-[12px] text-[var(--haip-fg-subtle)]">
                    {["Invoice", "Date", "Guest"].map(h => <th key={h} className="border-b border-[var(--haip-border)] px-3 py-2 text-left font-medium first:pl-5">{h}</th>)}
                    {["Rate", "Taxable", "CGST", "SGST", "IGST", "Total"].map(h => <th key={h} className="border-b border-[var(--haip-border)] px-3 py-2 text-right font-medium last:pr-5">{h}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {data.invoices.map(v => {
                    const off = v.status !== "issued";
                    return (
                      <tr key={v.id} className={off ? "text-[var(--haip-fg-subtle)] line-through" : undefined}>
                        <th scope="row" className="border-b border-[var(--haip-border)] py-2.5 pl-5 pr-3 text-left font-medium">
                          {v.stay_id ? <Link href={`/dashboard/bookings/${v.stay_id}`} className="hover:underline">{v.number}</Link> : v.number}
                        </th>
                        <td className="border-b border-[var(--haip-border)] px-3 py-2.5 whitespace-nowrap">{shortDate(v.issued_on)}</td>
                        <td className="border-b border-[var(--haip-border)] px-3 py-2.5">{v.guest}</td>
                        <td className="num border-b border-[var(--haip-border)] px-3 py-2.5 text-right">{v.rate}%</td>
                        {[v.taxable, v.cgst, v.sgst, v.igst].map((n, k) => <td key={k} className="num border-b border-[var(--haip-border)] px-3 py-2.5 text-right tabular-nums">{amt(n)}</td>)}
                        <td className="num border-b border-[var(--haip-border)] py-2.5 pl-3 pr-5 text-right font-semibold tabular-nums">{amt(v.total)}</td>
                      </tr>
                    );
                  })}
                  <tr className="bg-[var(--haip-surface)] font-semibold">
                    <th scope="row" colSpan={4} className="py-3 pl-5 pr-3 text-left">{o.invoices} invoice{o.invoices === 1 ? "" : "s"}</th>
                    {[o.taxable, o.cgst, o.sgst, o.igst].map((n, k) => <td key={k} className="num px-3 py-3 text-right tabular-nums">{amt(n)}</td>)}
                    <td className="num py-3 pl-3 pr-5 text-right tabular-nums">{amt(o.total)}</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <ul className="divide-y divide-[var(--haip-border)] md:hidden">
              {data.invoices.map(v => (
                <li key={v.id} className="flex min-h-14 items-center gap-3 px-4 py-2.5">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold">{v.guest}</span>
                    <span className="block truncate text-[13px] text-[var(--haip-fg-subtle)]">{v.number} · {shortDate(v.issued_on)} · {v.rate}%</span>
                  </span>
                  <span className="shrink-0 text-right">
                    <span className="num block font-semibold tabular-nums">{amt(v.total)}</span>
                    <span className="num block text-[12.5px] text-[var(--haip-fg-subtle)]">GST {amt(v.cgst + v.sgst + v.igst)}</span>
                  </span>
                </li>
              ))}
            </ul>
          </>
        )}
        {data.not_invoiced.length > 0 && (
          <div className="border-t border-[var(--haip-border)] px-4 py-3 sm:px-5">
            <p className="text-[13px] font-semibold text-[var(--haip-fg)]">Paid this month, no invoice yet</p>
            <ul className="mt-1 flex flex-col gap-1 text-[13.5px]">
              {data.not_invoiced.map(b => (
                <li key={b.booking_id}>
                  <Link href={`/dashboard/bookings/${b.booking_id}`} className="text-primary hover:underline">{b.guest}</Link>
                  <span className="text-[var(--haip-fg-subtle)]"> · checks in {shortDate(b.check_in)} · {rs(b.total)}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </Card>
      <p className="text-[12.5px] leading-relaxed text-[var(--haip-fg-subtle)]">
        This follows the invoice date, which is what gets filed. The profit and loss follows your counting rule, so the two GST
        figures can differ in a month. Bills with no GST typed count as having none.
      </p>
    </div>
  );
}
