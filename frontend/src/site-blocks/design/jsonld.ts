// Automatic structured data (JSON-LD) for HAIP client websites built with the Puck Design Studio.
// Emits LodgingBusiness (or specific subclass), AggregateRating + consented Reviews, and FAQPage.
import type { LiveDataV2 } from "../v2/types";
import type { BlogPost, DesignStudioDoc } from "./tokens";

export interface JsonLdOptions {
  host: string;
  businessType?: string | null;
  includePrices?: boolean;
}

const SCHEMA_BY_TYPE: Record<string, string> = {
  boutique_hotel: "Hotel",
  resort: "Resort",
  villa: "VacationRental",
  homestay: "VacationRental",
  farmhouse: "VacationRental",
  caravan: "LodgingBusiness",
  travel_agency: "TravelAgency",
};

export function buildDesignJsonLd(
  doc: DesignStudioDoc,
  live: LiveDataV2 | null,
  opts: JsonLdOptions,
): object[] {
  const base = `https://${opts.host.replace(/^https?:\/\//, "").replace(/\/+$/, "")}`;
  const cfg = doc.siteConfig;
  const typeKey = (opts.businessType || live?.business_kind || "").toLowerCase();
  const schemaType = SCHEMA_BY_TYPE[typeKey] || "LodgingBusiness";

  const business: Record<string, unknown> = {
    "@context": "https://schema.org",
    "@type": schemaType,
    "@id": `${base}/#business`,
    name: cfg.name,
    url: `${base}/`,
  };
  if (cfg.tagline) business.description = cfg.tagline;
  if (cfg.contact.phone) business.telephone = cfg.contact.phone;
  if (cfg.contact.email) business.email = cfg.contact.email;
  if (cfg.contact.address) {
    business.address = {
      "@type": "PostalAddress",
      streetAddress: cfg.contact.address,
      addressCountry: "IN",
    };
  }
  const sameAs = Object.values(cfg.social || {}).filter(u => typeof u === "string" && u.startsWith("https://"));
  if (sameAs.length) business.sameAs = sameAs;

  // Bind consented reviews + AggregateRating when available in live bound data.
  if (live) {
    const assetIds = Object.keys(live.assets || {}).slice(0, 3);
    if (assetIds.length) business.image = assetIds.map(id => `${base}/_haip/media/${id}`);

    const reviewBounds = Object.values(live.bound || {}).filter(b => b && typeof b.count === "number" && b.count > 0 && b.average);
    if (reviewBounds.length) {
      const r = reviewBounds[0];
      business.aggregateRating = {
        "@type": "AggregateRating",
        ratingValue: r.average,
        reviewCount: r.count,
        bestRating: 5,
        worstRating: 1,
      };
      const items = (r.items || []) as { name?: string; quote?: string; rating?: number | null }[];
      if (items.length) {
        business.review = items.slice(0, 5).map(item => ({
          "@type": "Review",
          author: { "@type": "Person", name: item.name || "Guest" },
          reviewBody: item.quote || "",
          ...(item.rating ? { reviewRating: { "@type": "Rating", ratingValue: item.rating, bestRating: 5 } } : {}),
        }));
      }
    }

    if (opts.includePrices && live.price_mode === "grounded" && live.stays_index?.length) {
      const offers = live.stays_index
        .filter(st => st.from && st.from.amount)
        .slice(0, 10)
        .map(st => ({
          "@type": "Offer",
          name: st.name,
          priceCurrency: "INR",
          price: st.from!.amount,
          priceSpecification: {
            "@type": "UnitPriceSpecification",
            price: st.from!.amount,
            priceCurrency: "INR",
            unitText: "night",
          },
        }));
      if (offers.length) {
        business.makesOffer = offers;
        const low = Math.min(...offers.map(o => Number(o.price)));
        if (Number.isFinite(low)) business.priceRange = `From INR ${low.toLocaleString("en-IN")} per night`;
      }
    }
  }

  const out: object[] = [business];

  // Emit FAQPage schema from any AeoFaqAccordion blocks or live FAQ bounds.
  const faqEntries: { q: string; a: string }[] = [];
  for (const item of doc.puck.content || []) {
    if (item.type === "AeoFaqAccordion" && Array.isArray(item.props.items)) {
      for (const f of item.props.items as { question?: string; answer?: string }[]) {
        if (f?.question && f?.answer) faqEntries.push({ q: f.question, a: f.answer });
      }
    }
  }
  if (!faqEntries.length && live) {
    for (const sec of live.doc?.pages?.flatMap(p => p.sections || []) || []) {
      if (sec.type === "faq") {
        const items = (live.bound[sec.id]?.items || []) as { q?: string; a?: string }[];
        for (const f of items) {
          if (f?.q && f?.a) faqEntries.push({ q: f.q, a: f.a });
        }
      }
    }
  }
  if (faqEntries.length) {
    out.push({
      "@context": "https://schema.org",
      "@type": "FAQPage",
      mainEntity: faqEntries.slice(0, 20).map(f => ({
        "@type": "Question",
        name: f.q,
        acceptedAnswer: { "@type": "Answer", text: f.a },
      })),
    });
  }

  return out;
}

/** Emits BlogPosting JSON-LD schema for `/blog/[slug]` journal articles. */
export function buildBlogPostingJsonLd(
  post: BlogPost,
  doc: DesignStudioDoc,
  host: string,
): object {
  const base = `https://${host.replace(/^https?:\/\//, "").replace(/\/+$/, "")}`;
  const coverId = post.coverRef?.startsWith("asset:") ? post.coverRef.slice(6) : null;
  const image = coverId
    ? `${base}/_haip/media/${coverId}`
    : post.coverRef?.startsWith("https://")
      ? post.coverRef
      : undefined;
  return {
    "@context": "https://schema.org",
    "@type": "BlogPosting",
    headline: post.title,
    description: post.excerpt,
    datePublished: post.publishedAt || undefined,
    dateModified: post.publishedAt || undefined,
    articleSection: post.category || undefined,
    keywords: post.tags?.length ? post.tags.join(", ") : undefined,
    url: `${base}/blog/${post.slug}`,
    image,
    author: { "@type": "Organization", name: doc.siteConfig.name },
    publisher: { "@type": "Organization", name: doc.siteConfig.name, "@id": `${base}/#business` },
  };
}
