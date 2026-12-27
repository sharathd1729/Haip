import { describe, expect, it } from "vitest";
import { renderToString } from "react-dom/server";
import type { SiteEnv } from "../types";
import type { LiveDataV2 } from "../v2/types";
import { buildBlogPostingJsonLd, buildDesignJsonLd } from "./jsonld";
import { SiteDesignRenderer } from "./SiteDesignRenderer";
import { STARTER_LAYOUTS, buildAiStarterFromHaip } from "./starters";
import {
  contrastRatio,
  defaultDesign,
  deriveDesignTokens,
  designCssVars,
  designFromBrandKit,
  isDesignDoc,
  pickOnAccent,
  switchColorMode,
  type DesignStudioDoc,
} from "./tokens";

const makeLive = (priceMode: "grounded" | "handoff" = "grounded"): LiveDataV2 => ({
  spec_version: 2,
  site: {
    id: "s1",
    name: "Veranda House",
    status: "live",
    preview: false,
    booking_mode: "request",
    deposit_percent: 30,
    show_prices: priceMode === "grounded",
    hold_minutes: 20,
    min_nights: 1,
    prices_include_gst: false,
    today: "2026-12-27",
  },
  version: { id: "v1", number: 1, sha256: "abc" },
  doc: {
    spec_version: 2,
    site: {
      name: "Veranda House",
      tagline: "Quiet hill stays",
      ref_prefix: "VH",
      contact: { phone: "+91 98450 00000", whatsapp: "+91 98450 00000", email: "hi@veranda.example", address: "Coorg" },
      social: { instagram: "https://instagram.com/veranda" },
    },
    tokens: {
      palette: { name: "custom", ink: "#181816", surface: "#FAF9F6", primary: "#224B3E", accent: "#B87333" },
      display: "fraunces",
      body: "figtree",
      radius: "soft",
      motion: "calm",
    },
    pages: [],
  },
  theme: { vars: {}, motion: "calm", scheme: "light", fonts_href: "" },
  price_mode: priceMode,
  bound: {
    rev1: {
      wa: null,
      count: 18,
      average: 4.8,
      items: [{ name: "Aditi", quote: "Peaceful estate and warm hosts.", rating: 5, source: "google", date: "2026-10" }],
    },
  },
  page_wa: { "/": { code: "VH-HOME", href: "https://wa.me/919845000000?text=Hi" } },
  assets: {
    "img-ok": { src: "/_haip/media/img-ok", alt: "Cleared garden view", w: 1200, h: 800 },
    "img-blocked": { src: "/_haip/media/img-blocked", alt: "Blocked photo", w: 1200, h: 800 },
  },
  stays_index: [
    {
      id: "st1",
      slug: "courtyard-villa",
      name: "Courtyard Villa",
      summary: "Private courtyard and plunge pool.",
      sleeps: 4,
      bedrooms: 2,
      bathrooms: 2,
      amenities: ["Pool", "Breakfast"],
      photo: "asset:img-ok",
      from: priceMode === "grounded" ? { amount: "18000", label: "per night + GST" } : null,
    },
  ],
  packages_index: [
    {
      key: "escape",
      name: "Two-Night Escape",
      summary: "Slow weekend with breakfast.",
      length: "2 nights / 3 days",
      inclusions: ["Breakfast", "Walk"],
      days: [],
      destinations: ["Coorg"],
      max_guests: 4,
      price: priceMode === "grounded" ? { amount: "36000", label: "2 adults, 2 nights" } : null,
      price_label: priceMode === "grounded" ? null : "Get the price on WhatsApp",
      wa: null,
    },
  ],
  policies: {},
  legal: { legal_name: "Veranda LLP", gstin: null, address: "Coorg" },
});

const makeDoc = (priceMode: "grounded" | "handoff" = "grounded"): DesignStudioDoc => {
  const starter = STARTER_LAYOUTS.find(s => s.id === "editorial-stay")!;
  return {
    spec_version: 2,
    engine: "puck-design",
    siteConfig: {
      name: "Veranda House",
      tagline: "Quiet hill stays",
      contact: { phone: "+91 98450 00000", whatsapp: "+91 98450 00000", email: "hi@veranda.example", address: "Coorg" },
      social: { instagram: "https://instagram.com/veranda" },
      design: defaultDesign("light"),
    },
    puck: starter.build("Veranda House"),
  };
};

