"use client";
// The staff phone page (/r/team/<token>): no HAIP login, one private link per person. A new request fills the screen until it is
// accepted; then the job, its chat, the packing list, and "It is fixed". Screens follow the approved canvas (StaffAlert, StaffJobs,
// StaffJob, StaffDone). Backend: /public/team in endpoints/guest_app.py.
import { useEffect, useState, type ReactNode } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { BellRinging, CalendarBlank, Camera, CaretRight, ChatCircle, Check, ListChecks, MapPin, NavigationArrow, SignIn, SignOut, Timer } from "@phosphor-icons/react";
import { at, call, clock, day, plural, requestTitle, type GuestRequest, type Message } from "@/lib/guestApp";
import { urlBase64ToUint8Array } from "@/components/PWARegister";
import { Chat, WriteBar } from "@/components/guest/Help";
import { Done, Bar, ErrorNote, Failed, Icon, Loading, Photo, PhotoButton, Problem, Row, useLoad, useSave } from "@/components/guest/kit";
import c from "@/components/guest/guest.module.css";

interface Job extends Omit<GuestRequest, "helper" | "messages"> {
  emergency: boolean; unit: string; guest_name: string | null; helper: { name: string } | null; late: string | null; reopened: boolean; mine: boolean;
  taken_by_other: boolean; cause: string | null; photo: string | null; location: { lat: number; lng: number } | null; messages?: Message[]; causes?: string[]; quick_replies?: string[];
  same_before?: { count: number; days: number; last_at: string | null; last_cause: string | null }; stay?: { check_in: string; check_out: string; guests: number; notes: string | null };
  order?: { id: string; progress: string | null; refund_status: string | null; wanted_on: string | null; ready_time: string | null; items: { name: string; quantity: number }[]; ticks: { id: string; label: string; done: boolean }[] };
}
interface Plan { date: string; time: string | null; unit: string; guest: string | null; guests: number | null; kind: string; notes: string | null }
interface List { id: string; name: string; unit: string | null; guest: string | null; due_at: string | null; late: boolean; status: string; done: number; total: number; must_left: number; booked: boolean; kind: string; items: { key: string; label: string; critical: boolean; source: string; status: string; note: string | null }[] }
interface Jobs {
  lists: List[];
  business: { name: string; slug: string }; me: { name: string; first: string; duties: string[] }; ringing: Job[]; mine: Job[]; plan: Plan[]; done: Job[];
  push: boolean; push_key: string | null; today: string;
}
const KIND: Record<string, [string, ReactNode]> = { arrives: ["Arrives", <SignIn key="a" size={21} aria-hidden />], leaves: ["Leaves", <SignOut key="l" size={21} aria-hidden />], clean: ["Clean", <Icon key="c" name="bath" />] };
const left = (iso: string | null, now: number) => (iso ? Math.round((new Date(iso).getTime() - now) / 60000) : null);
const title = (j: Job) => (j.order || j.type === "extra" ? j.label : requestTitle(j, true));

function useNow(every = 1000) {
  const [now, set] = useState(0);   // 0 until the browser is there: the first drawing is the same on both sides
  useEffect(() => { set(Date.now()); const t = window.setInterval(() => set(Date.now()), every); return () => window.clearInterval(t); }, [every]);
  return now;
}

