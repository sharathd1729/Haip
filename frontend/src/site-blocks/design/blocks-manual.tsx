"use client";
// Manual custom blocks & bookable Add-Ons block (Blocks 13–18 of 18).
// ZERO dependency on @puckeditor/core so the exact same React components render in both
// the Puck editor canvas and the lean `sites/` SSR/ISR renderer.
import { useState, type ReactNode } from "react";
import {
  ArrowRight,
  Clock,
  Image as ImageIcon,
  Mail,
  MapPin,
  MessageCircle,
  Phone,
  Send,
} from "lucide-react";
import { inr } from "../types";
import type { DesignRenderCtx } from "./blocks";

function resolveMedia(ref: string | null | undefined, ctx: DesignRenderCtx): { src: string; alt: string } | null {
  if (!ref || typeof ref !== "string") return null;
  if (ref.startsWith("https://") || ref.startsWith("http://") || ref.startsWith("/")) {
    return { src: ref, alt: "" };
  }
  const key = ref.startsWith("asset:") ? ref.slice(6) : ref;
  return ctx.env.assets[key] || (ctx.live?.assets?.[key] ? { src: ctx.live.assets[key].src, alt: ctx.live.assets[key].alt || "" } : null);
}

function renderProse(body: string): ReactNode[] {
  const blocks = (body || "").split(/\n\s*\n/).map(b => b.trim()).filter(Boolean);
  return blocks.map((b, i) => {
    if (b.startsWith("## ")) return <h2 key={i}>{b.slice(3)}</h2>;
    if (b.startsWith("> ")) return <blockquote key={i}>{b.slice(2)}</blockquote>;
    if (b.split("\n").every(line => line.trim().startsWith("- "))) {
      return (
        <ul key={i}>
          {b.split("\n").map((line, j) => (
            <li key={j}>{line.trim().slice(2)}</li>
          ))}
        </ul>
      );
    }
    return <p key={i}>{b}</p>;
  });
}

function waAddonLink(ctx: DesignRenderCtx, title: string): string {
  const num = (ctx.siteConfig.contact.whatsapp || ctx.siteConfig.contact.phone || "").replace(/[^\d]/g, "");
  const msg = `Hi! I'd like to enquire / add "${title}" to my stay at ${ctx.siteConfig.name}.`;
  return num ? `https://wa.me/${num}?text=${encodeURIComponent(msg)}` : "#contact";
}

// ── 13. CustomSplitSection ────────────────────────────────────────────────────────────────────────────────

export interface CustomSplitSectionProps {
  id: string;
  imageSide?: "left" | "right";
  eyebrow?: string;
  heading?: string;
  body?: string;
  ctaLabel?: string;
  ctaHref?: string;
  mediaRef?: string;
}