describe("Dynamic Client Design System", () => {
  it("auto-calculates legible onAccent text for both dark and bright accents", () => {
    const onYellow = pickOnAccent("#F4D03F");
    expect(contrastRatio(onYellow, "#F4D03F")).toBeGreaterThanOrEqual(4.5);
    const onForest = pickOnAccent("#1F4E43");
    expect(contrastRatio(onForest, "#1F4E43")).toBeGreaterThanOrEqual(4.5);
  });

  it("emits every required --site-* CSS variable", () => {
    const vars = designCssVars(defaultDesign("light"));
    for (const key of [
      "--site-bg",
      "--site-surface",
      "--site-ink",
      "--site-accent",
      "--site-on-accent",
      "--site-font-display",
      "--site-font-body",
      "--site-radius",
      "--site-spacing",
    ]) {
      expect(vars[key]).toBeTruthy();
    }
  });

  it("switches light/dark mode while keeping accent legible", () => {
    const dark = switchColorMode({ ...defaultDesign("light"), accent: "#121212" }, "dark");
    expect(dark.mode).toBe("dark");
    expect(contrastRatio(dark.accent, dark.bg)).toBeGreaterThanOrEqual(3.0);
    expect(deriveDesignTokens(dark).passesAccentAA).toBe(true);
  });

  it("seeds from HAIP Brand Kit without locking design fields", () => {
    const seeded = designFromBrandKit({ primary: "#8B2E4E", font: "sans" }, "light");
    expect(seeded.accent).toBe("#8B2E4E");
    expect(seeded.fontDisplay).toBe("bricolage");
    expect(seeded.brandKitSeeded).toBe(true);
  });

  it("renders all 6 Phase 1 shared blocks via SiteDesignRenderer and respects consent + price policy", () => {
    const doc = makeDoc("grounded");
    doc.puck.content.push(
      { type: "ExperiencesAndItineraries", props: { id: "exp-1", eyebrow: "Days", heading: "Experiences" } },
      { type: "PartnerSpotlight", props: { id: "part-1", partners: [{ name: "Studio Roasters", handle: "@roasters", approved: true }] } },
      { type: "VerifiedReviewsWall", props: { id: "rev-1", items: [{ name: "Riya", quote: "Calm and restorative.", rating: 5, source: "google", date: "2026-11" }], averageRating: 4.9, totalCount: 12 } },
      { type: "LocalAreaGuide", props: { id: "area-1", heading: "Around us" } },
      { type: "AeoFaqAccordion", props: { id: "faq-1", items: [{ question: "Check-in time?", answer: "2:00 PM." }] } },
      { type: "CustomSplitSection", props: { id: "split-1", heading: "Our story" } },
      { type: "CustomCardGrid", props: { id: "cards-1", columns: "3", heading: "Highlights" } },
      { type: "RichTextSection", props: { id: "rich-1", heading: "Philosophy" } },
      { type: "ContactFormAndMap", props: { id: "cform-1", heading: "Contact us" } },
      { type: "BannerCallout", props: { id: "banner-1", heading: "Direct offer" } },
      { type: "AddOnsAndExperiences", props: { id: "addon-1", heading: "Scuba & boat rides", items: [{ title: "Scuba dive", category: "Water", price: "5000", duration: "3h" }] } },
    );
    const live = makeLive("grounded");
    const env: SiteEnv = {
      mode: "live",
      base: "",
      apiBase: "/_haip/api",
      query: {},
      assets: {
        "img-ok": { src: "/_haip/media/img-ok", alt: "Cleared garden view" },
        "img-blocked": { src: "/_haip/media/img-blocked", alt: "Blocked photo", consentCleared: false } as SiteEnv["assets"][string],
      },
    };
    const html = renderToString(<SiteDesignRenderer doc={doc} live={live} env={env} />);
    const inEditor = renderToString(<SiteDesignRenderer doc={doc} live={live} env={env} isEditor />);   // empty blocks show samples here only
    for (const block of [
      "EditorialHero",
      "StickyBookingBar",
      "PropertyGrid",
      "RatesAndInclusions",
      "GalleryMosaic",
      "SpacesAndAmenities",
      "ExperiencesAndItineraries",
      "PartnerSpotlight",
      "VerifiedReviewsWall",
      "LocalAreaGuide",
      "AeoFaqAccordion",
      "ConciergeFooter", // auto-rendered globally!
      "CustomSplitSection",
      "CustomCardGrid",
      "RichTextSection",
      "ContactFormAndMap",
      "BannerCallout",
      "AddOnsAndExperiences",
    ]) {
      expect(inEditor).toContain(`data-block="${block}"`);
    }
    expect(html).toContain("Scuba dive");
    expect(html).toContain("₹5,000");
    expect(html).toContain("Courtyard Villa");
    expect(html).toContain("₹18,000");
    expect(html).toContain("/_haip/media/img-ok");
    expect(html).not.toContain("/_haip/media/img-blocked");
    expect(isDesignDoc(doc)).toBe(true);

    const handoffHtml = renderToString(<SiteDesignRenderer doc={makeDoc("handoff")} live={makeLive("handoff")} env={env} />);
    expect(handoffHtml).not.toContain("₹18,000");
    expect(handoffHtml).toContain("Rate on request");
  });

  it("emits LodgingBusiness, AggregateRating, and FAQPage JSON-LD", () => {
    const doc = makeDoc("grounded");
    doc.puck.content.push({
      type: "AeoFaqAccordion",
      props: {
        id: "faq-1",
        items: [{ question: "Are pets allowed?", answer: "Yes, well-behaved dogs are welcome." }],
      },
    });
    const ld = buildDesignJsonLd(doc, makeLive("grounded"), {
      host: "veranda.example",
      businessType: "villa",
      includePrices: true,
    }) as Record<string, unknown>[];
    expect(ld[0]["@type"]).toBe("VacationRental");
    expect((ld[0].aggregateRating as { ratingValue: number }).ratingValue).toBe(4.8);
    expect(ld[1]["@type"]).toBe("FAQPage");
  });

  it("builds an editable starting layout from HAIP KB, Media Library, and Brand Kit", () => {
    const out = buildAiStarterFromHaip("Veranda House", makeLive("grounded"), { primary: "#224B3E", font: "serif" });
    expect(out.design.accent).toBe("#224B3E");
    expect(out.puck.content.length).toBeGreaterThanOrEqual(4);
    expect(out.sourcesUsed).toContain("Brand Kit");
  });

  it("renders Blog index/post views, BlogPosting JSON-LD, and external booking engine URL", () => {
    const doc = makeDoc("grounded");
    doc.siteConfig.bookingEngine = {
      mode: "external",
      provider: "rentalwise",
      externalUrl: "https://booking.rentalwise.com/veranda",
    };
    doc.blogPosts = [
      {
        id: "b1",
        title: "Coorg Monsoon Guide",
        slug: "coorg-monsoon-guide",
        excerpt: "What to pack and where to walk.",
        category: "Travel",
        tags: ["coorg"],
        body: "Quiet trails await.\n\n## Packing list\n\n- Rain shell\n- Boots",
        publishedAt: "2026-12-01",
        status: "published",
      },
    ];
    const env: SiteEnv = { mode: "live", base: "", apiBase: null, query: {}, assets: {} };
    const homeHtml = renderToString(<SiteDesignRenderer doc={doc} live={makeLive("grounded")} env={env} />);
    expect(homeHtml).toContain("https://booking.rentalwise.com/veranda");

    const blogIndexHtml = renderToString(<SiteDesignRenderer doc={doc} live={makeLive("grounded")} env={env} activeSlug="/blog" />);
    expect(blogIndexHtml).toContain("BlogIndexView");
    expect(blogIndexHtml).toContain("Coorg Monsoon Guide");
    expect(blogIndexHtml).toContain('data-block="ConciergeFooter"');

    const blogPostHtml = renderToString(
      <SiteDesignRenderer doc={doc} live={makeLive("grounded")} env={env} activeSlug="/blog" blogPost={doc.blogPosts[0]} />,
    );
    expect(blogPostHtml).toContain("BlogPostView");
    expect(blogPostHtml).toContain("Packing list");

    const ld = buildBlogPostingJsonLd(doc.blogPosts[0], doc, "veranda.example") as Record<string, unknown>;
    expect(ld["@type"]).toBe("BlogPosting");
    expect(ld.headline).toBe("Coorg Monsoon Guide");
  });
});

