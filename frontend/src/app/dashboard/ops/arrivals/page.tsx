"use client";
// Arrivals and returns (drawing OpsToday): who is here, who is coming, and what is still missing from each guest.
import { useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { Check, CircleCheck, Send } from "lucide-react";
import api from "@/lib/api";
import { useCan } from "@/lib/access";
import { rupees } from "@/lib/guestApp";
import { useSegment } from "@/lib/segments";
import { ampm, first, shortDate } from "@/lib/opsPortal";
import { Drawer } from "@/components/ui/kit";
import { useAct } from "@/components/ops/portal/useAct";
import { c, Empty, Head, Loaded, Pill } from "@/components/ops/portal/kit";

interface Base { stay_id: string; file_id: string | null; guest: string | null; guests: number; unit: string | null; check_in: string; check_out: string; check_in_time: string | null; check_out_time: string | null; open_requests: number }
interface Coming extends Base { ids: [number, number] | null; signed: boolean | null; owed: number | null; balance_done: boolean; extras: string[]; opened: boolean; missing: string[] | string }
interface Arrivals { here: (Base & { photo: string | null })[]; coming: Coming[]; today: string; enabled: boolean; checks: { file_id: string; guest: string | null; unit: string | null; check_in: string; check_in_time: string | null; items: { label: string; done: boolean; problem: boolean }[] } | null }

function dayWord(d: string, today: string) {
  const n = Math.round((Date.parse(`${d}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
  return n === 0 ? "today" : n === 1 ? "tomorrow" : shortDate(d);
}
const cap = (s: string) => s[0].toUpperCase() + s.slice(1);
const Done = () => <span className={c.ok}><CircleCheck size={17} strokeWidth={1.8} aria-hidden />Done</span>;
const lacks = (r: Coming) => (r.ids !== null && r.ids[0] < r.ids[1]) || r.signed === false;

function Screen({ d }: { d: Arrivals }) {
  const act = useAct(), write = useCan()("ops.write"), words = useSegment().booking;
  const [all, setAll] = useState(false), [busy, setBusy] = useState(false);
  // Without the guest app nobody was asked for anything, and there is nothing to remind them with.
  const missing = d.enabled ? d.coming.filter(r => lacks(r) || !r.balance_done) : [];
  const remind = (r: Coming) => act.mutateAsync({ path: `/ops/arrivals/${r.stay_id}/remind`, done: `Reminder sent to ${first(r.guest) || "the guest"}` });
  const everyone = async () => { setBusy(true); for (const r of missing) await remind(r).catch(() => null); setBusy(false); setAll(false); };
  return (
    <div className={c.page}>
      <Head title="Arrivals and returns" sub="Who is arriving, and what is still missing">
        {write && missing.length > 1 && <button type="button" className={c.btn} onClick={() => setAll(true)}><Send size={18} aria-hidden />Remind everyone</button>}
      </Head>
      {(d.here.length > 0 || d.checks) && <div className={c.here}>
        {d.here.map(r => (
          <Link key={r.stay_id} href={r.file_id ? `/dashboard/ops/files/${r.file_id}` : `/dashboard/bookings/${r.stay_id}`} className={`${c.card} ${c.unit}`}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {r.photo ? <img src={r.photo} alt="" /> : <span className={c.noPhoto} aria-hidden>{(r.unit ?? "?").slice(0, 1)}</span>}
            <div><div><p className={c.title} style={{ fontSize: 16 }}>{r.unit}</p><p className={c.small}>{r.guest ?? "Guest"}, leaves {dayWord(r.check_out, d.today)}{r.check_out_time ? ` ${ampm(r.check_out_time)}` : ""}</p></div>
              {r.open_requests > 0 && <Pill tone="amber">{r.open_requests} {r.open_requests === 1 ? "request" : "requests"} open</Pill>}</div>
          </Link>
        ))}
        {d.checks && <section className={`${c.card} ${c.pad}`} style={{ padding: "18px 20px" }}>
          <h2 className={c.h2} style={{ fontSize: 18 }}>Before {first(d.checks.guest) || "the guest"} arrives {dayWord(d.checks.check_in, d.today)}</h2>
          {[...d.checks.items].sort((a, b) => Number(a.done) - Number(b.done)).slice(0, 3).map(i => <div key={i.label} className={c.mini} data-done={i.done || undefined}><i data-bad={i.problem || undefined}>{i.done && <Check size={14} strokeWidth={2.6} aria-hidden />}</i>{i.label}<span className="sr-only">{i.done ? ", done" : i.problem ? ", problem" : ", to do"}</span></div>)}
          <Link href="/dashboard/ops/checklists" className="mt-2 inline-flex min-h-11 items-center text-[14px] font-semibold text-primary">{d.checks.items.filter(i => i.done).length} of {d.checks.items.length} done, open the list</Link>
        </section>}
      </div>}
      {d.coming.length === 0 ? <Empty title="No arrivals in the next two weeks" hint={`New ${words.many} show here by themselves.`} /> : (
        <div className={`${c.card} ${c.tableWrap}`}><table className={c.table}>
          <thead><tr><th>Guest</th><th>Arrives</th><th>IDs</th><th>Indemnity</th><th>Balance</th><th>Extras</th><th aria-label="What to do" /></tr></thead>
          <tbody>{d.coming.map(r => (
            <tr key={r.stay_id}>
              <td><p className={c.title}>{r.guest ?? "Guest"}</p><p className={c.tiny}>{r.guests} {r.guests === 1 ? "guest" : "guests"}{d.enabled ? r.opened ? ", opened the app" : ", app not opened" : ""}</p></td>
              <td>{cap(dayWord(r.check_in, d.today))}{r.check_in_time ? `, ${ampm(r.check_in_time)}` : ""}<p className={c.tiny}>{r.unit}</p></td>
              <td>{r.ids === null || (!d.enabled && r.ids[0] === 0) ? <span className={c.small}>Not asked</span> : r.ids[0] >= r.ids[1] ? <Done /> : <span className={c.bad}>{r.ids[0]} of {r.ids[1]}</span>}</td>
              <td>{r.signed === null || (!d.enabled && !r.signed) ? <span className={c.small}>Not asked</span> : r.signed ? <Done /> : <span className={c.bad}>Not signed</span>}</td>
              <td>{r.balance_done ? <Done /> : <span className={c.bad}>{r.owed ? `${rupees(r.owed)} due` : "Due"}</span>}</td>
              <td style={{ fontWeight: 500 }}>{r.extras.join(", ") || "None yet"}</td>
              <td>{write && d.enabled && (lacks(r) || !r.balance_done) ? <button type="button" className={c.btn} data-main disabled={act.isPending || busy} onClick={() => remind(r).catch(() => null)}>{lacks(r) ? "Remind" : "Ask to pay"}</button>
                : <Link className={c.btn} href={r.file_id ? `/dashboard/ops/files/${r.file_id}` : `/dashboard/bookings/${r.stay_id}`}>Open</Link>}</td>
            </tr>))}</tbody>
        </table></div>)}
      <Drawer open={all} onOpenChange={o => !busy && setAll(o)} title={`Remind ${missing.length} guests?`} description="Each one gets a WhatsApp with only what they still have to do."
        footer={<button type="button" className={c.btn} data-main disabled={busy} onClick={everyone}><Send size={18} aria-hidden />{busy ? "Sending" : "Send the reminders"}</button>}>
        {missing.map(r => <div key={r.stay_id} className={c.fact}><span>{r.guest ?? "Guest"}</span><span>{Array.isArray(r.missing) ? r.missing.join(", ") : r.missing}</span></div>)}
      </Drawer>
    </div>
  );
}
export default function ArrivalsPage() {
  const q = useQuery<Arrivals>({ queryKey: ["ops-arrivals"], queryFn: () => api.get("/ops/arrivals").then(r => r.data), staleTime: 15_000, refetchInterval: 60_000 });
  return q.data ? <Loaded q={q} what="the arrivals">{d => <Screen d={d} />}</Loaded> : <div className={c.page}><Loaded q={q} what="the arrivals">{() => null}</Loaded></div>;
}
