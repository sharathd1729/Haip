// A page of a live client site. Data is cached for 5 minutes and refreshed at once when HAIP publishes (revalidate).
// A published version is either a v1 block document (SiteRenderer) or a v2 SiteSpec (SiteRendererV2); isV2 picks.
// A v2 site also answers /policies, /book/done (Razorpay's return) and /my-booking (systemPage) when its spec has no such page.
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Consent } from "@/components/Consent";
import { PageView } from "@/components/PageView";
import { V1Fonts } from "@/components/V1Fonts";
import { type AnyLive, envFor, getBlog, getLive, getStay, queryOf } from "@/lib/haip";
import { type Article, ArticleView, type BlogItem, BlogList } from "@/site-blocks/v2/blog";
import { ComparePage, StayPage } from "@/site-blocks/v2/stay";
import { StaySearch } from "@/site-blocks/v2/search";
import { LANGS, languagesOf, localise } from "@/site-blocks/v2/i18n";
import { findPage, SiteRenderer } from "@/site-blocks/SiteRenderer";
import type { LiveData, Page, Stay } from "@/site-blocks/types";
import { SiteRendererV2, systemPage, templatePageV2 } from "@/site-blocks/v2/SiteRendererV2";
import { findPageV2, isV2, SYSTEM_PAGES, type LiveDataV2, type PageV2 } from "@/site-blocks/v2/types";
import { SiteDesignRenderer } from "@/site-blocks/design/SiteDesignRenderer";
import { buildBlogPostingJsonLd, buildDesignJsonLd } from "@/site-blocks/design/jsonld";
import { isDesignDoc, normalizeDocPages, type BlogPost } from "@/site-blocks/design/tokens";

type Params = { host: string; path?: string[] };
type Search = Record<string, string | string[] | undefined>;
type Found =
  | { v2: false; live: LiveData; page: Page; slug?: string; stay: Stay | null }
  | { v2: true; live: LiveDataV2; page: PageV2; stay: null; system?: boolean; blog?: { items?: BlogItem[]; article?: Article };
      stayPage?: Stay; compare?: boolean; lang?: string; path?: string;
      /** website W4: drawn from a stay / package page design (page.sections), not a fixed system page */
      designed?: boolean; packageKey?: string; search?: boolean };

async function resolve(host: string, path: string[] | undefined): Promise<Found | null> {
  const found = await resolveIn(host, path);
  return found && found.v2 ? { ...found, path: "/" + (path || []).join("/") } : found;
}

/** /hi/<page> = the same page with its Hindi words (website phase 6), only when the live version has them. */
async function resolveIn(host: string, path: string[] | undefined): Promise<Found | null> {
  const raw: AnyLive | null = await getLive(host);
  if (!raw) return null;
  const lang = isV2(raw) && path?.[0] && languagesOf(raw).includes(path[0]) ? path[0] : undefined;
  const live: AnyLive = lang && isV2(raw) ? localise(raw, lang) : raw;
  const p = "/" + (lang ? path!.slice(1) : path || []).join("/");
  if (isV2(live) && lang) {
    const r = await resolveV2(host, live, p);
    return r && r.v2 ? { ...r, lang } : r;
  }
  if (isV2(live)) return resolveV2(host, live, p);
  return resolveV1(host, live, p);
}

