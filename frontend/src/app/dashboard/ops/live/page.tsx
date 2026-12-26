"use client";
// Live requests (drawing OpsBoard): what guests asked, by stage, with the time left; who is on duty; the rest of today.
import { useState } from "react";
import Link from "next/link";
import { BellRing } from "lucide-react";
import { useCan } from "@/lib/access";
import { ampm, askTitle, column, countdown, first, longDate, lower, mmss, names, timeOf, type Board, type ExtraRow, type OpsRequest } from "@/lib/opsPortal";
import type { Stage } from "@/lib/guestApp";
import { useBoard } from "@/components/ops/portal/OpsRail";
import { dutyWords, GiveDrawer, memberState } from "@/components/ops/portal/GiveDrawer";
import { useAct } from "@/components/ops/portal/useAct";
import { c, Empty, Face, Head, Loaded, Pill, Tile, useNow } from "@/components/ops/portal/kit";

const COLUMNS: [Stage, string][] = [["received", "New"], ["accepted", "Accepted"], ["on_way", "On the way"], ["check", "Is it fixed?"]];
const HOUR = 3_600_000;

function Banner({ r, now, team }: { r: OpsRequest; now: number; team: Board["team"] }) {
  const act = useAct();
  const write = useCan()("ops.write");
  const [giving, setGiving] = useState(false);
  const left = r.accept_by && now ? (new Date(r.accept_by).getTime() - now) / 60_000 : null;
  const best = team.find(m => m.can_alert && m.duties.includes(r.duty)) ?? team.find(m => m.can_alert);
  const rings = r.ringing.length ? `${names(r.ringing)}: ${r.ringing.length === 1 ? "phone is" : "phones are"} ringing now.` : "Nobody could be alerted. Please take it.";
  return (
    <div className={c.banner} role="alert">
      <span className={c.bannerIcon}><BellRing size={24} aria-hidden /></span>
      <div className={c.bannerText}><b>{r.unit}: {lower(askTitle(r))}</b><span>{r.guest_name ?? "Guest"}. {rings}</span></div>
      {left !== null && <div className={c.clock}><b>{left > 0 ? mmss(left) : "Late"}</b><span>{r.next.length ? `then ${names(r.next)}` : "nobody left to ask"}</span></div>}
      {write && <>
        <button type="button" className={c.btn} data-main disabled={act.isPending} onClick={() => act.mutate({ path: `/ops/requests/${r.id}/accept`, done: "It is yours now" })}>I&apos;ll take it</button>
        <button type="button" className={c.btn} disabled={act.isPending} onClick={() => (best ? act.mutate({ path: `/ops/requests/${r.id}/give`, body: { staff_id: best.id }, done: `Given to ${best.name}` }) : setGiving(true))}>{best ? `Send ${first(best.name)}` : "Send someone"}</button>
      </>}
      <GiveDrawer open={giving} onClose={() => setGiving(false)} title={askTitle(r)} duty={r.duty} busy={act.isPending}
        give={(staff_id, name) => act.mutate({ path: `/ops/requests/${r.id}/give`, body: { staff_id }, done: `Given to ${name}` }, { onSuccess: () => setGiving(false) })} />
    </div>
  );
}

function Who({ name }: { name?: string }) {
  return name ? <div className={c.who}><Face name={name} small />{first(name)}</div> : null;
}
function RequestCard({ r, now }: { r: OpsRequest; now: number }) {
  const t = countdown(r, now);
  const tone = t?.tone === "red" || r.reopened ? "red" : t?.tone;
  return (
    <Link href={`/dashboard/ops/live/${r.id}`} className={`${c.card} ${c.ticket}`} data-tone={tone}>
      <div className={c.top}><Tile name={r.icon} tone={tone} />{t && <Pill tone={t.tone} clock={t.clock}>{t.text}</Pill>}</div>
      <p className={c.title}>{askTitle(r)}</p>
      <p className={c.small}>{[r.guest_name, r.unit].filter(Boolean).join(", ")}</p>
      {r.reopened && r.stage !== "done" && <p className={c.tiny}>The guest said it is not fixed</p>}
      <Who name={r.helper?.name} />
    </Link>
  );
}
function ExtraCard({ x }: { x: ExtraRow }) {
  return (
    <Link href={`/dashboard/ops/extras?order=${x.id}`} className={`${c.card} ${c.ticket}`} data-tone={x.late ? "red" : undefined}>
      <div className={c.top}><Tile name="gift" tone={x.late ? "red" : "green"} /><Pill tone={x.late ? "red" : "green"}>{x.late ? "Not started" : "Paid"}</Pill></div>
      <p className={c.title}>{x.names}{x.ready_time ? ` at ${ampm(x.ready_time)}` : ""}</p>
      <p className={c.small}>{[x.guest, x.unit].filter(Boolean).join(", ")}</p>
      <Who name={x.helper?.name} />
    </Link>
  );
}

