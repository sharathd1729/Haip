"use client";
// Shared Phase 1 Hospitality Block Library (6 of 12 core blocks).
// ZERO dependency on @puckeditor/core so the exact same React components render inside both the Puck
// editor canvas and the lean `sites/` SSR/ISR renderer. Every visual property reads from --site-*.
import { useEffect, useState, type ReactNode } from "react";
import {
  BedDouble,
  Bath,
  CalendarDays,
  Check,
  Coffee,
  Compass,
  Flame,
  Image as ImageIcon,
  MessageCircle,
  Trees,
  Users,
  Utensils,
  Wifi,
  X,
} from "lucide-react";
import { hrefOf, inr, type SiteEnv } from "../types";
import type { LiveDataV2, PackageItem, StayItem } from "../v2/types";
import { bookingCtaHref, isExternalBooking, type SiteIdentityConfig } from "./tokens";

export interface DesignRenderCtx {
  env: SiteEnv;
  live: LiveDataV2 | null;
  siteConfig: SiteIdentityConfig;
  isEditor?: boolean;
  /** The site has its own published /policies page; without one the footer never links to it. */
  hasPolicies?: boolean;
}

export interface GalleryPhoto {
  id: string;
  src: string;
  alt: string;
  consentCleared?: boolean;
}

function resolveAsset(ref: string | null | undefined, ctx: DesignRenderCtx): { src: string; alt: string } | null {
  if (!ref || typeof ref !== "string") return null;
  if (ref.startsWith("https://") || ref.startsWith("http://") || ref.startsWith("/")) {
    return { src: ref, alt: "" };
  }
  const key = ref.startsWith("asset:") ? ref.slice(6) : ref;
  const fromEnv = ctx.env.assets[key];
  if (fromEnv) return fromEnv;
  const fromLive = ctx.live?.assets?.[key];
  if (fromLive) return { src: fromLive.src, alt: fromLive.alt || "" };
  return null;
}

function firstWaHref(ctx: DesignRenderCtx): string | null {
  const pageWa = ctx.live?.page_wa?.["/"];
  if (pageWa?.href) return pageWa.href;
  const num = (ctx.siteConfig.contact.whatsapp || ctx.siteConfig.contact.phone || "").replace(/[^\d]/g, "");
  if (!num) return null;
  return `https://wa.me/${num}?text=${encodeURIComponent(`Hi! I'd like to enquire about ${ctx.siteConfig.name}.`)}`;
}

function consentGallery(ctx: DesignRenderCtx, enforceConsent: boolean, limit = 9): GalleryPhoto[] {
  const out: GalleryPhoto[] = [];
  const entries = Object.entries(ctx.env.assets || {});
  const logoId = ctx.siteConfig.logo?.startsWith("asset:") ? ctx.siteConfig.logo.slice(6) : null;
  for (const [id, asset] of entries) {
    if (logoId && id === logoId) continue;
    const cleared = (asset as { consentCleared?: boolean }).consentCleared !== false;
    if (enforceConsent && !cleared) continue;
    out.push({ id, src: asset.src, alt: asset.alt || ctx.siteConfig.name, consentCleared: cleared });
    if (out.length >= limit) break;
  }
  return out;
}

/** Editor hint words never show to guests: pass the label only in the editor. */
function MediaPlaceholder({ label }: { label?: string }) {
  return (
    <div className="sd-placeholder" aria-label={label}>
      <ImageIcon size={22} strokeWidth={1.5} aria-hidden="true" />
      <span>{label}</span>
    </div>
  );
}

// ── Shared Site Header (reads siteConfig.design.headerStyle) ──────────────────────────────────────────────

