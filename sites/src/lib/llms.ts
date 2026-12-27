// Pure generator for dynamic /llms.txt grounded strictly in a live client site's public data.
// Zero PII: never includes guest emails, guest phones, booking references, or individual guest names.
import { isV2, type LiveDataV2 } from "@/site-blocks/v2/types";
import { buildDesignJsonLd } from "@/site-blocks/design/jsonld";
import { isDesignDoc, normalizeDocPages } from "@/site-blocks/design/tokens";
import type { AnyLive } from "./haip";

function clean(s: unknown): string {
  return typeof s === "string" ? s.replace(/\s+/g, " ").trim() : "";
}

export function buildLlmsTxt(live: AnyLive, host: string): string {
  const base = `https://${host}`;
  if (!isV2(live)) {
    const name = clean(live.doc.site.name) || host;
    const tagline = clean(live.doc.site.tagline);
    const lines = [`# ${name}`, ""];
    if (tagline) lines.push(`> ${tagline}`, "");
    lines.push(`Website: ${base}/`, "");
    if (live.stays.length) {
      lines.push("## Stays", "");
      for (const s of live.stays.slice(0, 20)) {
        const summary = clean(s.summary);
        lines.push(`- [${clean(s.name)}](${base}/stays/${s.slug})${summary ? `: ${summary}` : ""}`);
      }
      lines.push("");
    }
    return lines.join("\n").trimEnd() + "\n";
  }

  return buildV2Llms(live, base, host);
}

function buildV2Llms(live: LiveDataV2, base: string, host: string): string {
  // A Website Studio (Puck) site keeps its details in siteConfig and builds its own JSON-LD.
  const doc: unknown = live.doc;
  const design = isDesignDoc(doc) ? doc : null;
  const site = design ? design.siteConfig : live.doc.site;
  const name = clean(site.name) || base;
  const tagline = clean(site.tagline);
  const contact = site.contact || {};
  const lines: string[] = [`# ${name}`, ""];

  if (tagline) lines.push(`> ${tagline}`, "");
  lines.push(`Official website: ${base}/`);
  if (clean(contact.address)) lines.push(`Location: ${clean(contact.address)}`);
  lines.push("");

  // Properties / Stays (live inventory, tariff only when present)
  const stays = live.stays_index || [];
  if (stays.length) {
    lines.push("## Properties & Stays", "");
    for (const s of stays.slice(0, 25)) {
      const url = design ? `${base}/` : s.slug ? `${base}/stays/${s.slug}` : `${base}/stays`;   // Studio sites have no stay pages yet
      const parts: string[] = [];
      if (s.sleeps) parts.push(`sleeps ${s.sleeps}`);
      if (s.bedrooms) parts.push(`${s.bedrooms} bedroom${s.bedrooms === 1 ? "" : "s"}`);
      const from = Number(s.from?.amount);
      if (from > 0) parts.push(`from INR ${Math.round(from).toLocaleString("en-IN")}/night`);
      const meta = parts.length ? ` (${parts.join(", ")})` : "";
      const summary = clean(s.summary);
      lines.push(`- [${clean(s.name)}](${url})${meta}${summary ? `: ${summary}` : ""}`);
    }
    lines.push("");
  }

  // Verified aggregate review summary (never individual guest identities)
  const jsonlds = (design
    ? buildDesignJsonLd(design, live, { host, businessType: live.business_kind, includePrices: live.price_mode === "grounded" })
    : Object.values(live.jsonld || {}).flat()) as Record<string, unknown>[];
  const biz = jsonlds.find(j => j && typeof j.aggregateRating === "object" && j.aggregateRating);
  const agg = biz?.aggregateRating as { ratingValue?: number; reviewCount?: number } | undefined;
  if (agg?.ratingValue && agg?.reviewCount) {
    lines.push("## Verified Guest Reviews Summary", "");
    lines.push(`Average rating: ${agg.ratingValue} / 5 across ${agg.reviewCount} verified reviews.`);
    lines.push("");
  }

  // Policies
  const pages: { slug: string }[] = design ? normalizeDocPages(design).filter(p => p.published !== false) : live.doc.pages;
  const hasPolicies = pages.some(p => p.slug === "/policies");
  if (hasPolicies) {
    lines.push("## Policies", "");
    lines.push(`- [Booking & Cancellation Policies](${base}/policies)`);
    lines.push("");
  }

  // Approved KB FAQs extracted directly from FAQPage JSON-LD (same source shown to visitors)
  const faqItems: { q: string; a: string }[] = [];
  const seenQ = new Set<string>();
  for (const obj of jsonlds) {
    if (obj?.["@type"] !== "FAQPage" || !Array.isArray(obj.mainEntity)) continue;
    for (const ent of obj.mainEntity as { name?: string; acceptedAnswer?: { text?: string } }[]) {
      const q = clean(ent?.name);
      const a = clean(ent?.acceptedAnswer?.text);
      if (!q || !a || seenQ.has(q.toLowerCase())) continue;
      seenQ.add(q.toLowerCase());
      faqItems.push({ q, a });
    }
  }
  if (faqItems.length) {
    lines.push("## Frequently Asked Questions", "");
    for (const f of faqItems.slice(0, 20)) {
      lines.push(`### ${f.q}`, f.a, "");
    }
  }

  // Public business contact (never guest contact info)
  const pubContact: string[] = [];
  if (clean(contact.phone)) pubContact.push(`Phone: ${clean(contact.phone)}`);
  if (clean(contact.email)) pubContact.push(`Email: ${clean(contact.email)}`);
  if (pubContact.length) {
    lines.push("## Official Contact", "");
    for (const c of pubContact) lines.push(`- ${c}`);
    lines.push("");
  }

  return lines.join("\n").trimEnd() + "\n";
}
