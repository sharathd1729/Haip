import { inr } from "../_shared/content";
import c from "./charts.module.css";
import { ARRIVALS, CALLS, COVERAGE, PERIOD, PNL, STREAMS } from "./data";

const STREAM_CLS = ["c1", "c2", "c3", "c5"];

export function CallOutcomes() {
  const total = CALLS.reduce((a, r) => a + r.n, 0);
  const W = 320;
  let x = 0;
  return (
    <figure className={c.fig}>
      <figcaption className={c.cap}>
        <span className={c.capTitle}>Call outcomes</span>
        <span className={c.capMeta}>
          {PERIOD} · {total} calls
        </span>
      </figcaption>
      <svg viewBox={`0 0 ${W} 22`} className={c.svg} role="img" aria-label={`Call outcomes, ${PERIOD}: ${CALLS.map((r) => `${r.label} ${r.n}`).join(", ")}.`}>
        {CALLS.map((r) => {
          const w = (r.n / total) * W;
          const el = <rect key={r.label} x={x} y={0} width={Math.max(w - 2, 1)} height={22} className={c[r.cls]} />;
          x += w;
          return el;
        })}
      </svg>
      <ul className={c.legend}>
        {CALLS.map((r) => (
          <li key={r.label}>
            <span className={`${c.sw} ${c[r.cls]}`} aria-hidden />
            <span>{r.label}</span>
            <span className={c.num}>{r.n}</span>
          </li>
        ))}
      </ul>
      <p className={c.foot}>Missed calls returned: 22 of 29.</p>
    </figure>
  );
}

export function Readiness() {
  return (
    <figure className={c.fig}>
      <figcaption className={c.cap}>
        <span className={c.capTitle}>Arrivals and readiness</span>
        <span className={c.capMeta}>Nov 16-18 · as of Nov 15, 6:00 PM</span>
      </figcaption>
      <ul className={c.arrivals}>
        {ARRIVALS.map((a) => {
          const gap = 2;
          const seg = (160 - gap * (a.total - 1)) / a.total;
          return (
            <li key={a.where}>
              <span className={c.arrDay}>{a.day}</span>
              <span className={c.arrWho}>
                <span className={c.arrWhere}>{a.where}</span>
                <span className={c.arrGuest}>{a.who}</span>
              </span>
              <svg viewBox="0 0 160 10" className={c.segs} role="img" aria-label={`${a.done} of ${a.total} checks ready`}>
                {Array.from({ length: a.total }, (_, i) => (
                  <rect key={i} x={i * (seg + gap)} y={0} width={seg} height={10} rx={1.5} className={i < a.done ? c.segOn : c.segOff} />
                ))}
              </svg>
              <span className={`${c.arrNote} ${c[a.tone]}`}>
                <span className={c.num}>
                  {a.done}/{a.total}
                </span>{" "}
                {a.note}
              </span>
            </li>
          );
        })}
      </ul>
    </figure>
  );
}

