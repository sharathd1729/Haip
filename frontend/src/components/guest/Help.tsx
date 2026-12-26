"use client";
// Asking for anything: pick what it is, say it (text, voice, photo), then follow it like a parcel: received, accepted, on the
// way, done. The stage and the name come from what the team really tapped, never a guess.
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Camera, CaretRight, Image as ImageIcon, Microphone, PaperPlaneTilt, Phone, Siren } from "@phosphor-icons/react";
import { at, call, clock, day, minutesLeft, plural, requestLine, requestTitle, rupees, type GuestRequest, type Message, type Order } from "@/lib/guestApp";
import { groupIcon, Tabs, useGuest } from "./GuestApp";
import { Bar, ErrorNote, Failed, Icon, Loading, Photo, PhotoButton, Row, uid, useLoad, useSave } from "./kit";
import c from "./guest.module.css";

const STAGES = [["received", "Received"], ["accepted", "Accepted"], ["on_way", "On the way"], ["done", "Done"]] as const;
const TONE: Record<string, string | undefined> = { received: undefined, accepted: "warn", on_way: "warn", check: "warn", done: "ok" };
const STAGE_WORD: Record<string, string> = { received: "Received", accepted: "Accepted", on_way: "On the way", check: "Is it fixed?", done: "Done" };

/** Speak instead of typing, where the phone's browser can do it. */
function useSpeech(onText: (t: string) => void) {
  const [can, setCan] = useState(false);
  const [on, setOn] = useState(false);
  type Rec = { lang: string; onresult: (e: { results: { 0: { transcript: string } }[] }) => void; onend: () => void; onerror: () => void; start: () => void; stop: () => void };
  const rec = useRef<Rec | null>(null);
  const make = () => (window as unknown as Record<string, new () => Rec>).SpeechRecognition ?? (window as unknown as Record<string, new () => Rec>).webkitSpeechRecognition;
  useEffect(() => { setCan(!!make()); return () => rec.current?.stop(); }, []);
  const toggle = () => {
    if (on) { rec.current?.stop(); return; }
    const r = new (make())();
    r.lang = "en-IN";
    r.onresult = e => onText(e.results[0][0].transcript);
    r.onend = () => setOn(false);
    r.onerror = () => setOn(false);
    rec.current = r; r.start(); setOn(true);
  };
  return { can, on, toggle };
}

/** Sending a request, once: the same client id is used again if the first try did not reach us. */
function useAsk() {
  const { to, key, base, reload } = useGuest();
  const router = useRouter();
  const id = useRef(uid());
  const s = useSave();
  const ask = (type: string, text: string, photo?: File | null, place?: GeolocationCoordinates | null) => s.save(async () => {
    const f = new FormData();
    f.append("type", type); f.append("client_id", id.current); f.append("text", text);
    if (photo) f.append("file", photo);
    if (place) { f.append("lat", String(place.latitude)); f.append("lng", String(place.longitude)); }
    const r = await call<GuestRequest>(to("/requests"), { form: f, key });
    reload();
    router.replace(`${base}/help/${r.id}`);
  });
  return { ...s, ask };
}
const whereAmI = () => new Promise<GeolocationCoordinates | null>(done => {
  if (!navigator.geolocation) { done(null); return; }
  const stop = window.setTimeout(() => done(null), 6000);
  navigator.geolocation.getCurrentPosition(p => { window.clearTimeout(stop); done(p.coords); }, () => { window.clearTimeout(stop); done(null); }, { enableHighAccuracy: true, timeout: 6000 });
});

