// Accounts › last 6 months: net revenue (soft evergreen) and profit (evergreen) side by side per month. A loss month draws
// its profit bar below the zero line in the attention colour, the only place that colour is used. SVG with geometry in attributes
// (no inline styles); each bar pair carries its full text as a tooltip and for screen readers.
import { amt, monthName } from "@/lib/accounts";

interface Point { month: string; net: number; profit: number }

export function TrendChart({ points, current, height = 150 }: { points: Point[]; current: string; height?: number }) {
  const top = Math.max(1, ...points.map(p => Math.max(p.net, p.profit)));
  const bottom = Math.min(0, ...points.map(p => p.profit));
  const span = top - bottom || 1;
  const pad = 14;
  const usable = height - pad - 18;          // room for the month labels under the chart
  const y = (v: number) => pad + ((top - v) / span) * usable;
  const zero = y(0);
  const n = Math.max(1, points.length);
  const slot = 100 / n;
  const w = Math.min(slot * 0.28, 7);
  const label = points.map(p => `${monthName(p.month, "short", false)}: net revenue ₹${amt(p.net)}, profit ₹${amt(p.profit, { brackets: false })}`).join("; ");
  return (
    <div className="min-w-0">
      <svg role="img" aria-label={`Last ${n} months. ${label}`} width="100%" height={height} className="block overflow-visible">
        <line x1="0" x2="100%" y1={zero} y2={zero} className="stroke-[var(--haip-border-strong)]" aria-hidden />
        {points.map((p, i) => {
          const cx = slot * i + slot / 2;
          const netY = y(p.net), profY = y(Math.max(0, p.profit)), lossY = y(Math.min(0, p.profit));
          const now = p.month === current;
          return (
            <g key={p.month}>
              <title>{`${monthName(p.month)}: net revenue ₹${amt(p.net)} · profit ${p.profit < 0 ? "−" : ""}₹${amt(Math.abs(p.profit))}`}</title>
              <rect x={`${cx - w - 0.6}%`} y={netY} width={`${w}%`} height={Math.max(0, zero - netY)} rx="3"
                className={now ? "fill-[var(--haip-viz-soft)]" : "fill-[var(--haip-viz-soft)] opacity-70"} />
              {p.profit >= 0 ? (
                <rect x={`${cx + 0.6}%`} y={profY} width={`${w}%`} height={Math.max(0, zero - profY)} rx="3"
                  className={now ? "fill-[var(--haip-series-1)]" : "fill-[var(--haip-series-1)] opacity-70"} />
              ) : (
                <rect x={`${cx + 0.6}%`} y={zero} width={`${w}%`} height={Math.max(2, lossY - zero)} rx="3"
                  className="fill-[var(--haip-accent-ink)] opacity-80" />
              )}
              <text x={`${cx}%`} y={height - 2} textAnchor="middle"
                className={now ? "fill-[var(--haip-fg)] text-[11.5px] font-semibold" : "fill-[var(--haip-fg-subtle)] text-[11.5px]"}>
                {monthName(p.month, "short", false)}
              </text>
            </g>
          );
        })}
      </svg>
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[12.5px] text-[var(--haip-fg-subtle)]" aria-hidden>
        <span className="inline-flex items-center gap-1.5"><svg width="10" height="10"><rect width="10" height="10" rx="2" className="fill-[var(--haip-viz-soft)]" /></svg>Net revenue</span>
        <span className="inline-flex items-center gap-1.5"><svg width="10" height="10"><rect width="10" height="10" rx="2" className="fill-[var(--haip-series-1)]" /></svg>Profit</span>
        {points.some(p => p.profit < 0) && (
          <span className="inline-flex items-center gap-1.5"><svg width="10" height="10"><rect width="10" height="10" rx="2" className="fill-[var(--haip-accent-ink)]" /></svg>Loss</span>
        )}
      </div>
    </div>
  );
}
