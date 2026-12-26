"use client";
// Jobs: what still needs a person on the left, what each person has on the right. Tickets, cleaning and checklists together.
import { useState } from "react";
import Link from "next/link";
import { Brush, ClipboardCheck, ConciergeBell, Plus, Wrench } from "lucide-react";
import { useCan } from "@/lib/access";
import { DUTY_LABELS } from "@/lib/ops";
import { askTitle, first, jobWhen, names, span, timeOf, type Board, type Job, type Ticket, type Work } from "@/lib/opsPortal";
import { Drawer } from "@/components/ui/kit";
import { ChecklistPanel } from "@/components/ops/portal/ChecklistPanel";
import { dutyWords, GiveDrawer, memberState } from "@/components/ops/portal/GiveDrawer";
import { NewTicket, PlanWork, useWork } from "@/components/ops/portal/NewWork";
import { useBoard } from "@/components/ops/portal/OpsRail";
import { useAct } from "@/components/ops/portal/useAct";
import { c, Empty, Face, Head, Loaded, Pill, useNow } from "@/components/ops/portal/kit";

type Row = { key: string; id: string; late: boolean; urgent: boolean; title: string; sub: string; who: { name: string; staff_id: string | null } | null; done: boolean; job?: Job; ticket?: Ticket; href?: string };
const rows = (w: Work, b: Board | undefined): Row[] => [
  // A guest's own request is worked on the Live screen; here it shows on the card of the person who has it.
  ...(b?.requests ?? []).filter(r => r.helper && (r.stage === "accepted" || r.stage === "on_way")).map(r => ({ key: `r${r.id}`, id: r.id, late: !!r.late, urgent: r.emergency, title: askTitle(r), sub: `${r.unit}, guest request`, who: r.helper, done: false, href: `/dashboard/ops/live/${r.id}` })),
  ...w.tickets.map(t => ({ key: `t${t.id}`, id: t.id, late: t.late, urgent: t.severity === "critical" || t.severity === "high", title: t.title, sub: [t.unit, "Issue"].filter(Boolean).join(", "), who: t.helper, done: t.stage === "done", ticket: t })),
  ...w.jobs.map(j => ({ key: `j${j.id}`, id: j.id, late: j.late, urgent: false, title: j.title || j.name, sub: [j.unit, jobWhen(j, w.today)].filter(Boolean).join(", "), who: j.helper, done: j.status === "done", job: j })),
];
const VIEWS: [string, string, (r: Row) => boolean][] = [["all", "Everything", () => true], ["issues", "Issues", r => !!r.ticket], ["clean", "Cleaning and rounds", r => !!r.job && r.job.kind !== "readiness"], ["ready", "Before arrival", r => r.job?.kind === "readiness"], ["calls", "Call list", r => r.job?.kind === "call"], ["found", "Found items", r => r.job?.kind === "found"], ["late", "Late", r => r.late]];

function Task({ r, open }: { r: Row; open: () => void }) {
  const I = r.href ? ConciergeBell : r.ticket ? Wrench : r.job?.kind === "cleaning" || r.job?.kind === "turnover" ? Brush : ClipboardCheck;
  const body = (
    <>
      <span className={`${c.icon} ${c.tone}`} data-tone={r.done ? "green" : r.late ? "red" : r.urgent ? "amber" : undefined}><I size={18} strokeWidth={1.8} aria-hidden /></span>
      <div><p className={c.title}>{r.title}</p><p className={c.tiny}>{r.sub}</p></div>
      {r.late && !r.done ? <Pill tone="red">Late</Pill> : r.job && r.job.total > 0 && !r.done ? <span className={c.tiny}>{r.job.done} of {r.job.total}</span> : null}
    </>
  );
  return r.href ? <Link href={r.href} className={c.task}>{body}</Link> : <button type="button" className={c.task} onClick={open}>{body}</button>;
}

