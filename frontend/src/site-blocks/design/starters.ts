// Optional starting layouts clients can pick and freely remix (nothing is locked).
// Includes Blank Canvas, Editorial Stay, Multi-Property Showcase, and AI-seeded starting point from HAIP KB + Brand Kit.
import type { LiveDataV2 } from "../v2/types";
import { defaultDesign, designFromBrandKit, type BrandKitSeed, type PuckPageData, type SiteDesignConfig } from "./tokens";

export interface StarterLayout {
  id: string;
  name: string;
  description: string;
  suggestedDesign?: Partial<SiteDesignConfig>;
  build: (siteName: string) => PuckPageData;
}

export const STARTER_LAYOUTS: StarterLayout[] = [
  {
    id: "blank",
    name: "Blank Canvas",
    description: "Start empty and drag in exactly the blocks you want.",
    build: () => ({ root: { props: {} }, content: [] }),
  },
  {
    id: "editorial-stay",
    name: "Editorial Stay",
    description: "Full-bleed hero, live booking bar, stays showcase, gallery, and spaces.",
    suggestedDesign: { headerStyle: "overlay", spacing: "spacious", radius: "soft" },
    build: siteName => ({
      root: { props: {} },
      content: [
        {
          type: "EditorialHero",
          props: {
            id: "hero-editorial",
            layout: "fullbleed",
            eyebrow: "Private Retreat",
            headline: `Slow mornings at ${siteName || "our sanctuary"}`,
            subhead: "Thoughtfully designed stays surrounded by quiet nature, warm hospitality, and direct booking perks.",
            primaryCta: "Check availability",
            secondaryCta: "Explore stays",
            mediaRef: "",
          },
        },
        {
          type: "StickyBookingBar",
          props: {
            id: "booking-bar",
            position: "inline",
            heading: "Reserve direct for our best available terms",
            ctaLabel: "Check dates",
          },
        },
        {
          type: "PropertyGrid",
          props: {
            id: "property-grid",
            sourceMode: "haip_live",
            layout: "alternating",
            eyebrow: "Accommodations",
            heading: "Spaces built to exhale",
            intro: "Every stay pulls live details, capacities, and availability straight from your property catalog.",
            showPricing: true,
          },
        },
        {
          type: "GalleryMosaic",
          props: {
            id: "gallery-mosaic",
            sourceMode: "haip_live",
            layout: "mosaic",
            eyebrow: "Gallery",
            heading: "Moments from the grounds",
            enforceGuestConsent: true,
          },
        },
        {
          type: "SpacesAndAmenities",
          props: {
            id: "spaces-amenities",
            layout: "editorial",
            eyebrow: "Life on property",
            heading: "Curated comforts & shared spaces",
            intro: "Indoor calm and outdoor air, designed for unhurried gatherings.",
          },
        },
        {
          type: "RatesAndInclusions",
          props: {
            id: "rates-inclusions",
            sourceMode: "haip_live",
            layout: "cards",
            eyebrow: "Packages & Rates",
            heading: "What your stay includes",
            intro: "Transparent inclusions and live pricing synced with your HAIP rate engine.",
          },
        },
      ],
    }),
  },
  {
    id: "portfolio-split",
    name: "Multi-Property Portfolio",
    description: "Split editorial hero, compact booking strip, property grid, rates comparison, and mosaic.",
    suggestedDesign: { headerStyle: "solid", spacing: "balanced", radius: "sharp" },
    build: siteName => ({
      root: { props: {} },
      content: [
        {
          type: "EditorialHero",
          props: {
            id: "hero-split",
            layout: "split",
            eyebrow: "Collection",
            headline: `Distinct homes curated by ${siteName || "our hosts"}`,
            subhead: "Browse private villas, boutique suites, and slow-travel escapes with live availability.",
            primaryCta: "Browse properties",
            secondaryCta: "Talk to us",
            mediaRef: "",
          },
        },
        {
          type: "StickyBookingBar",
          props: {
            id: "booking-strip",
            position: "inline",
            heading: "Find open dates across the portfolio",
            ctaLabel: "Check availability",
          },
        },
        {
          type: "PropertyGrid",
          props: {
            id: "portfolio-grid",
            sourceMode: "haip_live",
            layout: "grid",
            eyebrow: "The Collection",
            heading: "Our stays",
            intro: "Choose your setting, guests, and dates — every card stays synced with HAIP.",
            showPricing: true,
          },
        },
        {
          type: "RatesAndInclusions",
          props: {
            id: "rates-table",
            sourceMode: "haip_live",
            layout: "table",
            eyebrow: "Rates & Packages",
            heading: "Compare stays and inclusions",
            intro: "Live quotes in grounded mode; instant WhatsApp handoff otherwise.",
          },
        },
        {
          type: "SpacesAndAmenities",
          props: {
            id: "amenities-grid",
            layout: "grid",
            eyebrow: "Amenities",
            heading: "Included at every stay",
            intro: "Consistent standards across each residence.",
          },
        },
        {
          type: "GalleryMosaic",
          props: {
            id: "portfolio-gallery",
            sourceMode: "haip_live",
            layout: "grid",
            eyebrow: "Scenes",
            heading: "Across our spaces",
            enforceGuestConsent: true,
          },
        },
      ],
    }),
  },
];