export function TeamApp({ token }: { token: string }) {
  const api = `/public/team/${encodeURIComponent(token)}`;
  const { data, error, load, setData } = useLoad<Jobs>(api, null, 6000);
  const q = useSearchParams();
  const router = useRouter();
  const open = q.get("job");
  const list = data?.lists.find(l => l.id === q.get("list"));
  const tab = q.get("tab") ?? "jobs";
  useEffect(() => { try { localStorage.setItem("haip.team.last", token); } catch { /* the link still works */ } }, [token]);
  const to = (s: string) => `/r/team/${token}${s}`;
  let body: ReactNode;
  if (error) body = error.status === 404 ? <Problem title="This link does not work" hint="Your manager may have signed this phone out. Ask for a new link, or send “My jobs” on WhatsApp." /> : <Failed error={error} retry={load} />;
  else if (!data) body = <Loading rows={[60, 160, 64, 64]} />;
  else if (data.ringing.length && !open) body = <Ring job={data.ringing[0]} api={api} done={d => (d ? setData(d) : load())} openJob={id => { load(); router.push(to(`?job=${id}`)); }} />;
  else if (list) body = <ListPage key={list.id} list={list} api={api} back={to("")} set={setData} />;
  else if (open) body = <JobPage key={open} id={open} api={api} back={to("")} reload={load} chatFirst={q.get("chat") === "1"} />;
  else body = <><main className={c.main}>{tab === "day" ? <DayTab data={data} /> : tab === "chat" ? <ChatTab data={data} to={to} /> : <JobsTab data={data} api={api} to={to} reload={load} />}</main>
    <nav className={c.tabs} aria-label="Main">{([["jobs", "Jobs", ListChecks], ["chat", "Chat", ChatCircle], ["day", "My week", CalendarBlank]] as const).map(([k, l, I]) => <button key={k} type="button" className={c.tab} aria-current={tab === k ? "page" : undefined} onClick={() => router.replace(to(k === "jobs" ? "" : `?tab=${k}`))}><span><I size={22} aria-hidden /></span>{l}</button>)}</nav></>;
  return <div className={`${c.app} ${c.page}`} data-look-root data-kind="team"><div className={c.shell}>{body}</div></div>;
}

/** The phone "rings": the whole screen, a buzz, and who is asked next if nobody answers. */
function Ring({ job, api, done, openJob }: { job: Job; api: string; done: (d: Jobs | null) => void; openJob: (id: string) => void }) {
  const s = useSave();
  const now = useNow();
  useEffect(() => {
    const buzz = () => { try { navigator.vibrate?.([400, 200, 400]); } catch { /* not on this phone */ } };
    buzz();
    const t = window.setInterval(buzz, 4000);
    return () => { window.clearInterval(t); navigator.vibrate?.(0); };
  }, [job.id]);
  const sec = job.accept_by && now ? Math.max(0, Math.round((new Date(job.accept_by).getTime() - now) / 1000)) : null;
  return (
    <main className={c.ring}>
      <div className={c.center} style={{ marginTop: "7dvh" }}><span className={c.ringIcon}><Icon name={job.icon} size={46} /></span></div>
      <div className={c.center} role="alert"><p style={{ fontWeight: 600 }}>{job.emergency ? "Emergency" : job.reopened ? "Not fixed yet" : "New request"}</p><h1 className={c.h1} style={{ margin: "8px 0" }}>{title(job)}</h1><p className={c.b}>{[job.guest_name, job.unit].filter(Boolean).join(", ")}</p></div>
      {job.text && job.text !== title(job) && <p className={c.ringText}>{job.text}</p>}
      {job.photo && <Photo src={job.photo} alt="Photo from the guest" className={c.ringPhoto} />}
      <div style={{ marginTop: "auto" }} className={c.stack}>
        <ErrorNote>{s.error}</ErrorNote>
        {sec !== null && <p className={`${c.center} ${c.num}`} style={{ fontWeight: 600 }}>{sec > 0 ? `We ask the next person in ${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}` : "We are asking the next person too"}</p>}
        <button type="button" className={`${c.btn} ${c.ringYes}`} disabled={s.busy} onClick={() => s.save(async () => { await call(`${api}/jobs/${job.id}/accept`, { method: "POST" }); openJob(job.id); })}><Check size={24} weight="bold" aria-hidden />Accept</button>
        <button type="button" className={c.ringNo} disabled={s.busy} onClick={() => s.save(async () => done(await call<Jobs>(`${api}/jobs/${job.id}/cant`, { method: "POST" })))}>I can&apos;t take it</button>
      </div>
    </main>
  );
}

function Due({ job, now }: { job: Job; now: number }) {
  if (job.stage === "check") return <span className={c.pill}>Waiting for the guest</span>;
  const m = now ? left(job.fix_by, now) : null;
  if (m === null) return null;
  return <span className={c.pill} data-tone={m < 0 ? "bad" : "warn"}><Timer size={13} aria-hidden />{m < 0 ? `${plural(-m, "min", "min")} late` : m > 90 ? `by ${at(job.fix_by)}` : `${m} min left`}</span>;
}

