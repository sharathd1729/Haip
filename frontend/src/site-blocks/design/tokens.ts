// Dynamic, 100% client-controlled design system for the Puck Website Builder v2.
// No fixed hospitality themes or locked palettes: every block reads strictly from runtime CSS variables
// (--site-bg, --site-surface, --site-ink, --site-accent, --site-on-accent, --site-font-display,
//  --site-font-body, --site-radius, --site-spacing). Zero dependency on @puckeditor/core so `sites/` stays lean.

export type ColorMode = "light" | "dark";
export type RadiusScale = "sharp" | "soft" | "pill";
export type SpacingDensity = "compact" | "balanced" | "spacious";
export type HeaderStyle = "overlay" | "solid" | "minimal";

export interface SiteDesignConfig {
  mode: ColorMode;
  bg: string;
  surface: string;
  ink: string;
  accent: string;
  fontDisplay: string;
  fontBody: string;
  radius: RadiusScale;
  spacing: SpacingDensity;
  headerStyle: HeaderStyle;
  enforceGuestConsent: boolean;
  brandKitSeeded?: boolean;
}

export type BookingEngineMode = "haip_native" | "external";
export type BookingProvider = "rentalwise" | "beds24" | "cloudbeds" | "staah" | "custom";

export interface BookingEngineConfig {
  mode: BookingEngineMode;
  provider?: BookingProvider;
  externalUrl?: string;
  embedCode?: string;
}

export interface GlobalFooterConfig {
  tagline?: string;
  ctaLabel?: string;
  showPolicies?: boolean;
  showSocial?: boolean;
  quickLinks?: { label: string; href: string }[];
}

export interface SiteIdentityConfig {
  name: string;
  tagline: string;
  logo?: string | null;
  showName?: boolean;
  headerCtaLabel?: string;
  contact: {
    phone: string;
    whatsapp: string;
    email: string;
    address: string;
  };
  social?: Record<string, string>;
  design: SiteDesignConfig;
  bookingEngine?: BookingEngineConfig;
  globalFooter?: GlobalFooterConfig;
}

export interface PuckItem {
  type: string;
  props: Record<string, unknown> & { id: string };
}

export interface PuckPageData {
  root: { props: Record<string, unknown> };
  content: PuckItem[];
  zones?: Record<string, PuckItem[]>;
}

export interface SitePage {
  slug: string;
  title: string;
  nav?: boolean;
  published?: boolean;
  seo: { title: string; description: string };
  puck: PuckPageData;
}

export interface BlogPost {
  id: string;
  title: string;
  slug: string;
  excerpt: string;
  coverRef?: string;
  category: string;
  tags: string[];
  body: string;
  publishedAt: string;
  status: "draft" | "published";
}

/** Envelope stored in SiteVersion.doc when a client edits with the Puck Design Studio. */
export interface DesignStudioDoc {
  spec_version: 2;
  schemaVersion?: "2.0";
  engine: "puck-design";
  siteConfig: SiteIdentityConfig;
  puck: PuckPageData;
  pages?: SitePage[];
  blogPosts?: BlogPost[];
}

export function normalizeDocPages(doc: DesignStudioDoc): SitePage[] {
  if (Array.isArray(doc.pages) && doc.pages.length > 0) return doc.pages;
  return [
    {
      slug: "/",
      title: "Home",
      nav: true,
      published: true,
      seo: { title: doc.siteConfig.name, description: doc.siteConfig.tagline || doc.siteConfig.name },
      puck: doc.puck || { root: { props: {} }, content: [] },
    },
  ];
}