export function PnlStreams() {
  const max = 1900000;
  const H = 130;
  const top = 10;
  const bw = 46;
  const x0 = 46;
  const slot = 82;
  return (
    <figure className={c.fig}>
      <figcaption className={c.cap}>
        <span className={c.capTitle}>Net revenue by stream</span>
        <span className={c.capMeta}>All properties · by check-in month · excl. GST · axis in ₹ lakh</span>
      </figcaption>
      <svg
        viewBox="0 0 300 168"
        className={c.svg}
        role="img"
        aria-label={`Net revenue by stream, excluding GST: ${PNL.map((m) => `${m.month} ${inr(m.net)}`).join(", ")}.`}
      >
        {[0, 500000, 1000000, 1500000].map((v) => {
          const y = top + H - (v / max) * H;
          return (
            <g key={v}>
              <line x1={x0 - 6} x2={296} y1={y} y2={y} className={v === 0 ? c.axis : c.grid} />
              <text x={x0 - 10} y={y + 3.5} textAnchor="end" className={c.tick}>
                {v === 0 ? "0" : `${v / 100000}L`}
              </text>
            </g>
          );
        })}
        {PNL.map((m, i) => {
          let acc = 0;
          const x = x0 + 12 + i * slot;
          return (
            <g key={m.month}>
              {m.streams.map((v, j) => {
                const h = (v / max) * H;
                acc += v;
                const y = top + H - (acc / max) * H;
                return <rect key={j} x={x} y={y} width={bw} height={Math.max(h - 1, 0.5)} className={c[STREAM_CLS[j]]} />;
              })}
              <text x={x + bw / 2} y={top + H - (m.net / max) * H - 5} textAnchor="middle" className={c.val}>
                {(m.net / 100000).toFixed(1)}L
              </text>
              <text x={x + bw / 2} y={top + H + 16} textAnchor="middle" className={c.tick}>
                {m.month}
              </text>
            </g>
          );
        })}
      </svg>
      <ul className={c.legend}>
        {STREAMS.map((s, j) => (
          <li key={s}>
            <span className={`${c.sw} ${c[STREAM_CLS[j]]}`} aria-hidden />
            <span>{s}</span>
          </li>
        ))}
      </ul>
      <table className={c.table}>
        <caption className={c.srOnly}>Profit and loss by month, all properties</caption>
        <thead>
          <tr>
            <th scope="col">₹</th>
            {PNL.map((m) => (
              <th key={m.month} scope="col">
                {m.month}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {(
            [
              ["Net revenue", "net"],
              ["Direct costs and fees", "direct"],
              ["Overheads", "over"],
              ["Profit", "profit"],
            ] as const
          ).map(([label, key]) => (
            <tr key={key} className={key === "profit" ? c.totalRow : undefined}>
              <th scope="row">{label}</th>
              {PNL.map((m) => (
                <td key={m.month}>{inr(m[key])}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}

export function Coverage() {
  const max = 15;
  const H = 120;
  const top = 12;
  const x0 = 28;
  const slot = (340 - x0) / COVERAGE.length;
  const bw = 30;
  const target = 5;
  const ty = top + H - (target / max) * H;
  return (
    <figure className={c.fig}>
      <figcaption className={c.cap}>
        <span className={c.capTitle}>Check-in coverage</span>
        <span className={c.capMeta}>Valid open enquiries per weekend · target 5 · as of Nov 15</span>
      </figcaption>
      <svg
        viewBox="0 0 340 176"
        className={c.svg}
        role="img"
        aria-label={`Valid open enquiries per check-in weekend against a target of 5: ${COVERAGE.map((w) => `weekend of ${w.label} ${w.n}, ${w.booked} of 4 units booked`).join("; ")}.`}
      >
        {[0, 5, 10, 15].map((v) => {
          const y = top + H - (v / max) * H;
          return (
            <g key={v}>
              <line x1={x0} x2={336} y1={y} y2={y} className={v === 0 ? c.axis : c.grid} />
              <text x={x0 - 8} y={y + 3.5} textAnchor="end" className={c.tick}>
                {v}
              </text>
            </g>
          );
        })}
        {COVERAGE.map((w, i) => {
          const h = (w.n / max) * H;
          const x = x0 + i * slot + (slot - bw) / 2;
          return (
            <g key={w.label}>
              <rect x={x} y={top + H - h} width={bw} height={h} rx={2} className={w.n < target ? c.c3 : c.c1} />
              <text x={x + bw / 2} y={top + H - h - 5} textAnchor="middle" className={c.val}>
                {w.n}
              </text>
              <text x={x + bw / 2} y={top + H + 15} textAnchor="middle" className={c.tick}>
                {w.label}
              </text>
              <text x={x + bw / 2} y={top + H + 30} textAnchor="middle" className={c.tickSmall}>
                {w.booked}/4 booked
              </text>
            </g>
          );
        })}
        <line x1={x0} x2={336} y1={ty} y2={ty} className={c.target} />
        <text x={336} y={ty - 5} textAnchor="end" className={c.targetLabel}>
          target 5
        </text>
      </svg>
      <p className={c.foot}>Amber: weekends under target. Dec 4 and Dec 11 need more enquiries.</p>
    </figure>
  );
}