function JobsTab({ data, api, to, reload }: { data: Jobs; api: string; to: (s: string) => string; reload: () => Promise<void> }) {
  const now = useNow(20000);
  const [first, ...rest] = [...data.mine].sort((a, b) => Number(a.stage === "check") - Number(b.stage === "check") || (a.fix_by ?? "9").localeCompare(b.fix_by ?? "9"));
  const tonight = data.plan.filter(p => p.date === data.today);
  const lists = data.lists.filter(l => l.status === "open");
  return (
    <div className={c.pad} style={{ gap: 20 }}>
      <header className={c.between}><div><p className={c.m}>{data.business.name}</p><h1 className={c.h1}>Hello {data.me.first}</h1></div><span className={`${c.dot} ${c.face}`}>{data.me.first[0]}</span></header>
      <Alerts data={data} api={api} reload={reload} />
      {first ? (
        <section className={c.now}>
          <div className={c.between}><p style={{ fontSize: 14, fontWeight: 600 }}>{first.stage === "check" ? "Waiting" : "Do this now"}</p><Due job={first} now={now} /></div>
          <h2 className={c.h1} style={{ fontSize: 27, margin: "12px 0 5px" }}>{title(first)}</h2><p>{[first.guest_name, first.unit].filter(Boolean).join(", ")}</p>
          <div className={c.row} style={{ marginTop: 16, gap: 10 }}><a href={to(`?job=${first.id}`)} className={c.btn} data-look="plain">Open the job</a><a href={to(`?job=${first.id}&chat=1`)} className={c.round} data-look="glass" aria-label="Chat with the guest" style={{ width: 52, height: 52, flexBasis: 52, borderRadius: 14 }}><ChatCircle size={21} aria-hidden /></a></div>
        </section>
      ) : lists.length === 0 && <div className={c.card}><p className={c.b}>Nothing to do right now</p><p className={c.m}>When a guest needs you, this phone shows it at once.</p></div>}
      {lists.length > 0 && <section className={c.tight}><h2 className={c.h2}>Your lists</h2><div className={c.list}>{lists.map(l => <Row key={l.id} href={to(`?list=${l.id}`)} icon={<span className={c.dot}><ListChecks size={21} aria-hidden /></span>} title={l.name} note={[l.unit, listDay(l.due_at, data.today)].filter(Boolean).join(", ")} right={<span className={c.pill} data-tone={l.late ? "bad" : undefined}>{l.late ? "Late" : l.total ? `${l.done} of ${l.total}` : "To do"}</span>} />)}</div></section>}
      {(rest.length > 0 || tonight.length > 0) && <section className={c.tight}><h2 className={c.h2}>Next</h2><div className={c.list}>
        {rest.map(j => <Row key={j.id} href={to(`?job=${j.id}`)} icon={<span className={c.dot}><Icon name={j.icon} /></span>} title={title(j)} note={[j.guest_name, j.unit].filter(Boolean).join(", ")} right={<Due job={j} now={now} />} />)}
        {tonight.map((p, i) => <PlanRow key={i} p={p} />)}</div></section>}
      {data.done.length > 0 && <section className={c.tight}><h2 className={c.h2}>Done today, {data.done.length}</h2><div className={c.list}>{data.done.map(j => <Row key={j.id} href={to(`?job=${j.id}`)} icon={<span className={c.dot} style={{ background: "var(--ok)" }}><Icon name={j.icon} /></span>} title={title(j)} note={j.unit} right={<b className={c.tint}>{at(j.fixed_at)}</b>} />)}</div></section>}
    </div>
  );
}
const PlanRow = ({ p }: { p: Plan }) => <Row icon={<span className={c.dot}>{KIND[p.kind]?.[1] ?? <CalendarBlank size={21} aria-hidden />}</span>} title={[p.guest, KIND[p.kind]?.[0].toLowerCase() ?? p.kind].filter(Boolean).join(" ")} note={[p.unit, p.guests && plural(p.guests, "guest"), p.notes].filter(Boolean).join(". ")} right={<b className={c.num}>{clock(p.time)}</b>} />;

