"use client";
// Signing in with the phone number on the booking and a 6-digit WhatsApp code. The same page for guests (/r/app/in/<business>)
// and for drivers, cooks and cleaners (/r/team/in/<business>). The answer never says whether a number is known.
import { useEffect, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Bell, CaretLeft, CaretRight, DeviceMobile, Link as LinkIcon, Lock, Users } from "@phosphor-icons/react";
import { call, day, forgetTrips, saveTrips, savedTrips, type Look, type SavedTrip } from "@/lib/guestApp";
import { ErrorNote, Failed, Icon, Loading, MadeWith, Photo, Problem, useLoad, useSave } from "./kit";
import c from "./guest.module.css";

type Site = Look & { enabled?: boolean; cover?: string | null };
interface InstallEvent extends Event { prompt: () => Promise<void> }

export function SignIn({ slug, kind }: { slug: string; kind: "app" | "team" }) {
  const team = kind === "team";
  const api = `/public/${kind}/site/${encodeURIComponent(slug)}`;
  const router = useRouter();
  const { data: site, error, load } = useLoad<Site>(api, null);
  const [saved, setSaved] = useState<{ name: string | null; trips: SavedTrip[] } | null>(null);
  const [phone, setPhone] = useState("");
  const [sent, setSent] = useState<{ ending: string; minutes: number } | null>(null);
  const [code, setCode] = useState("");
  const [wait, setWait] = useState(0);
  const s = useSave();
  useEffect(() => { if (!team) setSaved(savedTrips(slug)); }, [slug, team]);
  useEffect(() => { if (!wait) return; const t = window.setTimeout(() => setWait(w => w - 1), 1000); return () => window.clearTimeout(t); }, [wait]);

  const full = phone.trim().startsWith("+") ? phone : `+91${phone.replace(/\D/g, "").replace(/^0/, "")}`;
  const ask = () => s.save(async () => { setSent(await call(`${api}/code`, { json: { phone: full } })); setCode(""); setWait(60); });
  const check = () => s.save(async () => {
    if (team) {
      const r = await call<{ token: string }>(`${api}/verify`, { json: { phone: full, code } });
      router.replace(`/r/team/${r.token}`);
      return;
    }
    const r = await call<{ first_name: string; trips: SavedTrip[] }>(`${api}/verify`, { json: { phone: full, code } });
    saveTrips(slug, r.first_name, r.trips);
    if (r.trips.length === 1) router.replace(`/r/app/${r.trips[0].token}`);
    else setSaved({ name: r.first_name, trips: r.trips });
  });

  let body: ReactNode;
  if (error) body = error.status === 404 ? <Problem title="This address is not right" hint="Please check the link you were given." /> : <Failed error={error} retry={load} />;
  else if (!site) body = <Loading rows={[260, 60, 56, 52]} />;
  else if (site.enabled === false) body = <Problem title="This page is not open yet" hint={`Please message ${site.name}.`} />;
  else if (saved) body = <Trips name={saved.name} trips={saved.trips} out={() => { forgetTrips(slug); setSaved(null); setSent(null); }} />;
  else if (sent) body = (
    <form className={c.main} onSubmit={e => { e.preventDefault(); check(); }}>
      <div className={c.bar}><button type="button" className={c.round} aria-label="Back" onClick={() => setSent(null)}><CaretLeft size={20} weight="bold" aria-hidden /></button></div>
      <div className={c.pad} style={{ gap: 22, paddingTop: 16 }}>
        <div><h1 className={c.h1}>Check your WhatsApp</h1><p className={c.lead} style={{ marginTop: 10 }}>If the number ending {sent.ending} is {team ? "on the team list" : "on a booking"}, a 6-digit code arrives now. It works for {sent.minutes} minutes.</p></div>
        <label className={c.field}>The code<input className={`${c.input} ${c.code}`} autoFocus inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={e => setCode(e.target.value.replace(/\D/g, ""))} /></label>
        <ErrorNote>{s.error}</ErrorNote>
        <button type="submit" className={c.btn} disabled={code.length !== 6 || s.busy}>{s.busy ? "Checking" : team ? "Open my jobs" : `Open my ${site.booking}`}</button>
        <div className={c.between}>{wait ? <span className={`${c.m} ${c.num}`}>New code in 0:{String(wait).padStart(2, "0")}</span> : <button type="button" className={c.link} onClick={ask}>Send a new code</button>}<button type="button" className={c.link} onClick={() => setSent(null)}>Change number</button></div>
        <div className={c.list}><div className={c.tight} style={{ paddingTop: 20 }}><p className={c.b}>Code not coming?</p><p className={c.lead}>{team ? "Send us “My jobs” on WhatsApp from this number. We reply with your private link." : `Send us “My ${site.booking}” on WhatsApp. We reply with your private link.`}</p></div></div>
      </div>
    </form>
  );
  else {
    const form = (
      <form className={c.stack} onSubmit={e => { e.preventDefault(); ask(); }}>
        <label className={c.field}>Phone number<span className={c.phone}>{!phone.trim().startsWith("+") && <span className={c.m} style={{ fontSize: 17, whiteSpace: "nowrap" }}>+91</span>}<input className={c.input} type="tel" autoComplete="tel" value={phone} onChange={e => setPhone(e.target.value)} required /></span></label>
        <ErrorNote>{s.error}</ErrorNote>
        <button type="submit" className={c.btn} disabled={s.busy || phone.replace(/\D/g, "").length < 7}>{s.busy ? "Sending" : "Send me a code"}</button>
      </form>
    );
    body = team ? (
      <main className={c.main}>
        <div className={c.row} style={{ background: "var(--rail)", color: "#fff", padding: "calc(28px + env(safe-area-inset-top)) 22px 26px" }}><Bell size={24} aria-hidden /><b className={c.b}>{site.name} team</b></div>
        <div className={c.pad} style={{ gap: 20, paddingTop: 28 }}>
          <div><h1 className={c.h1}>Sign in to see your jobs</h1><p className={c.lead} style={{ marginTop: 10 }}>Use the number your manager has for you.</p></div>{form}
          <ul className={`${c.card} ${c.stack}`}>{([[DeviceMobile, "The phone stays signed in. Alerts open the job directly."], [Lock, "A manager can sign a lost phone out from the Team page."], [Users, "Office staff use their HAIP email and password."]] as const).map(([I, x]) => <li key={x} className={c.row} style={{ alignItems: "flex-start" }}><I size={20} className={c.tint} aria-hidden style={{ flex: "0 0 20px" }} /><span style={{ fontSize: 15 }}>{x}</span></li>)}</ul>
        </div>
      </main>
    ) : (
      <main className={c.main}>
        <div className={c.hero} style={{ height: 300 }}><Photo src={site.cover} /><div className={c.heroTop} style={{ justifyContent: "center" }}><Photo src={site.logo} alt={site.name} className={c.logo} fallback={<span className={c.logoText}>{site.name}</span>} /></div></div>
        <div className={c.sheet} style={{ padding: "28px 22px" }}>
          <div><h1 className={c.h1}>Open your {site.booking}</h1><p className={c.lead} style={{ marginTop: 8 }}>Use the phone number on your booking. No password needed.</p></div>{form}
          <div className={c.list}><p className={c.row} style={{ alignItems: "flex-start", paddingTop: 18 }}><LinkIcon size={20} className={c.tint} aria-hidden style={{ flex: "0 0 20px" }} /><span className={c.m}>Have our WhatsApp message? Tap the link in it. It opens your {site.booking} without a code.</span></p></div>
          <MadeWith />
        </div>
      </main>
    );
  }
  return <div className={`${c.app} ${c.page}`} data-look-root data-kind={team ? "team" : undefined} data-theme={site?.theme} data-font={team ? undefined : site?.font}><div className={c.shell}>{body}</div></div>;
}

