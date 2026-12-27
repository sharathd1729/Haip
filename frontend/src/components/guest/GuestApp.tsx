"use client";
// The guest app: one private link per booking (/r/app/<token>), made to feel like an app. Screens follow the approved canvas
// (Main, Villa, Hotel, Finish, Checkin, Sign, Extras, Extra, Paid, Route, Guide, Help, Request, Requests).
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { LayoutGroup, motion, MotionConfig } from "framer-motion";
import { Bag, Bell, BookOpen, CaretRight, ChatCircle, Check, DownloadSimple, House, MapTrifold, Path, Phone, Receipt, Star, Van, Wallet, WifiHigh, type Icon as IconType } from "@phosphor-icons/react";
import { call, clock, day, deviceKey, plural, requestLine, requestTitle, rupees, type Home, type Offer, type Order } from "@/lib/guestApp";
import { ErrorNote, Failed, Icon, Loading, MadeWith, Photo, Problem, Row, Sheet, SPRING, useLoad, useSave } from "./kit";
import { CheckIn } from "./CheckIn";
import { ExtraPage, ExtrasPage, OrderPage } from "./Extras";
import { GuidePage, RoutePage } from "./Trip";
import { HelpPage, NewRequest, RequestPage, RequestsPage } from "./Help";
import { LoyaltyReferralCard, PropertyQaCard } from "./LoyaltyCard";
import c from "./guest.module.css";

export interface Ctx { token: string; base: string; key: string | null; home: Home; reload: () => Promise<void>; setHome: (h: Home) => void; to: (path: string) => string }
const Guest = createContext<Ctx | null>(null);
export function useGuest(): Ctx {
  const v = useContext(Guest);
  if (!v) throw new Error("useGuest outside the guest app");
  return v;
}

export function GuestShell({ token, children }: { token: string; children: ReactNode }) {
  const router = useRouter();
  const [key, setKey] = useState<string | null | undefined>(undefined);
  useEffect(() => setKey(deviceKey(token)), [token]);
  const { data, error, load, setData } = useLoad<Home>(key === undefined ? null : `/public/app/${encodeURIComponent(token)}`, key ?? null, 20000);
  const signIn = error?.status === 401 && (error.detail as { slug?: string } | undefined)?.slug;
  useEffect(() => { if (signIn) router.replace(`/r/app/in/${signIn}`); }, [signIn, router]);
  const base = `/r/app/${token}`;
  return (
    <div className={`${c.app} ${c.page}`} data-look-root data-theme={data?.business.theme} data-font={data?.business.font}><MotionConfig reducedMotion="user"><LayoutGroup>
      <div className={c.shell}>
        {data ? (
          <Guest.Provider value={{ token, base, key: key ?? null, home: data, reload: load, setHome: setData, to: p => `/public/app/${encodeURIComponent(token)}${p}` }}>{children}</Guest.Provider>
        ) : error && !signIn ? (
          error.status === 404 || error.status === 410
            ? <Problem title="This link does not work" hint={error.status === 410 ? error.message : "It may be an old link. Ask us for a new one on WhatsApp."} />
            : <Failed error={error} retry={load} />
        ) : <Loading rows={[300, 150, 84, 160]} />}
      </div>
    </LayoutGroup></MotionConfig></div>
  );
}

/** Which screen a path is. The home data is already loaded by the shell. */
export function GuestRoute({ path }: { path: string[] }) {
  const { home } = useGuest();
  const [a, b, d] = path;
  const f = home.features;
  if (!a) return <HomePage />;
  if (a === "checkin" && home.phase !== "cancelled") return <CheckIn step={b} person={d} />;
  if (a === "extras" && f.extras) return b ? <ExtraPage id={b} /> : <ExtrasPage />;
  if (a === "order" && b) return <OrderPage id={b} />;
  if (a === "route" && f.route) return <RoutePage />;
  if (a === "guide" && f.guide) return <GuidePage />;
  if (a === "requests") return <RequestsPage />;
  if (a === "help") return b === "new" && d ? <NewRequest type={d} /> : b ? <RequestPage id={b} /> : <HelpPage />;
  return <Missing />;
}
function Missing() {
  const { base } = useGuest();
  return <Problem title="This page is not open" hint="It may not be part of your booking." action={<Link href={base} className={c.btn}>Back to home</Link>} />;
}

