"use client";
// Two small forms: report an issue (a ticket) and plan a round or a cleaning. Both can go straight to one person.
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import api from "@/lib/api";
import { DUTY_LABELS } from "@/lib/ops";
import { DUTY_ORDER } from "@/lib/opsRoster";
import { givenText, type Job, type Ticket, type Work } from "@/lib/opsPortal";
import { Drawer } from "@/components/ui/kit";
import { useAct } from "./useAct";
import { c } from "./kit";

export const useWork = () => useQuery<Work>({ queryKey: ["ops-work"], queryFn: () => api.get("/ops/work").then(r => r.data), staleTime: 5_000, refetchInterval: 20_000, refetchOnWindowFocus: true });
const usePeople = (on: boolean) => useQuery<{ id: string; name: string; active: boolean }[]>({ queryKey: ["ops-staff"], queryFn: () => api.get("/ops/staff").then(r => r.data), enabled: on }).data?.filter(s => s.active) ?? [];
const KINDS: [string, string, string][] = [["other", "Something else", "maintenance"], ["ac", "AC", "maintenance"], ["plumbing", "Water or plumbing", "maintenance"], ["power", "Power", "maintenance"], ["wifi", "Wi-Fi", "maintenance"],
  ["housekeeping", "Cleaning or linen", "housekeeping"], ["amenity_missing", "Something is missing", "housekeeping"], ["food", "Food", "fnb"], ["safety", "Safety", "ops_manager"]];
const URGENT: [string, string][] = [["low", "This week"], ["normal", "Today"], ["high", "Within the hour"], ["critical", "Emergency"]];

export function Person({ value, set, on }: { value: string; set: (v: string) => void; on: boolean }) {
  return <label className={c.field}>Who does it<select className={c.input} value={value} onChange={e => set(e.target.value)}><option value="">Choose later</option>{usePeople(on).map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>;
}
export function NewTicket({ open, onClose, units }: { open: boolean; onClose: () => void; units: Work["units"] }) {
  const [f, setF] = useState({ title: "", summary: "", category: "other", severity: "normal", duty: "maintenance", property_id: "" }), [who, setWho] = useState("");
  const give = useAct(), act = useAct<Ticket>(t => { if (who) give.mutate({ path: `/ops/items/${t.id}/give`, body: { staff_id: who } }); onClose(); });
  const put = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  return (
    <Drawer open={open} onOpenChange={o => !o && onClose()} title="Report an issue" description="The right person is alerted at once. If they do not answer, the next one is."
      footer={<button type="submit" form="new-ticket" className={c.btn} data-main disabled={act.isPending}>Send to the team</button>}>
      <form id="new-ticket" className={c.form} onSubmit={e => { e.preventDefault(); act.mutate({ path: "/ops/items", body: { ...f, title: f.title.trim(), summary: f.summary.trim() || null, property_id: f.property_id || null }, done: "The team is alerted" }); }}>
        <label className={c.field}>What is wrong<input className={c.input} required maxLength={200} value={f.title} onChange={put("title")} placeholder="For example: tap in the washroom drips" /></label>
        <label className={c.field}>Where<select className={c.input} value={f.property_id} onChange={put("property_id")}><option value="">Everywhere</option>{units.map(u => <option key={u.id} value={u.id}>{u.name}</option>)}</select></label>
        <label className={c.field}>What kind<select className={c.input} value={f.category} onChange={e => setF({ ...f, category: e.target.value, duty: KINDS.find(k => k[0] === e.target.value)?.[2] ?? f.duty })}>{KINDS.map(k => <option key={k[0]} value={k[0]}>{k[1]}</option>)}</select></label>
        <div className={c.field}>How soon<div className={`${c.row} ${c.wrap}`}>{URGENT.map(([k, l]) => <button key={k} type="button" className={c.chip} style={{ minHeight: 44 }} aria-pressed={f.severity === k} onClick={() => setF({ ...f, severity: k })}>{l}</button>)}</div></div>
        <label className={c.field}>Who is alerted<select className={c.input} value={f.duty} onChange={put("duty")}>{DUTY_ORDER.map(d => <option key={d} value={d}>{DUTY_LABELS[d] ?? d}</option>)}</select></label>
        <Person value={who} set={setWho} on={open} />
        <label className={c.field}>More about it (you can skip this)<textarea className={c.input} rows={3} maxLength={1000} value={f.summary} onChange={put("summary")} /></label>
      </form>
    </Drawer>
  );
}
export function PlanWork({ open, onClose, w }: { open: boolean; onClose: () => void; w: Work }) {
  const [f, setF] = useState({ kind: w.kinds[0]?.kind ?? "cleaning", property_id: "", staff_id: "", day: w.today, time: "11:00" });
  const act = useAct(onClose);
  return (
    <Drawer open={open} onOpenChange={o => !o && onClose()} title="Plan cleaning or a round" description="It uses your own checklist."
      footer={<button type="submit" form="plan-work" className={c.btn} data-main disabled={act.isPending}>Plan it</button>}>
      <form id="plan-work" className={c.form} onSubmit={e => { e.preventDefault(); act.mutate({ path: "/ops/jobs", body: { ...f, staff_id: f.staff_id || null }, done: d => (f.staff_id ? givenText(d, (d as Job).helper?.name ?? "them") : "Planned") }); }}>
        <div className={c.field}>What<div className={`${c.row} ${c.wrap}`}>{w.kinds.map(k => <button key={k.kind} type="button" className={c.chip} style={{ minHeight: 44 }} aria-pressed={f.kind === k.kind} onClick={() => setF({ ...f, kind: k.kind })}>{k.name}</button>)}</div></div>
        <label className={c.field}>Where<select className={c.input} required value={f.property_id} onChange={e => setF({ ...f, property_id: e.target.value })}><option value="" disabled>Choose a place</option>{w.units.map(u => <option key={u.id} value={u.id}>{u.name}</option>)}</select></label>
        <Person value={f.staff_id} set={staff_id => setF({ ...f, staff_id })} on={open} />
        <div className={c.row}><label className={c.field} style={{ flex: 1 }}>Day<input type="date" className={c.input} required min={w.today} value={f.day} onChange={e => setF({ ...f, day: e.target.value })} /></label>
          <label className={c.field} style={{ flex: 1 }}>Ready by<input type="time" className={c.input} required value={f.time} onChange={e => setF({ ...f, time: e.target.value })} /></label></div>
      </form>
    </Drawer>
  );
}