export function HelpPage() {
  const { home, base } = useGuest();
  const [text, setText] = useState("");
  const [photo, setPhoto] = useState<File | null>(null);
  const a = useAsk();
  const mic = useSpeech(t => setText(x => (x ? `${x} ${t}` : t)));
  const other = home.request_types.find(r => r.icon === "message") ?? home.request_types.at(-1);
  const live = home.live_request;
  const sos = home.emergency_phone;
  // The call starts from the link itself; meanwhile we tell the team and send the place, if the guest allows it.
  const emergency = async () => a.ask("emergency", "Emergency. The guest is calling now.", null, await whereAmI());
  return (
    <>
      <main className={c.main}>
        <div className={c.pad} style={{ gap: 20 }}>
          <div className={c.between}><h1 className={c.h1}>What do you need?</h1><Link href={`${base}/requests`} className={c.link} style={{ whiteSpace: "nowrap" }}>Your requests</Link></div>
          {live && <Link href={`${base}/help/${live.id}`} className={c.solid}><span className={c.solidIcon}><Icon name={live.icon} /></span><span className={c.grow}><b className={c.b}>{requestTitle(live)}</b><small>{requestLine(live, home.business.timezone)}</small></span><CaretRight size={18} weight="bold" aria-hidden /></Link>}
          <div className={c.grid3}>{home.request_types.map(r => <Link key={r.key} href={`${base}/help/new/${r.key}`} className={c.ask}><Icon name={r.icon} size={27} />{r.label}</Link>)}</div>
          {other && (
            <form className={c.tight} onSubmit={e => { e.preventDefault(); a.ask(other.key, text, photo); }}>
              <label className={c.field} htmlFor="tell">Or just tell us</label>
              <div className={c.row} style={{ alignItems: "flex-end", gap: 8 }}>
                <textarea id="tell" className={c.input} rows={1} style={{ minHeight: 52 }} value={text} maxLength={1000} onChange={e => setText(e.target.value)} />
                {mic.can && <button type="button" className={c.round} data-look={mic.on ? "solid" : "sand"} aria-pressed={mic.on} aria-label={mic.on ? "Stop listening" : "Speak"} onClick={mic.toggle}><Microphone size={20} aria-hidden /></button>}
                {text.trim() || photo ? <button type="submit" className={c.round} data-look="solid" aria-label="Send" disabled={a.busy}><PaperPlaneTilt size={20} weight="fill" aria-hidden /></button> : <PhotoButton label="Add a photo" className={c.round} onPick={setPhoto}><Camera size={20} /></PhotoButton>}
              </div>
              {photo && <p className={c.m}>Photo added. <button type="button" className={c.tint} onClick={() => setPhoto(null)}>Remove</button></p>}
            </form>
          )}
          <ErrorNote>{a.error}</ErrorNote>
          {sos && <a href={`tel:${sos}`} className={c.sos} onClick={emergency}><Siren size={26} aria-hidden /><span className={c.grow}><b className={c.b}>Emergency</b><small>Calls us and shares your location</small></span><Phone size={21} aria-hidden /></a>}
        </div>
      </main>
      <Tabs on="help" />
    </>
  );
}

export function NewRequest({ type }: { type: string }) {
  const { home, base } = useGuest();
  const [text, setText] = useState("");
  const [photo, setPhoto] = useState<File | null>(null);
  const a = useAsk();
  const mic = useSpeech(t => setText(x => (x ? `${x} ${t}` : t)));
  const r = home.request_types.find(x => x.key === type);
  if (!r) return <main className={c.main}><Bar title="Help" back={`${base}/help`} /><p className={c.pad}>This kind of request is not open. Please pick another one.</p></main>;
  return (
    <main className={c.main}>
      <Bar title={r.label} back={`${base}/help`} />
      <form className={c.main} onSubmit={e => { e.preventDefault(); a.ask(type, text, photo); }}>
        <div className={c.pad} style={{ paddingTop: 12 }}>
          <h2 className={c.h1}>Tell us a little more</h2>
          <label className={c.field}>What is it, and where?<textarea className={c.input} autoFocus value={text} maxLength={1000} onChange={e => setText(e.target.value)} /></label>
          <div className={c.row}>
            <PhotoButton label="Add a photo" className={`${c.btn} ${c.small}`} onPick={setPhoto}><Camera size={18} />{photo ? "Change the photo" : "Add a photo"}</PhotoButton>
            {mic.can && <button type="button" className={`${c.btn} ${c.small}`} data-look={mic.on ? undefined : "plain"} aria-pressed={mic.on} onClick={mic.toggle}><Microphone size={18} aria-hidden />{mic.on ? "Listening" : "Speak"}</button>}
          </div>
          {photo && <p className={c.m}>Photo added. <button type="button" className={c.tint} onClick={() => setPhoto(null)}>Remove</button></p>}
          <ErrorNote>{a.error}</ErrorNote>
        </div>
        <div className={c.foot}><button type="submit" className={c.btn} disabled={a.busy || (!text.trim() && !photo)}>{a.busy ? "Sending" : "Send to the team"}</button></div>
      </form>
    </main>
  );
}