function DayTab({ data }: { data: Jobs }) {
  const days = [...new Set(data.plan.map(p => p.date))];
  return (
    <div className={c.pad} style={{ gap: 20 }}><h1 className={c.h1}>My week</h1>
      {!days.length && <p className={c.lead}>No bookings on your name in the next 7 days.</p>}
      {days.map(d => <section key={d} className={c.tight}><h2 className={c.h2}>{d === data.today ? "Today" : day(d)}</h2><div className={c.list}>{data.plan.filter(p => p.date === d).map((p, i) => <PlanRow key={i} p={p} />)}</div></section>)}
    </div>
  );
}
function ChatTab({ data, to }: { data: Jobs; to: (s: string) => string }) {
  return (
    <div className={c.pad} style={{ gap: 20 }}><h1 className={c.h1}>Chat</h1>
      {!data.mine.length && <p className={c.lead}>You can chat with a guest while you are on their job.</p>}
      <div className={c.list}>{data.mine.map(j => <Row key={j.id} href={to(`?job=${j.id}&chat=1`)} icon={<span className={`${c.dot} ${c.face}`}>{(j.guest_name ?? "G")[0]}</span>} title={j.guest_name ?? "Guest"} note={title(j)} right={<CaretRight weight="bold" size={17} aria-hidden />} />)}</div>
    </div>
  );
}

/** Phone alerts for this page. An iPhone only allows them once the page is on the home screen, so we say that. */
function Alerts({ data, api, reload }: { data: Jobs; api: string; reload: () => Promise<void> }) {
  const s = useSave();
  const [state, setState] = useState<"unknown" | "can" | "ios" | "no">("unknown");
  useEffect(() => {
    const push = "serviceWorker" in navigator && "PushManager" in window;
    setState(push ? "can" : /iPad|iPhone|iPod/.test(navigator.userAgent) ? "ios" : "no");
  }, []);
  if (data.push || !data.push_key || state === "unknown" || state === "no") return null;
  if (state === "ios") return <p className={`${c.card} ${c.m}`}>To get alerts on this iPhone: tap Share, then Add to Home Screen, and open it from there.</p>;
  const on = () => s.save(async () => {
    if ((await Notification.requestPermission()) !== "granted") throw new Error("Alerts are blocked on this phone. Allow notifications for this page in the phone's settings.");
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(data.push_key!) as BufferSource });
    const j = sub.toJSON();
    await call(`${api}/push`, { json: { endpoint: j.endpoint, p256dh: j.keys?.p256dh, auth: j.keys?.auth } });
    await reload();
  });
  return <div className={c.tight}><button type="button" className={c.btn} data-look="soft" disabled={s.busy} onClick={on}><BellRinging size={20} aria-hidden />Turn on alerts on this phone</button><ErrorNote>{s.error}</ErrorNote></div>;
}

