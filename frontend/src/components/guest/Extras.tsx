"use client";
// The extras shop, one extra, and what happened to the ones already bought. The basket lives on this phone for this visit only.
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AnimatePresence, motion } from "framer-motion";
import { CaretLeft, Check, Clock, Minus, Plus } from "@phosphor-icons/react";
import { at, call, clock, day, orderSteps, plural, rupees, type Offer, type Order } from "@/lib/guestApp";
import { groupIcon, Tabs, useGuest } from "./GuestApp";
import { Done, ErrorNote, Failed, Icon, Loading, Photo, Problem, Roll, Sheet, SPRING, Steps, useLoad, useSave } from "./kit";
import c from "./guest.module.css";

type Pick = { quantity: number; wanted_on: string | null };
type Basket = Record<string, Pick>;
const groupOf = (o: Offer) => o.group || "More";   // the business writes its own groups

function useBasket() {
  const { token } = useGuest();
  const name = `haip.guest.basket.${token}`;
  const [basket, set] = useState<Basket>({});
  useEffect(() => { try { set(JSON.parse(sessionStorage.getItem(name) ?? "{}")); } catch { /* an empty basket is fine */ } }, [name]);
  const save = useCallback((b: Basket) => { set(b); try { sessionStorage.setItem(name, JSON.stringify(b)); } catch { /* private mode */ } }, [name]);
  return { basket, save };
}
function useOrder() {
  const { to, key, base } = useGuest();
  const router = useRouter();
  const s = useSave();
  const { save: keep } = useBasket();
  const order = (b: Basket) => s.save(async () => {
    const items = Object.entries(b).map(([addon_id, p]) => ({ addon_id, ...p }));
    const r = await call<{ pay: Order | null; request: Order | null }>(to("/orders"), { json: { items }, key });
    keep({});
    if (r.pay?.pay_url) window.location.assign(r.pay.pay_url);
    else router.push(`${base}/order/${(r.pay ?? r.request)!.id}`);
  });
  return { ...s, order };
}
const each = (o: Offer) => (o.unit && o.unit !== "once" ? ` ${o.unit}` : "");

const NIGHTS = ["First", "Second", "Third", "Fourth", "Fifth", "Sixth", "Seventh"];
const isEvening = (o: Offer) => o.group.toLowerCase().startsWith("evening");
function Days({ o, value, set }: { o: Offer; value: string | null; set: (d: string) => void }) {
  const { home } = useGuest();
  const evening = isEvening(o);
  return (
    <div className={c.stack} style={{ gap: 10 }}><p className={c.b} id={`when-${o.id}`}>Which {evening ? "evening" : "day"}?</p>
      <div role="radiogroup" aria-labelledby={`when-${o.id}`} className={c.row} style={{ gap: 10, flexWrap: "wrap" }}>
        {o.days.map((d, i) => <button key={d} type="button" role="radio" aria-checked={value === d} className={c.day} onClick={() => set(d)}><b className={c.b}>{day(d)}</b><span className={c.m} style={{ display: "block" }}>{d === home.trip.tonight ? "Tonight" : NIGHTS[i] ? `${NIGHTS[i]} ${evening ? "night" : "day"}` : ""}</span></button>)}
      </div></div>
  );
}
function Count({ value, max, set }: { value: number; max: number; set: (n: number) => void }) {
  return <div className={c.row}><button type="button" className={c.round} aria-label="One less" disabled={value <= 1} onClick={() => set(value - 1)}><Minus size={18} weight="bold" aria-hidden /></button><b className={c.b} aria-live="polite" style={{ minWidth: 24, textAlign: "center", fontSize: 20 }}><Roll>{String(value)}</Roll></b><button type="button" className={c.round} aria-label="One more" disabled={value >= max} onClick={() => set(value + 1)}><Plus size={18} weight="bold" aria-hidden /></button></div>;
}