function TicketDrawer({ t, onClose }: { t: Ticket; onClose: () => void }) {
  const act = useAct(), can = useCan(), now = useNow(30_000);
  const [giving, setGiving] = useState(false), [note, setNote] = useState("");
  const write = can("ops.write"), open = t.stage !== "done";
  return (
    <>
      <Drawer open={!giving} onOpenChange={o => !o && onClose()} title={t.title} description={[t.unit, now ? `reported ${span((now - new Date(t.created_at).getTime()) / 60_000)} ago` : null].filter(Boolean).join(", ")}
        footer={write && open ? <div className={`${c.row} ${c.wrap}`}>
          {can("ops.manage") && <button type="button" className={c.btn} data-danger disabled={act.isPending} onClick={() => act.mutate({ path: `/ops/items/${t.id}/cancel`, body: { note: note.trim() || null }, done: "Closed, not needed" }, { onSuccess: onClose })}>Not needed</button>}
          <button type="button" className={c.btn} onClick={() => setGiving(true)}>{t.helper ? "Change person" : "Give to someone"}</button>
          <button type="button" className={c.btn} data-main disabled={act.isPending} onClick={() => act.mutate({ path: `/ops/items/${t.id}/resolve`, body: { note: note.trim() || null }, done: "Marked as fixed" }, { onSuccess: onClose })}>Mark as fixed</button></div> : undefined}>
        <div className={c.form}>
          <div>
            {t.summary && <p style={{ fontSize: 15, lineHeight: 1.5, marginBottom: 12 }}>{t.summary}</p>}
            <div className={c.fact}><span>Who has it</span><span>{t.helper?.name ?? (t.ringing.length ? `${names(t.ringing)} ${t.ringing.length === 1 ? "is" : "are"} being alerted` : "Nobody yet")}</span></div>
            <div className={c.fact}><span>Alerts go to</span><span>{DUTY_LABELS[t.duty] ?? t.duty}</span></div>
            {t.step > 0 && t.stage === "new" && <div className={c.fact}><span>Passed on</span><span className={c.bad}>{t.step} {t.step === 1 ? "time" : "times"}, nobody took it</span></div>}
            {t.done_at && <div className={c.fact}><span>Fixed</span><span>{timeOf(t.done_at)}</span></div>}
          </div>
          {write && open && <label className={c.field}>What was done (you can skip this)<textarea className={c.input} rows={3} maxLength={500} value={note} onChange={e => setNote(e.target.value)} /></label>}
        </div>
      </Drawer>
      <GiveDrawer open={giving} onClose={() => setGiving(false)} title={t.title} duty={t.duty} busy={act.isPending} give={(staff_id, name) => act.mutate({ path: `/ops/items/${t.id}/give`, body: { staff_id }, done: `Given to ${name}` }, { onSuccess: () => { setGiving(false); onClose(); } })} />
    </>
  );
}

function FoundDrawer({ open, onClose, w }: { open: boolean; onClose: () => void; w: Work }) {
  const [f, setF] = useState({ property_id: "", title: "", note: "" });
  const act = useAct(onClose);
  return (
    <Drawer open={open} onOpenChange={o => !o && onClose()} title="Log a found item" description="Something a guest left behind. It stays on the list until it is given back."
      footer={<button type="submit" form="found-item" className={c.btn} data-main disabled={act.isPending}>Save</button>}>
      <form id="found-item" className={c.form} onSubmit={e => { e.preventDefault(); act.mutate({ path: "/ops/found", body: { property_id: f.property_id, title: f.title.trim(), note: f.note.trim() || undefined }, done: "Logged" }); }}>
        <label className={c.field}>What<input className={c.input} required maxLength={160} value={f.title} onChange={e => setF({ ...f, title: e.target.value })} placeholder="Blue scarf" /></label>
        <label className={c.field}>Where<select className={c.input} required value={f.property_id} onChange={e => setF({ ...f, property_id: e.target.value })}><option value="" disabled>Choose a place</option>{w.units.map(u => <option key={u.id} value={u.id}>{u.name}</option>)}</select></label>
        <label className={c.field}>Note (you can skip this)<textarea className={c.input} rows={3} maxLength={500} value={f.note} onChange={e => setF({ ...f, note: e.target.value })} /></label>
      </form>
    </Drawer>
  );
}