export function Chat({ messages, me, tz }: { messages: Message[]; me: "guest" | "staff"; tz: string }) {
  return (
    <div className={c.chat} role="log" aria-label="Messages">
      {messages.map(m => (
        <div key={m.id} className={c.msg} data-side={m.side === "note" ? "note" : m.side === me ? "me" : "them"}>
          <div>{m.photo && <Photo src={m.photo} alt="Photo in the chat" />}{m.body}</div>
          {m.side !== "note" && <small>{m.side === me ? "" : `${m.author ?? "Team"}, `}{at(m.at, tz)}</small>}
        </div>
      ))}
    </div>
  );
}
export function WriteBar({ to: name, send, busy }: { to: string; send: (text: string, photo: File | null) => Promise<void>; busy: boolean }) {
  const [text, setText] = useState("");
  const go = async (photo: File | null) => { await send(text, photo); setText(""); };
  return (
    <form className={c.write} onSubmit={e => { e.preventDefault(); if (text.trim()) go(null); }}>
      <PhotoButton label="Add a photo" className={c.round} onPick={go} disabled={busy}><ImageIcon size={20} /></PhotoButton>
      <textarea rows={1} aria-label={`Message ${name}`} placeholder={`Message ${name}`} value={text} maxLength={1000} onChange={e => setText(e.target.value)} />
      <button type="submit" className={c.round} data-look="solid" aria-label="Send" disabled={busy || !text.trim()}><PaperPlaneTilt size={20} weight="fill" aria-hidden /></button>
    </form>
  );
}

export function RequestPage({ id }: { id: string }) {
  const { to, key, base, home } = useGuest();
  const path = to(`/requests/${encodeURIComponent(id)}`);
  const { data: r, error, load, setData } = useLoad<GuestRequest>(path, key, 5000);
  const s = useSave();
  const end = useRef<HTMLDivElement>(null);
  const count = r?.messages?.length ?? 0;
  useEffect(() => { if (count > 2) end.current?.scrollIntoView({ block: "end" }); }, [count]);
  if (error) return <Failed error={error} retry={load} />;
  if (!r) return <Loading rows={[44, 170, 60, 60]} />;
  const tz = home.business.timezone;
  const reached = r.stage === "check" ? 2 : STAGES.findIndex(x => x[0] === r.stage);
  const mins = minutesLeft(r);
  const who = r.helper?.name;
  const send = (text: string, photo: File | null) => s.save(async () => {
    const f = new FormData(); f.append("text", text); if (photo) f.append("file", photo);
    setData(await call<GuestRequest>(`${path}/messages`, { form: f, key }));
  });
  const answer = (fixed: boolean) => s.save(async () => setData(await call<GuestRequest>(`${path}/answer`, { json: { fixed }, key })));
  const head = r.cancelled ? "This was closed" : r.stage === "done" ? "All done" : r.stage === "check" ? "Is it fixed now?" : r.stage === "on_way" ? (mins ? `${plural(mins, "minute")} away` : "Almost there") : r.stage === "accepted" ? `${who ?? "The team"} has this` : r.held ? "We have your request" : "We are calling the team";
  const due = r.stage === "received" ? r.accept_by : r.stage === "accepted" ? r.fix_by : null;
  const sub = r.stage === "check" ? `${who ?? "The team"} says it is done.` : r.stage === "on_way" ? `${who ?? "The team"} is coming to you` : r.stage === "done" ? requestLine(r, tz) : [r.stage === "received" ? requestLine(r, tz) : null, due && !r.held ? `We aim to ${r.stage === "received" ? "answer" : "finish"} by ${at(due, tz)}` : null].filter(Boolean).join(". ");
  return (
    <main className={c.main}>
      <Bar title={requestTitle(r, true)} back={`${base}/help`} />
      <div className={c.pad} style={{ paddingTop: 4 }}>
        <section className={`${c.card} ${c.stack}`} aria-live="polite">
          <div className={c.between}><div><h2 className={`${c.h1} ${c.h1sm}`}>{head}</h2>{sub && <p className={c.m} style={{ marginTop: 3 }}>{sub}</p>}</div>
            {(r.emergency_phone ?? home.business.phone) && <a href={`tel:${r.emergency_phone ?? home.business.phone}`} className={c.round} data-look="solid" aria-label="Call us"><Phone size={20} aria-hidden /></a>}</div>
          {!r.cancelled && <ol className={c.marks}>{STAGES.map(([k, l], i) => <li key={k} data-state={i < reached || r.stage === "done" || (i === reached && r.stage !== "on_way") ? "done" : i === reached ? "now" : "next"}>{l}</li>)}</ol>}
          {r.stage === "check" && <div className={c.row}><button type="button" className={c.btn} disabled={s.busy} onClick={() => answer(true)}>Yes, thank you</button><button type="button" className={c.btn} data-look="plain" disabled={s.busy} onClick={() => answer(false)}>No, not yet</button></div>}
        </section>
        <Chat messages={r.messages ?? []} me="guest" tz={tz} />
        <ErrorNote>{s.error}</ErrorNote>
        <div ref={end} />
      </div>
      {r.stage !== "done" && !r.cancelled ? <WriteBar to={who ?? "the team"} send={send} busy={s.busy} /> : <div className={c.foot}><Link href={`${base}/help`} className={c.btn} data-look="sand">Ask for something else</Link></div>}
    </main>
  );
}