export function DesignSiteHeader({
  ctx,
  navLinks,
  onNavigate,
}: {
  ctx: DesignRenderCtx;
  navLinks?: { label: string; href: string }[];
  onNavigate?: (slug: string) => void;
}) {
  const { siteConfig } = ctx;
  const style = siteConfig.design.headerStyle || "overlay";
  const logo = resolveAsset(siteConfig.logo, ctx);
  const wa = firstWaHref(ctx);
  const extBook = isExternalBooking(siteConfig);
  const bookHref = bookingCtaHref(siteConfig, wa || "#booking");
  const links = navLinks || [
    { label: "Home", href: "/" },
    { label: "Stays", href: "#stays" },
    { label: "Gallery", href: "#gallery" },
    { label: "Rates", href: "#rates" },
  ];
  return (
    <header className={`sd-header sd-header--${style}`}>
      <div className="sd-wrap sd-header__bar">
        <a
          className="sd-brand"
          href={ctx.isEditor ? "#top" : hrefOf(ctx.env, "/")}
          onClick={e => {
            if (onNavigate) {
              e.preventDefault();
              onNavigate("/");
            }
          }}
        >
          {logo && (
            // eslint-disable-next-line @next/next/no-img-element
            <img className="sd-brand__logo" src={logo.src} alt={siteConfig.name} />
          )}
          {(!logo || siteConfig.showName !== false) && <span>{siteConfig.name}</span>}
        </a>
        <nav className="sd-nav" aria-label="Main">
          {links.map(l => (
            <a
              key={`${l.label}-${l.href}`}
              href={l.href.startsWith("/") && !ctx.isEditor ? hrefOf(ctx.env, l.href) : l.href}
              onClick={e => {
                if (onNavigate && l.href.startsWith("/")) {
                  e.preventDefault();
                  onNavigate(l.href);
                }
              }}
            >
              {l.label}
            </a>
          ))}
        </nav>
        <a
          className="sd-btn sd-btn--sm"
          href={bookHref}
          target={ctx.isEditor ? undefined : extBook || (!extBook && wa) ? "_blank" : undefined}
          rel={extBook || wa ? "noopener noreferrer" : undefined}
        >
          {!extBook && wa && <MessageCircle size={15} aria-hidden="true" />}
          <span>{siteConfig.headerCtaLabel || (extBook ? "Book now" : wa ? "Enquire" : "Check dates")}</span>
        </a>
      </div>
    </header>
  );
}

// ── 1. EditorialHero ──────────────────────────────────────────────────────────────────────────────────────

export interface EditorialHeroProps {
  id: string;
  layout?: "fullbleed" | "split" | "centered";
  eyebrow?: string;
  headline?: string;
  subhead?: string;
  primaryCta?: string;
  secondaryCta?: string;
  mediaRef?: string;
}