export function Tabs({ on }: { on: "home" | "extras" | "route" | "help" | "guide" }) {
  const { home, base } = useGuest();
  const { features: f, business: b } = home;
  const unit = b.unit.charAt(0).toUpperCase() + b.unit.slice(1);
  const rows: { k: string; label: string; href: string; I: IconType }[] = [
    { k: "home", label: "Home", href: base, I: House },
    ...(f.extras ? [{ k: "extras", label: "Extras", href: `${base}/extras`, I: Bag }] : []),
    ...(f.route ? [{ k: "route", label: "Route", href: `${base}/route`, I: MapTrifold }] : []),
    ...(f.requests ? [{ k: "help", label: "Help", href: `${base}/help`, I: ChatCircle }] : []),
    ...(f.guide ? [{ k: "guide", label: unit, href: `${base}/guide`, I: b.is_trip ? Van : BookOpen }] : []),
  ];
  if (rows.length < 2) return null;
  return (
    <nav className={c.tabs} aria-label="Main">
      {rows.map(({ I, ...r }) => (
        <Link key={r.k} href={r.href} className={c.tab} aria-current={r.k === on ? "page" : undefined}>
          <span>{r.k === on && <motion.i layoutId="tab" className={c.tabOn} transition={SPRING} />}<I size={23} weight={r.k === on ? "fill" : "regular"} aria-hidden /></span>{r.label}
        </Link>
      ))}
    </nav>
  );
}

/** The photo at the top. Without one: the business's own colour and the words, never a drawing. */
export function Hero({ photo, over, title, height, top }: { photo: string | null; over?: string; title: string; height?: number | string; top?: ReactNode }) {
  return (
    <div className={c.hero} style={height ? { height } : undefined}>
      <Photo src={photo} />
      {top}
      <div className={c.heroText}>{over && <p>{over}</p>}<h1 className={`${c.h1} ${c.h1big}`}>{title}</h1></div>
    </div>
  );
}

function hello(tz: string, name: string): string {
  const h = Number(new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hour12: false, timeZone: tz }).format(new Date()));
  return `Good ${h < 12 ? "morning" : h < 17 ? "afternoon" : "evening"}, ${name}`;
}

function HomePage() {
  const { home, base } = useGuest();
  const { trip: t, business: b, features: f, phase, live_request: live } = home;
  if (phase === "after") return <AfterPage />;
  const during = phase === "now";
  const left = t.days_to_go;
  const title = !b.is_trip ? t.title : during ? t.title : left > 1 ? `${t.title} in ${left} days` : left === 1 ? `${t.title} tomorrow` : `${t.title} today`;
  const unread = !!live && ["accepted", "on_way", "check"].includes(live.stage);
  return (
    <>
      <main className={c.main}>
        <Hero photo={t.cover} height="min(46dvh, 400px)" over={during && !b.is_trip ? hello(b.timezone, t.first_name) : `Hello ${t.first_name}`} title={phase === "cancelled" ? "This booking is cancelled" : title} top={
          <div className={c.heroTop}>
            <Photo src={b.logo} alt={b.name} className={c.logo} fallback={<span className={c.logoText}>{b.name}</span>} />
            {f.requests && <Link href={`${base}/requests`} className={c.round} data-look="glass" aria-label={unread ? "Your requests, something new" : "Your requests"}><Bell size={22} aria-hidden weight={unread ? "fill" : "regular"} /></Link>}
          </div>} />
        {phase !== "cancelled" && <Pass />}
        <div className={c.pad} style={{ gap: 28, paddingTop: 24 }}>
          {live && <Link href={`${base}/help/${live.id}`} className={c.solid}><span className={c.solidIcon}><Icon name={live.icon} /></span><span className={c.grow}><b className={c.b}>{requestTitle(live)}</b><small>{requestLine(live, b.timezone)}</small></span><CaretRight size={18} weight="bold" aria-hidden /></Link>}
          {phase === "cancelled" && <p className={c.lead}>If this is a surprise, please call us and we will check it with you.</p>}
          <Quick during={during} />
          {during && <PropertyQaCard />}
          {f.extras && <Evenings />}
          <MadeWith />
        </div>
      </main>
      <Tabs on="home" />
    </>
  );
}

