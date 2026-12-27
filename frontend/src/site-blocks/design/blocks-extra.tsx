"use client";
// Shared Phase 1 Hospitality Block Library — Part 2 (blocks 7–12 of 12).
// ZERO dependency on @puckeditor/core so the exact same React components render inside both the Puck
// editor canvas and the lean `sites/` SSR/ISR renderer. Every visual property reads strictly from --site-*.
import { useState } from "react";
import {
  AtSign,
  ChevronDown,
  Clock,
  Mail,
  MapPin,
  MessageCircle,
  Phone,
  Quote,
  Star,
} from "lucide-react";
import { hrefOf } from "../types";
import type { Itinerary, Review } from "../v2/types";
import type { DesignRenderCtx } from "./blocks";

function waHref(ctx: DesignRenderCtx): string | null {
  const num = (ctx.siteConfig.contact.whatsapp || ctx.siteConfig.contact.phone || "").replace(/[^\d]/g, "");
  if (!num) return null;
  return `https://wa.me/${num}?text=${encodeURIComponent(`Hi! I'd like to enquire about ${ctx.siteConfig.name}.`)}`;
}

// ── 7. ExperiencesAndItineraries ──────────────────────────────────────────────────────────────────────────

export interface ExperienceItem {
  dayLabel?: string;
  title: string;
  description: string;
  duration?: string;
}

export interface ExperiencesAndItinerariesProps {
  id: string;
  sourceMode?: "haip_live" | "custom";
  layout?: "timeline" | "cards";
  eyebrow?: string;
  heading?: string;
  intro?: string;
  items?: ExperienceItem[];
}

const DEFAULT_EXPERIENCES: ExperienceItem[] = [
  { dayLabel: "Morning", title: "Estate trail & coffee tasting", description: "Walk shaded paths at dawn followed by a slow pour-over overlooking the ridge.", duration: "2 hours" },
  { dayLabel: "Afternoon", title: "Regional kitchen workshop", description: "Cook seasonal local dishes with produce harvested from the surrounding grounds.", duration: "3 hours" },
  { dayLabel: "Evening", title: "Sunset deck & bonfire", description: "Golden-hour stillness followed by warm acoustic ambiance under open skies.", duration: "2 hours" },
];

export function ExperiencesAndItineraries(props: ExperiencesAndItinerariesProps, ctx: DesignRenderCtx) {
  const liveItin = Object.values(ctx.live?.bound || {}).find(b => b?.itinerary)?.itinerary as Itinerary | undefined;
  const liveItems: ExperienceItem[] =
    props.sourceMode !== "custom" && liveItin?.days?.length
      ? liveItin.days.map(d => ({
          dayLabel: `Day ${d.day}`,
          title: d.title,
          description: [d.stops?.join(" -> "), d.notes].filter(Boolean).join(". ") || "Curated route segment.",
          duration: d.overnight ? `Overnight: ${d.overnight}` : undefined,
        }))
      : [];

  const items = liveItems.length > 0 ? liveItems : props.items?.length ? props.items : ctx.isEditor ? DEFAULT_EXPERIENCES : [];
  if (!items.length) return null;      // samples are for the editor; a guest never sees invented facts

  return (
    <section id="experiences" className="sd-sec" data-block="ExperiencesAndItineraries">
      <div className="sd-wrap">
        <header className="sd-head">
          {props.eyebrow && <p className="sd-eyebrow">{props.eyebrow}</p>}
          <h2 className="sd-h2">{props.heading || "Experiences & Itineraries"}</h2>
          {props.intro && <p className="sd-lede">{props.intro}</p>}
        </header>
        {props.layout === "cards" ? (
          <div className="sd-prop-grid">
            {items.map((item, idx) => (
              <article key={`${item.title}-${idx}`} className="sd-space-card">
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                  {item.dayLabel && <span className="sd-eyebrow">{item.dayLabel}</span>}
                  {item.duration && (
                    <span className="sd-muted" style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: "0.78rem" }}>
                      <Clock size={13} aria-hidden="true" />
                      {item.duration}
                    </span>
                  )}
                </div>
                <h3 className="sd-h3" style={{ fontSize: "1.2rem" }}>
                  {item.title}
                </h3>
                <p className="sd-muted" style={{ fontSize: "0.93rem" }}>
                  {item.description}
                </p>
              </article>
            ))}
          </div>
        ) : (
          <ol className="sd-timeline">
            {items.map((item, idx) => (
              <li key={`${item.title}-${idx}`} className="sd-timeline__item">
                <div className="sd-timeline__marker">
                  <span>{item.dayLabel || `0${idx + 1}`}</span>
                </div>
                <div className="sd-timeline__body">
                  <div style={{ display: "flex", flexWrap: "wrap", alignItems: "baseline", gap: "8px 14px" }}>
                    <h3 className="sd-h3" style={{ fontSize: "1.22rem" }}>
                      {item.title}
                    </h3>
                    {item.duration && <span className="sd-muted" style={{ fontSize: "0.82rem" }}>{item.duration}</span>}
                  </div>
                  <p className="sd-muted">{item.description}</p>
                </div>
              </li>
            ))}
          </ol>
        )}
      </div>
    </section>
  );
}