async function resolveV2(host: string, live: LiveDataV2, p: string): Promise<Found | null> {
  if (isDesignDoc(live.doc)) {
    const clean = ("/" + p.replace(/^\/+|\/+$/g, "")).toLowerCase() || "/";
    if (clean === "/blog") {
      return {
        v2: true,
        live,
        stay: null,
        path: "/blog",
        page: {
          slug: "/blog",
          title: "Journal",
          nav: true,
          sections: [],
          seo: {
            title: `Journal · ${live.doc.siteConfig.name}`.slice(0, 70),
            description: `Stories and guides from ${live.doc.siteConfig.name}`.slice(0, 160),
          },
        },
      };
    }
    if (clean.startsWith("/blog/") && clean.split("/").length === 3) {
      const bslug = clean.slice(6);
      const post = (live.doc.blogPosts || []).find(bp => bp.slug === bslug && bp.status === "published");
      if (!post) return null;
      return {
        v2: true,
        live,
        stay: null,
        path: clean,
        blog: { article: { slug: post.slug, title: post.title, excerpt: post.excerpt, media: post.coverRef || null, date: post.publishedAt, body: post.body, seo_description: post.excerpt } },
        page: {
          slug: clean,
          title: post.title,
          nav: false,
          sections: [],
          seo: { title: `${post.title} · ${live.doc.siteConfig.name}`.slice(0, 70), description: post.excerpt.slice(0, 160) },
        },
      };
    }
    const pages = normalizeDocPages(live.doc);
    const matched = pages.find(pg => pg.slug === clean && pg.published !== false);
    if (matched) {
      return {
        v2: true,
        live,
        stay: null,
        path: matched.slug,
        page: {
          slug: matched.slug,
          title: matched.title,
          nav: matched.nav !== false,
          sections: [],
          seo: matched.seo,
        },
      };
    }
    return null;   // the pages below read the older site format
  }
  const page = findPageV2(live, p);
  if (page) return { v2: true, live, page, stay: null };
  const low = p.toLowerCase();
  const sys = (title: string, description: string) => ({ slug: low, title, nav: false, sections: [],
    seo: { title: `${title} · ${live.doc.site.name}`.slice(0, 70), description: description.slice(0, 160) } });
  if (low === "/compare" && (live.stays_index || []).length > 1) {           // multi-property (website phase 6)
    return { v2: true, live, stay: null, system: true, compare: true,
      page: sys("Compare stays", `Every stay at ${live.doc.site.name} side by side: guests, bedrooms and what's included.`) };
  }
  if (low === "/stays" && (live.stays_index || []).length > 0) {           // Find your stay (website W5)
    return { v2: true, live, stay: null, system: true, search: true,
      page: sys("Find your stay", `Every stay at ${live.doc.site.name}: pick your dates and guests to see what's free.`) };
  }
  if (low.startsWith("/stays/") && low.split("/").length === 3) {
    const st = await getStay(host, low.slice(7));
    if (!st) return null;
    const seo = sys(st.name, st.summary || live.doc.site.tagline || st.name).seo;
    if (live.doc.templates?.stay) return { v2: true, live, stay: null, system: true, designed: true, stayPage: st, page: { ...templatePageV2(live, "stay", st.name), seo } };
    return { v2: true, live, stay: null, system: true, stayPage: st, page: sys(st.name, st.summary || live.doc.site.tagline || st.name) };
  }
  if (low.startsWith("/packages/") && low.split("/").length === 3) {     // a page per published package (website W4)
    const pk = (live.packages_index || []).find(x => x.key === low.slice(10));
    if (!pk) return null;
    const seo = sys(pk.name, pk.summary || `${pk.name}${pk.length ? `, ${pk.length}` : ""}. Ask ${live.doc.site.name} on WhatsApp.`).seo;
    return { v2: true, live, stay: null, system: true, designed: true, packageKey: pk.key, page: { ...templatePageV2(live, "package", pk.name), seo } };
  }
  if (low === "/blog" || low.startsWith("/blog/")) {                 // guides (website phase 5)
    const slug = low.slice(6);
    const data = await getBlog(host, slug || undefined);
    if (!data) return null;
    const a = slug ? (data as Article) : null;
    return { v2: true, live, stay: null, system: true, blog: a ? { article: a } : { items: (data as { items: BlogItem[] }).items },
      page: { slug: low, title: a ? a.title : "Guides", nav: false, sections: [],
        seo: { title: a ? `${a.title} · ${live.doc.site.name}`.slice(0, 70) : `Guides · ${live.doc.site.name}`.slice(0, 70),
          description: a ? (a.seo_description || a.excerpt) : `Trip ideas and practical guides from ${live.doc.site.name}.` } } };
  }
  const title = SYSTEM_PAGES[p.toLowerCase()];
  return title ? { v2: true, live, stay: null, system: true,
    page: { slug: p.toLowerCase(), title, nav: false, seo: { title: "", description: "" }, sections: [] } } : null;
}