export function ExtrasPage() {
  const { to, key, base } = useGuest();
  const { data, error, load } = useLoad<{ offers: Offer[]; orders: Order[] }>(to("/extras"), key);
  const [group, setGroup] = useState("all");
  const { basket, save } = useBasket();
  const [ask, setAsk] = useState<Offer | null>(null);   // which evening is a choice, so a sheet asks
  const [open_, setOpen] = useState(false);
  const [when, setWhen] = useState<string | null>(null);
  const o = useOrder();
  if (error) return <Failed error={error} retry={load} />;
  if (!data) return <><Loading rows={[40, 44, 350, 180]} /><Tabs on="extras" /></>;
  const open = data.offers.filter(x => x.available);
  const closed = data.offers.filter(x => !x.available);
  const groups = [...new Set(open.map(groupOf))].sort((a, b) => Number(a === "More") - Number(b === "More"));
  const shown = open.filter(x => group === "all" || groupOf(x) === group);
  const [first, ...photos] = shown.filter(x => x.photo);
  const plain = shown.filter(x => !x.photo);
  const picked = Object.entries(basket).map(([id, p]) => ({ o: open.find(x => x.id === id), p })).filter((x): x is { o: Offer; p: Pick } => !!x.o);
  const total = picked.reduce((n, x) => n + x.o.price * x.p.quantity, 0);
  const asks = picked.some(x => x.o.needs_approval);
  const paid = data.orders.filter(x => x.status !== "cancelled").length;
  const toggle = (x: Offer) => {
    if (basket[x.id]) { const { [x.id]: _gone, ...left } = basket; save(left); }
    else if (x.days.length > 1) { setAsk(x); setWhen(null); setOpen(true); }
    else save({ ...basket, [x.id]: { quantity: x.default_quantity, wanted_on: x.days[0] ?? null } });
  };
  const add = (x: Offer, flat = false) => (
    <button type="button" className={`${c.add} ${flat ? c.plainAdd : ""}`} aria-pressed={!!basket[x.id]} aria-label={basket[x.id] ? `Remove ${x.name}` : `Add ${x.name}`} onClick={() => toggle(x)}>
      <span><AnimatePresence mode="wait" initial={false}><motion.i key={basket[x.id] ? "in" : "out"} style={{ display: "flex", margin: 0 }} initial={{ scale: 0.6, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.6, opacity: 0 }} transition={{ duration: 0.11 }}>{basket[x.id] ? <Check size={18} weight="bold" aria-hidden /> : <Plus size={18} weight="bold" aria-hidden />}</motion.i></AnimatePresence></span>
    </button>
  );
  const card = (x: Offer) => (
    <article key={x.id} className={c.prod}>
      <Link href={`${base}/extras/${x.id}`}><motion.span layoutId={`x-${x.id}`} className={c.shot} style={{ borderRadius: 20 }}><Photo src={x.photo} /></motion.span><b>{x.name}</b>{x.tagline && <small>{x.tagline}</small>}<i className={c.num}>{rupees(x.price)}{each(x) && <span className={c.m} style={{ fontWeight: 400 }}>{each(x)}</span>}</i></Link>
      {add(x)}
    </article>
  );
  return (
    <>
      <main className={c.main}>
        <div className={c.pad} style={{ gap: 20 }}>
          <div><h1 className={`${c.h1} ${c.h1big}`}>Make it yours</h1>{paid > 0 && <Link href={`${base}/requests`} className={c.link}>See the {plural(paid, "extra")} you have</Link>}</div>
          {groups.length > 1 && <div className={c.chips} role="group" aria-label="Kind of extra">{["all", ...groups].map(g => <button key={g} type="button" className={c.chip} aria-pressed={group === g} onClick={() => setGroup(g)}>{g === "all" ? "All" : g}</button>)}</div>}
          {!open.length && <p className={c.lead}>There is nothing to add for your dates. Ask us on the Help page if you would like something special.</p>}
          {first && card(first)}
          {photos.length > 0 && <div className={c.grid2}>{photos.map(card)}</div>}
          {plain.length > 0 && <div className={c.list}>{plain.map(x => <div key={x.id} className={c.item}><Link href={`${base}/extras/${x.id}`} className={c.grow}><span className={c.b} style={{ display: "block" }}>{x.name}</span><span className={c.m}>{[x.tagline, `${rupees(x.price)}${each(x)}`].filter(Boolean).join(", ")}</span></Link>{add(x, true)}</div>)}</div>}
          {closed.length > 0 && <section className={c.tight}><h2 className={c.b}>Not free on your dates</h2>{closed.map(x => <p key={x.id} className={c.m}>{x.name}{x.unavailable_reason ? `: ${x.unavailable_reason}` : ""}</p>)}</section>}
          <ErrorNote>{o.error}</ErrorNote>
        </div>
      </main>
      <AnimatePresence>
        {picked.length > 0 && (
          <motion.div key="cart" className={c.cart} initial={{ y: 90, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 90, opacity: 0 }} transition={SPRING}>
            <button type="button" className={`${c.solid} ${c.between}`} disabled={o.busy} onClick={() => o.order(Object.fromEntries(picked.map(x => [x.o.id, x.p])))}>
              <span className={c.row}><span className={c.thumbs} aria-hidden><AnimatePresence mode="popLayout" initial={false}>{picked.slice(-3).map(x => <motion.span key={x.o.id} layout initial={{ scale: 0.5, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.5, opacity: 0 }} transition={SPRING}><Photo src={x.o.photo} fallback={<Icon name={groupIcon(x.o)} size={18} />} /></motion.span>)}</AnimatePresence></span><span><Roll>{plural(picked.length, "extra")}</Roll></span></span>
              <b className={c.b}>{o.busy ? "One moment" : <>{asks ? "Ask for" : "Pay"} <Roll>{rupees(total)}</Roll></>}</b></button>
          </motion.div>
        )}
      </AnimatePresence>
      <Sheet open={open_} close={() => setOpen(false)} title={ask?.name ?? ""}>
        {ask && <><Days o={ask} value={when} set={setWhen} /><button type="button" className={c.btn} disabled={!when} onClick={() => { save({ ...basket, [ask.id]: { quantity: ask.default_quantity, wanted_on: when } }); setOpen(false); }}>{when ? `Add for ${day(when)}` : "Choose one"}</button></>}
      </Sheet>
      <Tabs on="extras" />
    </>
  );
}