// ── 8. PartnerSpotlight (optional, partner-approval aware) ───────────────────────────────────────────────

export interface PartnerItem {
  name: string;
  handle?: string;
  note?: string;
  approved?: boolean;
}

export interface PartnerSpotlightProps {
  id: string;
  eyebrow?: string;
  heading?: string;
  intro?: string;
  partners?: PartnerItem[];
}

export function PartnerSpotlight(props: PartnerSpotlightProps, ctx: DesignRenderCtx) {
  const approved = (props.partners || []).filter(p => p.approved !== false && p.name);
  if (!approved.length && !ctx.isEditor) return null;

  const shown = approved.length
    ? approved
    : [{ name: "Confirmed partner slot", handle: "@partner", note: "Only confirmed partners render on live sites.", approved: true }];

  return (
    <section id="partners" className="sd-sec sd-sec--alt" data-block="PartnerSpotlight">
      <div className="sd-wrap">
        <header className="sd-head sd-head--center">
          {props.eyebrow && <p className="sd-eyebrow">{props.eyebrow}</p>}
          <h2 className="sd-h2">{props.heading || "Collaborators & Friends"}</h2>
          {props.intro && <p className="sd-lede">{props.intro}</p>}
        </header>
        <div className="sd-prop-grid">
          {shown.map((p, idx) => (
            <article key={`${p.name}-${idx}`} className="sd-space-card">
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                <h3 className="sd-h3" style={{ fontSize: "1.15rem" }}>
                  {p.name}
                </h3>
                {p.handle && (
                  <span className="sd-chip" style={{ gap: 4 }}>
                    <AtSign size={12} aria-hidden="true" />
                    {p.handle}
                  </span>
                )}
              </div>
              {p.note && <p className="sd-muted" style={{ fontSize: "0.92rem" }}>{p.note}</p>}
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}

// ── 9. VerifiedReviewsWall (live reviews + AggregateRating JSON-LD) ───────────────────────────────────────

export interface VerifiedReviewsWallProps {
  id: string;
  layout?: "grid" | "strip";
  eyebrow?: string;
  heading?: string;
  items?: Review[];
  averageRating?: number | null;
  totalCount?: number | null;
}

export function VerifiedReviewsWall(props: VerifiedReviewsWallProps, ctx: DesignRenderCtx) {
  const boundRev = Object.values(ctx.live?.bound || {}).find(b => Array.isArray(b?.items) && typeof b?.count === "number");
  const liveReviews = ((boundRev?.items || []) as Review[]).filter(r => r && r.quote);
  const items = props.items?.length ? props.items : liveReviews;
  const avg = props.averageRating ?? boundRev?.average ?? null;
  const count = props.totalCount ?? boundRev?.count ?? items.length;

  if (!items.length && !ctx.isEditor) return null;

  const shown: Review[] = items.length
    ? items
    : [
        { quote: "Unhurried mornings, thoughtful service, and quiet surroundings.", name: "Guest Review", rating: 5, source: "google", date: "" },
      ];

  return (
    <section id="reviews" className="sd-sec" data-block="VerifiedReviewsWall">
      <div className="sd-wrap">
        <header className="sd-reviews-head">
          <div className="sd-head" style={{ marginBottom: 0 }}>
            {props.eyebrow && <p className="sd-eyebrow">{props.eyebrow}</p>}
            <h2 className="sd-h2">{props.heading || "Guest Reflections"}</h2>
          </div>
          {avg && count > 0 && (
            <div className="sd-rating-pill" aria-label={`Rated ${avg} out of 5 across ${count} reviews`}>
              <span className="sd-rating-pill__score">{Number(avg).toFixed(1)}</span>
              <div style={{ display: "grid", gap: 2 }}>
                <span style={{ display: "flex", gap: 2, color: "var(--site-accent)" }} aria-hidden="true">
                  {[1, 2, 3, 4, 5].map(n => (
                    <Star key={n} size={14} fill={n <= Math.round(Number(avg)) ? "currentColor" : "none"} />
                  ))}
                </span>
                <span className="sd-muted" style={{ fontSize: "0.78rem" }}>
                  {count} verified review{count === 1 ? "" : "s"}
                </span>
              </div>
            </div>
          )}
        </header>
        <div className="sd-prop-grid">
          {shown.slice(0, 6).map((rev, idx) => (
            <figure key={`${rev.name}-${idx}`} className="sd-space-card">
              <Quote size={20} style={{ color: "var(--site-accent)", opacity: 0.7 }} aria-hidden="true" />
              <blockquote style={{ fontSize: "0.97rem", lineHeight: 1.6 }}>{rev.quote}</blockquote>
              <figcaption className="sd-muted" style={{ display: "flex", justifyContent: "space-between", fontSize: "0.82rem", marginTop: "auto", paddingTop: 10, borderTop: "1px solid var(--site-line)" }}>
                <strong style={{ color: "var(--site-ink)" }}>{rev.name || "Verified Guest"}</strong>
                <span style={{ textTransform: "capitalize" }}>
                  {rev.source || "direct"}
                  {rev.date ? ` · ${rev.date}` : ""}
                </span>
              </figcaption>
            </figure>
          ))}
        </div>
      </div>
    </section>
  );
}

// ── 10. LocalAreaGuide (AEO/GEO nearby attractions & drive times) ─────────────────────────────────────────

export interface LocalPlace {
  place: string;
  distance: string;
  note?: string;
}

export interface LocalAreaGuideProps {
  id: string;
  eyebrow?: string;
  heading?: string;
  intro?: string;
  bestSeason?: string;
  places?: LocalPlace[];
}

const DEFAULT_PLACES: LocalPlace[] = [
  { place: "Nearest scenic viewpoint", distance: "15 min drive", note: "Clear sunrise light and calm walking trail." },
  { place: "Local town market & cafes", distance: "25 min drive", note: "Artisan produce, roasteries, and essentials." },
  { place: "Regional airport / rail hub", distance: "2.5 hr drive", note: "Private transfer coordination available via concierge." },
];

export function LocalAreaGuide(props: LocalAreaGuideProps, ctx: DesignRenderCtx) {
  const places = props.places?.length ? props.places : ctx.isEditor ? DEFAULT_PLACES : [];
  if (!places.length) return null;
  return (
    <section id="area-guide" className="sd-sec sd-sec--alt" data-block="LocalAreaGuide">
      <div className="sd-wrap">
        <div className="sd-area-grid">
          <div className="sd-head" style={{ marginBottom: 0 }}>
            {props.eyebrow && <p className="sd-eyebrow">{props.eyebrow}</p>}
            <h2 className="sd-h2">{props.heading || "Around the Neighbourhood"}</h2>
            {props.intro && <p className="sd-lede">{props.intro}</p>}
            {props.bestSeason && (
              <p className="sd-chip" style={{ justifySelf: "start", marginTop: 6 }}>
                Best season: {props.bestSeason}
              </p>
            )}
          </div>
          <ul className="sd-area-list">
            {places.map((pl, idx) => (
              <li key={`${pl.place}-${idx}`} className="sd-area-row">
                <MapPin size={18} style={{ color: "var(--site-accent)", marginTop: 2 }} aria-hidden="true" />
                <div style={{ display: "grid", gap: 2 }}>
                  <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", gap: 8 }}>
                    <strong style={{ fontSize: "1rem" }}>{pl.place}</strong>
                    <span className="sd-muted" style={{ fontSize: "0.84rem", fontWeight: 600 }}>
                      {pl.distance}
                    </span>
                  </div>
                  {pl.note && <p className="sd-muted" style={{ fontSize: "0.9rem" }}>{pl.note}</p>}
                </div>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
}

// ── 11. AeoFaqAccordion (seeded from guest questions + FAQPage JSON-LD) ──────────────────────────────────

export interface FaqEntry {
  question: string;
  answer: string;
}

export interface AeoFaqAccordionProps {
  id: string;
  eyebrow?: string;
  heading?: string;
  intro?: string;
  items?: FaqEntry[];
}

export function AeoFaqAccordion(props: AeoFaqAccordionProps, ctx: DesignRenderCtx) {
  const boundFaq = Object.values(ctx.live?.bound || {}).find(b =>
    Array.isArray(b?.items) && (b.items[0] as { q?: string } | undefined)?.q,
  );
  const liveFaqs: FaqEntry[] = ((boundFaq?.items || []) as { q?: string; a?: string }[])
    .filter(f => f?.q && f?.a)
    .map(f => ({ question: f.q!, answer: f.a! }));

  const items = props.items?.length ? props.items : liveFaqs;
  const [openIdx, setOpenIdx] = useState<number | null>(0);
  if (!items.length && !ctx.isEditor) return null;

  const shown: FaqEntry[] = items.length
    ? items
    : [{ question: "What are check-in and check-out times?", answer: "Standard check-in starts at 2:00 PM and check-out is at 11:00 AM. Early arrival is subject to availability." }];

  return (
    <section id="faq" className="sd-sec" data-block="AeoFaqAccordion">
      <div className="sd-wrap">
        <div className="sd-area-grid">
          <header className="sd-head" style={{ marginBottom: 0 }}>
            {props.eyebrow && <p className="sd-eyebrow">{props.eyebrow}</p>}
            <h2 className="sd-h2">{props.heading || "Good to Know"}</h2>
            {props.intro && <p className="sd-lede">{props.intro}</p>}
          </header>
          <div className="sd-faq-list">
            {shown.map((item, idx) => {
              const open = openIdx === idx;
              return (
                <div key={`${item.question}-${idx}`} className="sd-faq-item">
                  <button
                    type="button"
                    aria-expanded={open}
                    className="sd-faq-btn"
                    onClick={() => setOpenIdx(open ? null : idx)}
                  >
                    <span>{item.question}</span>
                    <ChevronDown
                      size={18}
                      aria-hidden="true"
                      style={{
                        transform: open ? "rotate(180deg)" : "rotate(0deg)",
                        transition: "transform 180ms ease",
                        flexShrink: 0,
                      }}
                    />
                  </button>
                  {open && <p className="sd-faq-ans">{item.answer}</p>}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
}

// ── 12. ConciergeFooter ───────────────────────────────────────────────────────────────────────────────────

export interface ConciergeFooterProps {
  id: string;
  tagline?: string;
  ctaLabel?: string;
  showPolicies?: boolean;
}

export function ConciergeFooter(props: ConciergeFooterProps, ctx: DesignRenderCtx) {
  const { contact, social, name } = ctx.siteConfig;
  const wa = waHref(ctx);

  return (
    <footer id="contact" className="sd-footer" data-block="ConciergeFooter">
      <div className="sd-wrap sd-footer__grid">
        <div style={{ display: "grid", gap: 12, alignContent: "start" }}>
          <p className="sd-h3" style={{ color: "var(--site-bg)" }}>
            {name}
          </p>
          <p style={{ opacity: 0.78, maxWidth: "36ch", fontSize: "0.92rem" }}>
            {props.tagline || ctx.siteConfig.tagline || "Book direct with our team for tailored dates and prompt WhatsApp assistance."}
          </p>
          {wa && (
            <a
              className="sd-btn sd-btn--sm"
              style={{ justifySelf: "start", marginTop: 4 }}
              href={wa}
              target={ctx.isEditor ? undefined : "_blank"}
              rel="noopener noreferrer"
            >
              <MessageCircle size={15} aria-hidden="true" />
              <span>{props.ctaLabel || "Chat on WhatsApp"}</span>
            </a>
          )}
        </div>
        <div style={{ display: "grid", gap: 8, alignContent: "start", fontSize: "0.92rem" }}>
          <p style={{ fontSize: "0.75rem", letterSpacing: "0.14em", textTransform: "uppercase", opacity: 0.65 }}>
            Reach us
          </p>
          {contact.phone && (
            <a href={`tel:${contact.phone.replace(/[^\d+]/g, "")}`} style={{ display: "inline-flex", alignItems: "center", gap: 8, opacity: 0.88, textDecoration: "none" }}>
              <Phone size={14} aria-hidden="true" />
              {contact.phone}
            </a>
          )}
          {contact.email && (
            <a href={`mailto:${contact.email}`} style={{ display: "inline-flex", alignItems: "center", gap: 8, opacity: 0.88, textDecoration: "none" }}>
              <Mail size={14} aria-hidden="true" />
              {contact.email}
            </a>
          )}
          {contact.address && (
            <span style={{ display: "inline-flex", alignItems: "flex-start", gap: 8, opacity: 0.8 }}>
              <MapPin size={14} style={{ marginTop: 4, flexShrink: 0 }} aria-hidden="true" />
              {contact.address}
            </span>
          )}
        </div>
        <div style={{ display: "grid", gap: 8, alignContent: "start", fontSize: "0.92rem" }}>
          <p style={{ fontSize: "0.75rem", letterSpacing: "0.14em", textTransform: "uppercase", opacity: 0.65 }}>
            Links
          </p>
          {props.showPolicies !== false && (ctx.isEditor || ctx.hasPolicies) && (
            <a href={hrefOf(ctx.env, "/policies")} style={{ opacity: 0.88, textDecoration: "none" }}>
              Policies & Terms
            </a>
          )}
          {Object.entries(social || {}).map(([k, v]) => (
            <a
              key={k}
              href={v}
              target="_blank"
              rel="noopener noreferrer"
              style={{ opacity: 0.88, textDecoration: "none", textTransform: "capitalize" }}
            >
              {k}
            </a>
          ))}
        </div>
      </div>
      <div className="sd-wrap sd-footer__legal">
        <span>
          © {ctx.live?.legal?.legal_name || name}
          {ctx.live?.legal?.gstin ? ` · GSTIN ${ctx.live.legal.gstin}` : ""}
        </span>
        <span>Built with HAIP</span>
      </div>
    </footer>
  );
}