function Screen({ w }: { w: Work }) {
  const write = useCan()("ops.write"), board = useBoard().data, team = board?.team ?? [];
  const [view, setView] = useState("all"), [form, setForm] = useState<"ticket" | "plan" | "found" | null>(null), [at, setAt] = useState<string | null>(null);
  const all = rows(w, board), shown = all.filter(VIEWS.find(v => v[0] === view)![2]);
  const live = shown.filter(r => !r.done).sort((a, b) => Number(b.late) - Number(a.late) || Number(b.urgent) - Number(a.urgent));
  const free = live.filter(r => !r.who), done = shown.filter(r => r.done), cur = all.find(r => r.key === at);
  const others = [...new Map(live.filter(r => r.who && !team.some(m => m.id === r.who!.staff_id)).map(r => [r.who!.staff_id ?? r.who!.name, r.who!.name]))];
  const people = [...team.map(m => ({ id: m.id, name: m.name, sub: dutyWords(m.duties), state: memberState(m) as { text: string; tone?: "red" | "amber" } | null })), ...others.map(([id, name]) => ({ id, name, sub: "Not on duty now", state: null }))];
  const n = all.filter(r => !r.done), late = n.filter(r => r.late).length;
  return (
    <div className={c.page}>
      <Head title="Jobs" sub={`${n.length} to do${late ? `, ${late} late` : ""}, ${n.filter(r => !r.who).length} without a person`}>
        {write && <><button type="button" className={c.btn} onClick={() => setForm("plan")}><Brush size={18} aria-hidden />Plan cleaning</button>
          <button type="button" className={c.btn} onClick={() => setForm("found")}>Log found item</button>
          <button type="button" className={c.btn} data-main onClick={() => setForm("ticket")}><Plus size={18} aria-hidden />Report an issue</button></>}
      </Head>
      <div className={c.chips} role="group" aria-label="Show">{VIEWS.map(([k, l, f]) => <button key={k} type="button" className={c.chip} aria-pressed={view === k} onClick={() => setView(k)}>{l} {n.filter(f).length}</button>)}</div>
      <div className={c.jobs}>
        <section className={c.need} aria-label="Needs a person">
          <h2 className={c.h2}>Needs a person <span className={c.small}>{free.length}</span></h2>
          {free.length === 0 && <p className={c.small}>Everything has someone.</p>}
          {free.map(r => <div key={r.key} className={c.card} style={{ padding: "0 14px" }}><Task r={r} open={() => setAt(r.key)} /></div>)}
        </section>
        <div className={c.people}>
          {people.length === 0 && <Empty title="Nobody is on duty" hint="Add your team and their shifts under Team." />}
          {people.map(p => { const mine = live.filter(r => (r.who?.staff_id ?? r.who?.name) === p.id); return (
            <section key={p.id} className={`${c.card} ${c.pad}`} style={{ paddingBottom: 6 }} aria-label={p.name}>
              <div className={c.personHead}><Face name={p.name} /><div><p className={c.title}>{p.name}</p><p className={c.tiny}>{p.sub}</p></div>{p.state && <span className={c.state} data-tone={p.state.tone}>{p.state.text}</span>}</div>
              {mine.length === 0 && <p className={c.small} style={{ padding: "11px 0", borderTop: "1px solid var(--haip-border)" }}>Free</p>}
              {mine.map(r => <Task key={r.key} r={r} open={() => setAt(r.key)} />)}
            </section>); })}
          {done.length > 0 && <section className={`${c.card} ${c.pad}`} style={{ paddingBottom: 6 }}><h2 className={c.h2} style={{ paddingBottom: 12 }}>Finished today <span className={c.small}>{done.length}</span></h2>{done.map(r => <Task key={r.key} r={{ ...r, sub: [r.sub, first(r.who?.name)].filter(Boolean).join(", ") }} open={() => setAt(r.key)} />)}</section>}
        </div>
      </div>
      {form === "ticket" && <NewTicket open onClose={() => setForm(null)} units={w.units} />}
      {form === "plan" && <PlanWork open onClose={() => setForm(null)} w={w} />}
      {form === "found" && <FoundDrawer open onClose={() => setForm(null)} w={w} />}
      {cur?.ticket && <TicketDrawer t={cur.ticket} onClose={() => setAt(null)} />}
      <Drawer open={!!cur?.job} onOpenChange={o => !o && setAt(null)} title={cur?.job?.name ?? ""} wide>{cur?.job && <ChecklistPanel job={cur.job} today={w.today} plain />}</Drawer>
    </div>
  );
}
export default function JobsPage() {
  const q = useWork();
  return q.data ? <Loaded q={q} what="the jobs">{w => <Screen w={w} />}</Loaded> : <div className={c.page}><Loaded q={q} what="the jobs">{() => null}</Loaded></div>;
}