export function EditorialHero(props: EditorialHeroProps, ctx: DesignRenderCtx) {
  const layout = props.layout || "fullbleed";
  const picked = resolveAsset(props.mediaRef, ctx);
  const auto = !picked ? consentGallery(ctx, ctx.siteConfig.design.enforceGuestConsent, 1)[0] || null : null;
  const media = picked || (auto ? { src: auto.src, alt: auto.alt } : null);
  const wa = firstWaHref(ctx);
  const extBook = isExternalBooking(ctx.siteConfig);
  const primaryHref = bookingCtaHref(ctx.siteConfig, "#booking");

  const actions = (
    <div className="sd-actions">
      <a
        className="sd-btn"
        href={primaryHref}
        target={extBook && !ctx.isEditor ? "_blank" : undefined}
        rel={extBook ? "noopener noreferrer" : undefined}
      >
        {props.primaryCta || "Check availability"}
      </a>
      {props.secondaryCta && (
        <a
          className="sd-btn sd-btn--ghost"
          href={wa && layout !== "centered" ? "#stays" : wa || "#stays"}
        >
          {props.secondaryCta}
        </a>
      )}
    </div>
  );

  if (layout === "split") {
    return (
      <section id={props.id} className="sd-sec" data-block="EditorialHero">
        <div className="sd-wrap sd-hero__grid">
          <div style={{ display: "grid", gap: 18 }}>
            {props.eyebrow && <p className="sd-eyebrow">{props.eyebrow}</p>}
            <h1 className="sd-h1">{props.headline || ctx.siteConfig.name}</h1>
            {props.subhead && <p className="sd-lede">{props.subhead}</p>}
            {actions}
          </div>
          <div className="sd-hero__media-box">
            {media ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={media.src} alt={media.alt || props.headline || ctx.siteConfig.name} />
            ) : (
              <MediaPlaceholder label={ctx.isEditor ? "Add a hero photo from your Media Library" : undefined} />
            )}
          </div>
        </div>
      </section>
    );
  }

  if (layout === "centered") {
    return (
      <section id={props.id} className="sd-sec" data-block="EditorialHero">
        <div className="sd-wrap">
          <div className="sd-hero__center">
            {props.eyebrow && <p className="sd-eyebrow">{props.eyebrow}</p>}
            <h1 className="sd-h1">{props.headline || ctx.siteConfig.name}</h1>
            {props.subhead && <p className="sd-lede">{props.subhead}</p>}
            {actions}
          </div>
          {(media || ctx.isEditor) && <div className="sd-hero__wide">
            {media ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={media.src} alt={media.alt || props.headline || ctx.siteConfig.name} />
            ) : (
              <MediaPlaceholder label="Wide editorial photo (21:9 recommended)" />
            )}
          </div>}
        </div>
      </section>
    );
  }

  return (
    <section id={props.id} className="sd-sec sd-hero--fullbleed" data-block="EditorialHero">
      <div className="sd-hero__bg">
        {media ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={media.src} alt={media.alt || props.headline || ctx.siteConfig.name} />
        ) : (
          <div
            style={{
              width: "100%",
              height: "100%",
              background:
                "radial-gradient(circle at 20% 20%, color-mix(in srgb, var(--site-accent) 42%, transparent), transparent 55%), linear-gradient(160deg, var(--site-ink), color-mix(in srgb, var(--site-accent) 30%, #0f1110))",
            }}
          />
        )}
      </div>
      <div className="sd-hero__scrim" aria-hidden="true" />
      <div className="sd-wrap sd-hero__content">
        {props.eyebrow && <p className="sd-eyebrow">{props.eyebrow}</p>}
        <h1 className="sd-h1">{props.headline || ctx.siteConfig.name}</h1>
        {props.subhead && <p className="sd-lede">{props.subhead}</p>}
        {actions}
      </div>
    </section>
  );
}

// ── 2. StickyBookingBar ───────────────────────────────────────────────────────────────────────────────────

export interface StickyBookingBarProps {
  id: string;
  position?: "inline" | "sticky";
  heading?: string;
  ctaLabel?: string;
}