export function CustomSplitSection(props: CustomSplitSectionProps, ctx: DesignRenderCtx) {
  const media = resolveMedia(props.mediaRef, ctx);
  const reverse = props.imageSide === "right";
  return (
    <section id={props.id} className="sd-sec" data-block="CustomSplitSection">
      <div className={`sd-wrap sd-split${reverse ? " sd-split--reverse" : ""}`}>
        <div className="sd-split__media">
          {media ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={media.src} alt={media.alt || props.heading || ""} loading="lazy" />
          ) : (
            <div className="sd-placeholder">
              <ImageIcon size={22} strokeWidth={1.5} aria-hidden="true" />
              {ctx.isEditor && <span>Pick a photo from Media Library</span>}
            </div>
          )}
        </div>
        <div style={{ display: "grid", gap: 16 }}>
          {props.eyebrow && <p className="sd-eyebrow">{props.eyebrow}</p>}
          <h2 className="sd-h2">{props.heading || "Our Story"}</h2>
          <div className="sd-prose">{renderProse(props.body || (!ctx.isEditor ? "" : "Share your story, philosophy, or property highlights here. Use blank lines for new paragraphs, '## ' for headings, or '- ' for bullets."))}</div>
          {props.ctaLabel && (
            <div>
              <a className="sd-btn" href={props.ctaHref || "#contact"}>
                <span>{props.ctaLabel}</span>
                <ArrowRight size={15} aria-hidden="true" />
              </a>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

// ── 14. CustomCardGrid ────────────────────────────────────────────────────────────────────────────────────

export interface CustomCardItem {
  title: string;
  subtitle?: string;
  tag?: string;
  href?: string;
  mediaRef?: string;
}

export interface CustomCardGridProps {
  id: string;
  columns?: "2" | "3" | "4";
  eyebrow?: string;
  heading?: string;
  intro?: string;
  cards?: CustomCardItem[];
}

const DEFAULT_CARDS: CustomCardItem[] = [
  { tag: "Highlight", title: "Private spaces", subtitle: "Calm indoor-outdoor architecture built for unhurried stays.", href: "#stays" },
  { tag: "Dining", title: "Local kitchens", subtitle: "Fresh seasonal produce prepared daily with regional flair.", href: "#experiences" },
  { tag: "Concierge", title: "Tailored planning", subtitle: "Transfers, guides, and custom itineraries arranged via WhatsApp.", href: "#contact" },
];

export function CustomCardGrid(props: CustomCardGridProps, ctx: DesignRenderCtx) {
  const cols = props.columns === "2" || props.columns === "4" ? props.columns : "3";
  const cards = props.cards?.length ? props.cards : ctx.isEditor ? DEFAULT_CARDS : [];
  if (!cards.length) return null;      // samples are for the editor; a guest never sees invented facts
  return (
    <section id={props.id} className="sd-sec sd-sec--alt" data-block="CustomCardGrid">
      <div className="sd-wrap">
        <header className="sd-head">
          {props.eyebrow && <p className="sd-eyebrow">{props.eyebrow}</p>}
          <h2 className="sd-h2">{props.heading || "Featured Highlights"}</h2>
          {props.intro && <p className="sd-lede">{props.intro}</p>}
        </header>
        <div className={`sd-custom-grid sd-custom-grid--${cols}`}>
          {cards.map((c, i) => {
            const media = resolveMedia(c.mediaRef, ctx);
            return (
              <article key={`${c.title}-${i}`} className="sd-card">
                {media && (
                  <div className="sd-card__media">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={media.src} alt={media.alt || c.title} loading="lazy" />
                  </div>
                )}
                <div className="sd-card__body">
                  {c.tag && <span className="sd-addon-badge" style={{ justifySelf: "start" }}>{c.tag}</span>}
                  <h3 className="sd-h3" style={{ fontSize: "1.2rem" }}>{c.title}</h3>
                  {c.subtitle && <p className="sd-muted" style={{ fontSize: "0.93rem" }}>{c.subtitle}</p>}
                  {c.href && (
                    <a className="sd-muted" style={{ marginTop: "auto", display: "inline-flex", alignItems: "center", gap: 4, fontSize: "0.875rem", fontWeight: 600, color: "var(--site-accent)", textDecoration: "none" }} href={c.href}>
                      Learn more <ArrowRight size={14} aria-hidden="true" />
                    </a>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      </div>
    </section>
  );
}

// ── 15. RichTextSection ───────────────────────────────────────────────────────────────────────────────────

export interface RichTextSectionProps {
  id: string;
  align?: "left" | "center";
  eyebrow?: string;
  heading?: string;
  body?: string;
}

export function RichTextSection(props: RichTextSectionProps, ctx: DesignRenderCtx) {
  const center = props.align === "center";
  return (
    <section id={props.id} className="sd-sec" data-block="RichTextSection">
      <div className="sd-wrap">
        <div className={`sd-prose${center ? " sd-prose--center" : ""}`} style={center ? { textAlign: "center" } : undefined}>
          {props.eyebrow && <p className="sd-eyebrow">{props.eyebrow}</p>}
          {props.heading && <h2 className="sd-h2">{props.heading}</h2>}
          {renderProse(
            props.body || (ctx.isEditor
              ? "Write freely using plain text.\n\n## Subheading example\n\n> A pull quote adds quiet editorial rhythm.\n\n- First bullet point\n- Second bullet point"
              : ""),
          )}
        </div>
      </div>
    </section>
  );
}

// ── 16. ContactFormAndMap ─────────────────────────────────────────────────────────────────────────────────

export interface ContactFormAndMapProps {
  id: string;
  eyebrow?: string;
  heading?: string;
  intro?: string;
  mapsUrl?: string;
  submitLabel?: string;
}

export function ContactFormAndMap(props: ContactFormAndMapProps, ctx: DesignRenderCtx) {
  const { contact, name } = ctx.siteConfig;
  const [guestName, setGuestName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [message, setMessage] = useState("");
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const mapsLink =
    props.mapsUrl ||
    (contact.address
      ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(contact.address)}`
      : "");

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!guestName.trim() || !phone.trim()) {
      setError("Please enter your name and phone number.");
      return;
    }
    if (ctx.isEditor || !ctx.env.apiBase) {
      setSent(true);
      return;
    }
    setBusy(true);
    try {
      const r = await fetch(`${ctx.env.apiBase}/enquiries`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: guestName.trim(),
          phone: phone.trim(),
          email: email.trim() || undefined,
          message: message.trim() || `Website enquiry for ${name}`,
          path: "/contact",
        }),
      });
      if (!r.ok) throw new Error("Could not send enquiry right now.");
      setSent(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send enquiry.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section id="contact-form" className="sd-sec" data-block="ContactFormAndMap">
      <div className="sd-wrap">
        <header className="sd-head">
          {props.eyebrow && <p className="sd-eyebrow">{props.eyebrow}</p>}
          <h2 className="sd-h2">{props.heading || "Get in touch"}</h2>
          {props.intro && <p className="sd-lede">{props.intro}</p>}
        </header>
        <div className="sd-contact-grid">
          <form className="sd-contact-form" onSubmit={handleSubmit}>
            {sent ? (
              <div style={{ display: "grid", gap: 10 }}>
                <h3 className="sd-h3">Enquiry received</h3>
                <p className="sd-muted">
                  {ctx.isEditor
                    ? "Preview mode: on live sites this routes straight into HAIP Leads."
                    : `Thank you! Our team at ${name} will reply shortly on WhatsApp or phone.`}
                </p>
                <button type="button" className="sd-btn sd-btn--ghost sd-btn--sm" style={{ justifySelf: "start" }} onClick={() => setSent(false)}>
                  Send another
                </button>
              </div>
            ) : (
              <>
                <div style={{ display: "grid", gap: 12, gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))" }}>
                  <label className="sd-field">
                    <span>Your name *</span>
                    <input value={guestName} onChange={e => setGuestName(e.target.value)} placeholder="Ananya Rao" />
                  </label>
                  <label className="sd-field">
                    <span>Phone / WhatsApp *</span>
                    <input value={phone} onChange={e => setPhone(e.target.value)} placeholder="+91 98450 00000" />
                  </label>
                </div>
                <label className="sd-field">
                  <span>Email (optional)</span>
                  <input type="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="you@example.com" />
                </label>
                <label className="sd-field">
                  <span>How can we help?</span>
                  <textarea value={message} onChange={e => setMessage(e.target.value)} placeholder="Preferred dates, group size, special occasions…" />
                </label>
                {error && <p style={{ color: "var(--site-accent)", fontSize: "0.85rem", fontWeight: 600 }}>{error}</p>}
                <button type="submit" disabled={busy} className="sd-btn" style={{ justifySelf: "start" }}>
                  <Send size={15} aria-hidden="true" />
                  <span>{busy ? "Sending…" : props.submitLabel || "Send enquiry"}</span>
                </button>
              </>
            )}
          </form>

          <div className="sd-map-card">
            <div className="sd-map-preview">
              <MapPin size={26} style={{ color: "var(--site-accent)" }} aria-hidden="true" />
              <strong style={{ fontSize: "0.95rem" }}>{contact.address || name}</strong>
              {mapsLink && (
                <a className="sd-btn sd-btn--ghost sd-btn--sm" href={mapsLink} target="_blank" rel="noopener noreferrer">
                  Open in Google Maps
                </a>
              )}
            </div>
            <div style={{ display: "grid", gap: 10, fontSize: "0.93rem" }}>
              {contact.phone && (
                <a href={`tel:${contact.phone.replace(/[^\d+]/g, "")}`} style={{ display: "inline-flex", alignItems: "center", gap: 8, textDecoration: "none" }}>
                  <Phone size={15} aria-hidden="true" /> {contact.phone}
                </a>
              )}
              {contact.email && (
                <a href={`mailto:${contact.email}`} style={{ display: "inline-flex", alignItems: "center", gap: 8, textDecoration: "none" }}>
                  <Mail size={15} aria-hidden="true" /> {contact.email}
                </a>
              )}
              {contact.whatsapp && (
                <a className="sd-btn sd-btn--sm" style={{ justifySelf: "start" }} href={waAddonLink(ctx, "booking enquiry")} target={ctx.isEditor ? undefined : "_blank"} rel="noopener noreferrer">
                  <MessageCircle size={15} aria-hidden="true" />
                  Chat on WhatsApp
                </a>
              )}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

// ── 17. BannerCallout ─────────────────────────────────────────────────────────────────────────────────────

export interface BannerCalloutProps {
  id: string;
  tone?: "accent" | "ink" | "soft";
  heading?: string;
  text?: string;
  ctaLabel?: string;
  ctaHref?: string;
}

export function BannerCallout(props: BannerCalloutProps) {
  const tone = props.tone === "ink" || props.tone === "soft" ? props.tone : "accent";
  return (
    <section id={props.id} className={`sd-banner-callout sd-banner-callout--${tone}`} data-block="BannerCallout">
      <div className="sd-wrap sd-banner-inner">
        <div style={{ display: "grid", gap: 4, maxWidth: 680 }}>
          <h2 className="sd-h3" style={{ fontSize: "clamp(1.25rem, 1rem + 0.8cqi, 1.7rem)" }}>
            {props.heading || "Book direct for complimentary breakfast & flexible check-in"}
          </h2>
          {props.text && <p style={{ opacity: 0.88, fontSize: "0.95rem" }}>{props.text}</p>}
        </div>
        {props.ctaLabel && (
          <a className="sd-btn" href={props.ctaHref || "#booking"}>
            {props.ctaLabel}
          </a>
        )}
      </div>
    </section>
  );
}

// ── 18. AddOnsAndExperiences (scuba, paragliding, safaris, cooking classes) ───────────────────────────────

export interface AddOnItem {
  title: string;
  category?: string;
  price?: string;
  duration?: string;
  description?: string;
  mediaRef?: string;
}

export interface AddOnsAndExperiencesProps {
  id: string;
  eyebrow?: string;
  heading?: string;
  intro?: string;
  items?: AddOnItem[];
}

const DEFAULT_ADDONS: AddOnItem[] = [
  { title: "Guided sunset boat ride", category: "Water", price: "3500", duration: "2 hours", description: "Private wooden boat along calm backwaters with refreshments on board." },
  { title: "Scuba diving discovery", category: "Adventure", price: "5200", duration: "Half day", description: "Certified instructor session ideal for first-timers and small groups." },
  { title: "Regional cooking class", category: "Culture", price: "2400", duration: "3 hours", description: "Cook three heirloom coastal recipes with our in-house kitchen team." },
];

export function AddOnsAndExperiences(props: AddOnsAndExperiencesProps, ctx: DesignRenderCtx) {
  const items = props.items?.length ? props.items : ctx.isEditor ? DEFAULT_ADDONS : [];
  if (!items.length) return null;
  return (
    <section id="addons" className="sd-sec" data-block="AddOnsAndExperiences">
      <div className="sd-wrap">
        <header className="sd-head">
          {props.eyebrow && <p className="sd-eyebrow">{props.eyebrow}</p>}
          <h2 className="sd-h2">{props.heading || "Experiences & Add-Ons"}</h2>
          {props.intro && <p className="sd-lede">{props.intro}</p>}
        </header>
        <div className="sd-custom-grid sd-custom-grid--3">
          {items.map((item, idx) => {
            const media = resolveMedia(item.mediaRef, ctx);
            return (
              <article key={`${item.title}-${idx}`} className="sd-card">
                <div className="sd-card__media">
                  {media ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={media.src} alt={media.alt || item.title} loading="lazy" />
                  ) : (
                    <div className="sd-placeholder">
                      <ImageIcon size={20} strokeWidth={1.5} aria-hidden="true" />
                      <span>{item.category || "Experience"}</span>
                    </div>
                  )}
                </div>
                <div className="sd-card__body">
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                    {item.category && <span className="sd-addon-badge">{item.category}</span>}
                    {item.duration && (
                      <span className="sd-muted" style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: "0.78rem" }}>
                        <Clock size={12} aria-hidden="true" />
                        {item.duration}
                      </span>
                    )}
                  </div>
                  <h3 className="sd-h3" style={{ fontSize: "1.18rem" }}>{item.title}</h3>
                  {item.description && <p className="sd-muted" style={{ fontSize: "0.9rem" }}>{item.description}</p>}
                  <div className="sd-card__foot">
                    {item.price ? (
                      <span className="sd-card__price" style={{ fontSize: "1.2rem" }}>
                        {inr(item.price)}
                      </span>
                    ) : (
                      <span className="sd-muted" style={{ fontSize: "0.85rem" }}>Price on request</span>
                    )}
                    <a
                      className="sd-btn sd-btn--sm"
                      href={waAddonLink(ctx, item.title)}
                      target={ctx.isEditor ? undefined : "_blank"}
                      rel="noopener noreferrer"
                    >
                      Enquire / Add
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