function orderPill(o: Order) {
  if (o.refund_status) return <span className={c.pill} data-tone="warn">{o.refund_status === "done" ? "Refunded" : "Refund coming"}</span>;
  if (o.status === "paid") return <span className={c.pill} data-tone={o.progress === "delivered" || !o.helper ? "ok" : "warn"}>{o.progress === "delivered" ? "Done" : o.progress === "on_way" ? "On the way" : o.helper ? "Preparing" : "Paid"}</span>;
  if (o.status === "awaiting_payment") return <span className={c.pill} style={{ background: "var(--act)", color: "var(--on-act)", fontSize: 14, padding: "9px 15px" }}>Pay</span>;
  return <span className={c.pill}>{o.status === "awaiting_approval" ? "Checking" : o.status === "declined" ? "Not possible" : "Closed"}</span>;
}
export function RequestsPage() {
  const { to, key, base, home } = useGuest();
  const { data, error, load } = useLoad<{ now: GuestRequest[]; extras: Order[]; done: GuestRequest[] }>(to("/requests"), key, 15000);
  const tz = home.business.timezone;
  if (error) return <Failed error={error} retry={load} />;
  const row = (r: GuestRequest) => <Row key={r.id} href={`${base}/help/${r.id}`} icon={<span className={c.dot}><Icon name={r.icon} /></span>} title={requestTitle(r)} note={requestLine(r, tz)} right={<span className={c.pill} data-tone={r.cancelled ? undefined : TONE[r.stage]}>{r.cancelled ? "Closed" : STAGE_WORD[r.stage]}</span>} />;
  const order = (o: Order) => {
    const x = o.items[0];
    const when = o.wanted_on === home.trip.tonight ? "Tonight" : o.wanted_on ? day(o.wanted_on) : null;
    const note = o.status === "awaiting_payment" ? `Not paid yet, ${rupees(o.amount)}` : [[when, clock(x.ready_time)].filter(Boolean).join(" "), o.helper].filter(Boolean).join(", ") || rupees(o.amount);
    return <Row key={o.id} href={`${base}/order/${o.id}`} icon={<span className={c.dot}><Icon name={groupIcon({ name: x.name, group: x.category ?? "" })} /></span>} title={o.items.length > 1 ? `${x.name} and ${o.items.length - 1} more` : x.name} note={note} right={orderPill(o)} />;
  };
  const none = data && !data.now.length && !data.extras.length && !data.done.length;
  return (
    <>
      <main className={c.main}>
        <Bar title="Your requests" back={`${base}/help`} />
        {!data ? <Loading rows={[60, 60, 60, 60]} /> : none ? <div className={c.pad}><p className={c.lead}>You have not asked for anything yet.</p><Link className={c.btn} href={`${base}/help`}>Ask for something</Link></div> : (
          <div className={c.pad} style={{ paddingTop: 6, gap: 20 }}>
            {data.now.length > 0 && <section className={c.tight}><h2 className={c.h2}>Now</h2><div className={c.list}>{data.now.map(row)}</div></section>}
            {data.extras.length > 0 && <section className={c.tight}><h2 className={c.h2}>Your extras</h2><div className={c.list}>{data.extras.map(order)}</div></section>}
            {data.done.length > 0 && <section className={c.tight}><h2 className={c.h2}>Done</h2><div className={c.list}>{data.done.map(row)}</div></section>}
          </div>
        )}
      </main>
      <Tabs on="help" />
    </>
  );
}
