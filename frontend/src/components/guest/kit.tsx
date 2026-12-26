"use client";
// Small parts the guest app and the staff phone page share: icons, bars, buttons, loading / error states, photo picking and the
// "load and keep fresh" hook. Look and rules: guest.module.css.
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { Drawer } from "@base-ui/react/drawer";
import { animate, AnimatePresence, motion, useMotionValue, useReducedMotion, useTransform } from "framer-motion";
import {
  AirplaneTilt, Bag, Bathtub, Bed, BookOpen, CalendarBlank, Car, CaretLeft, CaretRight, ChatCircle, Check, Clock, Coffee, Couch, Drop, Flame, ForkKnife, GasPump,
  Gift, Heartbeat, Key, Path, Plug, ShieldCheck, Siren, Snowflake, Star, Television, TShirt, Wallet, Waves, WifiHigh, Wrench, type Icon as IconType,
} from "@phosphor-icons/react";
import { ApiError, call } from "@/lib/guestApp";
import c from "./guest.module.css";

/** The icon names a business can choose from (backend schemas/guest_app.ICONS), all from one family (Phosphor, MIT). */
export const ICONS: Record<string, IconType> = {
  wrench: Wrench, bath: Bathtub, utensils: ForkKnife, fuel: GasPump, route: Path, calendar: CalendarBlank, bag: Bag, star: Star, message: ChatCircle,
  shirt: TShirt, plane: AirplaneTilt, wifi: WifiHigh, snowflake: Snowflake, bed: Bed, flame: Flame, plug: Plug, droplets: Drop, tv: Television, key: Key,
  car: Car, waves: Waves, coffee: Coffee, shield: ShieldCheck, wallet: Wallet, heart: Heartbeat, clock: Clock, book: BookOpen, siren: Siren, sofa: Couch,
  gift: Gift,   // ours, for an extra in a list
};
/** The colour each subject has everywhere in the app (guest.module.css, data-hue). */
const HUE: Record<string, string> = {
  wrench: "terracotta", siren: "terracotta", heart: "terracotta", flame: "terracotta", gift: "terracotta", star: "terracotta",
  bath: "blue", droplets: "blue", snowflake: "blue", wifi: "blue", waves: "blue", calendar: "blue", book: "blue", tv: "blue", bag: "blue",
  utensils: "green", route: "green", car: "green", shield: "green", wallet: "green", plane: "green", bed: "green",
};
export const hueOf = (name: string) => HUE[name] ?? "sand";
export const personHue = (n: number) => ["terracotta", "blue", "green", "sand"][n % 4];
export function Icon({ name, size = 23 }: { name: string; size?: number }) {
  const I = ICONS[name] ?? ChatCircle;
  return <I size={size} weight={name === "wifi" ? "bold" : "duotone"} data-hue={hueOf(name)} aria-hidden />;
}
export const SPRING = { type: "spring", duration: 0.38, bounce: 0.18 } as const;

/** Pictures come from private storage with an address that changes at every load, so next/image (which caches by address) cannot
 *  serve them, and a refresh must not fetch the same photo again: the first address stays until it stops working. */
export function Photo({ src, alt = "", className, fallback = null }: { src: string | null | undefined; alt?: string; className?: string; fallback?: ReactNode }) {
  const file = src?.split("?")[0];
  const [kept, setKept] = useState({ file, src });
  const [bad, setBad] = useState<string | null>(null);
  if (kept.file !== file) setKept({ file, src });
  const use = kept.file === file ? kept.src : src;
  if (!use || bad === use) return <>{fallback}</>;
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={use} alt={alt} className={className} onError={() => (src && src !== use ? setKept({ file, src }) : setBad(use))} />;
}

/** Digits that roll when the number changes (Open UI: Blinkit cart). Read out as one plain word. */
export function Roll({ children: text }: { children: string }) {
  return (
    <span className={c.roll}><span className={c.sr}>{text}</span>
      {text.split("").map((ch, i) => (
        <span key={text.length - i} aria-hidden><AnimatePresence mode="popLayout" initial={false}>
          <motion.span key={ch} initial={{ y: "90%", opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: "-90%", opacity: 0 }} transition={SPRING}>{ch}</motion.span>
        </AnimatePresence></span>
      ))}
    </span>
  );
}

/** A sheet over the page. Drag it down, tap outside or press Escape to close (Base UI). */
export function Sheet({ open, close, title, children }: { open: boolean; close: () => void; title: string; children: ReactNode }) {
  return (
    <Drawer.Root open={open} onOpenChange={o => { if (!o) close(); }}>
      <Drawer.Portal container={typeof document === "undefined" ? undefined : document.querySelector<HTMLElement>("[data-look-root]")}>
        <Drawer.Backdrop className={c.backdrop} />
        <Drawer.Viewport className={c.viewport}>
          <Drawer.Popup className={c.popup}>
            <div className={c.grab} aria-hidden />
            <Drawer.Content className={c.stack} style={{ gap: 20 }}><Drawer.Title className={c.h1} style={{ fontSize: 26 }}>{title}</Drawer.Title>{children}</Drawer.Content>
          </Drawer.Popup>
        </Drawer.Viewport>
      </Drawer.Portal>
    </Drawer.Root>
  );
}