function Trips({ name, trips, out }: { name: string | null; trips: SavedTrip[]; out: () => void }) {
  const [install, setInstall] = useState<InstallEvent | null>(null);
  const [ios, setIos] = useState(false);
  useEffect(() => {
    const on = (e: Event) => { e.preventDefault(); setInstall(e as InstallEvent); };
    window.addEventListener("beforeinstallprompt", on);
    setIos(/iPad|iPhone|iPod/.test(navigator.userAgent) && !window.matchMedia("(display-mode: standalone)").matches);
    return () => window.removeEventListener("beforeinstallprompt", on);
  }, []);
  const left = (d: string) => Math.round((new Date(`${d}T00:00:00`).getTime() - new Date().setHours(0, 0, 0, 0)) / 86400000);
  return (
    <main className={c.pad} style={{ gap: 18, paddingTop: 34 }}>
      <div><h1 className={c.h1}>Hello{name ? ` ${name}` : ""}</h1><p className={c.lead} style={{ marginTop: 8 }}>{trips.length ? "Which one do you want to open?" : "We have no coming booking on this number. If you booked with another number, use that one."}</p></div>
      {trips.map(t => {
        const n = left(t.check_in);
        return <a key={t.token} href={`/r/app/${t.token}`} className={`${c.card} ${c.row}`} style={{ padding: 12 }}><Photo src={t.photo} className={c.tripPhoto} fallback={<span className={`${c.dot} ${c.tripPhoto}`}><Icon name="calendar" /></span>} /><span className={c.grow}><b className={c.b}>{t.title}</b><span className={c.m} style={{ display: "block", margin: "3px 0 8px" }}>{day(t.check_in, { day: "numeric", month: "short" })} to {day(t.check_out, { day: "numeric", month: "long" })}</span><span className={c.pill} data-tone={n >= 0 && n <= 7 ? "ok" : "warn"}>{n < 0 ? "Now" : n === 0 ? "Today" : n === 1 ? "Tomorrow" : n <= 7 ? `In ${n} days` : "Booked"}</span></span><CaretRight size={17} weight="bold" aria-hidden /></a>;
      })}
      <div className={c.list}><p className={c.row} style={{ alignItems: "flex-start", paddingTop: 18 }}><DeviceMobile size={20} className={c.tint} aria-hidden style={{ flex: "0 0 20px" }} /><span className={c.m}>This phone stays signed in until a few days after your booking. {ios ? "To open it like an app, tap Share and then Add to Home Screen." : "Add it to your home screen to open it like an app."}</span></p></div>
      {install && <button type="button" className={c.btn} data-look="plain" onClick={() => install.prompt()}>Add to home screen</button>}
      <button type="button" className={c.link} style={{ alignSelf: "center" }} onClick={out}>Sign out on this phone</button>
    </main>
  );
}