/** Builds an editable starting draft from HAIP's live Knowledge Base, properties, media, and Brand Kit. */
export function buildAiStarterFromHaip(
  siteName: string,
  live: LiveDataV2 | null,
  brandKit?: BrandKitSeed | null,
): { design: SiteDesignConfig; puck: PuckPageData; sourcesUsed: string[] } {
  const design = designFromBrandKit(brandKit, "light");
  const sourcesUsed: string[] = [];
  if (brandKit?.primary || brandKit?.accent || brandKit?.font) sourcesUsed.push("Brand Kit");

  const homePage = live?.doc?.pages?.find(p => p.slug === "/") || live?.doc?.pages?.[0];
  const heroSec = homePage?.sections?.find(s => s.type === "hero");
  const heroSlots = heroSec?.slots || {};
  const tagline = live?.doc?.site?.tagline || "";
  const city = typeof heroSlots.eyebrow === "string" && heroSlots.eyebrow ? heroSlots.eyebrow : live?.doc?.site?.contact?.address || "";
  const headline =
    (typeof heroSlots.headline === "string" && heroSlots.headline.replace(/\*/g, "")) ||
    tagline ||
    `Welcome to ${siteName}`;
  const subhead =
    (typeof heroSlots.subhead === "string" && heroSlots.subhead) ||
    `Direct stays, curated experiences, and fast WhatsApp concierge from ${siteName}.`;
  const heroMedia =
    (typeof heroSlots.media === "string" && heroSlots.media) ||
    (live?.assets ? (Object.keys(live.assets)[0] ? `asset:${Object.keys(live.assets)[0]}` : "") : "");

  if (heroSlots.headline || heroSlots.subhead) sourcesUsed.push("Knowledge Base");
  if (heroMedia) sourcesUsed.push("Media Library");

  const content: PuckPageData["content"] = [
    {
      type: "EditorialHero",
      props: {
        id: "hero-haip",
        layout: "fullbleed",
        eyebrow: city.slice(0, 60) || "Direct Booking",
        headline: headline.slice(0, 96),
        subhead: subhead.slice(0, 220),
        primaryCta: (typeof heroSlots.cta_label === "string" && heroSlots.cta_label) || "Check dates",
        secondaryCta: "View stays",
        mediaRef: heroMedia,
      },
    },
    {
      type: "StickyBookingBar",
      props: {
        id: "booking-haip",
        position: "inline",
        heading: "Plan your dates directly with our team",
        ctaLabel: "Check availability",
      },
    },
  ];

  const staysCount = live?.stays_index?.length || 0;
  if (staysCount > 0) {
    sourcesUsed.push(`${staysCount} propert${staysCount === 1 ? "y" : "ies"}`);
    content.push({
      type: "PropertyGrid",
      props: {
        id: "stays-haip",
        sourceMode: "haip_live",
        layout: staysCount <= 2 ? "alternating" : "grid",
        eyebrow: "Our Stays",
        heading: staysCount === 1 ? "Inside the property" : "Choose your stay",
        intro: "Live capacities, amenities, and approved photos synced straight from HAIP Properties.",
        showPricing: true,
      },
    });
  }

  const pkgCount = live?.packages_index?.length || 0;
  if (pkgCount > 0) {
    sourcesUsed.push(`${pkgCount} package${pkgCount === 1 ? "" : "s"}`);
    content.push({
      type: "RatesAndInclusions",
      props: {
        id: "rates-haip",
        sourceMode: "haip_live",
        layout: pkgCount >= 3 ? "table" : "cards",
        eyebrow: "Packages & Rates",
        heading: "Stay options & inclusions",
        intro: live?.price_mode === "grounded"
          ? "Live quotes computed directly from your published rate plans."
          : "Ask us on WhatsApp for tailored seasonal pricing.",
      },
    });
  }

  const assetCount = Object.keys(live?.assets || {}).length;
  if (assetCount >= 2) {
    content.push({
      type: "GalleryMosaic",
      props: {
        id: "gallery-haip",
        sourceMode: "haip_live",
        layout: "mosaic",
        eyebrow: "Photography",
        heading: "A closer look around",
        enforceGuestConsent: true,
      },
    });
  }

  content.push({
    type: "SpacesAndAmenities",
    props: {
      id: "spaces-haip",
      layout: "editorial",
      eyebrow: "Comforts",
      heading: "Spaces & essentials",
      intro: "Everything prepared for a calm, seamless stay.",
    },
  });

  if (!sourcesUsed.length) sourcesUsed.push("Default tokens");

  return {
    design: { ...defaultDesign("light"), ...design },
    puck: { root: { props: {} }, content },
    sourcesUsed,
  };
}
