"use client";
// Reports > Unit economics (GET /reports/area/unit_economics): what each channel and each unit earned after bills, fees and
// guest compensation, and what the Meta ads cost against it. Read-only; the numbers come from the accounts and attribution code.
import { IndianRupee } from "@/lib/icons";
import { formatINR } from "@/lib/utils";
import { Section, TabState, TileGrid, periodLabel, type Metric, type Period } from "./shared";
import { useArea } from "./useArea";

interface ChannelRow {
  key: string; label: string; bookings: number; revenue_net: number; compensation: number; ops_expenses: number; gateway_fees: number;
  channel_commission: number; contribution_margin: number; ad_spend: number; net_after_ads: number; roi_pct: number | null;
}
interface UnitRow {
  property_id: string | null; name: string; bookings: number; revenue_net: number; compensation: number; ops_expenses: number; fees: number;
  contribution_margin: number; margin_pct: number | null;
}
interface UnitEconomicsData {
  period: Period; basis: string; metrics: Metric[];
  totals: { bookings: number; traced_bookings: number; untraced_bookings: number };
  by_channel: ChannelRow[]; by_unit: UnitRow[];
}

const th = "whitespace-nowrap px-2 py-2 text-right text-[12px] font-semibold text-[var(--haip-fg-subtle)] first:text-left";
const td = "whitespace-nowrap px-2 py-2.5 text-right text-[13.5px] tabular-nums text-[var(--haip-fg)] first:text-left first:font-semibold";

function Table({ head, rows, label }: { head: string[]; rows: (string | number)[][]; label: string }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[640px] border-collapse" aria-label={label}>
        <thead><tr className="border-b border-[var(--haip-border)]">{head.map(h => <th key={h} scope="col" className={th}>{h}</th>)}</tr></thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className="border-b border-[var(--haip-border)] last:border-0">{r.map((v, j) => <td key={j} className={td}>{v}</td>)}</tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function UnitEconomicsTab({ preset }: { preset: string }) {
  const q = useArea<UnitEconomicsData>("unit_economics", preset);
  const d = q.data;
  const inr = (n: number) => formatINR(n);
  return (
    <TabState q={q}>
      {d && (
        <div className="space-y-3">
          <Section title="Unit economics" description={`${periodLabel(d.period.from, d.period.to)}, after bills, fees and guest compensation`}>
            <TileGrid metrics={d.metrics} tone="book" prev={periodLabel(d.period.previous.from, d.period.previous.to)} icons={{ default: IndianRupee }} />
            <p className="mt-2 text-[12px] text-[var(--haip-fg-subtle)]">
              {d.totals.traced_bookings} traced, {d.totals.untraced_bookings} untraced · basis: {d.basis}
            </p>
          </Section>
          <Section title="By channel" description="Where the booking came from. Ad spend is Meta's, charged to Meta ads.">
            {d.by_channel.length === 0
              ? <p className="text-[13px] text-[var(--haip-fg-subtle)]">No bookings in this period.</p>
              : <Table label="By channel" head={["Channel", "Bookings", "Net rev", "Bills", "Fees", "Comp", "Ad spend", "Net after ads", "ROI"]}
                  rows={d.by_channel.map(r => [r.label, r.bookings, inr(r.revenue_net), inr(r.ops_expenses), inr(r.gateway_fees + r.channel_commission), inr(r.compensation), inr(r.ad_spend), inr(r.net_after_ads), r.roi_pct == null ? "-" : `${r.roi_pct}%`])} />}
          </Section>
          <Section title="By unit" description="Each place's margin before overheads and ads.">
            {d.by_unit.length === 0
              ? <p className="text-[13px] text-[var(--haip-fg-subtle)]">No bookings in this period.</p>
              : <Table label="By unit" head={["Unit", "Bookings", "Net rev", "Bills", "Fees", "Comp", "Margin", "Margin %"]}
                  rows={d.by_unit.map(r => [r.name, r.bookings, inr(r.revenue_net), inr(r.ops_expenses), inr(r.fees), inr(r.compensation), inr(r.contribution_margin), r.margin_pct == null ? "-" : `${r.margin_pct}%`])} />}
          </Section>
        </div>
      )}
    </TabState>
  );
}
