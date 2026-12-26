"use client";
// Check-in in the guest app: IDs for everyone, the indemnity, the last details, the balance. Each step saves on its own, so a
// guest can stop and come back. Default signature = typed name + today's date; the finger pad only when the business chose it.
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { motion, useScroll } from "framer-motion";
import { CaretDown, CheckCircle, DownloadSimple, ShieldCheck } from "@phosphor-icons/react";
import { API, call, day, plural, rupees, toPath, type Home } from "@/lib/guestApp";
import { saveBlob } from "@/lib/download";
import type { Option } from "@/components/ops/guestform/PersonFields";
import { useGuest } from "./GuestApp";
import { PersonPage } from "./IdForm";
import { Bar, Done, ErrorNote, Failed, Loading, Slide, SPRING, personHue, useLoad, useSave } from "./kit";
import c from "./guest.module.css";

type Mode = "off" | "ask" | "req";
interface Question { id: string; label: string; kind: "text" | "yesno" | "choice" | "date"; options: string[]; required: boolean }
interface Traveller { n: number; name: string | null; id_label: string | null; ending: string | null; done: boolean }
export interface CheckinData {
  steps: Home["checkin"]["steps"]; done: number; total: number; people: Traveller[]; money: Home["money"]; deposit: number | null;
  form: { token: string; id_types: Option[]; countries: string[]; no_visa_needed: string[]; visa_types: Option[]; consent: { version: string; text: string }; guest_from_abroad: boolean;
    form: { age: Mode; emergency: Mode; food: Mode; requests: Mode; questions: Question[]; rules_url: string } } | null;
  indemnity: { title: string; clauses: { icon: string; title: string; text: string }[]; sign_with: "name" | "draw"; sha: string; signed_at: string | null; signed_name: string | null; signature: string | null } | null;
}
const PATH = { ids: "", sign: "/sign", details: "/details", balance: "/pay" } as const;

export function CheckIn({ step, person }: { step?: string; person?: string }) {
  const { to, key, base, reload } = useGuest();
  const router = useRouter();
  const { data, error, load, setData } = useLoad<CheckinData>(to("/checkin"), key);
  if (error) return <Failed error={error} retry={load} />;
  if (!data) return <Loading rows={[44, 60, 168, 64, 64]} />;
  const here = `${base}/checkin`;
  const next = (d: CheckinData) => {
    setData(d); reload();
    const s = d.steps.find(x => !x.done);
    router.push(`${here}${PATH[s?.key ?? "balance"]}`);   // nothing left: that page says so
  };
  const p = { data, next, here, save: setData, load };
  if (step === "person" && data.form) return <PersonPage {...p} n={Number(person)} />;
  if (step === "sign") return <SignPage {...p} />;
  if (step === "details" && data.form) return <DetailsPage {...p} />;
  if (step === "pay") return <PayPage {...p} />;
  if (!data.steps.some(s => s.key === "ids")) return data.indemnity ? <SignPage {...p} /> : <PayPage {...p} />;
  return <PeoplePage {...p} />;
}
export interface StepProps { data: CheckinData; here: string; next: (d: CheckinData) => void; save: (d: CheckinData) => void; load: () => Promise<void> }

function Head({ data, on, title, back }: { data: CheckinData; on: string; title: string; back: string }) {
  const i = data.steps.findIndex(s => s.key === on);
  return (
    <>
      <Bar title={title} back={back} right={<span className={c.m} style={{ fontWeight: 600 }}>Step {i + 1} of {data.total}</span>} />
      <div className={c.seg} aria-hidden>{data.steps.map((s, n) => <i key={s.key} data-on={s.done || n <= i} />)}</div>
    </>
  );
}