async function resolveV1(host: string, live: LiveData, p: string): Promise<Found | null> {
  const found = findPage(live, p);
  if (!found) return null;
  const stay = found.slug ? await getStay(host, found.slug) : null;
  return { v2: false, live, page: found.page, slug: found.slug, stay };
}

function jsonLd(r: Found, host: string): object | object[] {
  if (r.v2 && r.blog?.article) {
    const a = r.blog.article;
    return [...(r.live.jsonld?.["/"] || []).slice(0, 1), { "@context": "https://schema.org", "@type": "BlogPosting", headline: a.title,
      description: a.excerpt, datePublished: a.date || undefined, url: `https://${host}/blog/${a.slug}`,
      image: a.media ? `https://${host}/_haip/media/${a.media}` : undefined, publisher: { "@id": `https://${host}/#business` } }];
  }
  if (r.v2 && isDesignDoc(r.live.doc)) {
    if (r.path?.startsWith("/blog/")) {
      const bslug = r.path.slice(6);
      const post = (r.live.doc.blogPosts || []).find(bp => bp.slug === bslug);
      if (post) return buildBlogPostingJsonLd(post, r.live.doc, host);
    }
    return buildDesignJsonLd(r.live.doc, r.live, {
      host,
      businessType: r.live.business_kind,
      includePrices: r.live.price_mode === "grounded",
    });
  }
  if (r.v2) return r.live.jsonld?.[r.page.slug] || r.live.jsonld?.["/"] || [];   // built by HAIP (website_seo) from the page's own data
  const c = r.live.doc.site.contact;
  const stay = r.stay;
  return {
    "@context": "https://schema.org", "@type": stay ? "HotelRoom" : "LodgingBusiness",
    name: stay ? stay.name : r.live.doc.site.name, url: `https://${host}`, telephone: c.phone || undefined, email: c.email || undefined,
    address: c.address ? { "@type": "PostalAddress", streetAddress: c.address, addressCountry: "IN" } : undefined,
    ...(stay ? { occupancy: { "@type": "QuantitativeValue", maxValue: stay.sleeps } } : {}),
  };
}

export async function generateMetadata({ params }: { params: Promise<Params> }): Promise<Metadata> {
  const { host, path } = await params;
  const r = await resolve(host, path);
  if (!r) return { title: "Not found" };
  const doc: unknown = r.live.doc;
  const site: { name: string; tagline?: string } = isDesignDoc(doc) ? doc.siteConfig : r.live.doc.site;
  const logo = isV2(r.live) && !isDesignDoc(doc) ? (r.live.doc.site.brand?.logo || "").slice(6) : "";   // "asset:<id>"; never the share photo
  const firstAsset = Object.keys(r.live.assets).find(id => id !== logo);
  const image = r.stay?.photos[0] ? [r.stay.photos[0]] : firstAsset ? [`https://${host}/_haip/media/${firstAsset}`] : [];
  const siteName = site.name;
  if (r.v2) {
    const title = r.page.seo.title || `${r.page.title} · ${siteName}`;
    const description = (r.page.seo.description || site.tagline || "").slice(0, 170);
    const langs = languagesOf(r.live);
    const bare = r.lang ? (r.path || "/").replace(new RegExp(`^/${r.lang}(?=/|$)`), "") || "/" : r.path || r.page.slug;
    const languages = langs.length ? Object.fromEntries([["en-IN", `https://${host}${bare}`], ["x-default", `https://${host}${bare}`],
      ...langs.map(l => [LANGS[l].hreflang, `https://${host}/${l}${bare === "/" ? "" : bare}`])]) : undefined;
    return { title, description, alternates: { canonical: `https://${host}${r.path || r.page.slug}`, languages },
      ...(r.system && r.page.slug !== "/policies" && !r.blog && !r.stayPage && !r.compare && !r.packageKey && !r.search ? { robots: { index: false } } : {}),
      openGraph: { title, description, siteName, type: "website", locale: "en_IN", images: image },
      ...(logo && r.live.assets[logo] ? { icons: { icon: `/_haip/media/${logo}?w=480`, apple: `/_haip/media/${logo}?w=480` } } : {}) };
  }
  const { page } = r;
  const title = (page.seo.title || page.title).replace(/\{stay\}/gi, r.stay?.name || "");
  const description = (page.seo.description || r.stay?.summary || r.live.doc.site.tagline || "").slice(0, 170);
  return {
    title, description, alternates: { canonical: `https://${host}${page.key === "stay" ? `/stays/${r.slug}` : page.path}` },
    openGraph: { title, description, siteName, type: "website", locale: "en_IN", images: image },
  };
}

