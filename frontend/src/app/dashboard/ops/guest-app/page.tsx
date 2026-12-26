"use client";
// Your guest app (drawing OpsSetup): master switch, logo/cover/colour/font, feature toggles, phone numbers,
// messaging toggles, extras count, and a live phone preview that updates as you edit.
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  BookOpen, Copy, FileSignature, Home, MapPin, MessageCircle, Phone, Route, Send, ShieldCheck, ShoppingBag, Smartphone, Star, Upload,
} from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import api from "@/lib/api";
import { useCan } from "@/lib/access";
import { useToast } from "@/components/ui/toast";
import { THEME_COLOR } from "@/lib/guestLook";
import type { GuestAppFeatures, GuestAppSettings, GuestAppSettingsView } from "@/lib/opsPortal";
import { useAct } from "@/components/ops/portal/useAct";
import { c, Head, Loaded } from "@/components/ops/portal/kit";

const THEME_LABELS: Record<string, string> = {
  evergreen: "Evergreen",
  sunset: "Sunset",
  ocean: "Ocean",
  plum: "Plum",
  ink: "Ink",
};
const THEME_BG: Record<string, string> = {
  evergreen: "#0F3A2D",
  sunset: "#7C351B",
  ocean: "#0C2A4D",
  plum: "#3A1D3F",
  ink: "#141616",
};

const FEATURE_ROWS: { key: keyof GuestAppFeatures; title: string; desc: string; icon: typeof ShieldCheck }[] = [
  { key: "checkin", title: "Check-in with IDs", desc: "Required before arrival", icon: ShieldCheck },
  { key: "indemnity", title: "Indemnity form", desc: "Signed by the main guest only", icon: FileSignature },
  { key: "extras", title: "Extras shop", desc: "Paid with Razorpay", icon: ShoppingBag },
  { key: "route", title: "Route and live location", desc: "Caravans and trips only", icon: Route },
  { key: "requests", title: "Requests and chat", desc: "Alerts your team at once", icon: MessageCircle },
  { key: "guide", title: "Guide", desc: "Wi-Fi and how things work", icon: BookOpen },
  { key: "rating", title: "Rating after the trip", desc: "Shown after check-out", icon: Star },
];