function PeoplePage({ data, here, next }: StepProps) {
  const { home, base } = useGuest();
  const todo = data.people.find(p => !p.done);
  const first = (p: Traveller) => p.name?.split(" ")[0];
  const label = todo ? (first(todo) ? `Add ${first(todo)}'s ID` : `Add traveller ${todo.n + 1}`) : "Continue";
  const sent = data.steps.find(s => s.key === "details")?.done;
  return (
    <main className={c.main}>
      <Head data={data} on="ids" title="Check-in" back={base} />
      <div className={c.pad} style={{ paddingTop: 20, gap: 22 }}>
        <div className={c.tight}><h2 className={c.h1}>Who is {home.business.is_trip ? "travelling" : "staying"}?</h2>
          <p className={c.lead}>{home.features.scan_ids ? `One ID for each of the ${data.people.length}. Take a photo and we fill in the rest.` : `We need an ID for ${plural(data.people.length, "guest")}.`}</p></div>
        <ul className={c.list}>
          {data.people.map(p => {
            const name = p.name || `Traveller ${p.n + 1}`;
            const inner = <><span className={c.dot} data-hue={personHue(p.n)}>{name[0]}</span><span className={c.grow}><span className={c.b} style={{ display: "block" }}>{name}</span><span className={c.m}>{p.done ? `${p.id_label} ending ${p.ending}` : p.n === 0 ? "You, main guest" : "ID needed"}</span></span>
              {p.done ? <CheckCircle size={26} weight="fill" className={c.good} aria-label="Done" /> : <span className={`${c.btn} ${c.small}`} data-look="sand">Add ID</span>}</>;
            return <li key={p.n}>{sent ? <div className={c.item}>{inner}</div> : <Link className={c.item} href={`${here}/person/${p.n}`}>{inner}</Link>}</li>;
          })}
        </ul>
      </div>
      <div className={c.foot}>{todo
        ? <Link className={c.btn} href={`${here}/person/${todo.n}`}>{label}</Link>
        : <button type="button" className={c.btn} onClick={() => next(data)}>{label}</button>}</div>
    </main>
  );
}

/** The business's own paper, shown as one: what it is about, every section in full, and the signature at the end. Reading comes
 *  first; the slide appears when the signature line is on the screen (Open UI: Airbnb's review button, CRED's slide). */