/** Slide to agree (Open UI: CRED slide to unlock). The drag is the "I mean it"; Enter, Space or a screen reader's tap also works. */
export function Slide({ label, off, state, onDone }: { label: string; off?: boolean; state: "idle" | "busy" | "done"; onDone: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const x = useMotionValue(0);
  const still = useReducedMotion();
  const fill = useTransform(x, v => `inset(0 calc(100% - ${v + 58}px) 0 0 round 999px)`);
  const word = useTransform(x, [0, 110], [1, 0]);
  const end = () => Math.max(1, (box.current?.offsetWidth ?? 320) - 62);
  useEffect(() => { if (state === "idle") animate(x, 0, SPRING); }, [state, x]);
  const finish = async () => { await animate(x, end(), { duration: 0.16 }); onDone(); };
  const idle = state === "idle";
  return (
    <div className={c.slide} ref={box}>
      <motion.div className={c.track} data-off={off} initial={false} animate={{ width: idle ? "100%" : 62 }} transition={still ? { duration: 0 } : { type: "spring", duration: 0.45, bounce: 0.12 }}>
        {idle ? (
          <>
            {!off && <motion.div className={c.slideFill} style={{ clipPath: fill }} />}
            <motion.span className={c.slideWord} style={{ opacity: word }} aria-hidden>{label}</motion.span>
            <motion.button type="button" className={c.knob} aria-label={label} disabled={off} style={{ x }} drag={off ? false : "x"} dragConstraints={box} dragElastic={0.04} dragMomentum={false}
              onDragEnd={(_, i) => { const far = x.get() / end(); if (far > 0.8 || (far > 0.4 && i.velocity.x > 600)) finish(); else animate(x, 0, SPRING); }}
              onClick={e => { if (e.detail === 0) finish(); else if (x.get() < 4) animate(x, [0, 26, 0], { duration: 0.5 }); }}><CaretRight size={22} weight="bold" aria-hidden /></motion.button>
          </>
        ) : state === "busy" ? <span className={c.spin} role="status" aria-label="Saving" /> : <Tick size={28} />}
      </motion.div>
    </div>
  );
}

/** The one tick of the app: drawn once, when something has really finished. */
export function Tick({ size = 44 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <motion.path d="M5 12.5l4.6 4.6L19 7.6" initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 0.32, delay: 0.16, ease: [0.23, 1, 0.32, 1] }} />
    </svg>
  );
}
export function Done({ party }: { party?: string }) {
  const box = useRef<HTMLDivElement>(null);
  // `party` names the one moment worth paper confetti (check-in finished); once per visit.
  useEffect(() => {
    if (!party || !box.current || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    try { if (sessionStorage.getItem(party)) return; sessionStorage.setItem(party, "1"); } catch { return; }
    const css = getComputedStyle(box.current), r = box.current.getBoundingClientRect();
    const colors = ["--act", "--now", "--accent"].map(k => css.getPropertyValue(k).trim());
    import("canvas-confetti").then(m => m.default({ particleCount: 70, spread: 75, startVelocity: 32, ticks: 130, scalar: 0.9, colors, origin: { x: 0.5, y: (r.top + r.height / 2) / window.innerHeight } }));
  }, [party]);
  return <motion.div ref={box} className={c.done} initial={{ scale: 0.8, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ type: "spring", duration: 0.5, bounce: 0.35 }}><Tick /></motion.div>;
}

export function Bar({ title, back, right }: { title: string; back: string; right?: ReactNode }) {
  return (
    <header className={c.bar}>
      <Link href={back} className={c.round} aria-label="Back"><CaretLeft size={20} weight="bold" aria-hidden /></Link>
      <h1 className={`${c.b} ${c.grow}`}>{title}</h1>
      {right}
    </header>
  );
}

/** The guest app's own name (owner, 23 Dec 2026). The business's brand leads; this is the only place the name shows. */
export function MadeWith() {
  return <p className={c.m} style={{ textAlign: "center", padding: "10px 0" }}>Powered by Jolliday</p>;
}

export function ErrorNote({ children }: { children: ReactNode }) {
  return children ? <p role="alert" className={c.error}>{children}</p> : null;
}

/** Nothing could be shown: what happened, and the one thing to do. */
export function Problem({ title, hint, action }: { title: string; hint: string; action?: ReactNode }) {
  return (
    <div className={c.pad} style={{ paddingTop: 72 }}>
      <h1 className={c.h1}>{title}</h1>
      <p className={c.lead}>{hint}</p>
      {action}
    </div>
  );
}
export function Failed({ error, retry }: { error: ApiError; retry: () => void }) {
  return (
    <Problem title={error.status === 0 ? "You are offline" : "This did not load"} hint={error.message}
      action={<button type="button" className={c.btn} onClick={retry}>Try again</button>} />
  );
}
export function Loading({ rows = [180, 90, 90, 90] }: { rows?: number[] }) {
  return (
    <div className={c.pad} role="status" aria-label="Loading">
      {rows.map((h, i) => <div key={i} className={c.sk} style={{ height: h }} />)}
    </div>
  );
}

/** What was last loaded, for this visit only: going back to a screen shows it at once, then refreshes it. */
const seen = new Map<string, unknown>();

/** Load a path, keep it fresh every `every` ms while the page is visible, and let a save put its answer straight in. */
export function useLoad<T>(path: string | null, key: string | null, every?: number) {
  const id = `${path}|${key}`;
  const [got, setGot] = useState<{ id: string; data: T } | null>(null);
  const setData = useCallback((d: T) => { seen.set(id, d); setGot({ id, data: d }); }, [id]);
  const data = got?.id === id ? got.data : ((path && (seen.get(id) as T | undefined)) || null);
  const [error, setError] = useState<ApiError | null>(null);
  const live = useRef(path);
  const load = useCallback(async () => {
    if (!path) return;
    try {
      const d = await call<T>(path, { key });
      if (live.current === path) { setData(d); setError(null); }
    } catch (e) {
      if (live.current === path) setError(e as ApiError);
    }
  }, [path, key, setData]);
  useEffect(() => { live.current = path; load(); }, [path, load]);
  useEffect(() => {
    if (!every) return;
    const tick = () => { if (document.visibilityState === "visible") load(); };
    const t = window.setInterval(tick, every);
    document.addEventListener("visibilitychange", tick);
    return () => { window.clearInterval(t); document.removeEventListener("visibilitychange", tick); };
  }, [every, load]);
  return { data, error: data ? null : error, load, setData };
}

/** One save at a time: `busy` while it runs, `error` in the server's own words. */
export function useSave() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async (job: () => Promise<void>) => {
    if (busy) return;
    setBusy(true); setError(null);
    try { await job(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  return { busy, error, setError, save };
}

/** Phone photos are 5-10 MB: shrink before sending so it works on a weak signal. Anything we cannot draw goes as it is. */
export async function shrink(file: File, side = 1600): Promise<File> {
  if (!file.type.startsWith("image/")) return file;
  try {
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, side / Math.max(bmp.width, bmp.height));
    if (k === 1 && file.size < 1_500_000) return file;
    const cv = document.createElement("canvas");
    cv.width = Math.round(bmp.width * k); cv.height = Math.round(bmp.height * k);
    cv.getContext("2d")!.drawImage(bmp, 0, 0, cv.width, cv.height);
    const blob = await new Promise<Blob | null>(r => cv.toBlob(r, "image/jpeg", 0.85));
    return blob ? new File([blob], "photo.jpg", { type: "image/jpeg" }) : file;
  } catch { return file; }
}
export function PhotoButton({ onPick, label, children, className, camera, disabled }: {
  onPick: (f: File) => void; label: string; children: ReactNode; className: string; camera?: boolean; disabled?: boolean;
}) {
  return (
    <label style={{ display: "contents", cursor: "pointer" }}>
      <input type="file" accept="image/jpeg,image/png,image/webp" className={c.fileInput} aria-label={label} disabled={disabled}
        {...(camera ? { capture: "environment" as const } : {})}
        onChange={async e => { const f = e.target.files?.[0]; e.target.value = ""; if (f) onPick(await shrink(f)); }} />
      <span className={className} aria-disabled={disabled || undefined} aria-hidden>{children}</span>
    </label>
  );
}

export function Steps({ rows }: { rows: { key: string; label: string; note: string | null; state: "done" | "now" | "next" }[] }) {
  return (
    <ol className={c.line}>
      {rows.map(r => (
        <li key={r.key} data-state={r.state}>
          <i>{r.state === "done" && <Check size={12} weight="bold" aria-hidden />}</i>
          <span><b>{r.label}</b>{r.note && <span className={c.m} style={{ display: "block" }}>{r.note}</span>}<span className={c.sr}>{r.state === "done" ? "Done" : r.state === "now" ? "Now" : "Still to come"}</span></span>
        </li>
      ))}
    </ol>
  );
}

export function Row({ href, icon, title, note, right, onClick }: { href?: string; icon: ReactNode; title: string; note?: ReactNode; right?: ReactNode; onClick?: () => void }) {
  const inner = <>{icon}<span className={c.grow}><span className={c.b} style={{ display: "block" }}>{title}</span>{note && <span className={c.m} style={{ display: "block" }}>{note}</span>}</span>{right ?? ((href || onClick) && <CaretRight size={17} weight="bold" aria-hidden className={c.m} />)}</>;
  return href ? <Link href={href} className={c.item}>{inner}</Link> : onClick ? <button type="button" onClick={onClick} className={c.item}>{inner}</button> : <div className={c.item}>{inner}</div>;
}
export const uid = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2, 12)}`);
