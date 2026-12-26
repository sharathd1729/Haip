"use client";
// Extras to deliver (drawing OpsExtras): what guests paid for, when it must be ready, who does it, what to pack.
import { Suspense, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { CalendarDays, Gift } from "lucide-react";
import api from "@/lib/api";
import { useCan } from "@/lib/access";
import { rupees } from "@/lib/guestApp";
import { WORKSPACE_TZ } from "@/lib/opsRoster";
import { ampm, first, shortDate, type ExtraRow } from "@/lib/opsPortal";
import { Drawer } from "@/components/ui/kit";
import { GiveDrawer } from "@/components/ops/portal/GiveDrawer";
import { useAct } from "@/components/ops/portal/useAct";
import { c, Empty, Face, Head, Loaded, Pill, useNow } from "@/components/ops/portal/kit";

interface Ask { id: string; guest: string | null; unit: string | null; names: string; new_time: string | null; time_now: string | null; amount: number | null }
interface Extras { rows: ExtraRow[]; asks: Ask[]; sold_week: number | null }
const VIEWS: [string, string, number, number][] = [["today", "Today", 0, 0], ["tomorrow", "Tomorrow", 1, 1], ["week", "This week", 0, 6]];
const iso = (ms: number) => new Date(ms).toLocaleDateString("en-CA", { timeZone: WORKSPACE_TZ });
const state = (x: ExtraRow): { text: string; tone: "red" | "green" | "amber" | "sand" } =>
  x.refund_status === "due" ? { text: "Give the money back", tone: "red" } : x.refund_status ? { text: "Money given back", tone: "sand" } : x.progress === "delivered" ? { text: "Delivered", tone: "green" }
    : x.progress === "on_way" ? { text: "On the way", tone: "green" } : x.progress === "preparing" ? { text: "Preparing", tone: "green" } : x.accepted ? { text: "Accepted", tone: "amber" } : { text: "Not started", tone: x.late ? "red" : "sand" };
const NEXT: Record<string, [string, string]> = { "": ["preparing", "Start preparing"], preparing: ["on_way", "On the way"], on_way: ["delivered", "Delivered"] };

function More({ x, onClose, give }: { x: ExtraRow; onClose: () => void; give: () => void }) {
  const act = useAct(), can = useCan();
  const [day, setDay] = useState(""), write = can("ops.write"), live = !x.refund_status && x.progress !== "delivered", next = NEXT[x.progress ?? ""];
  const move = (body: object, done: string) => act.mutate({ path: `/ops/extras/${x.id}/move`, body, done }, { onSuccess: onClose });
  return (
    <Drawer open onOpenChange={o => !o && onClose()} title={x.names} description={[x.guest, x.unit].filter(Boolean).join(", ")}
      footer={write && live && next ? <div className={`${c.row} ${c.wrap}`}><button type="button" className={c.btn} onClick={give}>{x.helper ? "Change person" : "Give to someone"}</button>
        <button type="button" className={c.btn} data-main disabled={act.isPending} onClick={() => act.mutate({ path: `/ops/extras/${x.id}/progress`, body: { progress: next[0] }, done: "Saved. The guest can see it." }, { onSuccess: onClose })}>{next[1]}</button></div> : undefined}>
      <div className={c.form}>
        <div>
          <div className={c.fact}><span>Ready by</span><span>{shortDate(x.day)}{x.ready_time ? `, ${ampm(x.ready_time)}` : ""}</span></div>
          <div className={c.fact}><span>Who does it</span><span>{x.helper?.name ?? "Nobody yet"}</span></div>
          {x.items.map(i => <div key={i.name} className={c.fact}><span>{i.name}</span><span>{i.quantity} times</span></div>)}
        </div>
        {!!x.ticks?.length && <div><h3 className={c.h2} style={{ marginBottom: 8 }}>What to pack</h3>{x.ticks.map(t => <div key={t.id} className={c.fact}><span>{t.label}</span><span>{t.done ? "Packed" : "Not yet"}</span></div>)}<p className={c.tiny}>The person who has it ticks these on their phone.</p></div>}
        {write && live && x.days.length > 1 && <label className={c.field}>Move it to another day<span className={c.row}><select className={c.input} value={day} onChange={e => setDay(e.target.value)}><option value="">Choose a day</option>{x.days.filter(d => d !== x.day).map(d => <option key={d} value={d}>{shortDate(d)}</option>)}</select>
          <button type="button" className={c.btn} disabled={!day || act.isPending} onClick={() => move({ action: "another_day", wanted_on: day }, "Moved. The guest is told.")}>Move</button></span></label>}
        {can("ops.manage") && live && <button type="button" className={c.btn} data-danger disabled={act.isPending} onClick={() => move({ action: "refund" }, "Marked. Give the money back in Razorpay.")}>We cannot do it, give the money back</button>}
        {can("ops.manage") && x.refund_status === "due" && <button type="button" className={c.btn} data-main disabled={act.isPending} onClick={() => move({ action: "refund_done" }, "Saved")}>The money is given back</button>}
      </div>
    </Drawer>
  );
}
function Screen() {
  const now = useNow(60_000), act = useAct(), write = useCan()("ops.write"), wanted = useSearchParams().get("order");
  const [view, setView] = useState("today"), [open, setOpen] = useState<string | null>(wanted), [giving, setGiving] = useState<ExtraRow | null>(null);
  const [, , a, b] = VIEWS.find(v => v[0] === view)!, start = now ? iso(now + a * 86_400_000) : "", end = now ? iso(now + b * 86_400_000) : "";
  const q = useQuery<Extras>({ queryKey: ["ops-extras", start, end], queryFn: () => api.get("/ops/extras", { params: { start, end } }).then(r => r.data), enabled: !!now, staleTime: 10_000, refetchInterval: 30_000 });
  const cur = q.data?.rows.find(x => x.id === open);
  return (
    <div className={c.page}>
      <Head title="Extras to deliver" sub={`Paid by guests in the app.${q.data?.sold_week ? ` ${rupees(q.data.sold_week)} sold this week.` : ""}`}><div className={c.chips} role="group" aria-label="Which days">{VIEWS.map(([k, l]) => <button key={k} type="button" className={c.chip} aria-pressed={view === k} onClick={() => setView(k)}>{l}</button>)}</div></Head>
      <Loaded q={q} what="the extras">{d => (
        <div className={c.col} style={{ gap: 14 }}>
          {d.rows.length === 0 && d.asks.length === 0 && <Empty title={view === "today" ? "No extras today" : "No extras in these days"} hint="What a guest buys in the app shows here at once." />}
          {d.rows.map(x => { const s = state(x); return (
            <article key={x.id} className={`${c.card} ${c.extra}`}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {x.photo ? <img src={x.photo} alt="" /> : <span className={c.noPhoto} aria-hidden><Gift size={26} strokeWidth={1.6} /></span>}
              <div className={c.extraName}><p className={c.title} style={{ fontSize: 17 }}>{x.names}</p><p className={c.small}>{[x.guest, x.unit].filter(Boolean).join(", ")}</p>
                {!!x.ticks?.length && <div className={`${c.row} ${c.wrap}`} style={{ gap: 7, marginTop: 11 }}>{x.ticks.slice(0, 4).map(t => <Pill key={t.id} tone={t.done ? "green" : undefined}>{t.label}</Pill>)}</div>}</div>
              <div><p className={c.title} style={{ fontSize: 17 }}>{view === "today" && x.day === start ? "" : `${shortDate(x.day).split(",")[0]} `}{ampm(x.ready_time) || "Any time"}</p><p className={c.tiny}>ready by</p></div>
              <div className={c.row} style={{ fontSize: 14, fontWeight: 600 }}>{x.helper ? <><Face name={x.helper.name} small />{first(x.helper.name)}</> : <span className={c.bad}>Nobody yet</span>}</div>
              <div><Pill tone={s.tone}>{s.text}</Pill></div>
              <div style={{ textAlign: "right" }}>{x.helper || !write ? <button type="button" className={c.btn} onClick={() => setOpen(x.id)}>Open</button> : <button type="button" className={c.btn} data-main onClick={() => setGiving(x)}>Give to someone</button>}</div>
            </article>); })}
          {d.asks.map(k => (
            <article key={k.id} className={`${c.card} ${c.pad} ${c.row} ${c.wrap}`} style={{ gap: 16 }}><CalendarDays size={20} strokeWidth={1.7} className="text-primary" aria-hidden />
              <div style={{ flex: 1, minWidth: 220 }}><p className={c.title}>{k.guest ?? "A guest"} asked for: {k.names}</p><p className={c.small}>{[k.unit, k.new_time ? `${ampm(k.new_time)}${k.time_now ? ` instead of ${ampm(k.time_now)}` : ""}` : null, k.amount !== null ? `${rupees(k.amount)} if you say yes` : null].filter(Boolean).join(", ")}</p></div>
              {write && <><button type="button" className={c.btn} disabled={act.isPending} onClick={() => act.mutate({ path: `/ops/addon-orders/${k.id}/decline`, body: {}, done: "Said no. The guest is told." })}>Say no</button>
                <button type="button" className={c.btn} data-main disabled={act.isPending} onClick={() => act.mutate({ path: `/ops/addon-orders/${k.id}/approve`, done: "Approved. The payment link is sent." })}>Approve, send payment link</button></>}
            </article>))}
        </div>)}
      </Loaded>
      {cur && !giving && <More key={cur.id} x={cur} onClose={() => setOpen(null)} give={() => setGiving(cur)} />}
      <GiveDrawer open={!!giving} onClose={() => setGiving(null)} title={giving?.names ?? ""} busy={act.isPending} give={(staff_id, name) => act.mutate({ path: `/ops/extras/${giving!.id}/give`, body: { staff_id }, done: `Given to ${name}` }, { onSuccess: () => setGiving(null) })} />
    </div>
  );
}
export default function ExtrasPage() { return <Suspense><Screen /></Suspense>; }