function SignPage({ data, here, next, save }: StepProps) {
  const { to, key, home, base, reload } = useGuest();
  const d = data.indemnity;
  const { trip: t, business: b } = home;
  const [name, setName] = useState(data.people[0]?.name ?? "");
  const [strokes, setStrokes] = useState<[number, number][][]>([]);
  const [today, setToday] = useState("");
  const [state, setState] = useState<"idle" | "busy" | "done">("idle");
  const [atEnd, setAtEnd] = useState(false);
  const [fresh, setFresh] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  const s = useSave(), copy = useSave();
  const { scrollYProgress } = useScroll();
  useEffect(() => setToday(new Date().toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: b.timezone })), [b.timezone]);
  useEffect(() => {
    if (!end.current) return;
    const o = new IntersectionObserver(([e]) => { if (e.isIntersecting) setAtEnd(true); }, { rootMargin: "0px 0px -90px 0px" });
    o.observe(end.current);
    return () => o.disconnect();
  }, []);
  if (!d) return null;
  const draw = d.sign_with === "draw";
  const n = t.guests;
  const ready = name.trim().length > 1 && (!draw || !!toPath(strokes));
  const sign = async () => {
    setState("busy"); s.setError(null);
    try {
      const out = await call<CheckinData>(to("/sign"), { json: { name: name.trim(), sha: d.sha, agreed: true, signature: draw ? toPath(strokes) : null }, key });
      setState("done");
      window.setTimeout(() => { setFresh(true); save(out); reload(); }, 750);
    } catch (e) { setState("idle"); s.setError((e as Error).message); }
  };
  const keep = () => copy.save(async () => {
    const r = await fetch(`${API}${to("/agreement.pdf")}`, { headers: key ? { "X-Guest-Key": key } : {} });
    if (!r.ok) throw new Error((await r.json().catch(() => null))?.detail ?? "The copy did not open. Please try again.");
    await saveBlob(await r.blob(), `${d.title}.pdf`);
  });
  const signedOn = d.signed_at && new Date(d.signed_at).toLocaleString("en-GB", { day: "numeric", month: "long", year: "numeric", hour: "numeric", minute: "2-digit", hour12: true, timeZone: b.timezone });
  const facts: [string, string][] = [[b.is_trip ? "Trip" : "Stay", `${day(t.check_in)} to ${day(t.check_out)}`], [b.unit.charAt(0).toUpperCase() + b.unit.slice(1), t.unit ?? "To be confirmed"], ["Main guest", data.people[0]?.name ?? t.first_name], ["Covers", n > 1 ? `All ${n} guests` : "You"]];
  return (
    <main className={c.main}>
      <Head data={data} on="sign" title="Read and sign" back={data.people.length && data.steps[0].key === "ids" ? here : base} />
      {!signedOn && <motion.div aria-hidden style={{ scaleX: scrollYProgress, transformOrigin: "0 0", height: 3, background: "var(--primary)", position: "sticky", top: 0, zIndex: 3 }} />}
      <div className={c.desk}>
        <article className={c.paper}>
          <p className={c.m} style={{ fontWeight: 600 }}>{b.name}</p>
          <h2 className={c.h1} style={{ marginTop: 6 }}>{d.title}</h2>
          <dl className={c.facts} style={{ marginTop: 20 }}>{facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
          <ol className={c.clauses}>{d.clauses.map((x, i) => <li key={i}><div><h3 className={c.b}>{x.title}</h3>{x.text.split("\n").filter(l => l.trim()).map((l, k) => <Point key={k} line={l.trim()} />)}</div></li>)}</ol>
          <div ref={end} className={c.stack} style={{ marginTop: 32, gap: 20 }}>
            {signedOn ? (
              <>{d.signature && <svg viewBox="0 0 350 150" height="80" style={{ alignSelf: "flex-start" }} role="img" aria-label="Signature"><path d={d.signature} fill="none" stroke="var(--ink)" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" /></svg>}
                <motion.div role="status" className={c.stamp} style={{ alignSelf: "flex-start" }} initial={fresh ? { scale: 1.35, rotate: -7, opacity: 0 } : false} animate={{ scale: 1, rotate: -2, opacity: 1 }} transition={SPRING}><CheckCircle size={26} weight="fill" aria-hidden /><span>Signed by {d.signed_name}<small>{signedOn}</small></span></motion.div></>
            ) : (
              <>
                {draw && <Pad strokes={strokes} set={setStrokes} />}
                <label className={c.field} style={{ gap: 2, color: "var(--muted)" }}>Signed by, full name<input className={c.signLine} value={name} onChange={e => setName(e.target.value)} autoComplete="name" maxLength={80} /></label>
                <div><p className={c.m}>Date</p><p className={c.b}>{today}</p></div>
              </>
            )}
          </div>
        </article>
        <div className={c.stack} style={{ padding: "16px 8px 0", gap: 10 }}><ErrorNote>{s.error ?? copy.error}</ErrorNote>
          {!signedOn && atEnd && <p className={c.m} style={{ textAlign: "center" }}>By sliding, you agree to this paper{n > 1 ? ` for all ${n} guests` : ""}.</p>}</div>
      </div>
      <div className={c.foot}>{signedOn
        ? <><button type="button" className={c.btn} data-look="sand" onClick={keep} disabled={copy.busy}><DownloadSimple size={20} aria-hidden />{copy.busy ? "Making it" : "Save a copy"}</button><button type="button" className={c.btn} onClick={() => next(data)}>Continue</button></>
        : atEnd ? <Slide label={ready ? "Slide to sign" : draw ? "Sign above first" : "Write your name first"} off={!ready} state={state} onDone={sign} />
        : <button type="button" className={c.btn} data-look="sand" style={{ minHeight: 62, borderRadius: 999 }} onClick={() => window.scrollBy({ top: window.innerHeight * 0.75, behavior: "smooth" })}>Keep reading<CaretDown size={18} weight="bold" aria-hidden /></button>}</div>
    </main>
  );
}

/** "a. ..." and "ii. ..." the way a lawyer sets them: the mark in its own column, the words beside it. */
function Point({ line }: { line: string }) {
  const m = /^((?:[a-z]|[ivx]+)[.)]|\([a-z]\))\s+(.+)$/.exec(line);
  if (!m) return <p>{line}</p>;
  return <p data-deep={/^(?:i{1,3}|iv|vi{0,3}|ix)[.)]$/.test(m[1]) ? 2 : 1}><span>{m[1]}</span><span>{m[2]}</span></p>;
}

