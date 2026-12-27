"use client";
// Development-only preview for Website Builder v2 (Puck Design Studio).
// 404s in production (via design-lab/layout.tsx). Zero backend calls required.
import { useMemo } from "react";
import { PuckDesignStudio } from "@/components/website/design/PuckDesignStudio";
import { STARTER_LAYOUTS } from "@/site-blocks/design/starters";
import { designFromBrandKit, type BrandKitSeed, type DesignStudioDoc } from "@/site-blocks/design/tokens";
import type { LiveDataV2 } from "@/site-blocks/v2/types";

const SYNTHETIC_BRAND_KIT: BrandKitSeed = {
  primary: "#2F5D46",
  accent: "#B87333",
  font: "serif",
};

const SYNTHETIC_LIVE: LiveDataV2 = {
  spec_version: 2,
  site: {
    id: "demo-site",
    name: "Aranya Hills Estate",
    status: "draft",
    preview: true,
    booking_mode: "request",
    deposit_percent: 30,
    show_prices: true,
    hold_minutes: 20,
    min_nights: 1,
    prices_include_gst: false,
    today: "2026-12-27",
  },
  version: { id: "v-demo", number: 1, sha256: "demo" },
  doc: {
    spec_version: 2,
    site: {
      name: "Aranya Hills Estate",
      tagline: "Private forest residences in the Western Ghats",
      ref_prefix: "AH",
      contact: {
        phone: "+91 98450 00000",
        whatsapp: "+91 98450 00000",
        email: "stay@aranyahills.example",
        address: "Sakleshpur, Karnataka",
      },
      social: { instagram: "https://instagram.com/aranyahills" },
    },
    tokens: {
      palette: { name: "custom", ink: "#181816", surface: "#FAF9F6", primary: "#2F5D46", accent: "#B87333" },
      display: "fraunces",
      body: "figtree",
      radius: "soft",
      motion: "calm",
    },
    pages: [],
  },
  theme: { vars: {}, motion: "calm", scheme: "light", fonts_href: "" },
  price_mode: "grounded",
  bound: {
    reviews: {
      wa: null,
      count: 42,
      average: 4.9,
      items: [
        { name: "Meera", quote: "Quiet mornings, extraordinary coffee, and effortless hosting.", rating: 5, source: "google", date: "2026-11" },
      ],
    },
  },
  page_wa: { "/": { code: "AH-HOME", href: "https://wa.me/919845000000?text=Hi%20Aranya%20Hills" } },
  assets: {
    "img-1": { src: "https://images.unsplash.com/photo-1613490493576-7fde63acd811?auto=format&fit=crop&w=1600&q=80", alt: "Estate villa exterior", w: 1600, h: 1067 },
    "img-2": { src: "https://images.unsplash.com/photo-1600596542815-ffad4c1539a9?auto=format&fit=crop&w=1200&q=80", alt: "Garden pool deck", w: 1200, h: 800 },
    "img-3": { src: "https://images.unsplash.com/photo-1582719478250-c89cae4dc85b?auto=format&fit=crop&w=1200&q=80", alt: "King bedroom suite", w: 1200, h: 800 },
    "img-4": { src: "https://images.unsplash.com/photo-1590490360182-c33d57733427?auto=format&fit=crop&w=1200&q=80", alt: "Sunlit lounge suite", w: 1200, h: 800 },
    "img-5": { src: "https://images.unsplash.com/photo-1566073771259-6a8506099945?auto=format&fit=crop&w=1200&q=80", alt: "Poolside dusk view", w: 1200, h: 800 },
  },
  stays_index: [
    {
      id: "stay-1",
      slug: "glasshouse-villa",
      name: "The Glasshouse Villa",
      summary: "Two-bedroom hillside retreat with heated plunge pool, espresso bar, and private valley deck.",
      sleeps: 4,
      bedrooms: 2,
      bathrooms: 2,
      amenities: ["Heated pool", "Breakfast included", "Fiber Wi-Fi", "Estate trail access"],
      photo: "asset:img-1",
      from: { amount: "24000", label: "per night + GST" },
    },
    {
      id: "stay-2",
      slug: "canopy-suite",
      name: "Canopy Courtyard Suite",
      summary: "Intimate king suite opening onto a shaded fern courtyard with outdoor rain shower.",
      sleeps: 2,
      bedrooms: 1,
      bathrooms: 1,
      amenities: ["Rain shower", "Private courtyard", "Artisan tea bar", "Concierge"],
      photo: "asset:img-3",
      from: { amount: "16500", label: "per night + GST" },
    },
  ],
  packages_index: [
    {
      key: "monsoon-retreat",
      name: "Weekend Estate Escape",
      summary: "Two nights including estate breakfast, guided coffee walk, and bonfire dinner.",
      length: "2 nights / 3 days",
      inclusions: ["Daily estate breakfast", "Guided plantation walk", "Private bonfire evening", "Late checkout on Sunday"],
      days: [],
      destinations: ["Sakleshpur"],
      max_guests: 4,
      price: { amount: "48000", label: "2 adults, 2 nights (live quote)" },
      price_label: null,
      wa: { code: "AH-PKG-1", href: "https://wa.me/919845000000?text=Weekend%20Estate%20Escape" },
    },
    {
      key: "workation-week",
      name: "Five-Night Slow Stay",
      summary: "Quiet weekday buyout with dedicated workspace, home-cooked lunches, and housekeeping.",
      length: "5 nights / 6 days",
      inclusions: ["High-speed Wi-Fi backup", "Daily housekeeping", "Farm-to-table lunch", "Transfer coordination"],
      days: [],
      destinations: ["Sakleshpur"],
      max_guests: 4,
      price: { amount: "98000", label: "2 adults, 5 nights (live quote)" },
      price_label: null,
      wa: { code: "AH-PKG-2", href: "https://wa.me/919845000000?text=Slow%20Stay" },
    },
  ],
  policies: {},
  legal: { legal_name: "Aranya Hills LLP", gstin: null, address: "Sakleshpur, Karnataka" },
};

