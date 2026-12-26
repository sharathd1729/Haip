"use client";
// The road (planned stops, and the caravan's live place while travelling) and the guide to the caravan / villa / room.
import { useState } from "react";
import dynamic from "next/dynamic";
import { CaretRight, Copy, Phone, WifiHigh } from "@phosphor-icons/react";
import { at, clock } from "@/lib/guestApp";
import { Hero, Tabs, useGuest } from "./GuestApp";
import { Failed, hueOf, Icon, Loading, Steps, useLoad } from "./kit";
import c from "./guest.module.css";

const RouteMap = dynamic(() => import("./RouteMap"), { ssr: false });
interface Stop { name: string; lat: number | null; lng: number | null; time: string | null; passed?: boolean }
interface RouteData {
  phase: string; title: string; crew: { name: string; role: string } | null; line: [number, number][]; stops: Stop[];
  position: { lat: number; lng: number; at: string } | null; arrival: { name: string; at: string; km: number } | null; next_stop: string | null;
}

export function RoutePage() {
  const { to, key, home } = useGuest();
  const { data, error, load } = useLoad<RouteData>(to("/route"), key, 20000);
  if (error) return <><Failed error={error} retry={load} /><Tabs on="route" /></>;
  if (!data) return <><Loading rows={[320, 60, 70, 140]} /><Tabs on="route" /></>;
  const tz = home.business.timezone;
  const mapped = data.stops.filter((s): s is Stop & { lat: number; lng: number } => s.lat !== null && s.lng !== null);
  const map = mapped.length > 0 || data.line.length > 1 || !!data.position;
  const a = data.arrival;
  const title = a ? `Arriving about ${at(a.at, tz)}` : data.phase === "now" ? data.title : `The road to ${data.title}`;
  const here = data.stops.findIndex(s => !s.passed);
  return (
    <>
      <main className={c.main}>
        {map && <div className={c.map}><RouteMap line={data.line} stops={mapped} position={data.position && [data.position.lat, data.position.lng]} label={`Map of the route to ${data.title}`} /></div>}
        <div className={map ? c.sheet : c.pad}>
          <div>{a && <p className={c.m} style={{ fontWeight: 600 }}>On the way to {a.name}, {a.km} km left</p>}<h1 className={c.h1}>{title}</h1>
            {data.phase === "now" && !data.position && <p className={c.m} style={{ marginTop: 6 }}>We can't see the {home.business.unit}'s place right now. The stops below are the plan.</p>}
            {data.position && <p className={c.m} style={{ marginTop: 6 }}>Place seen at {at(data.position.at, tz)}</p>}</div>
          {data.crew && <div className={`${c.card} ${c.row}`}><span className={`${c.dot} ${c.face}`}>{data.crew.name[0]}</span><span className={c.grow}><span className={c.b} style={{ display: "block" }}>{data.crew.name}</span><span className={c.m}>Your {data.crew.role}</span></span>{home.business.phone && <a href={`tel:${home.business.phone}`} className={c.round} data-look="solid" aria-label="Call us"><Phone size={20} aria-hidden /></a>}</div>}
          {data.stops.length > 0 ? <Steps rows={data.stops.map((s, i) => ({ key: `${i}`, label: s.name || `Stop ${i + 1}`, note: clock(s.time), state: !data.position ? "next" as const : s.passed ? "done" as const : i === here ? "now" as const : "next" as const }))} />
            : <p className={c.lead}>We are still planning your stops. They show here as soon as they are fixed.</p>}
        </div>
      </main>
      <Tabs on="route" />
    </>
  );
}

interface GuideData { unit: string | null; cover: string | null; wifi: { name: string; password: string } | null; card: { icon: string; label: string; value: string; hint: string } | null; pages: { icon: string; title: string; hint: string; body: string }[] }
export function GuidePage() {
  const { to, key, home } = useGuest();
  const { data, error, load } = useLoad<GuideData>(to("/guide"), key);
  const [show, setShow] = useState(false);
  const [copied, setCopied] = useState(false);
  if (error) return <><Failed error={error} retry={load} /><Tabs on="guide" /></>;
  if (!data) return <><Loading rows={[230, 96, 60, 60, 60]} /><Tabs on="guide" /></>;
  const n = home.trip.nights + 1;
  const copy = async () => { try { await navigator.clipboard.writeText(data.wifi!.password); setCopied(true); } catch { /* the password is on screen */ } };
  return (
    <>
      <main className={c.main}>
        <Hero photo={data.cover} over={home.business.is_trip ? `Your home for ${n} days` : "Your place"} title={data.unit ?? "Your guide"} height={250} />
        <div className={c.sheet}>
          {(data.wifi || data.card) && <div className={c.duo} style={data.wifi && data.card ? undefined : { gridTemplateColumns: "1fr" }}>
            {data.wifi && <button type="button" data-look="solid" onClick={() => (show ? copy() : setShow(true))}><small style={{ color: "var(--photo-ink)" }}><WifiHigh size={20} color="var(--accent)" aria-hidden />Wi-Fi</small><span className={c.b} style={{ display: "block", marginTop: 6 }}>{data.wifi.name}</span><span style={{ fontSize: 14, color: "var(--on-dim)", overflowWrap: "anywhere" }}>{!show ? "Tap for password" : data.wifi.password || "No password"} {show && data.wifi.password && (copied ? "Copied" : <Copy size={14} aria-label="Copy" style={{ display: "inline" }} />)}</span></button>}
            {data.card && <div data-look="soft" data-hue={hueOf(data.card.icon)}><small>{<Icon name={data.card.icon} size={20} />}{data.card.label}</small><span className={c.b} style={{ display: "block", marginTop: 6 }}>{data.card.value}</span><span style={{ fontSize: 14 }}>{data.card.hint}</span></div>}
          </div>}
          {data.pages.length > 0 ? <section className={c.tight}><h2 className={c.h2}>How things work</h2>
            <div className={c.list}>{data.pages.map((p, i) => (
              <details key={i} className={c.more}><summary className={c.item}><span className={c.dot}><Icon name={p.icon} /></span><span className={c.grow}><span className={c.b} style={{ display: "block" }}>{p.title}</span>{p.hint && <span className={c.m}>{p.hint}</span>}</span><CaretRight size={17} weight="bold" aria-hidden /></summary><p className={c.moreBody}>{p.body || p.hint}</p></details>
            ))}</div></section>
            : <p className={c.lead}>We have not written the guide yet. Ask us anything on the Help page.</p>}
        </div>
      </main>
      <Tabs on="guide" />
    </>
  );
}
