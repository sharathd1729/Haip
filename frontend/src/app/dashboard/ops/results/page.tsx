"use client";
// How we did (drawing OpsResults): requests, times against the promise, what keeps coming back, each person.
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import api from "@/lib/api";
import { useCan } from "@/lib/access";
import { dates, first, lower, span } from "@/lib/opsPortal";
import { useAct } from "@/components/ops/portal/useAct";
import { c, Empty, Face, Head, Loaded, Tile } from "@/components/ops/portal/kit";

interface Results {
  from: string; to: string; asked: number; asked_before: number; accept_minutes: number | null; fix_minutes: number | null; late: number; rating: number | null; rated: number; ended: number;
  days: { date: string; on_time: number; late: number }[]; people: { name: string; requests: number; accept_minutes: number | null; late: number }[]; again: { label: string; icon: string; unit: string | null; property_id: string | null; count: number; repair: boolean }[];
}
const wd = (d: string, o: Intl.DateTimeFormatOptions) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { timeZone: "UTC", ...o });
const mins = (m: number | null) => (m === null ? "–" : span(m));

function Chart({ d }: { d: Results }) {
  const top = Math.max(4, ...d.days.map(x => x.on_time + x.late)), many = d.days.length > 10;
  return (
    <section className={`${c.card} ${c.pad}`} style={{ padding: 20 }}>
      <div className={c.top}><h2 className={c.h2} style={{ fontSize: 18 }}>Requests each day</h2><span className={`${c.row} ${c.small}`} style={{ gap: 16 }}><span className={c.key} data-k="on">On time</span><span className={c.key} data-k="late">Late</span></span></div>
      <div className={c.chart} data-many={many || undefined}>
        {d.days.map((x, n) => { const all = x.on_time + x.late, day = x.date === d.to ? "Today" : wd(x.date, { weekday: "short" }); return (
          <div key={x.date} tabIndex={0} aria-label={`${wd(x.date, { weekday: "long", day: "numeric", month: "long" })}: ${all} requests, ${x.late} late`} title={`${wd(x.date, { day: "numeric", month: "short" })}: ${all} requests, ${x.late} late`}>
            {!many && <b>{all || ""}</b>}
            {x.late > 0 && <i data-k="late" style={{ height: `${(x.late / top) * 190}px` }} />}{x.on_time > 0 && <i data-k="on" style={{ height: `${(x.on_time / top) * 190}px` }} />}
            <span>{many ? (n % 5 === 4 || x.date === d.to ? wd(x.date, { day: "numeric", month: "short" }) : "") : day}</span>
          </div>); })}
      </div>
    </section>
  );
}
function Again({ d }: { d: Results }) {
  const act = useAct(), write = useCan()("ops.write");
  return (
    <section className={`${c.card} ${c.pad}`} style={{ padding: 20 }}><h2 className={c.h2} style={{ fontSize: 18, marginBottom: 12 }}>Keeps coming back</h2>
      {d.again.length === 0 && <p className={c.small}>Nothing came back three times this month.</p>}
      {d.again.map(a => (
        <div key={`${a.label}${a.property_id}`} className={c.person}><Tile name={a.icon} tone="amber" /><div><p className={c.title}>{a.label}</p><p className={c.tiny}>{[a.unit, `${a.count} times in 30 days`].filter(Boolean).join(", ")}</p></div>
          {write && a.repair && <button type="button" className={c.btn} disabled={act.isPending} onClick={() => act.mutate({ path: "/ops/items", body: { title: `Service: ${lower(a.label)}`, summary: `Came back ${a.count} times in 30 days. Repair it properly before the next guest.`, kind: "manual", severity: "normal", duty: "maintenance", property_id: a.property_id }, done: "Added to Jobs, the team is alerted" })}>Book service</button>}</div>))}
    </section>
  );
}
export default function ResultsPage() {
  const [days, setDays] = useState(7);
  const q = useQuery<Results>({ queryKey: ["ops-results", days], queryFn: () => api.get("/ops/results", { params: { days } }).then(r => r.data), staleTime: 60_000 });
  return (
    <div className={c.page}>
      <Head title="How we did" sub={q.data ? dates(q.data.from, q.data.to) : " "}>{[7, 30].map(n => <button key={n} type="button" className={c.chip} aria-pressed={days === n} onClick={() => setDays(n)}>{n} days</button>)}</Head>
      <Loaded q={q} what="the results">{d => <>
        <section className={`${c.card} ${c.kpis}`} aria-label="Numbers">
          <div><b>{d.asked}</b><strong>requests</strong><span className={c.tiny}>{d.asked_before} in the {d.days.length} days before</span></div>
          <div><b>{mins(d.accept_minutes)}</b><strong>to accept</strong><span className={c.tiny}>The usual wait</span></div>
          <div><b>{mins(d.fix_minutes)}</b><strong>to fix</strong><span className={c.tiny}>From asking to fixed</span></div>
          <div><b className={d.late ? c.bad : undefined}>{d.late}</b><strong>late</strong><span className={c.tiny}>After the promised time</span></div>
          <div><b>{d.rating ?? "–"}</b><strong>guest rating</strong><span className={c.tiny}>{d.rated} of {d.ended} guests rated</span></div>
        </section>
        <div className={c.two}><Chart d={d} /><Again d={d} /></div>
        {d.people.length === 0 ? <Empty title="Nobody has taken a request yet" hint="Each person's numbers show here once they do." /> : <div className={`${c.card} ${c.tableWrap}`}><table className={c.table}>
          <thead><tr><th>Person</th><th>Requests</th><th>Time to accept</th><th style={{ textAlign: "right" }}>Late</th></tr></thead>
          <tbody>{d.people.map(p => <tr key={p.name}><td><span className={c.row}><Face name={p.name} small />{first(p.name)}</span></td><td>{p.requests}</td><td>{mins(p.accept_minutes)}</td><td className={p.late ? c.bad : undefined}>{p.late || "None"}</td></tr>)}</tbody>
        </table></div>}
      </>}</Loaded>
    </div>
  );
}