export default async function SitePage({ params, searchParams }: { params: Promise<Params>; searchParams: Promise<Search> }) {
  const { host, path } = await params;
  const r = await resolve(host, path);
  if (!r) notFound();
  const p = "/" + (path || []).join("/");
  const lang = r.v2 ? r.lang : undefined;
  const env = { ...envFor(r.live, { mode: "live", base: lang ? `/${lang}` : "", query: queryOf(await searchParams), stay: r.v2 && r.designed ? r.stayPage || null : r.stay, mediaBase: "/_haip/media" }),
    packageKey: r.v2 ? r.packageKey || null : null };
  // a language switch at the top of a translated site (website phase 6)
  const other = r.v2 ? languagesOf(r.live) : [];
  const bare = lang ? p.replace(new RegExp(`^/${lang}(?=/|$)`), "") || "/" : p;
  const switcher = other.length ? <p className="sv-wrap sv-langbar">{lang
    ? <a href={bare} hrefLang="en-IN" lang="en">English</a>
    : other.map(l => <a key={l} href={`/${l}${bare === "/" ? "" : bare}`} hrefLang={LANGS[l].hreflang} lang={l}>{LANGS[l].switchTo}</a>)}</p> : null;
  const sys = r.v2 && r.designed ? null : r.v2 && r.stayPage ? { main: <StayPage stay={r.stayPage} item={(r.live.stays_index || []).find(i => i.id === r.stayPage!.id)} live={r.live} env={env} /> }
    : r.v2 && r.compare ? { main: <ComparePage live={r.live} env={env} /> }
    : r.v2 && r.search ? { main: <StaySearch live={r.live} env={env} /> }
    : r.v2 && r.blog ? { main: r.blog.article ? <ArticleView a={r.blog.article} env={env} /> : <BlogList items={r.blog.items || []} env={env} /> }
    : r.v2 && r.system ? systemPage(r.live, r.page.slug, env) : null;
  if (r.v2 && r.system && !sys && !r.designed) notFound();
  if (r.v2 && isDesignDoc(r.live.doc)) {
    const activeSlug = r.path?.startsWith("/blog/") ? "/blog" : (r.path || "/");
    const blogPost: BlogPost | null = r.path?.startsWith("/blog/")
      ? (r.live.doc.blogPosts || []).find(bp => bp.slug === r.path!.slice(6) && bp.status === "published") || null
      : null;
    return (
      <>
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd(r, host)).replace(/</g, "\u003c") }} />
        <SiteDesignRenderer doc={r.live.doc} live={r.live} env={env} activeSlug={activeSlug} blogPost={blogPost} />
        <PageView path={p} />
        <Consent pixel={r.live.tracking?.pixel_id} ga4={r.live.tracking?.ga4_id} gads={r.live.tracking?.gads} />
      </>
    );
  }
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd(r, host)).replace(/</g, "\u003c") }} />
      {r.v2 ? <div lang={lang || undefined}><SiteRendererV2 live={r.live} page={r.page} env={env} main={sys?.main} banner={switcher} /></div>
        : <><V1Fonts /><SiteRenderer live={r.live} page={r.page} env={env} /></>}
      <PageView path={p} />
      <Consent pixel={r.live.tracking?.pixel_id} ga4={r.live.tracking?.ga4_id} gads={r.live.tracking?.gads} />
    </>
  );
}