export default function WebsiteStudioLabPage() {
  const initialDoc = useMemo<DesignStudioDoc>(() => {
    const starter = STARTER_LAYOUTS.find(s => s.id === "editorial-stay")!;
    const homePuck = starter.build("Aranya Hills Estate");
    homePuck.content.push(
      {
        type: "AddOnsAndExperiences",
        props: {
          id: "addons-demo",
          eyebrow: "Experiences & Add-Ons",
          heading: "Curated activities during your stay",
          intro: "Every activity opens WhatsApp pre-filled so guests can reserve effortlessly.",
          items: [
            { title: "Guided coffee estate walk", category: "Nature", price: "1800", duration: "2 hours", description: "Dawn trail through Arabica plots ending with a single-origin pour-over.", mediaRef: "asset:img-2" },
            { title: "Private sunset boat ride", category: "Water", price: "3500", duration: "2 hours", description: "Wooden skiff along quiet hill backwaters with refreshments on board.", mediaRef: "asset:img-5" },
            { title: "Malnad kitchen workshop", category: "Culture", price: "2400", duration: "3 hours", description: "Prepare heirloom coastal & hill dishes with our in-house chef.", mediaRef: "asset:img-4" },
          ],
        },
      },
      {
        type: "BannerCallout",
        props: {
          id: "offer-demo",
          tone: "accent",
          heading: "Direct booking perks: complimentary estate breakfast & early check-in",
          text: "Valid on all stays reserved directly through our website or WhatsApp concierge.",
          ctaLabel: "Check dates",
          ctaHref: "#booking",
        },
      },
    );
    return {
      spec_version: 2,
      schemaVersion: "2.0",
      engine: "puck-design",
      siteConfig: {
        name: "Aranya Hills Estate",
        tagline: "Private forest residences in the Western Ghats",
        logo: null,
        showName: true,
        contact: SYNTHETIC_LIVE.doc.site.contact,
        social: SYNTHETIC_LIVE.doc.site.social,
        design: { ...designFromBrandKit(SYNTHETIC_BRAND_KIT, "light"), ...starter.suggestedDesign },
        bookingEngine: { mode: "haip_native", provider: "custom", externalUrl: "" },
        globalFooter: {
          tagline: "Private forest residences & warm direct hosting in Sakleshpur.",
          ctaLabel: "Chat on WhatsApp",
          showPolicies: true,
        },
      },
      puck: homePuck,
      pages: [
        {
          slug: "/",
          title: "Home",
          nav: true,
          published: true,
          seo: { title: "Aranya Hills Estate · Sakleshpur", description: "Private forest residences with heated plunge pools in the Western Ghats." },
          puck: homePuck,
        },
        {
          slug: "/about",
          title: "About Us",
          nav: true,
          published: true,
          seo: { title: "About · Aranya Hills Estate", description: "The story and hosting philosophy behind Aranya Hills Estate." },
          puck: {
            root: { props: {} },
            content: [
              {
                type: "CustomSplitSection",
                props: {
                  id: "about-split",
                  imageSide: "left",
                  eyebrow: "Our Story",
                  heading: "Built slowly around the terrain",
                  body: "Every suite at Aranya Hills sits along existing estate contours so tall canopy shade remains intact.\n\n## Design notes\n\n- Locally quarried laterite & timber\n- Rainwater harvesting across the ridge\n- Farm-to-table kitchen sourced within 20 km",
                  ctaLabel: "Explore stays",
                  ctaHref: "/",
                  mediaRef: "asset:img-4",
                },
              },
              {
                type: "CustomCardGrid",
                props: {
                  id: "about-cards",
                  columns: "3",
                  eyebrow: "Pillars",
                  heading: "What guides our hospitality",
                  cards: [
                    { tag: "Calm", title: "Unhurried rhythm", subtitle: "Flexible breakfast hours and late checkouts when open.", href: "/" },
                    { tag: "Local", title: "Estate-grown dining", subtitle: "Single-origin coffee and heirloom regional recipes.", href: "/" },
                    { tag: "Direct", title: "Personal concierge", subtitle: "WhatsApp planning from transfers to private dinners.", href: "/contact" },
                  ],
                },
              },
            ],
          },
        },
        {
          slug: "/contact",
          title: "Contact",
          nav: true,
          published: true,
          seo: { title: "Contact · Aranya Hills Estate", description: "Reach Aranya Hills Estate for direct bookings and custom itineraries." },
          puck: {
            root: { props: {} },
            content: [
              {
                type: "ContactFormAndMap",
                props: {
                  id: "contact-main",
                  eyebrow: "Concierge Desk",
                  heading: "Plan your visit",
                  intro: "Send dates, group size, or activity requests — replies arrive promptly on WhatsApp.",
                },
              },
              {
                type: "LocalAreaGuide",
                props: {
                  id: "contact-guide",
                  eyebrow: "Getting Here",
                  heading: "Distances & best season",
                  bestSeason: "October – March",
                },
              },
            ],
          },
        },
        {
          slug: "/blog",
          title: "Journal",
          nav: true,
          published: true,
          seo: { title: "Journal · Aranya Hills Estate", description: "Seasonal Western Ghats travel guides and estate stories." },
          puck: { root: { props: {} }, content: [] },
        },
      ],
      blogPosts: [
        {
          id: "post-1",
          title: "A Slow Weekend Guide to Sakleshpur",
          slug: "slow-weekend-guide-sakleshpur",
          excerpt: "Morning ridge trails, estate coffee harvests, and quiet monsoon viewpoints without rushing.",
          coverRef: "asset:img-2",
          category: "Travel Guide",
          tags: ["sakleshpur", "weekend", "coffee"],
          body: "Sakleshpur rewards travellers who slow down after the drive up from Bengaluru.\n\n## Best months to visit\n\n- October to February for crisp mornings and clear viewpoints\n- June to September for lush rainforest mist and quiet trails\n\n> Leave one afternoon completely unscheduled for rain sounds on the deck.",
          publishedAt: "2026-12-10",
          status: "published",
        },
        {
          id: "post-2",
          title: "What We Serve at Our Estate Kitchen",
          slug: "estate-kitchen-seasonal-menu",
          excerpt: "Heirloom Malnad breakfasts, wild honey, and single-origin roasts harvested steps from the veranda.",
          coverRef: "asset:img-4",
          category: "Food & Culture",
          tags: ["dining", "local"],
          body: "Every morning begins with hot akki roti, seasonal chutneys, and filter coffee roasted in small batches.\n\n## Dietary notes\n\nWe accommodate vegan, gluten-free, and child-friendly menus with 24 hours notice.",
          publishedAt: "2026-12-18",
          status: "published",
        },
      ],
    };
  }, []);

  const media = useMemo(
    () =>
      Object.entries(SYNTHETIC_LIVE.assets).map(([id, a]) => ({
        id,
        ref: `asset:${id}`,
        url: a.src,
        alt_text: a.alt,
        width: a.w ?? null,
        height: a.h ?? null,
        source: "approved",
      })),
    [],
  );

  return (
    <div className="min-h-screen bg-[var(--haip-bg)]">
      <PuckDesignStudio
        initialDoc={initialDoc}
        live={SYNTHETIC_LIVE}
        media={media}
        brandKit={SYNTHETIC_BRAND_KIT}
        siteHost="aranyahills.example"
        backHref="/dashboard/marketing/website"
      />
    </div>
  );
}