function JobPage({ id, api, back, reload, chatFirst }: { id: string; api: string; back: string; reload: () => Promise<void>; chatFirst: boolean }) {
  const path = `${api}/jobs/${encodeURIComponent(id)}`;
  const { data: j, error, load, setData } = useLoad<Job>(path, null, 6000);
  const [view, setView] = useState<"job" | "chat" | "finish">(chatFirst ? "chat" : "job");
  const [eta, setEta] = useState(15);
  const now = useNow(20000);
  const s = useSave();
  const router = useRouter();
  if (error) return error.status === 404 ? <Problem title="This job is not yours any more" hint="It was closed, or given to someone else." action={<a href={back} className={c.btn}>My jobs</a>} /> : <Failed error={error} retry={load} />;
  if (!j) return <Loading rows={[44, 120, 60, 60]} />;
  const act = (sub: string, init: Parameters<typeof call>[1] = { method: "POST" }) => s.save(async () => { setData(await call<Job>(`${path}${sub}`, init)); reload(); });
  const form = (o: Record<string, string>, photo?: File | null) => { const f = new FormData(); Object.entries(o).forEach(([k, v]) => f.append(k, v)); if (photo) f.append("file", photo); return f; };
  const guest = j.guest_name ?? "the guest";
  const last = [...(j.messages ?? [])].reverse().find(m => m.side === "guest");
  const o = j.order;
  if (view === "chat") return (
    <main className={c.main}><Bar title={guest === "the guest" ? "Chat" : guest} back={back} right={<button type="button" className={c.link} onClick={() => setView("job")}>The job</button>} />
      <div className={c.pad} style={{ paddingTop: 4 }}>{!j.messages?.length && <p className={c.lead}>No messages yet.</p>}<Chat messages={j.messages ?? []} me="staff" tz="Asia/Kolkata" /><ErrorNote>{s.error}</ErrorNote></div>
      {j.mine && j.stage !== "done" && <><div className={c.chips} style={{ margin: "auto 0 0", padding: "8px 14px" }}>{j.quick_replies?.map(x => <button key={x} type="button" className={c.chip} disabled={s.busy} onClick={() => act("/messages", { form: form({ text: x }) })}>{x}</button>)}</div>
        <WriteBar to={guest} busy={s.busy} send={async (text, photo) => { await act("/messages", { form: form({ text }, photo) }); }} /></>}
    </main>
  );
  if (view === "finish") return <Finish job={j} busy={s.busy} error={s.error} back={() => setView("job")} send={(cause, note, photo) => s.save(async () => { setData(await call<Job>(`${path}/fixed`, { form: form({ cause, note }, photo) })); reload(); setView("job"); })} />;
  if (j.stage === "check" || j.stage === "done") {
    const mins = j.fixed_at ? Math.max(1, Math.round((new Date(j.fixed_at).getTime() - new Date(j.asked_at).getTime()) / 60000)) : null;
    const thanks = j.stage === "done" && last && j.fixed_at && last.at > j.fixed_at ? last : null;
    return (
      <main className={c.main}><div className={c.pad} style={{ paddingTop: 56, gap: 20 }}><Done />
        <div className={c.center}><h1 className={c.h1}>{j.stage === "check" ? `We asked ${guest} if it is fixed` : `${title(j)}: done`}</h1><p className={c.lead} style={{ marginTop: 8 }}>{j.stage === "check" ? "If they say no, it comes back to you." : mins ? `${plural(mins, "minute")}, start to finish` : ""}</p></div>
        {thanks?.body && <div className={c.card}><p className={c.b}>{thanks.body}</p><p className={c.m}>{guest}, {at(thanks.at)}</p></div>}
        {j.cause && <div className={c.card}><p className={c.m}>What was wrong</p><p className={c.b}>{j.cause}</p></div>}</div>
        <div className={c.foot}><a href={back} className={c.btn}>Next job</a></div></main>
    );
  }
  if (!j.mine) return (
    <main className={c.main}><Bar title="Request" back={back} /><div className={c.pad} style={{ paddingTop: 8 }}><h1 className={c.h1}>{title(j)}</h1><p className={c.lead}>{[j.guest_name, j.unit].filter(Boolean).join(", ")}</p>{j.text && <p>{j.text}</p>}{j.taken_by_other && <p className={c.card}>{j.helper?.name ?? "Someone else"} has this job.</p>}<ErrorNote>{s.error}</ErrorNote></div>
      {!j.taken_by_other && <div className={c.foot}><button type="button" className={c.btn} disabled={s.busy} onClick={() => act("/accept")}><Check size={20} aria-hidden />Accept</button></div>}</main>
  );
  return (
    <main className={c.main}>
      <Bar title="Your job" back={back} right={<Due job={j} now={now} />} />
      <div className={c.pad} style={{ paddingTop: 4, gap: 18 }}>
        <div><h1 className={c.h1} style={{ fontSize: 29 }}>{title(j)}</h1><p className={c.lead}>{[j.guest_name, j.unit].filter(Boolean).join(", ")}</p></div>
        {o && <div className={c.card}>{o.items.map(x => <p key={x.name} className={c.b}>{x.name}{x.quantity > 1 ? `, ${x.quantity}` : ""}</p>)}<p className={c.m}>{[o.wanted_on && day(o.wanted_on), o.ready_time && `ready by ${clock(o.ready_time)}`].filter(Boolean).join(", ")}</p></div>}
        {j.location && <a className={c.btn} data-look="soft" target="_blank" rel="noreferrer" href={`https://www.google.com/maps/dir/?api=1&destination=${j.location.lat},${j.location.lng}`}><NavigationArrow size={19} aria-hidden />Directions to the guest</a>}
        {(last || j.photo) && <button type="button" className={c.quote} onClick={() => setView("chat")}><Photo src={last?.photo ?? j.photo} className={c.quotePhoto} /><span className={c.grow}><span className={c.b} style={{ display: "block", fontSize: 15 }}>{last?.body || j.text}</span><span className={c.m}>{guest}{last && `, ${at(last.at)}`}</span></span><span className={c.round} data-look="solid"><ChatCircle size={20} aria-label="Open the chat" /></span></button>}
        {(j.same_before?.count ?? 0) > 1 && <p className={c.card} style={{ background: "var(--warn)", color: "var(--warn-ink)", borderColor: "transparent" }}>{j.same_before!.count} other requests of this kind here in {j.same_before!.days} days.{j.same_before!.last_cause && ` The last one: ${j.same_before!.last_cause}.`}</p>}
        {o && o.ticks.length > 0 && <section><h2 className={c.h2}>Take with you</h2><div className={c.list}>{o.ticks.map(t => <label key={t.id} className={c.tick}><input type="checkbox" checked={t.done} disabled={s.busy} onChange={e => act(`/ticks/${t.id}?done=${e.target.checked}`, { method: "PUT" })} />{t.label}</label>)}</div></section>}
        {!o && j.stage === "accepted" && <section className={c.tight}><p className={c.b}>When will you be there?</p><div className={c.row} style={{ flexWrap: "wrap", gap: 8 }} role="radiogroup" aria-label="Minutes">{[5, 10, 15, 25, 40, 60].map(m => <button key={m} type="button" role="radio" aria-checked={eta === m} className={c.chip} onClick={() => setEta(m)}>{m} min</button>)}</div></section>}
        {j.stage === "on_way" && !o && <p className={c.row}><MapPin size={20} className={c.tint} aria-hidden />{guest} sees that you are on the way.</p>}
        {j.stay?.notes && <p className={c.m}>{j.stay.notes}</p>}
        <ErrorNote>{s.error}</ErrorNote>
      </div>
      <div className={c.foot}>
        {o ? (o.progress === "on_way"
          ? <button type="button" className={c.btn} disabled={s.busy} onClick={() => act("/progress", { json: { progress: "delivered" } })}><Check size={20} aria-hidden />It is ready for them</button>
          : <button type="button" className={c.btn} disabled={s.busy} onClick={() => act("/progress", { json: { progress: "on_way" } })}><NavigationArrow size={19} aria-hidden />I am on the way</button>)
          : <>
            <button type="button" className={c.btn} data-look="plain" style={{ flex: "0 0 124px", padding: 8 }} disabled={s.busy} onClick={() => s.save(async () => { await call(`${path}/cant`, { method: "POST" }); await reload(); router.replace(back); })}>Need help</button>
            {j.stage === "accepted" ? <button type="button" className={c.btn} disabled={s.busy} onClick={() => act("/on-way", { json: { minutes: eta } })}><NavigationArrow size={19} aria-hidden />I am going</button>
              : <button type="button" className={c.btn} onClick={() => setView("finish")}><Check size={20} aria-hidden />It is fixed</button>}</>}
      </div>
    </main>
  );
}