describe("published pages", () => {
  it("is a client component, or the sites renderer gets an empty block list", async () => {
    const { readFileSync } = await import("node:fs");
    expect(readFileSync("src/site-blocks/design/SiteDesignRenderer.tsx", "utf8").startsWith('"use client"')).toBe(true);
  });

  it("never shows guests editor hints or a policies link that goes nowhere", () => {
    const env: SiteEnv = { mode: "live", base: "", apiBase: null, query: {}, assets: {} };
    const doc = makeDoc("grounded");
    doc.puck.content = [
      { type: "RichTextSection", props: { id: "r", heading: "Words" } },
      { type: "CustomSplitSection", props: { id: "s" } },
      { type: "AddOnsAndExperiences", props: { id: "a" } },
      { type: "LocalAreaGuide", props: { id: "l" } },
      { type: "ConciergeFooter", props: { id: "f", showPolicies: true } },
    ] as typeof doc.puck.content;
    doc.pages = undefined;
    const render = (isEditor: boolean, slug = "/") =>
      renderToString(<SiteDesignRenderer doc={{ ...doc, blogPosts: [] }} live={null} env={env} isEditor={isEditor} activeSlug={slug} />);
    for (const hint of ["Write freely", "Share your story", "/policies", "Pick a photo", "Scuba", "15 min drive"]) {
      expect(render(false)).not.toContain(hint);
      expect(render(true)).toContain(hint);
    }
    expect(render(false, "/blog")).not.toContain("Blog tab");
  });
});