export function ExtraPage({ id }: { id: string }) {
  const { to, key, base } = useGuest();
  const { data, error, load } = useLoad<{ offers: Offer[] }>(to("/extras"), key);
  const [q, setQ] = useState<number | null>(null);
  const [when, setWhen] = useState<string | null>(null);
  const { basket } = useBasket();
  const s = useOrder();
  if (error) return <Failed error={error} retry={load} />;
  if (!data) return <Loading rows={[360, 60, 90, 60]} />;
  const o = data.offers.find(x => x.id === id);
  if (!o) return <Problem title="This extra is not offered now" hint="See what else you can add." action={<Link className={c.btn} href={`${base}/extras`}>All extras</Link>} />;
  const mine = basket[id];
  const qty = q ?? mine?.quantity ?? o.default_quantity;
  const chosen = when ?? mine?.wanted_on ?? (o.days.length === 1 ? o.days[0] : null);
  const others = Object.fromEntries(Object.entries(basket).filter(([k]) => k !== id));
  const extra = Object.keys(others).length;
  const pick = o.days.length > 1 && !chosen;
  return (
    <main className={c.main} style={{ position: "relative" }}>
      {o.photo && <motion.div layoutId={`x-${id}`} className={c.shot} style={{ borderRadius: 0 }}><Photo src={o.photo} /></motion.div>}
      <div className={o.photo ? c.heroTop : c.bar}><Link href={`${base}/extras`} className={c.round} style={o.photo ? { background: "#fff", color: "#111413" } : undefined} aria-label="Back"><CaretLeft size={20} weight="bold" aria-hidden /></Link></div>
      <div className={o.photo ? c.sheet : c.pad} style={{ gap: 22 }}>
        <div className={c.tight}><h1 className={c.h1}>{o.name}</h1>{o.description && <p className={c.lead}>{o.description}</p>}</div>
        {(o.includes.length > 0 || o.ready_time || o.new_time) && (
          <ul className={c.stack} style={{ gap: 12 }}>{o.includes.map(x => <li key={x} className={c.row}><Check size={20} weight="bold" className={c.good} aria-hidden />{x}</li>)}{o.ready_time && <li className={c.row}><Clock size={20} weight="bold" className={c.tint} aria-hidden />Ready by {clock(o.ready_time)}</li>}{o.new_time && <li className={c.row}><Clock size={20} weight="bold" className={c.tint} aria-hidden />Changes your time to {clock(o.new_time)}</li>}</ul>
        )}
        {o.days.length > 1 && <Days o={o} value={chosen} set={setWhen} />}
        {o.max_quantity > 1 && <div className={c.between}><span className={c.b}>How many?</span><Count value={qty} max={o.max_quantity} set={setQ} /></div>}
        {o.needs_approval && <p className={c.m}>We check this with the team first. You pay only after we say yes.</p>}
        {extra > 0 && <p className={c.m}>You also have {plural(extra, "extra")} waiting. It is paid together with this one.</p>}
        {!o.available && <ErrorNote>{o.unavailable_reason || "This is not free on your dates."}</ErrorNote>}
        <ErrorNote>{s.error}</ErrorNote>
      </div>
      <div className={c.foot}>
        <div style={{ flex: "0 0 auto" }}><b style={{ fontSize: 20, letterSpacing: "-.02em" }}><Roll>{rupees(o.price * qty)}</Roll></b>{each(o) && <span className={c.m} style={{ display: "block" }}>{rupees(o.price)}{each(o)}</span>}</div>
        <button type="button" className={c.btn} disabled={!o.available || s.busy || pick} onClick={() => s.order({ ...others, [id]: { quantity: qty, wanted_on: chosen } })}>
          {s.busy ? "One moment" : pick ? `Choose ${isEvening(o) ? "an evening" : "a day"}` : o.needs_approval ? "Ask the team" : extra ? "Pay for all" : "Add and pay"}</button></div>
    </main>
  );
}

