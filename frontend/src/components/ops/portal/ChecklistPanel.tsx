"use client";
// One checklist: tick a line, say what is wrong with it, give the list to someone, finish it.
import { useState } from "react";
import Link from "next/link";
import { Check, Trash2, TriangleAlert } from "lucide-react";
import { useCan } from "@/lib/access";
import { first, givenText, jobWhen, timeOf, type Job, type Line } from "@/lib/opsPortal";
import { GiveDrawer } from "./GiveDrawer";
import { useAct } from "./useAct";
import { c, Face, Pill } from "./kit";

function Row({ job, l, write }: { job: Job; l: Line; write: boolean }) {
  const act = useAct();
  const [wrong, setWrong] = useState(false), [note, setNote] = useState(l.note ?? "");
  const locked = !write || l.source === "system" || job.status !== "open";
  const set = (status: Line["status"], words?: string) => act.mutate({ path: `/ops/jobs/${job.id}/items/${l.key}`, method: "put", body: { status, note: words || null } }, { onSuccess: () => setWrong(false) });
  const facts = [l.source === "system" ? "HAIP fills this in" : null, l.by ? `${first(l.by)}, ${timeOf(l.at)}` : l.status !== "pending" && l.at ? timeOf(l.at) : null].filter(Boolean).join(". ");
  return (
    <>
      <div className={c.check} data-done={l.status === "green" || undefined}>
        <button type="button" role="checkbox" aria-checked={l.status === "green"} aria-label={l.label} className={c.box} data-on={l.status} disabled={locked || act.isPending} onClick={() => set(l.status === "green" ? "pending" : "green")}>
          <i>{l.status === "green" ? <Check size={16} strokeWidth={2.6} /> : l.status === "red" ? <TriangleAlert size={14} strokeWidth={2.4} /> : null}</i>
        </button>
        <div><p className={c.title} style={{ fontSize: 14.5 }}>{l.label}</p>
          {l.status === "red" && <p className={`${c.small} ${c.bad}`}>{l.note || "Something is wrong"}</p>}
          {facts && <p className={c.tiny}>{facts}</p>}</div>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {l.photo && <a href={l.photo} target="_blank" rel="noreferrer"><img src={l.photo} alt={`Photo: ${l.label}`} style={{ width: 52, height: 40, objectFit: "cover", borderRadius: 9 }} /></a>}
        {l.critical && l.status !== "green" && <Pill tone="amber">Must do</Pill>}
        {!locked && l.status !== "green" && <button type="button" className={c.btn} style={{ padding: "0 13px" }} onClick={() => setWrong(!wrong)}>Problem</button>}
      </div>
      {wrong && <form className={c.check} style={{ borderTop: 0, paddingTop: 0 }} onSubmit={e => { e.preventDefault(); set("red", note.trim()); }}>
        <input className={c.input} autoFocus required maxLength={500} value={note} onChange={e => setNote(e.target.value)} aria-label="What is wrong" placeholder="What is wrong?" />
        <button type="submit" className={c.btn} data-main disabled={act.isPending || !note.trim()}>Save</button>
      </form>}
    </>
  );
}

export function ChecklistPanel({ job, today, plain }: { job: Job; today: string; plain?: boolean }) {
  const act = useAct(), write = useCan()("ops.write");
  const [giving, setGiving] = useState(false);
  const open = job.status === "open", own = !job.file_id || job.kind === "cleaning";
  return (
    <section className={plain ? undefined : c.card} aria-label={job.name}>
      <div className={`${c.row} ${c.wrap}`} style={{ padding: plain ? "0 0 14px" : "18px 20px" }}>
        <div style={{ flex: 1, minWidth: 180 }}>{!plain && <h2 className={c.h2} style={{ fontSize: 20 }}>{job.name}</h2>}
          <p className={c.sub}>{[job.unit, job.guest, jobWhen(job, today)].filter(Boolean).join(", ")}</p></div>
        {job.late && <Pill tone="red" clock>Late</Pill>}
        {job.helper && <span className={c.row} style={{ fontSize: 14, fontWeight: 600 }}><Face name={job.helper.name} small />{first(job.helper.name)}</span>}
        {write && open && <button type="button" className={c.btn} onClick={() => setGiving(true)}>{job.helper ? "Change person" : "Give to someone"}</button>}
      </div>
      {job.items.map(l => <Row key={l.key} job={job} l={l} write={write} />)}
      {open && <div className={c.check} style={{ flexWrap: "wrap" }}>
        <p className={c.small} style={{ flex: 1, minWidth: 180 }}>{job.must_left ? `${job.must_left} must-do ${job.must_left === 1 ? "line is" : "lines are"} still open` : job.total ? "Every must-do line is done" : "Mark it when it is clean"}</p>
        {job.file_id && <Link className={c.btn} href={`/dashboard/ops/files/${job.file_id}`}>Open the booking file</Link>}
        {write && !job.file_id && <button type="button" className={c.btn} data-icon aria-label="Remove this list" disabled={act.isPending} onClick={() => act.mutate({ path: `/ops/jobs/${job.id}`, method: "delete", done: "Removed" })}><Trash2 size={18} aria-hidden /></button>}
        {write && own && <button type="button" className={c.btn} data-main disabled={act.isPending || job.must_left > 0} onClick={() => act.mutate({ path: `/ops/jobs/${job.id}/done`, done: "Finished" })}><Check size={18} aria-hidden />Finished</button>}
      </div>}
      <GiveDrawer open={giving} onClose={() => setGiving(false)} title={`${job.name}${job.unit ? `, ${job.unit}` : ""}`} duty="housekeeping" busy={act.isPending}
        give={(staff_id, name) => act.mutate({ path: `/ops/jobs/${job.id}/give`, body: { staff_id }, done: d => givenText(d, name) }, { onSuccess: () => setGiving(false) })} />
    </section>
  );
}