const listDay = (iso: string | null, today: string) => {
  if (!iso) return "";
  const d = new Date(iso).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  return `${d === today ? "today" : day(d)}, ${at(iso)}`;
};

/** A checklist or a clean the office gave to this person: tick each line, say what is wrong, finish. */
function ListPage({ list: l, api, back, set }: { list: List; api: string; back: string; set: (d: Jobs) => void }) {
  const s = useSave();
  const [wrong, setWrong] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const path = `${api}/lists/${encodeURIComponent(l.id)}`;
  const put = (key: string, status: string, text?: string) => s.save(async () => { set(await call<Jobs>(`${path}/items/${encodeURIComponent(key)}`, { method: "PUT", json: { status, note: text ?? null } })); setWrong(null); setNote(""); });
  const open = l.status === "open", own = !l.booked || l.kind === "cleaning";
  return (
    <main className={c.main}>
      <Bar title="Your list" back={back} right={<span className={c.pill} data-tone={l.late ? "bad" : undefined}>{l.late ? "Late" : l.total ? `${l.done} of ${l.total}` : at(l.due_at)}</span>} />
      <div className={c.pad} style={{ paddingTop: 4, gap: 18 }}>
        <div><h1 className={c.h1} style={{ fontSize: 29 }}>{l.name}</h1><p className={c.lead}>{[l.unit, l.guest, l.due_at && `by ${at(l.due_at)}`].filter(Boolean).join(", ")}</p></div>
        {l.items.length > 0 && <div className={c.list}>{l.items.map(i => (
          <div key={i.key}>
            <div className={c.row}><label className={c.tick} style={{ flex: 1 }}><input type="checkbox" checked={i.status === "green"} disabled={!open || s.busy || i.source === "system"} onChange={e => put(i.key, e.target.checked ? "green" : "pending")} /><span>{i.label}{i.critical && i.status !== "green" && <small className={c.m} style={{ display: "block", fontWeight: 400 }}>Must do</small>}</span></label>
              {open && i.source !== "system" && i.status === "pending" && wrong !== i.key && <button type="button" className={c.link} onClick={() => { setWrong(i.key); setNote(""); }}>Problem</button>}</div>
            {i.status === "red" && <p className={c.card} style={{ background: "var(--warn)", color: "var(--warn-ink)", borderColor: "transparent", marginBottom: 12 }}>{i.note || "Problem"}</p>}
            {wrong === i.key && <div className={c.stack} style={{ paddingBottom: 14 }}><label className={c.field}>What is wrong?<input className={c.input} autoFocus maxLength={300} value={note} onChange={e => setNote(e.target.value)} /></label>
              <button type="button" className={`${c.btn} ${c.small}`} disabled={!note.trim() || s.busy} onClick={() => put(i.key, "red", note.trim())}>Tell the office</button></div>}
          </div>))}</div>}
        <ErrorNote>{s.error}</ErrorNote>
      </div>
      <div className={c.foot}>{!open ? <a href={back} className={c.btn}>Finished. My jobs</a>
        : own ? <button type="button" className={c.btn} disabled={s.busy || l.must_left > 0} onClick={() => s.save(async () => set(await call<Jobs>(`${path}/done`, { method: "POST" })))}><Check size={20} aria-hidden />{l.must_left > 0 ? `${plural(l.must_left, "must-do line")} left` : "It is done"}</button>
          : <a href={back} className={c.btn} data-look="soft">Back to my jobs</a>}</div>
    </main>
  );
}