export function OrderPage({ id }: { id: string }) {
  const { to, key, base, home } = useGuest();
  const { data: o, error, load } = useLoad<Order>(to(`/orders/${encodeURIComponent(id)}`), key, 8000);
  if (error) return <Failed error={error} retry={load} />;
  if (!o) return <Loading rows={[78, 80, 180, 160]} />;
  const tz = home.business.timezone;
  const first = o.items[0];
  const what = o.items.length === 1 ? first.name : plural(o.items.length, "extra");
  const date = o.wanted_on === home.trip.tonight ? "Tonight" : o.wanted_on ? day(o.wanted_on) : null;
  const when = [date, clock(first.ready_time)].filter(Boolean).join(", ");
  const back = !!o.refund_status;
  const t = o.status === "paid"
    ? back ? { h: o.refund_status === "done" ? "Your money is on its way back" : "We are returning your money", p: `${rupees(o.amount)} for ${what}. ${o.refund_status === "done" ? "Your bank can take 5 to 7 days." : "A person on our team is sending it now."}` }
      : o.progress === "delivered" ? { h: `${what} is ready`, p: "Enjoy it. Tell us if anything is missing." }
      : { h: `${what} ${o.items.length > 1 ? "are" : "is"} booked`, p: `${rupees(o.amount)} paid. We send the receipt on WhatsApp.` }
    : o.status === "awaiting_payment" ? { h: o.pay_url ? "Not paid yet" : "Checking your payment", p: o.pay_url ? `${what}, ${rupees(o.amount)}. If you just paid, this page changes in a few seconds.` : "This takes a few seconds." }
    : o.status === "awaiting_approval" ? { h: "We are checking this for you", p: `${what}. We will send the payment link on WhatsApp when the team says yes.` }
    : o.status === "declined" ? { h: "Sorry, we can't do this one", p: o.decline_reason || `${what} is not possible on your dates. You have not paid anything.` }
    : { h: "This order is closed", p: "You have not paid anything for it." };
  const ok = o.status === "paid" && !back;
  return (
    <main className={c.main}>
      <div className={c.pad} style={{ paddingTop: "calc(40px + env(safe-area-inset-top))", gap: 20 }}>
        {ok && <Done />}
        <div className={ok ? c.center : undefined} role="status"><h1 className={c.h1}>{t.h}</h1><p className={c.lead} style={{ marginTop: 8 }}>{t.p}</p></div>
        <div className={`${c.card} ${c.row}`} style={{ gap: 14, padding: 12 }}>{first.photo && <span className={c.shot} style={{ width: 84, flex: "0 0 84px", borderRadius: 14 }}><Photo src={first.photo} /></span>}
          <div className={c.grow}>{o.items.map(x => <div key={x.name} className={c.between}><p className={c.b}>{x.name}{x.quantity > 1 ? `, ${x.quantity}` : ""}</p><p className={`${c.b} ${c.num}`}>{rupees(x.line_total)}</p></div>)}{when && <p className={c.m} style={{ marginTop: 2 }}>{when}</p>}</div></div>
        {ok && <Steps rows={orderSteps(o, tz)} />}
        {o.status === "awaiting_approval" && <p className={c.m}>Asked at {at((o as Order & { created_at?: string }).created_at ?? null, tz)}</p>}
      </div>
      <div className={c.foot}>
        {o.status === "awaiting_payment" && o.pay_url ? <a href={o.pay_url} className={c.btn}>Pay {rupees(o.amount)}</a> : <>
          {home.features.requests && <Link href={`${base}/help`} className={c.btn} data-look="sand" style={{ flex: "0 0 126px" }}>Message</Link>}
          <Link href={base} className={c.btn}>Back to home</Link></>}
      </div>
    </main>
  );
}
