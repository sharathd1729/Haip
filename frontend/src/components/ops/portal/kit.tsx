"use client";
// Parts every Operations screen shares: icons, faces, pills, the page head, loading and error states, and a clock that ticks.
import { useEffect, useState, type ReactNode } from "react";
import {
  Bath, BedDouble, BellRing, BookOpen, CalendarDays, Car, Clock, Coffee, Droplets, Flame, Fuel, Gift, HeartPulse, KeyRound, MessageCircle, Plane, Plug, Route, ShieldCheck, Shirt,
  ShoppingBag, Siren, Snowflake, Sofa, Star, Timer, Tv, UtensilsCrossed, Wallet, Waves, Wifi, Wrench, type LucideIcon,
} from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { errorText } from "@/components/marketing/ads";
import { useHydrated } from "@/lib/bookingAgenda";
import type { Tone } from "@/lib/opsPortal";
import c from "./portal.module.css";

export { c };
/** The names a business can choose from (backend schemas/guest_app.ICONS). */
const ICONS: Record<string, LucideIcon> = {
  wrench: Wrench, bath: Bath, utensils: UtensilsCrossed, fuel: Fuel, route: Route, calendar: CalendarDays, bag: ShoppingBag, star: Star, message: MessageCircle, shirt: Shirt,
  plane: Plane, wifi: Wifi, snowflake: Snowflake, bed: BedDouble, flame: Flame, plug: Plug, droplets: Droplets, tv: Tv, key: KeyRound, car: Car, waves: Waves, coffee: Coffee,
  shield: ShieldCheck, wallet: Wallet, heart: HeartPulse, clock: Clock, book: BookOpen, siren: Siren, sofa: Sofa, gift: Gift, bell: BellRing,
};
export function Tile({ name, tone, big }: { name: string; tone?: Tone; big?: boolean }) {
  const I = ICONS[name] ?? MessageCircle;
  return <span className={`${c.icon} ${c.tone}`} data-tone={tone} data-big={big || undefined}><I size={big ? 21 : 19} strokeWidth={1.8} aria-hidden /></span>;
}
export function Face({ name, small }: { name: string; small?: boolean }) {
  const hue = [...name].reduce((n, ch) => n + ch.charCodeAt(0), 0) % 4;   // the same person always has the same colour
  return <span className={c.face} data-hue={hue} data-small={small || undefined} aria-hidden>{name.trim().slice(0, 1).toUpperCase()}</span>;
}
export function Pill({ tone, clock, children }: { tone?: Tone; clock?: boolean; children: ReactNode }) {
  return <span className={c.pill} data-tone={tone}>{clock && <Timer size={13} aria-hidden />}{children}</span>;
}
export function Head({ title, sub, children }: { title: string; sub?: ReactNode; children?: ReactNode }) {
  return <div className={c.head}><div><h1 className={c.h1}>{title}</h1>{sub && <p className={c.sub}>{sub}</p>}</div>{children && <div className={`${c.row} ${c.wrap}`}>{children}</div>}</div>;
}
/** The time now, every `ms`. 0 until the browser is there, so the first drawing is the same on the server. */
export function useNow(ms = 1000): number {
  const [now, set] = useState(0);
  useEffect(() => { set(Date.now()); const t = window.setInterval(() => set(Date.now()), ms); return () => window.clearInterval(t); }, [ms]);
  return now;
}
/** Loading, failed or the screen itself. Old data stays on screen when a refresh fails. */
export function Loaded<T>({ q, what, children }: { q: { data: T | undefined; isError: boolean; error?: unknown; refetch: () => unknown }; what: string; children: (d: T) => ReactNode }) {
  const hydrated = useHydrated();
  if (hydrated && q.data !== undefined) return <>{children(q.data)}</>;
  if (q.isError) return <div className={`${c.card} ${c.pad}`} role="alert"><p className={c.title}>We could not load {what}</p><p className={c.small}>{errorText(q.error, "Check your connection, then try again.")}</p>
    <button type="button" className={c.btn} data-main style={{ marginTop: 12 }} onClick={() => q.refetch()}>Try again</button></div>;
  return <div className="flex flex-col gap-3" aria-busy="true"><Skeleton className="h-10 w-60" /><Skeleton className="h-48" /><Skeleton className="h-28" /></div>;
}
export function Empty({ title, hint, children }: { title: string; hint?: string; children?: ReactNode }) {
  return <div className={c.none}><p className={c.title}>{title}</p>{hint && <p className={c.small}>{hint}</p>}{children && <div style={{ marginTop: 12 }}>{children}</div>}</div>;
}