export function StickyBookingBar(props: StickyBookingBarProps, ctx: DesignRenderCtx) {
  const stays = ctx.live?.stays_index || [];
  const [checkIn, setCheckIn] = useState("");
  const [checkOut, setCheckOut] = useState("");
  const [guests, setGuests] = useState("2");
  const [stayId, setStayId] = useState(stays[0]?.id || "");
  const grounded = ctx.live?.price_mode === "grounded";
  const selectedStay = stays.find(s => s.id === stayId) || stays[0];
  const wa = firstWaHref(ctx);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (ctx.isEditor) return;
    if (isExternalBooking(ctx.siteConfig)) {
      window.open(bookingCtaHref(ctx.siteConfig), "_blank", "noopener,noreferrer");
      return;
    }
    if (!wa) return;
    const parts = [
      `Hi! I'd like to check availability for ${ctx.siteConfig.name}`,
      selectedStay ? `(${selectedStay.name})` : "",
      checkIn ? `from ${checkIn}` : "",
      checkOut ? `to ${checkOut}` : "",
      guests ? `for ${guests} guest${guests === "1" ? "" : "s"}` : "",
    ].filter(Boolean);
    const num = (ctx.siteConfig.contact.whatsapp || ctx.siteConfig.contact.phone || "").replace(/[^\d]/g, "");
    if (num) window.open(`https://wa.me/${num}?text=${encodeURIComponent(parts.join(" "))}`, "_blank", "noopener,noreferrer");
  };

  return (
    <div id="booking" className={`sd-bookwrap${props.position === "sticky" ? " sd-bookwrap--sticky" : ""}`} data-block="StickyBookingBar">
      <div className="sd-wrap">
        <form className="sd-bookbar" onSubmit={handleSubmit}>
          <div className="sd-bookbar__head">
            <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontWeight: 600 }}>
              <CalendarDays size={16} aria-hidden="true" />
              {props.heading || "Direct booking enquiry"}
            </span>
            {grounded && selectedStay?.from ? (
              <span className="sd-muted">
                From <strong style={{ color: "var(--site-ink)" }}>{inr(selectedStay.from.amount)}</strong> {selectedStay.from.label}
              </span>
            ) : (
              <span className="sd-muted">Best available rate · Instant WhatsApp confirmation</span>
            )}
          </div>
          <div className="sd-bookbar__fields">
            {stays.length > 1 && (
              <label className="sd-field">
                <span>Stay</span>
                <select value={stayId} onChange={e => setStayId(e.target.value)}>
                  {stays.map(st => (
                    <option key={st.id} value={st.id}>
                      {st.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label className="sd-field">
              <span>Check-in</span>
              <input type="date" value={checkIn} onChange={e => setCheckIn(e.target.value)} />
            </label>
            <label className="sd-field">
              <span>Check-out</span>
              <input type="date" value={checkOut} onChange={e => setCheckOut(e.target.value)} />
            </label>
            <label className="sd-field">
              <span>Guests</span>
              <select value={guests} onChange={e => setGuests(e.target.value)}>
                {["1", "2", "3", "4", "6", "8+"].map(g => (
                  <option key={g} value={g}>
                    {g} {g === "1" ? "guest" : "guests"}
                  </option>
                ))}
              </select>
            </label>
            <button type="submit" className="sd-btn sd-bookbar__submit">
              {props.ctaLabel || "Check dates"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

// ── 3. PropertyGrid (haip_live) ───────────────────────────────────────────────────────────────────────────

export interface PropertyGridProps {
  id: string;
  sourceMode?: "haip_live" | "preview";
  layout?: "grid" | "alternating";
  eyebrow?: string;
  heading?: string;
  intro?: string;
  showPricing?: boolean;
}

const PREVIEW_STAYS: StayItem[] = [
  {
    id: "preview-1",
    slug: "canopy-suite",
    name: "Canopy Pool Suite",
    summary: "Private plunge pool framed by tall shade trees, king bedroom, and sunlit lounge veranda.",
    sleeps: 4,
    bedrooms: 2,
    bathrooms: 2,
    amenities: ["Private pool", "Breakfast included", "High-speed Wi-Fi", "Outdoor deck"],
    photo: null,
    from: null,
  },
  {
    id: "preview-2",
    slug: "terrace-villa",
    name: "Terrace Ridge Villa",
    summary: "Elevated corner suite with panoramic valley views, stone soaking tub, and curated minibar.",
    sleeps: 2,
    bedrooms: 1,
    bathrooms: 1,
    amenities: ["Valley view", "Soaking tub", "Private deck", "Concierge"],
    photo: null,
    from: null,
  },
];

export function PropertyGrid(props: PropertyGridProps, ctx: DesignRenderCtx) {
  const liveStays = ctx.live?.stays_index || [];
  const useLive = props.sourceMode !== "preview" && liveStays.length > 0;
  const items = useLive ? liveStays : ctx.isEditor ? PREVIEW_STAYS : liveStays;
  if (!items.length) return null;
  const showPrice = Boolean(props.showPricing && ctx.live?.price_mode === "grounded");
  const isAlternating = props.layout === "alternating";
  const wa = firstWaHref(ctx);

  return (
    <section id="stays" className="sd-sec" data-block="PropertyGrid">
      <div className="sd-wrap">
        <header className="sd-head">
          {props.eyebrow && <p className="sd-eyebrow">{props.eyebrow}</p>}
          <h2 className="sd-h2">{props.heading || "Our Stays"}</h2>
          {props.intro && <p className="sd-lede">{props.intro}</p>}
          {!useLive && ctx.isEditor && (
            <p style={{ fontSize: 12 }} className="sd-muted">
              Preview data shown — add bookable properties in HAIP Properties to bind live inventory.
            </p>
          )}
        </header>
        <div className={isAlternating ? "sd-prop-stack" : "sd-prop-grid"}>
          {items.map(stay => {
            const img = resolveAsset(stay.photo, ctx);
            return (
              <article key={stay.id} className={`sd-card${isAlternating ? " sd-card--row" : ""}`}>
                <div className="sd-card__media">
                  {img ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={img.src} alt={stay.name} loading="lazy" />
                  ) : (
                    <MediaPlaceholder label={ctx.isEditor ? `${stay.name} photo` : undefined} />
                  )}
                </div>
                <div className="sd-card__body">
                  <h3 className="sd-h3">{stay.name}</h3>
                  <div className="sd-card__meta">
                    {stay.sleeps > 0 && (
                      <span>
                        <Users size={15} aria-hidden="true" />
                        Sleeps {stay.sleeps}
                      </span>
                    )}
                    {!!stay.bedrooms && (
                      <span>
                        <BedDouble size={15} aria-hidden="true" />
                        {stay.bedrooms} bed
                      </span>
                    )}
                    {!!stay.bathrooms && (
                      <span>
                        <Bath size={15} aria-hidden="true" />
                        {stay.bathrooms} bath
                      </span>
                    )}
                  </div>
                  {stay.summary && <p className="sd-muted">{stay.summary}</p>}
                  {stay.amenities?.length > 0 && (
                    <div className="sd-chip-row">
                      {stay.amenities.slice(0, 4).map(a => (
                        <span key={a} className="sd-chip">
                          {a}
                        </span>
                      ))}
                    </div>
                  )}
                  <div className="sd-card__foot">
                    {showPrice && stay.from ? (
                      <div className="sd-card__price">
                        {inr(stay.from.amount)}
                        <small>{stay.from.label}</small>
                      </div>
                    ) : (
                      <span className="sd-muted" style={{ fontSize: "0.875rem" }}>
                        Rate on request
                      </span>
                    )}
                    <a
                      className="sd-btn sd-btn--sm"
                      href={wa || "#booking"}
                    >
                      Enquire
                    </a>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      </div>
    </section>
  );
}

// ── 4. RatesAndInclusions (haip_live) ─────────────────────────────────────────────────────────────────────

export interface RatesAndInclusionsProps {
  id: string;
  sourceMode?: "haip_live" | "preview";
  layout?: "cards" | "table";
  eyebrow?: string;
  heading?: string;
  intro?: string;
}

const PREVIEW_PACKAGES: PackageItem[] = [
  {
    key: "weekend-retreat",
    name: "Weekend Escape",
    summary: "Two unhurried nights with estate breakfast and a guided sunset walk.",
    length: "2 nights / 3 days",
    inclusions: ["Daily breakfast", "Late checkout (subject to availability)", "Welcome drink & host briefing"],
    days: [],
    destinations: [],
    max_guests: 4,
    price: null,
    price_label: "Get the price on WhatsApp",
    wa: null,
  },
  {
    key: "extended-stay",
    name: "Slow Workation",
    summary: "Ideal for longer stays with dedicated workspace setup and home-style meals.",
    length: "5 nights / 6 days",
    inclusions: ["High-speed Wi-Fi", "Housekeeping", "Flexible meal add-ons", "Airport transfer assistance"],
    days: [],
    destinations: [],
    max_guests: 4,
    price: null,
    price_label: "Get the price on WhatsApp",
    wa: null,
  },
];

export function RatesAndInclusions(props: RatesAndInclusionsProps, ctx: DesignRenderCtx) {
  const livePkgs = ctx.live?.packages_index || [];
  const useLive = props.sourceMode !== "preview" && livePkgs.length > 0;
  const items = useLive ? livePkgs : ctx.isEditor ? PREVIEW_PACKAGES : livePkgs;
  if (!items.length) return null;
  const grounded = ctx.live?.price_mode === "grounded";
  const wa = firstWaHref(ctx);

  return (
    <section id="rates" className="sd-sec sd-sec--alt" data-block="RatesAndInclusions">
      <div className="sd-wrap">
        <header className="sd-head">
          {props.eyebrow && <p className="sd-eyebrow">{props.eyebrow}</p>}
          <h2 className="sd-h2">{props.heading || "Rates & Inclusions"}</h2>
          {props.intro && <p className="sd-lede">{props.intro}</p>}
        </header>
        {props.layout === "table" ? (
          <div className="sd-table-wrap">
            <table className="sd-table">
              <thead>
                <tr>
                  <th scope="col">Option</th>
                  <th scope="col">Duration</th>
                  <th scope="col">Inclusions</th>
                  <th scope="col">Tariff</th>
                </tr>
              </thead>
              <tbody>
                {items.map(pkg => (
                  <tr key={pkg.key}>
                    <th scope="row">
                      <span className="sd-h3" style={{ fontSize: "1.1rem" }}>
                        {pkg.name}
                      </span>
                      {pkg.summary && (
                        <p className="sd-muted" style={{ fontSize: "0.875rem", fontWeight: 400, marginTop: 4 }}>
                          {pkg.summary}
                        </p>
                      )}
                    </th>
                    <td>{pkg.length || "Flexible"}</td>
                    <td>
                      <ul className="sd-ticks">
                        {pkg.inclusions.slice(0, 4).map(inc => (
                          <li key={inc}>
                            <Check size={15} aria-hidden="true" />
                            <span>{inc}</span>
                          </li>
                        ))}
                      </ul>
                    </td>
                    <td>
                      {grounded && pkg.price ? (
                        <div className="sd-card__price" style={{ fontSize: "1.2rem" }}>
                          {inr(pkg.price.amount)}
                          <small style={{ display: "block", marginLeft: 0 }}>{pkg.price.label}</small>
                        </div>
                      ) : (
                        <a className="sd-btn sd-btn--sm" href={pkg.wa?.href || wa || "#booking"}>
                          Get quote
                        </a>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="sd-prop-grid">
            {items.map(pkg => (
              <article key={pkg.key} className="sd-card">
                <div className="sd-card__body">
                  {pkg.length && <p className="sd-eyebrow">{pkg.length}</p>}
                  <h3 className="sd-h3">{pkg.name}</h3>
                  {pkg.summary && <p className="sd-muted">{pkg.summary}</p>}
                  {pkg.inclusions.length > 0 && (
                    <ul className="sd-ticks">
                      {pkg.inclusions.slice(0, 5).map(inc => (
                        <li key={inc}>
                          <Check size={16} aria-hidden="true" />
                          <span>{inc}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                  <div className="sd-card__foot">
                    {grounded && pkg.price ? (
                      <div className="sd-card__price">
                        {inr(pkg.price.amount)}
                        <small>{pkg.price.label}</small>
                      </div>
                    ) : (
                      <span className="sd-muted" style={{ fontSize: "0.875rem" }}>
                        {pkg.price_label || "Price on WhatsApp"}
                      </span>
                    )}
                    <a className="sd-btn sd-btn--sm" href={pkg.wa?.href || wa || "#booking"}>
                      Enquire
                    </a>
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

// ── 5. GalleryMosaic (haip_live + enforceGuestConsent) ────────────────────────────────────────────────────

export interface GalleryMosaicProps {
  id: string;
  sourceMode?: "haip_live" | "preview";
  layout?: "mosaic" | "grid";
  eyebrow?: string;
  heading?: string;
  enforceGuestConsent?: boolean;
}

export function GalleryMosaic(props: GalleryMosaicProps, ctx: DesignRenderCtx) {
  const enforce = props.enforceGuestConsent !== false && ctx.siteConfig.design.enforceGuestConsent !== false;
  const photos = consentGallery(ctx, enforce, 9);
  const [active, setActive] = useState<GalleryPhoto | null>(null);

  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setActive(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active]);

  const showPlaceholders = !photos.length && ctx.isEditor;
  if (!photos.length && !showPlaceholders) return null;

  return (
    <section id="gallery" className="sd-sec" data-block="GalleryMosaic">
      <div className="sd-wrap">
        <header className="sd-head">
          {props.eyebrow && <p className="sd-eyebrow">{props.eyebrow}</p>}
          <h2 className="sd-h2">{props.heading || "Gallery"}</h2>
          {enforce && ctx.isEditor && (
            <p className="sd-muted" style={{ fontSize: "0.82rem" }}>
              Guest consent enforced — only approved, consent-cleared Media Library images render.
            </p>
          )}
        </header>
        <div className={`sd-mosaic ${props.layout === "grid" ? "sd-mosaic--grid" : "sd-mosaic--editorial"}`}>
          {photos.length > 0
            ? photos.map(p => (
                <button
                  key={p.id}
                  type="button"
                  className="sd-mosaic__tile"
                  onClick={() => setActive(p)}
                  aria-label={`View photo: ${p.alt}`}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={p.src} alt={p.alt} loading="lazy" />
                </button>
              ))
            : [1, 2, 3, 4, 5].map(n => (
                <div key={n} className="sd-mosaic__tile">
                  <MediaPlaceholder label={`Approved photo ${n}`} />
                </div>
              ))}
        </div>
      </div>
      {active && (
        <div className="sd-lightbox" role="dialog" aria-modal="true" aria-label={active.alt} onClick={() => setActive(null)}>
          <button type="button" className="sd-lightbox__close" onClick={() => setActive(null)} aria-label="Close lightbox">
            <X size={20} />
          </button>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={active.src} alt={active.alt} onClick={e => e.stopPropagation()} />
        </div>
      )}
    </section>
  );
}

// ── 6. SpacesAndAmenities ─────────────────────────────────────────────────────────────────────────────────

export interface SpaceItem {
  title: string;
  description: string;
  icon?: "nature" | "dining" | "fire" | "wifi" | "coffee" | "explore";
}

export interface SpacesAndAmenitiesProps {
  id: string;
  layout?: "editorial" | "grid";
  eyebrow?: string;
  heading?: string;
  intro?: string;
  items?: SpaceItem[];
}

const DEFAULT_SPACES: SpaceItem[] = [
  { title: "Outdoor living & lawns", description: "Shaded decks, morning light, and generous room for quiet gatherings.", icon: "nature" },
  { title: "Local dining & kitchen", description: "Fresh seasonal breakfasts and regional home-style meals prepared daily.", icon: "dining" },
  { title: "Evening bonfire lounge", description: "Unwind under the open sky with warm seating and acoustic calm.", icon: "fire" },
  { title: "High-speed connectivity", description: "Reliable Wi-Fi across suites and lounges for effortless workations.", icon: "wifi" },
];

const SPACE_ICON: Record<NonNullable<SpaceItem["icon"]>, ReactNode> = {
  nature: <Trees size={20} strokeWidth={1.7} aria-hidden="true" />,
  dining: <Utensils size={20} strokeWidth={1.7} aria-hidden="true" />,
  fire: <Flame size={20} strokeWidth={1.7} aria-hidden="true" />,
  wifi: <Wifi size={20} strokeWidth={1.7} aria-hidden="true" />,
  coffee: <Coffee size={20} strokeWidth={1.7} aria-hidden="true" />,
  explore: <Compass size={20} strokeWidth={1.7} aria-hidden="true" />,
};

export function SpacesAndAmenities(props: SpacesAndAmenitiesProps, ctx: DesignRenderCtx) {
  const items = props.items && props.items.length > 0 ? props.items : ctx.isEditor ? DEFAULT_SPACES : [];
  if (!items.length) return null;
  return (
    <section id="spaces" className="sd-sec sd-sec--alt" data-block="SpacesAndAmenities">
      <div className="sd-wrap">
        <header className={`sd-head${props.layout === "editorial" ? " sd-head--center" : ""}`}>
          {props.eyebrow && <p className="sd-eyebrow">{props.eyebrow}</p>}
          <h2 className="sd-h2">{props.heading || "Spaces & Amenities"}</h2>
          {props.intro && <p className="sd-lede">{props.intro}</p>}
        </header>
        <div className="sd-spaces-grid">
          {items.map((item, idx) => (
            <article key={`${item.title}-${idx}`} className="sd-space-card">
              <div className="sd-space-icon">{SPACE_ICON[item.icon || "nature"]}</div>
              <h3 className="sd-h3" style={{ fontSize: "1.18rem" }}>
                {item.title}
              </h3>
              <p className="sd-muted" style={{ fontSize: "0.93rem" }}>
                {item.description}
              </p>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}

// ── Block Registry (all 18 shared blocks: Puck editor AND sites SSR/ISR renderer) ─────────────────────────
import {
  AeoFaqAccordion,
  ConciergeFooter,
  ExperiencesAndItineraries,
  LocalAreaGuide,
  PartnerSpotlight,
  VerifiedReviewsWall,
  type AeoFaqAccordionProps,
  type ConciergeFooterProps,
  type ExperiencesAndItinerariesProps,
  type LocalAreaGuideProps,
  type PartnerSpotlightProps,
  type VerifiedReviewsWallProps,
} from "./blocks-extra";
import {
  AddOnsAndExperiences,
  BannerCallout,
  ContactFormAndMap,
  CustomCardGrid,
  CustomSplitSection,
  RichTextSection,
  type AddOnsAndExperiencesProps,
  type BannerCalloutProps,
  type ContactFormAndMapProps,
  type CustomCardGridProps,
  type CustomSplitSectionProps,
  type RichTextSectionProps,
} from "./blocks-manual";

export const DESIGN_BLOCKS: Record<string, (props: Record<string, unknown>, ctx: DesignRenderCtx) => ReactNode> = {
  EditorialHero: (p, ctx) => EditorialHero(p as unknown as EditorialHeroProps, ctx),
  StickyBookingBar: (p, ctx) => StickyBookingBar(p as unknown as StickyBookingBarProps, ctx),
  PropertyGrid: (p, ctx) => PropertyGrid(p as unknown as PropertyGridProps, ctx),
  RatesAndInclusions: (p, ctx) => RatesAndInclusions(p as unknown as RatesAndInclusionsProps, ctx),
  GalleryMosaic: (p, ctx) => GalleryMosaic(p as unknown as GalleryMosaicProps, ctx),
  SpacesAndAmenities: (p, ctx) => SpacesAndAmenities(p as unknown as SpacesAndAmenitiesProps, ctx),
  ExperiencesAndItineraries: (p, ctx) => ExperiencesAndItineraries(p as unknown as ExperiencesAndItinerariesProps, ctx),
  PartnerSpotlight: (p, ctx) => PartnerSpotlight(p as unknown as PartnerSpotlightProps, ctx),
  VerifiedReviewsWall: (p, ctx) => VerifiedReviewsWall(p as unknown as VerifiedReviewsWallProps, ctx),
  LocalAreaGuide: (p, ctx) => LocalAreaGuide(p as unknown as LocalAreaGuideProps, ctx),
  AeoFaqAccordion: (p, ctx) => AeoFaqAccordion(p as unknown as AeoFaqAccordionProps, ctx),
  ConciergeFooter: (p, ctx) => ConciergeFooter(p as unknown as ConciergeFooterProps, ctx),
  CustomSplitSection: (p, ctx) => CustomSplitSection(p as unknown as CustomSplitSectionProps, ctx),
  CustomCardGrid: (p, ctx) => CustomCardGrid(p as unknown as CustomCardGridProps, ctx),
  RichTextSection: (p, ctx) => RichTextSection(p as unknown as RichTextSectionProps, ctx),
  ContactFormAndMap: (p, ctx) => ContactFormAndMap(p as unknown as ContactFormAndMapProps, ctx),
  BannerCallout: p => BannerCallout(p as unknown as BannerCalloutProps),
  AddOnsAndExperiences: (p, ctx) => AddOnsAndExperiences(p as unknown as AddOnsAndExperiencesProps, ctx),
};