function PhonePreview({ look, cover, draft }: { look: GuestAppSettingsView["look"]; cover: string | null; draft: GuestAppSettings }) {
  const accent = THEME_BG[draft.theme] ?? THEME_COLOR[draft.theme] ?? "#0F3A2D";
  const heroBg = cover
    ? { backgroundImage: `url(${cover})` }
    : { background: `linear-gradient(135deg, ${accent} 0%, color-mix(in srgb, ${accent} 70%, #000) 100%)` };

  const tabs = [
    { key: "home", label: "Home", icon: Home, on: true },
    { key: "extras", label: "Extras", icon: ShoppingBag, on: draft.features.extras },
    { key: "route", label: "Route", icon: MapPin, on: draft.features.route },
    { key: "requests", label: "Help", icon: MessageCircle, on: draft.features.requests },
    { key: "guide", label: "Guide", icon: BookOpen, on: draft.features.guide },
  ].filter(t => t.on);

  return (
    <aside className={c.phoneFrame} aria-label="Guest app preview">
      <div className={c.phoneHero} style={heroBg}>
        <div className={c.row} style={{ justifyContent: "space-between" }}>
          {look.logo_url ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={look.logo_url} alt="" style={{ height: 26, maxWidth: 110, objectFit: "contain", borderRadius: 6, background: "rgb(255 255 255 / .12)", padding: "2px 6px" }} />
          ) : (
            <span style={{ fontWeight: 700, fontSize: 13 }}>{look.name}</span>
          )}
          <span style={{ width: 28, height: 28, borderRadius: 99, background: "rgb(255 255 255 / .18)", display: "flex", alignItems: "center", justifyContent: "center" }}>
            <Smartphone size={14} aria-hidden />
          </span>
        </div>
        <div>
          <p style={{ fontSize: 12, opacity: 0.88 }}>Hello Priya</p>
          <p style={{ fontFamily: "var(--font-display)", fontSize: 22, fontWeight: 600, lineHeight: 1.15 }}>Your trip in 5 days</p>
        </div>
      </div>

      <div className={c.phoneBody}>
        <div style={{ border: "1px solid var(--haip-border)", borderRadius: 14, padding: 11, display: "flex", justifyContent: "space-between", fontSize: 12 }}>
          <div><p className={c.tiny}>Check-in</p><b>Sun 27 Dec</b><p className={c.tiny}>12:00 pm</p></div>
          <div style={{ textAlign: "right" }}><p className={c.tiny}>Check-out</p><b>Tue 29 Dec</b><p className={c.tiny}>12:00 pm</p></div>
        </div>

        {draft.features.checkin && (
          <div style={{ background: accent, color: "#fff", borderRadius: 14, padding: "12px 14px", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
            <div>
              <p style={{ fontSize: 13, fontWeight: 700 }}>Finish your check-in</p>
              <p style={{ fontSize: 11, opacity: 0.86 }}>{draft.features.indemnity ? "IDs, indemnity and balance" : "IDs and balance"}</p>
            </div>
            <span style={{ fontSize: 12, fontWeight: 700, background: "rgb(255 255 255 / .18)", borderRadius: 99, padding: "5px 10px" }}>Open</span>
          </div>
        )}

        <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 8, textAlign: "center", fontSize: 11, fontWeight: 600 }}>
          {draft.features.route && <div className={c.card} style={{ padding: "10px 4px", borderRadius: 12 }}><Route size={16} style={{ margin: "0 auto 4px" }} aria-hidden />Route</div>}
          {draft.features.guide && <div className={c.card} style={{ padding: "10px 4px", borderRadius: 12 }}><BookOpen size={16} style={{ margin: "0 auto 4px" }} aria-hidden />Guide</div>}
          {draft.features.requests && <div className={c.card} style={{ padding: "10px 4px", borderRadius: 12 }}><MessageCircle size={16} style={{ margin: "0 auto 4px" }} aria-hidden />Help</div>}
          <div className={c.card} style={{ padding: "10px 4px", borderRadius: 12 }}><Phone size={16} style={{ margin: "0 auto 4px" }} aria-hidden />Call us</div>
        </div>

        {draft.features.extras && (
          <div>
            <p style={{ fontSize: 13, fontWeight: 700, marginBottom: 8 }}>Plan your evenings</p>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
              <div style={{ borderRadius: 12, background: "var(--haip-olive-bg)", padding: 10 }}>
                <p style={{ fontSize: 12, fontWeight: 700 }}>Bonfire night</p>
                <p className={c.tiny}>₹1,500</p>
              </div>
              <div style={{ borderRadius: 12, background: "var(--haip-olive-bg)", padding: 10 }}>
                <p style={{ fontSize: 12, fontWeight: 700 }}>Cinema stars</p>
                <p className={c.tiny}>₹2,500</p>
              </div>
            </div>
          </div>
        )}
      </div>

      <div className={c.phoneNav} style={{ gridTemplateColumns: `repeat(${Math.max(1, tabs.length)}, 1fr)` }}>
        {tabs.map((t, i) => (
          <div key={t.key} style={{ color: i === 0 ? accent : undefined }}>
            <t.icon size={16} style={{ margin: "0 auto 3px" }} aria-hidden />
            <div>{t.label}</div>
          </div>
        ))}
      </div>
    </aside>
  );
}