export function isExternalBooking(siteConfig: SiteIdentityConfig): boolean {
  return (
    siteConfig.bookingEngine?.mode === "external" &&
    Boolean(siteConfig.bookingEngine.externalUrl && /^https?:\/\//i.test(siteConfig.bookingEngine.externalUrl.trim()))
  );
}

export function bookingCtaHref(siteConfig: SiteIdentityConfig, fallback = "#booking"): string {
  if (isExternalBooking(siteConfig)) {
    return siteConfig.bookingEngine!.externalUrl!.trim();
  }
  return fallback;
}

export interface BrandKitSeed {
  primary?: string | null;
  accent?: string | null;
  font?: string | null;
  logo_asset_id?: string | null;
}

export function isDesignDoc(doc: unknown): doc is DesignStudioDoc {
  return (
    typeof doc === "object" &&
    doc !== null &&
    (doc as { engine?: unknown }).engine === "puck-design" &&
    typeof (doc as { siteConfig?: unknown }).siteConfig === "object" &&
    (doc as { siteConfig?: { design?: unknown } }).siteConfig?.design !== undefined
  );
}

// ── Google Fonts Catalog (freely remixable pairings — never locked to a theme) ───────────────────────────────

export interface FontOption {
  key: string;
  family: string;
  stack: string;
  google: string;
  category: "serif" | "sans" | "display";
  weight: number;
  tracking: string;
}

export const DISPLAY_FONTS: FontOption[] = [
  { key: "fraunces", family: "Fraunces", stack: '"Fraunces", Georgia, serif', google: "Fraunces:ital,opsz,wght@0,9..144,300;0,9..144,400;0,9..144,500;0,9..144,600;1,9..144,400", category: "serif", weight: 400, tracking: "-0.02em" },
  { key: "cormorant", family: "Cormorant Garamond", stack: '"Cormorant Garamond", Georgia, serif', google: "Cormorant+Garamond:ital,wght@0,400;0,500;0,600;1,400", category: "serif", weight: 500, tracking: "-0.01em" },
  { key: "playfair", family: "Playfair Display", stack: '"Playfair Display", Georgia, serif', google: "Playfair+Display:ital,wght@0,400;0,500;0,600;1,400", category: "serif", weight: 400, tracking: "-0.015em" },
  { key: "instrument-serif", family: "Instrument Serif", stack: '"Instrument Serif", Georgia, serif', google: "Instrument+Serif:ital@0;1", category: "serif", weight: 400, tracking: "-0.01em" },
  { key: "dm-serif", family: "DM Serif Display", stack: '"DM Serif Display", Georgia, serif', google: "DM+Serif+Display:ital@0;1", category: "serif", weight: 400, tracking: "-0.01em" },
  { key: "libre-baskerville", family: "Libre Baskerville", stack: '"Libre Baskerville", Georgia, serif', google: "Libre+Baskerville:ital,wght@0,400;0,700;1,400", category: "serif", weight: 400, tracking: "-0.01em" },
  { key: "bodoni-moda", family: "Bodoni Moda", stack: '"Bodoni Moda", Georgia, serif', google: "Bodoni+Moda:ital,opsz,wght@0,6..96,400;0,6..96,600;1,6..96,400", category: "serif", weight: 500, tracking: "-0.015em" },
  { key: "lora", family: "Lora", stack: '"Lora", Georgia, serif', google: "Lora:ital,wght@0,400;0,500;0,600;1,400", category: "serif", weight: 500, tracking: "-0.01em" },
  { key: "merriweather", family: "Merriweather", stack: '"Merriweather", Georgia, serif', google: "Merriweather:ital,wght@0,400;0,700;1,400", category: "serif", weight: 400, tracking: "-0.01em" },
  { key: "newsreader", family: "Newsreader", stack: '"Newsreader", Georgia, serif', google: "Newsreader:ital,opsz,wght@0,6..72,400;0,6..72,500;1,6..72,400", category: "serif", weight: 400, tracking: "-0.015em" },
  { key: "spectral", family: "Spectral", stack: '"Spectral", Georgia, serif', google: "Spectral:ital,wght@0,400;0,500;0,600;1,400", category: "serif", weight: 400, tracking: "-0.01em" },
  { key: "yeseva-one", family: "Yeseva One", stack: '"Yeseva One", Georgia, serif', google: "Yeseva+One", category: "display", weight: 400, tracking: "0em" },
  { key: "marcellus", family: "Marcellus", stack: '"Marcellus", Georgia, serif', google: "Marcellus", category: "serif", weight: 400, tracking: "0.01em" },
  { key: "cinzel", family: "Cinzel", stack: '"Cinzel", Georgia, serif', google: "Cinzel:wght@400;500;600", category: "serif", weight: 500, tracking: "0.04em" },
  { key: "syne", family: "Syne", stack: '"Syne", system-ui, sans-serif', google: "Syne:wght@500;600;700", category: "display", weight: 600, tracking: "-0.03em" },
  { key: "bricolage", family: "Bricolage Grotesque", stack: '"Bricolage Grotesque", system-ui, sans-serif', google: "Bricolage+Grotesque:wght@400;500;600;700", category: "sans", weight: 600, tracking: "-0.025em" },
  { key: "plus-jakarta", family: "Plus Jakarta Sans", stack: '"Plus Jakarta Sans", system-ui, sans-serif', google: "Plus+Jakarta+Sans:wght@400;500;600;700", category: "sans", weight: 600, tracking: "-0.025em" },
  { key: "space-grotesk", family: "Space Grotesk", stack: '"Space Grotesk", system-ui, sans-serif', google: "Space+Grotesk:wght@400;500;600;700", category: "sans", weight: 500, tracking: "-0.025em" },
  { key: "outfit", family: "Outfit", stack: '"Outfit", system-ui, sans-serif', google: "Outfit:wght@400;500;600;700", category: "sans", weight: 500, tracking: "-0.02em" },
  { key: "urbanist", family: "Urbanist", stack: '"Urbanist", system-ui, sans-serif', google: "Urbanist:wght@400;500;600;700", category: "sans", weight: 500, tracking: "-0.02em" },
];

export const BODY_FONTS: FontOption[] = [
  { key: "inter", family: "Inter", stack: '"Inter", system-ui, sans-serif', google: "Inter:wght@400;500;600", category: "sans", weight: 400, tracking: "0em" },
  { key: "dm-sans", family: "DM Sans", stack: '"DM Sans", system-ui, sans-serif', google: "DM+Sans:ital,wght@0,400;0,500;0,600;1,400", category: "sans", weight: 400, tracking: "0em" },
  { key: "figtree", family: "Figtree", stack: '"Figtree", system-ui, sans-serif', google: "Figtree:wght@400;500;600", category: "sans", weight: 400, tracking: "0em" },
  { key: "manrope", family: "Manrope", stack: '"Manrope", system-ui, sans-serif', google: "Manrope:wght@400;500;600", category: "sans", weight: 400, tracking: "0em" },
  { key: "karla", family: "Karla", stack: '"Karla", system-ui, sans-serif', google: "Karla:wght@400;500;700", category: "sans", weight: 400, tracking: "0em" },
  { key: "source-sans", family: "Source Sans 3", stack: '"Source Sans 3", system-ui, sans-serif', google: "Source+Sans+3:wght@400;500;600", category: "sans", weight: 400, tracking: "0em" },
  { key: "work-sans", family: "Work Sans", stack: '"Work Sans", system-ui, sans-serif', google: "Work+Sans:wght@400;500;600", category: "sans", weight: 400, tracking: "0em" },
  { key: "plus-jakarta-body", family: "Plus Jakarta Sans", stack: '"Plus Jakarta Sans", system-ui, sans-serif', google: "Plus+Jakarta+Sans:wght@400;500;600", category: "sans", weight: 400, tracking: "0em" },
  { key: "lato", family: "Lato", stack: '"Lato", system-ui, sans-serif', google: "Lato:wght@400;700", category: "sans", weight: 400, tracking: "0em" },
  { key: "ibm-plex-sans", family: "IBM Plex Sans", stack: '"IBM Plex Sans", system-ui, sans-serif', google: "IBM+Plex+Sans:wght@400;500;600", category: "sans", weight: 400, tracking: "0em" },
];

export const FONT_PAIRINGS: { label: string; display: string; body: string }[] = [
  { label: "Editorial Serif + Clean Sans", display: "fraunces", body: "figtree" },
  { label: "Classic Luxury + Modern", display: "cormorant", body: "manrope" },
  { label: "High Contrast Serif + Neutral", display: "instrument-serif", body: "inter" },
  { label: "Contemporary Sans Pair", display: "bricolage", body: "dm-sans" },
  { label: "Architectural Display + Sans", display: "syne", body: "inter" },
  { label: "Heritage Serif + Warm Sans", display: "playfair", body: "source-sans" },
];

export function fontByKey(list: FontOption[], key: string): FontOption {
  return list.find(f => f.key === key) || list[0];
}

export function googleFontsHref(design: SiteDesignConfig): string {
  const d = fontByKey(DISPLAY_FONTS, design.fontDisplay);
  const b = fontByKey(BODY_FONTS, design.fontBody);
  const families = Array.from(new Set([d.google, b.google])).sort();
  return `https://fonts.googleapis.com/css2?family=${families.join("&family=")}&display=swap`;
}

// ── WCAG 2.x Colour & Contrast Engine ────────────────────────────────────────────────────────────────────────

const HEX_RE = /^#([0-9a-fA-F]{6}|[0-9a-fA-F]{3})$/;

export function normalizeHex(raw: string, fallback = "#1A1A1A"): string {
  const s = (raw || "").trim();
  if (!HEX_RE.test(s)) return fallback;
  if (s.length === 4) {
    return `#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}`.toUpperCase();
  }
  return s.toUpperCase();
}

export function relativeLuminance(hex: string): number {
  const h = normalizeHex(hex).slice(1);
  const ch = (i: number) => {
    const c = parseInt(h.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * ch(0) + 0.7152 * ch(2) + 0.0722 * ch(4);
}

export function contrastRatio(a: string, b: string): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  const hi = Math.max(la, lb);
  const lo = Math.min(la, lb);
  return (hi + 0.05) / (lo + 0.05);
}

export function mixHex(a: string, b: string, ratioA: number): string {
  const ah = normalizeHex(a).slice(1);
  const bh = normalizeHex(b).slice(1);
  const t = Math.max(0, Math.min(1, ratioA));
  const blend = (i: number) =>
    Math.round(parseInt(ah.slice(i, i + 2), 16) * t + parseInt(bh.slice(i, i + 2), 16) * (1 - t))
      .toString(16)
      .padStart(2, "0");
  return `#${blend(0)}${blend(2)}${blend(4)}`.toUpperCase();
}

/** Auto-calculates legible ink color (`onAccent`) for any client-picked accent background. */
export function pickOnAccent(accentHex: string, candidates?: [string, string]): string {
  const bg = normalizeHex(accentHex, "#1F4E43");
  const light = candidates ? normalizeHex(candidates[0], "#FFFFFF") : "#FFFFFF";
  const dark = candidates ? normalizeHex(candidates[1], "#111111") : "#111111";
  const best = contrastRatio(light, bg) >= contrastRatio(dark, bg) ? light : dark;
  if (contrastRatio(best, bg) >= 4.5) return best;
  return contrastRatio("#FFFFFF", bg) >= contrastRatio("#0B0B0B", bg) ? "#FFFFFF" : "#0B0B0B";
}

/** Nudge a color toward white or black until it meets the target WCAG contrast against `against`. */
export function ensureContrast(fg: string, against: string, minRatio = 4.5): string {
  let out = normalizeHex(fg);
  const bg = normalizeHex(against);
  if (contrastRatio(out, bg) >= minRatio) return out;
  const target = relativeLuminance(bg) > 0.45 ? "#0A0A0A" : "#FFFFFF";
  for (let i = 1; i <= 16; i++) {
    out = mixHex(target, normalizeHex(fg), i / 16);
    if (contrastRatio(out, bg) >= minRatio) return out;
  }
  return target;
}

export interface DerivedDesignTokens {
  bg: string;
  surface: string;
  ink: string;
  accent: string;
  onAccent: string;
  muted: string;
  line: string;
  surfaceAlt: string;
  accentRatio: number;
  inkRatio: number;
  passesInkAA: boolean;
  passesAccentAA: boolean;
}

export function deriveDesignTokens(design: SiteDesignConfig): DerivedDesignTokens {
  const bg = normalizeHex(design.bg, design.mode === "dark" ? "#101110" : "#FAF9F7");
  const surface = normalizeHex(design.surface, design.mode === "dark" ? "#181A18" : "#FFFFFF");
  const ink = normalizeHex(design.ink, design.mode === "dark" ? "#F3F2EE" : "#181816");
  const accent = normalizeHex(design.accent, design.mode === "dark" ? "#D6B06C" : "#224B3E");
  const onAccent = pickOnAccent(accent);
  const muted = ensureContrast(mixHex(ink, bg, 0.64), bg, 4.5);
  const line = mixHex(ink, bg, 0.14);
  const surfaceAlt = mixHex(surface, ink, 0.96);
  const inkRatio = contrastRatio(ink, bg);
  const accentRatio = contrastRatio(onAccent, accent);
  return {
    bg,
    surface,
    ink,
    accent,
    onAccent,
    muted,
    line,
    surfaceAlt,
    inkRatio,
    accentRatio,
    passesInkAA: inkRatio >= 4.5,
    passesAccentAA: accentRatio >= 4.5,
  };
}

const RADIUS_MAP: Record<RadiusScale, { base: string; btn: string; media: string }> = {
  sharp: { base: "2px", btn: "2px", media: "0px" },
  soft: { base: "14px", btn: "10px", media: "12px" },
  pill: { base: "24px", btn: "999px", media: "20px" },
};

const SPACING_MAP: Record<SpacingDensity, { section: string; gutter: string; gap: string }> = {
  compact: { section: "clamp(48px, 6.5cqi, 84px)", gutter: "clamp(16px, 4cqi, 44px)", gap: "clamp(14px, 1.8cqi, 22px)" },
  balanced: { section: "clamp(68px, 9.5cqi, 128px)", gutter: "clamp(20px, 5cqi, 56px)", gap: "clamp(18px, 2.4cqi, 28px)" },
  spacious: { section: "clamp(92px, 13cqi, 168px)", gutter: "clamp(24px, 6cqi, 72px)", gap: "clamp(22px, 3cqi, 36px)" },
};

/** Emits strictly the client-controlled CSS custom properties for any wrapper or root canvas. */
export function designCssVars(design: SiteDesignConfig): Record<string, string> {
  const t = deriveDesignTokens(design);
  const dFont = fontByKey(DISPLAY_FONTS, design.fontDisplay);
  const bFont = fontByKey(BODY_FONTS, design.fontBody);
  const r = RADIUS_MAP[design.radius] || RADIUS_MAP.soft;
  const s = SPACING_MAP[design.spacing] || SPACING_MAP.balanced;
  return {
    "--site-bg": t.bg,
    "--site-surface": t.surface,
    "--site-ink": t.ink,
    "--site-accent": t.accent,
    "--site-on-accent": t.onAccent,
    "--site-muted": t.muted,
    "--site-line": t.line,
    "--site-surface-alt": t.surfaceAlt,
    "--site-font-display": dFont.stack,
    "--site-font-body": bFont.stack,
    "--site-display-weight": String(dFont.weight),
    "--site-display-tracking": dFont.tracking,
    "--site-radius": r.base,
    "--site-radius-btn": r.btn,
    "--site-radius-media": r.media,
    "--site-spacing": s.section,
    "--site-gutter": s.gutter,
    "--site-gap": s.gap,
  };
}

// ── Neutral Base & Brand Kit Seeding ─────────────────────────────────────────────────────────────────────────

export function defaultDesign(mode: ColorMode = "light"): SiteDesignConfig {
  return mode === "dark"
    ? {
        mode: "dark",
        bg: "#111210",
        surface: "#1B1C19",
        ink: "#F4F2ED",
        accent: "#C8A96B",
        fontDisplay: "fraunces",
        fontBody: "figtree",
        radius: "soft",
        spacing: "balanced",
        headerStyle: "overlay",
        enforceGuestConsent: true,
      }
    : {
        mode: "light",
        bg: "#FAF9F6",
        surface: "#FFFFFF",
        ink: "#181816",
        accent: "#244A3C",
        fontDisplay: "fraunces",
        fontBody: "figtree",
        radius: "soft",
        spacing: "balanced",
        headerStyle: "overlay",
        enforceGuestConsent: true,
      };
}

/** Switches light/dark base surfaces while preserving the client's accent and typography choices. */
export function switchColorMode(design: SiteDesignConfig, mode: ColorMode): SiteDesignConfig {
  if (design.mode === mode) return design;
  const base = defaultDesign(mode);
  const adjustedAccent = ensureContrast(design.accent, base.bg, 3.0);
  return {
    ...design,
    mode,
    bg: base.bg,
    surface: base.surface,
    ink: base.ink,
    accent: adjustedAccent,
  };
}

/** Pre-fills client design tokens from HAIP's Brand Kit without locking any field. */
export function designFromBrandKit(kit: BrandKitSeed | null | undefined, mode: ColorMode = "light"): SiteDesignConfig {
  const base = defaultDesign(mode);
  if (!kit) return base;
  const accent = kit.primary ? normalizeHex(kit.primary, base.accent) : kit.accent ? normalizeHex(kit.accent, base.accent) : base.accent;
  const fontDisplay =
    kit.font === "sans" ? "bricolage" : kit.font === "serif" ? "fraunces" : base.fontDisplay;
  return {
    ...base,
    accent,
    fontDisplay,
    brandKitSeeded: Boolean(kit.primary || kit.accent || kit.font),
  };
}