/** Drawn on a 350 x 150 sheet whatever the phone's width, so the saved line looks the same everywhere. */
function Pad({ strokes, set }: { strokes: [number, number][][]; set: (f: (s: [number, number][][]) => [number, number][][]) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const down = useRef(false);
  const at = (e: React.PointerEvent): [number, number] => {
    const r = box.current!.getBoundingClientRect();
    return [Math.max(0, Math.min(350, ((e.clientX - r.left) / r.width) * 350)), Math.max(0, Math.min(150, ((e.clientY - r.top) / r.height) * 150))];
  };
  return (
    <div className={c.tight}>
      <div className={c.between}><span style={{ fontSize: 14, fontWeight: 600 }}>Sign with your finger</span><button type="button" className={c.link} onClick={() => set(() => [])} disabled={!strokes.length}>Clear</button></div>
      <div ref={box} className={c.pad2} role="img" aria-label={strokes.length ? "Your signature" : "Empty signature box"}
        onPointerDown={e => { down.current = true; e.currentTarget.setPointerCapture(e.pointerId); const p = at(e); set(s => [...s, [p]]); }}
        onPointerMove={e => { if (!down.current) return; const p = at(e); set(s => [...s.slice(0, -1), [...s[s.length - 1], p]]); }}
        onPointerUp={() => { down.current = false; }} onPointerCancel={() => { down.current = false; }}>
        <svg viewBox="0 0 350 150" preserveAspectRatio="none" aria-hidden><path d="M22 118h306" stroke="var(--rest)" strokeWidth="1.5" /><path d={toPath(strokes)} fill="none" stroke="var(--primary)" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" /></svg>
      </div>
    </div>
  );
}

function DetailsPage({ data, here, next }: StepProps) {
  const { to, key } = useGuest();
  const f = data.form!, q = f.form;
  const [v, setV] = useState({ emergency_name: "", emergency_phone: "", food: "", requests: "" });
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [agreed, setAgreed] = useState(false);
  const s = useSave();
  const missing = data.people.filter(p => !p.done).length;
  const done = data.steps.find(x => x.key === "details")?.done;
  const on = (k: keyof typeof v) => (e: { target: { value: string } }) => setV(x => ({ ...x, [k]: e.target.value }));
  const mark = (m: Mode) => (m === "ask" ? <small>If you want to</small> : null);
  const submit = () => s.save(async () => next(await call<CheckinData>(to("/details"), {
    json: { ...v, answers, agreed, signed_name: data.indemnity?.signed_name || data.people[0]?.name || "", consent_version: f.consent.version }, key })));
  return (
    <main className={c.main}>
      <Head data={data} on="details" title="Last details" back={here} />
      <form className={c.main} onSubmit={e => { e.preventDefault(); submit(); }}>
        <div className={c.pad} style={{ paddingTop: 20 }}>
          <h2 className={c.h1}>{done ? "We have your details" : "Anything we should know?"}</h2>
          {done ? <p className={c.lead}>To change something, message us and we will do it for you.</p> : missing > 0 ? (
            <><p className={c.lead}>{plural(missing, "guest")} still {missing === 1 ? "needs" : "need"} an ID. Add {missing === 1 ? "it" : "them"} first, then come back here.</p><Link className={c.btn} href={here}>Add IDs</Link></>
          ) : (
            <>
              {q.emergency !== "off" && <fieldset className={c.stack} style={{ border: 0 }}><legend className={c.b} style={{ paddingBottom: 8 }}>Someone at home we can call in an emergency</legend>
                <label className={c.field}>Name{mark(q.emergency)}<input className={c.input} value={v.emergency_name} onChange={on("emergency_name")} required={q.emergency === "req"} /></label>
                <label className={c.field}>Phone number{mark(q.emergency)}<input className={c.input} type="tel" value={v.emergency_phone} onChange={on("emergency_phone")} required={q.emergency === "req"} /></label></fieldset>}
              {q.food !== "off" && <label className={c.field}>Food: allergies, vegetarian, Jain{mark(q.food)}<input className={c.input} value={v.food} onChange={on("food")} required={q.food === "req"} /></label>}
              {q.questions.map(x => (
                <div key={x.id} className={c.field}><span id={`q-${x.id}`}>{x.label}</span>{!x.required && <small>If you want to</small>}
                  {x.kind === "yesno" || x.kind === "choice" ? (
                    <div role="radiogroup" aria-labelledby={`q-${x.id}`} className={c.row} style={{ flexWrap: "wrap", gap: 8 }}>
                      {(x.kind === "yesno" ? ["Yes", "No"] : x.options).map(o => <button key={o} type="button" role="radio" aria-checked={answers[x.id] === o} className={c.chip} onClick={() => setAnswers(a => ({ ...a, [x.id]: o }))}>{o}</button>)}
                    </div>
                  ) : <input aria-labelledby={`q-${x.id}`} className={c.input} type={x.kind === "date" ? "date" : "text"} value={answers[x.id] ?? ""} required={x.required} onChange={e => setAnswers(a => ({ ...a, [x.id]: e.target.value }))} />}
                </div>
              ))}
              {q.requests !== "off" && <label className={c.field}>Special requests{mark(q.requests)}<textarea className={c.input} value={v.requests} onChange={on("requests")} required={q.requests === "req"} /></label>}
              <label className={c.check}><input type="checkbox" checked={agreed} onChange={e => setAgreed(e.target.checked)} /><span>{f.consent.text}{q.rules_url && <> <a href={q.rules_url} target="_blank" rel="noreferrer" className={c.tint} style={{ textDecoration: "underline" }}>House rules</a></>}</span></label>
              <ErrorNote>{s.error}</ErrorNote>
            </>
          )}
        </div>
        {(done || missing === 0) && <div className={c.foot}>{done ? <button type="button" className={c.btn} onClick={() => next(data)}>Continue</button> : <button type="submit" className={c.btn} disabled={s.busy || !agreed}>{s.busy ? "Sending" : "Send my details"}</button>}</div>}
      </form>
    </main>
  );
}

function PayPage({ data, load }: StepProps) {
  const { to, key, base, home, reload } = useGuest();
  const back = useSearchParams().get("paid") === "1";
  const s = useSave();
  const { total, paid, owed } = data.money;
  // Back from Razorpay: their message to us can take a few seconds. Ask again for a minute, then stop.
  const [tries, setTries] = useState(0);
  const waiting = back && owed > 0 && tries < 20;
  useEffect(() => {
    if (!waiting) return;
    const t = window.setTimeout(async () => { await load(); await reload(); setTries(n => n + 1); }, 3000);
    return () => window.clearTimeout(t);
  }, [waiting, tries, load, reload]);
  const pay = () => s.save(async () => { window.location.assign((await call<{ url: string }>(to("/pay"), { method: "POST", key })).url); });
  return (
    <main className={c.main}>
      <Head data={data} on="balance" title="Balance" back={base} />
      <div className={c.pad} style={{ paddingTop: 20 }}>
        {owed <= 0 ? (
          <><div style={{ height: "10dvh" }} aria-hidden /><Done party={data.done === data.total ? `haip.set.${home.trip.id}` : undefined} /><h2 className={`${c.h1} ${c.center}`}>{data.done === data.total ? "You are all set" : "All paid. Thank you"}</h2><p className={`${c.lead} ${c.center}`}>{data.done === data.total ? `See you soon, ${home.trip.first_name}.` : "There is a little left to finish in your check-in."}</p></>
        ) : (
          <><div className={c.tight}><h2 className={c.h1}>{waiting ? "Checking your payment" : "Balance to pay"}</h2>
            {waiting ? <p className={c.lead} role="status">This takes a few seconds. You can close this page, we will send the receipt on WhatsApp.</p> : <p className={`${c.h1} ${c.num}`} style={{ fontSize: 52, marginTop: 10 }}>{rupees(owed)}</p>}</div>
            <dl className={`${c.list} ${c.num}`}>
              <div className={c.between} style={{ padding: "14px 0" }}><dt className={c.lead}>Total with extras</dt><dd className={c.b}>{rupees(total)}</dd></div>
              <div className={c.between} style={{ padding: "14px 0" }}><dt className={c.lead}>Paid so far</dt><dd className={c.b}>{rupees(paid)}</dd></div>
            </dl></>
        )}
        {data.deposit !== null && <p className={c.row} style={{ alignItems: "flex-start" }}><span className={c.tint}><ShieldCheck size={22} aria-hidden /></span><span className={c.m}>The {rupees(data.deposit)} security deposit is separate. We hold it and return it after your {home.business.booking}.</span></p>}
        <ErrorNote>{s.error}</ErrorNote>
      </div>
      <div className={c.foot}>{owed > 0 ? <button type="button" className={c.btn} disabled={s.busy || waiting} onClick={pay}>{s.busy ? "Opening" : `Pay ${rupees(owed)}`}</button> : <Link href={data.done === data.total ? base : `${base}/checkin`} className={c.btn}>{data.done === data.total ? "Back to home" : "Finish check-in"}</Link>}</div>
    </main>
  );
}