function Finish({ job, busy, error, back, send }: { job: Job; busy: boolean; error: string | null; back: () => void; send: (cause: string, note: string, photo: File | null) => void }) {
  const [cause, setCause] = useState("");
  const [note, setNote] = useState("");
  const [photo, setPhoto] = useState<File | null>(null);
  return (
    <main className={c.main}><div className={c.pad} style={{ gap: 18 }}><button type="button" className={c.link} onClick={back}>Back to the job</button>
      <h1 className={c.h1}>What was wrong?</h1><p className={c.lead}>This helps the office stop it happening again.</p>
      {!!job.causes?.length && <div className={c.row} style={{ flexWrap: "wrap", gap: 8 }} role="radiogroup" aria-label="Cause">{job.causes.map(x => <button key={x} type="button" role="radio" aria-checked={cause === x} className={c.chip} onClick={() => setCause(cause === x ? "" : x)}>{x}</button>)}</div>}
      <label className={c.field}>{job.causes?.length ? "Or write it" : "In a few words"}<input className={c.input} value={cause} maxLength={80} onChange={e => setCause(e.target.value)} /></label>
      <label className={c.field}>Note for the office<small>If you want to. The guest does not see it.</small><textarea className={c.input} value={note} maxLength={500} onChange={e => setNote(e.target.value)} /></label>
      <PhotoButton label="Add a photo" className={`${c.btn} ${c.small}`} onPick={setPhoto}><Camera size={18} />{photo ? "Photo added, change it" : "Add a photo"}</PhotoButton>
      <ErrorNote>{error}</ErrorNote></div>
      <div className={c.foot}><button type="button" className={c.btn} disabled={busy} onClick={() => send(cause.trim(), note.trim(), photo)}>{busy ? "Sending" : `Ask ${job.guest_name ?? "the guest"} if all is well`}</button></div></main>
  );
}