function Screen({ d, now }: { d: Board; now: number }) {
  const [unit, setUnit] = useState<string | null>(null);
  const units = [...new Set([...d.requests, ...d.extras].map(x => x.unit).filter((u): u is string => !!u))].sort();
  const show = <T extends { unit: string | null }>(rows: T[]) => rows.filter(x => !unit || x.unit === unit);
  const said = show(d.done).filter(r => now && r.fixed_at && now - new Date(r.fixed_at).getTime() < HOUR).slice(0, 3);
  const ring = d.requests.find(r => r.stage === "received" && !r.held_until && (r.emergency || r.severity === "critical"));
  return (
    <>
      {ring && <Banner key={ring.id} r={ring} now={now} team={d.team} />}
      <div className={c.page}>
        <div className={c.live}>
          <div className={c.main}>
            <Head title="Live requests" sub={now ? `${longDate(now)}, ${timeOf(new Date(now).toISOString())}` : " "}>
              {units.length > 1 && <div className={c.chips} role="group" aria-label="Show">
                {[null, ...units].map(u => <button key={u ?? "all"} type="button" className={c.chip} aria-pressed={unit === u} onClick={() => setUnit(u)}>{u ?? "Everything"}</button>)}
              </div>}
            </Head>
            {!d.guest_app && <div className={`${c.card} ${c.pad}`}><p className={c.title}>The guest app is off</p><p className={c.small}>Requests from WhatsApp still show here. <Link href="/dashboard/ops/guest-app" className="font-semibold text-primary">Set up the guest app</Link></p></div>}
            <div className={c.board}>
              {COLUMNS.map(([key, label]) => {
                const asks = show(d.requests).filter(r => r.stage === key), extras = show(d.extras).filter(x => column(x) === key), over = key === "check" ? said : [];
                const n = asks.length + extras.length + over.length;
                return (
                  <section key={key} className={c.col} aria-label={label}>
                    <div className={c.colHead}><h2 className={c.h2}>{label}</h2><span>{n}</span></div>
                    {[...asks, ...over].map(r => <RequestCard key={r.id} r={r} now={now} />)}
                    {extras.map(x => <ExtraCard key={x.id} x={x} />)}
                    {n === 0 && <p className={c.none}>{key === "received" ? "Nothing new" : "Nothing here"}</p>}
                  </section>
                );
              })}
            </div>
            <section className={`${c.card} ${c.pad}`} style={{ marginTop: "auto" }}>
              <h2 className={c.h2}>Coming up today</h2>
              {d.coming_up.length === 0 ? <p className={c.small} style={{ marginTop: 10 }}>No arrivals, returns or extras today.</p>
                : <div className={c.next}>{d.coming_up.slice(0, 8).map((x, i) => <div key={i}><p className={c.title}>{ampm(x.time) || "Any time"}</p><p className={c.small}>{x.text}</p></div>)}</div>}
            </section>
          </div>
          <aside className={c.side}>
            <section className={`${c.card} ${c.pad}`} style={{ paddingBottom: 5 }}>
              <h2 className={c.h2} style={{ marginBottom: 10 }}>On duty now</h2>
              {d.team.length === 0 && <Empty title="Nobody is on duty" hint="Add your team and their shifts, so alerts reach someone."><Link href="/dashboard/ops/staff" className={c.btn}>Open Team</Link></Empty>}
              {d.team.map(m => { const s = memberState(m); return (
                <div key={m.id} className={c.person}><Face name={m.name} /><div><p className={c.title} style={{ fontSize: 14 }}>{first(m.name)}</p><p className={c.tiny}>{dutyWords(m.duties)}</p></div><span className={c.state} data-tone={s.tone}>{s.text}</span></div>); })}
            </section>
            <section className={`${c.card} ${c.pad}`}>
              <h2 className={c.h2}>Today so far</h2>
              <div className={c.nums}>
                <div><b>{d.today.done}</b><span className={c.tiny}>fixed</span></div>
                <div><b>{d.today.accept_minutes === null ? "–" : `${Math.max(1, Math.round(d.today.accept_minutes))} min`}</b><span className={c.tiny}>to accept</span></div>
                <div><b style={d.today.late ? { color: "var(--haip-status-danger-fg)" } : undefined}>{d.today.late}</b><span className={c.tiny}>late</span></div>
              </div>
            </section>
          </aside>
        </div>
      </div>
    </>
  );
}

export default function LivePage() {
  const board = useBoard(), now = useNow();
  if (board.data === undefined) return <div className={c.page}><Loaded q={board} what="the live requests">{() => null}</Loaded></div>;
  return <Loaded q={board} what="the live requests">{d => <Screen d={d} now={now} />}</Loaded>;
}
