import d from "./dash.module.css";
import { KPIS, PERIOD, PREV, SOURCES, WAITING, WEEKS } from "./data";

const RAIL = ["Home", "My day", "Inbox", "Leads", "Bookings", "Ops", "Accounts", "Reports"];
const SCOPE = ["All properties", "Casa Kokum", "Tamarind Cove", "Neelgiri Farmhouse", "The Banyan Rooms"];

function WeeksChart() {
  const top = 16;
  const h = 132;
  const max = 12;
  const left = 30;
  const slot = (352 - left) / WEEKS.length;
  const bw = 22;
  const total = WEEKS.filter((w) => w.now).reduce((a, w) => a + w.n, 0);
  return (
    <svg
      viewBox="0 0 360 178"
      className={d.chart}
      role="img"
      aria-label={`Bookings made per week, weeks ending Sunday, Sep 27 to Nov 15: ${WEEKS.map((w) => `${w.label} ${w.n}`).join(", ")}. Nov 2-15: ${total}.`}
    >
      {[0, 4, 8, 12].map((v) => {
        const y = top + h - (v / max) * h;
        return (
          <g key={v}>
            <line x1={left} x2={352} y1={y} y2={y} className={v === 0 ? d.axisLine : d.grid} />
            <text x={left - 8} y={y + 3.5} className={d.tick} textAnchor="end">
              {v}
            </text>
          </g>
        );
      })}
      {WEEKS.map((w, i) => {
        const bh = (w.n / max) * h;
        const x = left + i * slot + (slot - bw) / 2;
        const y = top + h - bh;
        return (
          <g key={w.label}>
            <rect x={x} y={y} width={bw} height={bh} rx={3} className={`${d.bar} ${w.now ? d.barNow : ""}`} />
            <text x={x + bw / 2} y={y - 5} className={d.barVal} textAnchor="middle">
              {w.n}
            </text>
            <text x={x + bw / 2} y={168} className={d.tick} textAnchor="middle">
              {w.label}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

function SourcesChart() {
  const x0 = 132;
  const wMax = 168;
  const max = Math.max(...SOURCES.map((r) => r.total));
  return (
    <svg
      viewBox="0 0 360 180"
      className={d.chart}
      role="img"
      aria-label={`Enquiries by first source, ${PERIOD}, valid of total: ${SOURCES.map((r) => `${r.label} ${r.valid} of ${r.total}`).join(", ")}.`}
    >
      {SOURCES.map((r, i) => {
        const y = 8 + i * 28;
        return (
          <g key={r.label}>
            <text x={0} y={y + 12} className={d.rowLabel}>
              {r.label}
            </text>
            <rect x={x0} y={y + 2} width={(r.total / max) * wMax} height={14} rx={2} className={d.barGhost} />
            <rect x={x0} y={y + 2} width={(r.valid / max) * wMax} height={14} rx={2} className={d.barNow} />
            <text x={x0 + (r.total / max) * wMax + 6} y={y + 13} className={d.barVal}>
              {r.valid}/{r.total}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

// Hero: the owner dashboard of a made-up four-property workspace. Static HTML + SVG; the bars grow once on load.
export default function Dashboard() {
  return (
    <div className={d.frame}>
      <div className={d.top}>
        <span className={d.title}>Owner dashboard</span>
        <span className={d.scope}>
          <span className={d.scopeLabel}>Scope</span> All properties (4)
        </span>
        <span className={d.period}>{PERIOD}, 2026</span>
        <span className={d.sample}>Sample data</span>
      </div>
      <div className={d.body}>
        <div className={d.rail} aria-hidden>
          {RAIL.map((r, i) => (
            <span key={r} className={i === 0 ? d.railOn : d.railItem}>
              {r}
            </span>
          ))}
        </div>
        <div className={d.main}>
          <div className={d.chips} aria-hidden>
            {SCOPE.map((c, i) => (
              <span key={c} className={i === 0 ? d.chipOn : d.chip}>
                {c}
              </span>
            ))}
          </div>
          <ul className={d.kpis} aria-label={`Key numbers, ${PERIOD}`}>
            {KPIS.map((k) => (
              <li key={k.key} className={`${d.kpi} ${k.phone ? "" : d.notPhone} ${k.key === "due" ? d.kpiDue : ""}`}>
                <span className={d.kpiLabel}>{k.label}</span>
                <span className={d.kpiValue}>{k.value}</span>
                <span className={d.kpiMeta}>
                  {PERIOD}
                  {k.prev ? (
                    <>
                      {" · "}
                      {PREV}: {k.prev}
                    </>
                  ) : (
                    <> · {k.note}</>
                  )}
                </span>
              </li>
            ))}
          </ul>
          <div className={d.row}>
            <figure className={d.panel}>
              <figcaption className={d.panelHead}>
                <span className={d.panelTitle}>Bookings made, by week</span>
                <span className={d.panelMeta}>Weeks ending Sunday · teal = Nov 2-15</span>
              </figcaption>
              <WeeksChart />
            </figure>
            <figure className={`${d.panel} ${d.notPhone}`}>
              <figcaption className={d.panelHead}>
                <span className={d.panelTitle}>Lead source</span>
                <span className={d.panelMeta}>{PERIOD} · valid / all enquiries</span>
              </figcaption>
              <SourcesChart />
            </figure>
            <div className={`${d.panel} ${d.waitPanel}`}>
              <div className={d.panelHead}>
                <span className={d.panelTitle}>Waiting on the team</span>
                <span className={d.panelMeta}>Now · 5 people</span>
              </div>
              <ul className={d.waitList}>
                {WAITING.map((w) => (
                  <li key={w.who} className={d.wait}>
                    <span className={`${d.waitDot} ${d[w.tone]}`} aria-hidden />
                    <span className={d.waitText}>
                      <span className={d.waitWho}>{w.who}</span>
                      <span className={d.waitKind}>
                        {w.kind} · {w.where}
                      </span>
                    </span>
                    <span className={d.waitTime}>{w.wait}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
