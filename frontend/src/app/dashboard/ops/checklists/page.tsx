"use client";
// Checklists by moment of the booking: before arrival, during the stay, after check-out; and the business's own lists.
import { useState } from "react";
import { Plus } from "lucide-react";
import { useCan } from "@/lib/access";
import { useSegment } from "@/lib/segments";
import { first, jobWhen, type Job, type Phase, type Work } from "@/lib/opsPortal";
import { ChecklistPanel } from "@/components/ops/portal/ChecklistPanel";
import { ListEditor } from "@/components/ops/portal/ListEditor";
import { PlanWork, useWork } from "@/components/ops/portal/NewWork";
import { c, Empty, Face, Head, Loaded, Pill } from "@/components/ops/portal/kit";

function Card({ j, today, on, pick }: { j: Job; today: string; on: boolean; pick: () => void }) {
  return (
    <button type="button" className={`${c.card} ${c.pickList}`} aria-pressed={on} onClick={pick}>
      <div className={c.top} style={{ marginBottom: 4 }}><p className={c.title}>{j.unit ?? j.name}</p>
        {j.status === "done" ? <Pill tone="green">Done</Pill> : j.problems ? <Pill tone="red">{j.problems} {j.problems === 1 ? "problem" : "problems"}</Pill> : j.late ? <Pill tone="red">Late</Pill> : null}</div>
      <p className={c.small}>{[j.name, j.guest].filter(Boolean).join(", ")}</p>
      <div className={c.bar}><i data-bad={j.problems ? "" : undefined} style={{ transform: `scaleX(${j.total ? j.done / j.total : j.status === "done" ? 1 : 0})` }} /></div>
      <div className={c.top} style={{ margin: "9px 0 0" }}><span className={c.tiny}>{jobWhen(j, today)}{j.total ? `, ${j.done} of ${j.total}` : ""}</span>
        {j.helper ? <span className={`${c.row} ${c.tiny}`} style={{ gap: 6 }}><Face name={j.helper.name} small />{first(j.helper.name)}</span> : <span className={`${c.tiny} ${c.bad}`}>Nobody yet</span>}</div>
    </button>
  );
}
function Screen({ w }: { w: Work }) {
  const words = useSegment().booking, write = useCan()("ops.write");
  const [tab, setTab] = useState<Phase | "lists">("before"), [at, setAt] = useState<string | null>(null), [plan, setPlan] = useState(false);
  const of = (p: Phase) => w.jobs.filter(j => j.phase === p).sort((a, b) => Number(a.status === "done") - Number(b.status === "done") || (a.due_at ?? a.check_in ?? "").localeCompare(b.due_at ?? b.check_in ?? ""));
  const TABS: [Phase | "lists", string, string, string][] = [
    ["before", "Before arrival", `Nothing to get ready`, `A list opens here for every ${words.one} that is coming.`],
    ["during", `During the ${words.one}`, "No rounds planned", "Plan a daily round or a cleaning, and give it to someone."],
    ["after", "After check-out", "Nothing to check or clean", `When a guest leaves, the check-out list opens here.`],
    ["lists", "Your lists", "", ""],
  ];
  const [, , none, hint] = TABS.find(t => t[0] === tab)!;
  const rows = tab === "lists" ? [] : of(tab), cur = rows.find(j => j.id === at) ?? rows[0];
  return (
    <div className={c.page}>
      <Head title="Checklists" sub="Every must-do line has to be done before the guest is welcomed">{write && <button type="button" className={c.btn} data-main onClick={() => setPlan(true)}><Plus size={18} aria-hidden />Plan a round</button>}</Head>
      <div className={c.tabs} role="group" aria-label="Which lists">{TABS.map(([k, l]) => <button key={k} type="button" className={c.tab} aria-pressed={tab === k} onClick={() => setTab(k)}>{l}{k !== "lists" ? ` ${of(k).filter(j => j.status === "open").length}` : ""}</button>)}</div>
      {tab === "lists" ? <ListEditor units={w.units} /> : !cur ? <Empty title={none} hint={hint} /> : (
        <div className={c.lists}>
          <div className={c.col}>{rows.map(j => <Card key={j.id} j={j} today={w.today} on={j.id === cur.id} pick={() => setAt(j.id)} />)}</div>
          <ChecklistPanel key={cur.id} job={cur} today={w.today} />
        </div>)}
      {plan && <PlanWork open onClose={() => setPlan(false)} w={w} />}
    </div>
  );
}
export default function ChecklistsPage() {
  const q = useWork();
  return q.data ? <Loaded q={q} what="the checklists">{w => <Screen w={w} />}</Loaded> : <div className={c.page}><Loaded q={q} what="the checklists">{() => null}</Loaded></div>;
}