const STEP_WORD = { ids: "IDs", sign: "agreement", details: "your details", balance: "balance" } as const;
/** The booking as a pass: the dates, then the stub with what is left before the trip. Tap it for everything about the booking. */
function Pass() {
  const { home, base } = useGuest();
  const { trip: t, business: b, crew, money: m } = home;
  const { steps, done, total } = home.checkin;
  const [open, setOpen] = useState(false);
  const inv = useInvoice();
  const left = steps.filter(s => !s.done).map(s => STEP_WORD[s.key]);
  const words = left.length > 1 ? `${left.slice(0, -1).join(", ")} and ${left.at(-1)}` : left[0] ?? "";
  const start = b.is_trip ? "Pickup" : "Check-in", end = b.is_trip ? "Return" : "Check-out";
  const facts: [string, string][] = [
    [start, [day(t.check_in), clock(t.check_in_time)].filter(Boolean).join(", ")],
    [end, [day(t.check_out), clock(t.check_out_time)].filter(Boolean).join(", ")],
    ["Guests", String(t.guests)], ["Nights", String(t.nights)],
    ["Total with extras", rupees(m.total)], m.owed > 0 ? ["Still to pay", rupees(m.owed)] : ["Paid", rupees(m.paid)],
  ];
  if (crew) facts.push([`Your ${crew.role}`, crew.name]);
  return (
    <section className={c.pass} aria-label="Your booking">
      <button type="button" className={c.passTop} onClick={() => setOpen(true)} aria-haspopup="dialog">
        <span className={c.between}><b className={c.b}>{t.unit ?? `Your ${b.unit}`}</b><span className={`${c.m} ${c.row}`} style={{ gap: 4, flex: "0 0 auto" }}>Details<CaretRight size={13} weight="bold" aria-hidden /></span></span>
        <span className={c.passDates}>
          <span><span className={c.m}>{start}</span><b>{day(t.check_in)}</b><span className={c.m}>{clock(t.check_in_time)}</span></span>
          <span className={c.nights}>{plural(t.nights, "night")}</span>
          <span><span className={c.m}>{end}</span><b>{day(t.check_out)}</b><span className={c.m}>{clock(t.check_out_time)}</span></span>
        </span>
      </button>
      {total > 0 && <div className={c.tear} aria-hidden />}
      {total > 0 && (done < total ? (
        <div className={c.stub}><div className={c.grow}><b className={c.b}>Finish your check-in</b><p className={c.m}>{words.charAt(0).toUpperCase() + words.slice(1)}</p>
          <div className={c.bars} role="img" aria-label={`${done} of ${total} done`}>{steps.map(s => <i key={s.key} data-on={s.done} />)}</div></div>
          <Link href={`${base}/checkin`} className={`${c.btn} ${c.small}`} style={{ minHeight: 48, fontSize: 15 }}>{done ? "Continue" : "Start"}</Link></div>
      ) : (
        <div className={c.stub}><span className={c.dot} style={{ background: "var(--ok)", color: "var(--ok-ink)" }}><Check size={20} weight="bold" aria-hidden /></span><div className={c.grow}><b className={c.b}>You are all set</b><p className={c.m}>{home.phase === "before" ? `Nothing left to do before ${day(t.check_in)}` : "Check-in is done and everything is paid"}</p></div></div>
      ))}
      <Sheet open={open} close={() => setOpen(false)} title={t.unit ?? "Your booking"}>
        <dl className={`${c.facts} ${c.num}`}>{facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
        <ErrorNote>{inv.error}</ErrorNote>
        {(home.invoice || b.phone) && <div className={c.row}>
          {home.invoice && <button type="button" className={c.btn} data-look="sand" onClick={inv.open} disabled={inv.busy}><Receipt size={20} aria-hidden />Invoice</button>}
          {b.phone && <a className={c.btn} data-look="sand" href={`tel:${b.phone}`}><Phone size={20} aria-hidden />Call us</a>}
        </div>}
      </Sheet>
    </section>
  );
}

export function useInvoice() {
  const { to, key } = useGuest();
  const s = useSave();
  return { ...s, open: () => s.save(async () => { window.location.assign((await call<{ url: string }>(to("/invoice"), { key })).url); }) };
}

function Quick({ during }: { during: boolean }) {
  const { home, base } = useGuest();
  const { features: f, business: b } = home;
  const inv = useInvoice();
  const soft = during && !b.is_trip;
  const items: ReactNode[] = [];
  if (soft && f.requests) home.request_types.slice(0, 2).forEach(r => items.push(<Link key={r.key} href={`${base}/help/new/${r.key}`}><span><Icon name={r.icon} size={25} /></span>{r.label}</Link>));
  if (f.route) items.push(<Link key="route" href={`${base}/route`}><span><Path size={25} weight="duotone" data-hue="green" aria-hidden /></span>Route</Link>);
  if (f.guide && soft) items.push(<Link key="wifi" href={`${base}/guide`}><span><WifiHigh size={25} weight="bold" data-hue="blue" aria-hidden /></span>Wi-Fi</Link>);
  if (f.guide) items.push(<Link key="guide" href={`${base}/guide`}><span><BookOpen size={25} weight="duotone" data-hue="blue" aria-hidden /></span>Guide</Link>);
  if (home.invoice) items.push(<button key="inv" type="button" onClick={inv.open} disabled={inv.busy}><span><Receipt size={25} weight="duotone" data-hue="sand" aria-hidden /></span>Invoice</button>);
  if (b.phone) items.push(<a key="call" href={`tel:${b.phone}`}><span><Phone size={25} weight="duotone" data-hue="terracotta" aria-hidden /></span>Call us</a>);
  if (!items.length) return null;
  return <><div className={c.quick} style={{ gridTemplateColumns: `repeat(${Math.min(items.length, 4)}, minmax(0, 1fr))` }}>{items.slice(0, 4)}</div><ErrorNote>{inv.error}</ErrorNote></>;
}

function Evenings() {
  const { to, key, base, home } = useGuest();
  const { data } = useLoad<{ offers: Offer[]; orders: Order[] }>(to("/extras"), key);
  const open = data?.offers.filter(o => o.available) ?? [];
  if (!data) return <div className={c.sk} style={{ height: 240 }} role="status" aria-label="Loading extras" />;
  if (!open.length) return null;
  const shown = open.filter(o => o.photo);
  return (
    <section className={c.stack} style={{ gap: 12 }}>
      <div className={c.between}><h2 className={c.h2}>{!home.business.is_trip ? "Add to your stay" : home.phase === "now" ? "For this evening" : "Plan your evenings"}</h2><Link href={`${base}/extras`} className={c.link}>See all</Link></div>
      {shown.length > 1 ? (
        <div className={c.tiles}>{shown.slice(0, 6).map(o => (
          <article key={o.id} className={c.prod}><Link href={`${base}/extras/${o.id}`}><motion.span layoutId={`x-${o.id}`} className={c.shot} style={{ borderRadius: 20 }}><Photo src={o.photo} /></motion.span><b>{o.name}</b><i className={c.num}>{rupees(o.price)}</i></Link></article>
        ))}</div>
      ) : (
        <div className={c.list}>{open.slice(0, 4).map(o => <Row key={o.id} href={`${base}/extras/${o.id}`} icon={<span className={c.dot}><Icon name={groupIcon(o)} /></span>} title={o.name} note={o.tagline || o.description} right={<b className={c.num}>{rupees(o.price)}</b>} />)}</div>
      )}
    </section>
  );
}
/** The icon of an extra in a list, from its own words, so "Birthday decoration" is not a bag. */
export function groupIcon(o: Pick<Offer, "group" | "name">): string {
  const w = `${o.name} ${o.group}`.toLowerCase();
  const hit = ([["flame", /fire|barbe|bbq|grill/], ["tv", /cinema|movie|film|screen/], ["utensils", /food|dinner|breakfast|lunch|meal|table|cook|kitchen/], ["clock", /late|early|hour|timing/], ["car", /pickup|drop|airport|car\b|transfer/], ["bed", /tent|bed|night/], ["gift", /birthday|decor|anniversary|cake|flower/]] as const).find(([, r]) => r.test(w));
  return hit?.[0] ?? "bag";
}

function AfterPage() {
  const { home, base, to, key, setHome } = useGuest();
  const a = home.after!, t = home.trip;
  const [stars, setStars] = useState(a.rating?.stars ?? 0);
  const [words, setWords] = useState("");
  const s = useSave(), inv = useInvoice();
  const send = () => s.save(async () => setHome(await call<Home>(to("/rating"), { key, json: { stars, words } })));
  const lost = home.request_types.find(r => r.icon === "bag") ?? home.request_types.at(-1);
  const dep = a.deposit;
  return (
    <>
      <main className={c.main}>
        <Hero photo={t.cover} height="min(42dvh, 340px)" over={day(t.check_out, { weekday: "long", day: "numeric", month: "long" })} title={home.business.is_trip ? `Welcome home, ${t.first_name}` : `Thank you, ${t.first_name}`} />
        <div className={c.sheet}>
          {home.features.rating && (
            <section className={c.stack}>
              <h2 className={c.h2}>{a.rating ? "Thank you for telling us" : `How was the ${home.business.booking}?`}</h2>
              <div className={c.stars} role="group" aria-label="Your rating">
                {[1, 2, 3, 4, 5].map(n => <button key={n} type="button" aria-label={`${n} of 5`} aria-pressed={stars === n} data-on={n <= stars} disabled={!!a.rating} onClick={() => setStars(n)}><Star size={30} weight="fill" aria-hidden /></button>)}
              </div>
              {!a.rating && stars > 0 && (
                <>
                  <label className={c.field}>{stars > 3 ? "What did you like?" : "What went wrong?"}<small>If you want to</small><textarea className={c.input} value={words} maxLength={1000} onChange={e => setWords(e.target.value)} /></label>
                  <ErrorNote>{s.error}</ErrorNote>
                  <button type="button" className={c.btn} disabled={s.busy} onClick={send}>{s.busy ? "Sending" : "Send"}</button>
                </>
              )}
              {a.rating && a.review_url && <a className={c.btn} data-look="soft" href={a.review_url} target="_blank" rel="noreferrer">Share it on Google</a>}
            </section>
          )}
          <div className={c.list}>
            {dep && <Row icon={<span className={c.dot}><Wallet size={23} weight="duotone" data-hue="green" aria-hidden /></span>} title={`Deposit ${rupees(dep.amount)}`}
              note={dep.status === "held" ? "We check the " + home.business.unit + " and then send it back" : dep.kept ? `${rupees(dep.kept)} kept${dep.reason ? `: ${dep.reason}` : ""}` : "On its way to your bank"}
              right={<span className={c.pill} data-tone={dep.status === "released" ? "ok" : "warn"}>{dep.status === "held" ? "Being checked" : dep.kept ? "Part returned" : "Released"}</span>} />}
            {home.invoice && <Row onClick={inv.open} icon={<span className={c.dot}><Receipt size={23} weight="duotone" data-hue="sand" aria-hidden /></span>} title="Final invoice" note="Your booking and extras" right={<DownloadSimple size={20} aria-hidden />} />}
            {lost && home.features.requests && <Row href={`${base}/help/new/${lost.key}`} icon={<span className={c.dot}><Bag size={23} weight="duotone" data-hue="blue" aria-hidden /></span>} title="Left something behind?" note="Tell us and we will look for it" />}
          </div>
          <ErrorNote>{inv.error}</ErrorNote>
          {a.offer && <div className={c.card}><p className={c.b}>Next time</p><p className={c.m}>{a.offer}</p></div>}
          <LoyaltyReferralCard />
        </div>
      </main>
      <Tabs on="home" />
    </>
  );
}