function Screen({ d, extraCount }: { d: GuestAppSettingsView; extraCount: number }) {
  const manage = useCan()("ops.manage");
  const qc = useQueryClient();
  const { toast } = useToast();
  const [draft, setDraft] = useState<GuestAppSettings>(d.settings);
  const [uploading, setUploading] = useState<"logo" | "cover" | null>(null);
  const logoRef = useRef<HTMLInputElement>(null);
  const coverRef = useRef<HTMLInputElement>(null);

  useEffect(() => { setDraft(d.settings); }, [d.settings]);

  const act = useAct<GuestAppSettingsView>(next => {
    qc.setQueryData(["ops-guest-app-settings"], next);
  });

  function save(next: GuestAppSettings, msg = "Saved") {
    setDraft(next);
    act.mutate({ path: "/ops/guest-app", method: "put", body: next, done: msg });
  }

  async function upload(what: "logo" | "cover", file: File | undefined) {
    if (!file) return;
    setUploading(what);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const { data } = await api.post<GuestAppSettingsView>(`/ops/guest-app/photo?what=${what}`, fd);
      qc.setQueryData(["ops-guest-app-settings"], data);
      toast({ title: what === "logo" ? "Logo updated" : "Cover photo updated", variant: "success" });
    } catch {
      toast({ title: "Could not upload image", description: "Choose a JPG, PNG or WebP picture.", variant: "error" });
    } finally {
      setUploading(null);
    }
  }

  function copyUrl() {
    navigator.clipboard?.writeText(d.sign_in_url).catch(() => {});
    toast({ title: "Guest sign-in link copied", variant: "success" });
  }

  const guidesCount = Object.values(draft.guides ?? {}).reduce((n, g) => n + (g.pages?.length ?? 0), 0);
  const dirty = JSON.stringify(draft) !== JSON.stringify(d.settings);

  return (
    <div className={c.page}>
      <Head title="Your guest app" sub="Changes show in the app at once">
        <Link href="/dashboard/ops/arrivals" className={c.btn}><Send size={15} aria-hidden />Send to a guest</Link>
        {manage && (
          <div className={`${c.card} ${c.row}`} style={{ padding: "6px 12px 6px 14px", borderRadius: 99 }}>
            <span style={{ fontSize: 13, fontWeight: 700 }}>{draft.enabled ? "On" : "Off"}</span>
            <button type="button" role="switch" aria-checked={draft.enabled} aria-label="Switch guest app on or off" className={c.toggle}
              disabled={act.isPending} onClick={() => save({ ...draft, enabled: !draft.enabled }, !draft.enabled ? "Guest app switched on" : "Guest app switched off")} />
          </div>
        )}
      </Head>

      <div className={c.setupGrid}>
        <div className={c.col} style={{ gap: 16 }}>
          {/* Logo & Colour */}
          <section className={`${c.card} ${c.pad}`} style={{ display: "flex", alignItems: "center", gap: 16, flexWrap: "wrap" }}>
            <div style={{ width: 92, height: 64, borderRadius: 12, background: THEME_BG[draft.theme] ?? "#0F3A2D", display: "flex", alignItems: "center", justifyContent: "center", overflow: "hidden", color: "#fff", flex: "none" }}>
              {d.look.logo_url ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={d.look.logo_url} alt="" style={{ maxWidth: "85%", maxHeight: "80%", objectFit: "contain" }} />
              ) : <span style={{ fontFamily: "var(--font-display)", fontSize: 22 }}>{d.look.name.slice(0, 1)}</span>}
            </div>
            <div style={{ flex: 1, minWidth: 200 }}>
              <p className={c.title} style={{ marginBottom: 8 }}>Logo and colour</p>
              <div className={c.swatches}>
                {d.choices.themes.map(th => (
                  <button key={th} type="button" className={c.swatch} aria-label={THEME_LABELS[th] ?? th} title={THEME_LABELS[th] ?? th}
                    aria-pressed={draft.theme === th} disabled={!manage || act.isPending}
                    onClick={() => save({ ...draft, theme: th }, "Colour updated")}>
                    <span style={{ background: THEME_BG[th] ?? "#0F3A2D" }} />
                  </button>
                ))}
              </div>
            </div>
            {manage && (
              <div className={c.row}>
                <input ref={logoRef} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={e => upload("logo", e.target.files?.[0])} />
                <input ref={coverRef} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={e => upload("cover", e.target.files?.[0])} />
                <button type="button" className={c.btn} disabled={uploading !== null} onClick={() => logoRef.current?.click()}>
                  <Upload size={14} aria-hidden />{uploading === "logo" ? "Uploading…" : "Change logo"}
                </button>
                <button type="button" className={c.btn} disabled={uploading !== null} onClick={() => coverRef.current?.click()}>
                  {uploading === "cover" ? "Uploading…" : "Cover photo"}
                </button>
              </div>
            )}
          </section>

          {/* What guests can use */}
          <section className={c.card}>
            <div style={{ padding: "16px 18px", borderBottom: "1px solid var(--haip-border)" }}>
              <h2 className={c.h2}>What guests can use</h2>
            </div>
            {FEATURE_ROWS.map(row => {
              const Icon = row.icon;
              const on = draft.features[row.key];
              const blockedIndemnity = row.key === "indemnity" && !on && draft.indemnity.length === 0;
              const desc = row.key === "extras" ? `${extraCount} extra${extraCount === 1 ? "" : "s"}, paid with Razorpay`
                : row.key === "guide" ? `Wi-Fi and ${guidesCount} page${guidesCount === 1 ? "" : "s"}`
                  : blockedIndemnity ? "Add your indemnity text first to turn this on" : row.desc;
              return (
                <div key={row.key} className={c.toggleRow}>
                  <Icon size={20} style={{ color: "var(--haip-fg-muted)", flex: "none" }} aria-hidden />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <p className={c.title} style={{ fontSize: 15 }}>{row.title}</p>
                    <p className={c.tiny}>{desc}</p>
                  </div>
                  <button type="button" role="switch" aria-checked={on} aria-label={row.title} className={c.toggle}
                    disabled={!manage || act.isPending || blockedIndemnity}
                    onClick={() => save({ ...draft, features: { ...draft.features, [row.key]: !on } })} />
                </div>
              );
            })}
          </section>

          {/* Numbers & Messaging */}
          <section className={`${c.card} ${c.pad}`} style={{ display: "flex", flexDirection: "column", gap: 14 }}>
            <h2 className={c.h2}>Numbers, font and messages</h2>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 12 }}>
              <label className={c.field}>Call us number<input className={c.input} disabled={!manage} placeholder="+91 98765 43210" value={draft.phone} onChange={e => setDraft({ ...draft, phone: e.target.value })} /></label>
              <label className={c.field}>Emergency number<input className={c.input} disabled={!manage} placeholder="+91 98765 43210" value={draft.emergency_phone} onChange={e => setDraft({ ...draft, emergency_phone: e.target.value })} /></label>
              <label className={c.field}>Font style
                <select className={c.input} disabled={!manage} value={draft.font} onChange={e => setDraft({ ...draft, font: e.target.value })}>
                  {d.choices.fonts.map(f => <option key={f} value={f}>{f[0].toUpperCase() + f.slice(1)}</option>)}
                </select>
              </label>
            </div>
            <label className={c.field}>After-trip offer<input className={c.input} disabled={!manage} placeholder="e.g. 10% off for returning guests" value={draft.next_offer} onChange={e => setDraft({ ...draft, next_offer: e.target.value })} /></label>

            <div style={{ borderTop: "1px solid var(--haip-border)", paddingTop: 10 }}>
              {([
                ["send_link_on_booking", "Send link on booking", "Guests get the app link on WhatsApp when confirmed"],
                ["remind_missing", "Remind missing items", "Gentle reminders for IDs, indemnity, or balance"],
                ["tell_on_whatsapp", "Updates on WhatsApp too", "Send status updates outside the app as well"],
                ["code_on_new_phone", "Ask WhatsApp code on new phone", "Extra security when opened from another device"],
              ] as const).map(([key, title, desc]) => (
                <div key={key} className={c.toggleRow} style={{ padding: "10px 0" }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <p style={{ fontSize: 14, fontWeight: 600 }}>{title}</p>
                    <p className={c.tiny}>{desc}</p>
                  </div>
                  <button type="button" role="switch" aria-checked={draft[key]} aria-label={title} className={c.toggle}
                    disabled={!manage} onClick={() => setDraft({ ...draft, [key]: !draft[key] })} />
                </div>
              ))}
            </div>

            {manage && (
              <div className={c.row} style={{ justifyContent: "flex-end" }}>
                <button type="button" className={c.btn} data-main disabled={act.isPending || !dirty} onClick={() => save(draft, "Guest app settings saved")}>
                  Save changes
                </button>
              </div>
            )}
          </section>

          {/* Footer info */}
          <div className={`${c.card} ${c.pad}`} style={{ display: "flex", alignItems: "center", gap: 14, flexWrap: "wrap" }}>
            <MessageCircle size={20} style={{ color: "var(--haip-fg-muted)", flex: "none" }} aria-hidden />
            <div style={{ flex: 1, minWidth: 220 }}>
              <p className={c.title} style={{ fontSize: 14 }}>Guests get the link on WhatsApp when the booking is confirmed</p>
              <p className={c.tiny}>No download and no password. Opens on any phone.</p>
            </div>
            <button type="button" className={c.btn} onClick={copyUrl}><Copy size={14} aria-hidden />Copy sign-in link</button>
          </div>
        </div>

        <PhonePreview look={d.look} cover={d.cover} draft={draft} />
      </div>
    </div>
  );
}

export default function GuestAppSettingsPage() {
  const q = useQuery<GuestAppSettingsView>({
    queryKey: ["ops-guest-app-settings"],
    queryFn: () => api.get("/ops/guest-app").then(r => r.data),
    staleTime: 15_000,
  });
  const extrasQ = useQuery<unknown[]>({
    queryKey: ["ops-guest-app-extras"],
    queryFn: () => api.get("/ops/guest-app/extras").then(r => r.data),
    staleTime: 30_000,
  });
  return <Loaded q={q} what="guest app settings">{d => <Screen d={d} extraCount={extrasQ.data?.length ?? 0} />}</Loaded>;
}
