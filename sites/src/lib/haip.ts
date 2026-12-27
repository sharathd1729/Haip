// Server-side access to the HAIP guest API. HAIP_API_URL is the internal API address (never sent to browsers).
import type { LiveData, SiteEnv, Stay } from "@/site-blocks/types";
import type { LiveDataV2 } from "@/site-blocks/v2/types";
import { isDesignDoc } from "@/site-blocks/design/tokens";
import { selfHosted } from "@/lib/fonts";

/** A published version is a v1 block document or a v2 SiteSpec (spec_version 2); isV2() tells them apart. */
export type AnyLive = LiveData | LiveDataV2;

export function apiRoot(): string {
  const raw = (process.env.HAIP_API_URL || "http://localhost:8000").replace(/\/$/, "");
  return raw.endsWith("/api/v1") ? raw : `${raw}/api/v1`;
}

export function cleanHost(raw: string | null | undefined): string {
  const h = (raw || "").split(",")[0].trim().toLowerCase().split(":")[0].replace(/\.$/, "");
  return /^[a-z0-9.-]{3,253}$/.test(h) ? h : "";
}

/** The hostname this request is for. Local development maps localhost to DEV_SITE_HOST. */
export function siteHost(headerHost: string | null): string {
  const h = cleanHost(headerHost);
  if ((h === "localhost" || h === "127.0.0.1") && process.env.DEV_SITE_HOST) return cleanHost(process.env.DEV_SITE_HOST);
  return h;
}

/** Build the exact granular Next.js cache tags matched by backend `website_revalidate.py`. */
export function siteTags(host: string, tenantId?: string | null): string[] {
  const tags = [`site:${host}`];
  if (tenantId) {
    tags.push(
      `tenant:${tenantId}:media`,
      `tenant:${tenantId}:rates`,
      `tenant:${tenantId}:reviews`,
    );
  }
  return tags;
}

/** Resolve host -> tenant_id (cached 1h under `site:{host}`) so downstream render fetches
 *  attach `tenant:{id}:media`, `tenant:{id}:rates`, and `tenant:{id}:reviews` directly in `next.tags`. */
export async function getSiteTenantId(host: string): Promise<string | null> {
  try {
    const r = await fetch(`${apiRoot()}/public/sites/${encodeURIComponent(host)}/meta`, {
      next: { revalidate: 3600, tags: [`site:${host}`] },
    });
    if (!r.ok) return null;
    const data = (await r.json()) as { tenant_id?: string };
    return typeof data?.tenant_id === "string" && data.tenant_id ? data.tenant_id : null;
  } catch {
    return null;
  }
}

export async function getLive(host: string): Promise<AnyLive | null> {
  const tenantId = await getSiteTenantId(host);
  const tags = siteTags(host, tenantId);
  const r = await fetch(`${apiRoot()}/public/sites/${encodeURIComponent(host)}/bootstrap`,
    { next: { revalidate: 300, tags } });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`HAIP ${r.status}`);
  return withOwnFonts(await r.json());
}

/** v2: the theme's fonts come from this site (next/font) instead of Google's stylesheet. */
export function withOwnFonts<T extends AnyLive>(live: T): T {
  if (!("spec_version" in live) || live.spec_version !== 2 || isDesignDoc(live.doc)) return live;   // Studio sites load their own fonts
  const v = live.theme.vars, t = live.doc.tokens;
  return { ...live, theme: { ...live.theme, fonts_href: "", vars: { ...v,
    "--v-display": selfHosted(t.display, v["--v-display"]) || v["--v-display"],
    "--v-body": selfHosted(t.body, v["--v-body"]) || v["--v-body"] } } };
}

export async function getPreview(token: string): Promise<AnyLive | null> {
  const r = await fetch(`${apiRoot()}/public/preview/${encodeURIComponent(token)}/bootstrap`, { cache: "no-store" });
  return r.ok ? withOwnFonts(await r.json()) : null;
}

/** Guides (website phase 5): approved only, cached like pages. */
export async function getBlog(host: string, slug?: string): Promise<unknown | null> {
  const tenantId = await getSiteTenantId(host);
  const tags = siteTags(host, tenantId);
  const url = `${apiRoot()}/public/sites/${encodeURIComponent(host)}/blog${slug ? `/${encodeURIComponent(slug)}` : ""}`;
  const r = await fetch(url, { next: { revalidate: 300, tags } });
  return r.ok ? r.json() : null;
}

export async function getStay(host: string, slug: string, preview?: string): Promise<Stay | null> {
  const url = preview ? `${apiRoot()}/public/preview/${encodeURIComponent(preview)}/stays/${slug}`
    : `${apiRoot()}/public/sites/${encodeURIComponent(host)}/stays/${slug}`;
  if (preview) {
    const r = await fetch(url, { cache: "no-store" });
    return r.ok ? r.json() : null;
  }
  const tenantId = await getSiteTenantId(host);
  const tags = siteTags(host, tenantId);
  const r = await fetch(url, { next: { revalidate: 300, tags } });
  return r.ok ? r.json() : null;
}

export function envFor(live: Pick<LiveData, "assets">, opts: { mode: "live" | "preview"; base: string; query: Record<string, string>; stay?: Stay | null; mediaBase: string }): SiteEnv {
  const assets: SiteEnv["assets"] = {};
  for (const [id, a] of Object.entries(live.assets)) assets[id] = { src: `${opts.mediaBase}/${id}`, alt: a.alt };
  return { mode: opts.mode, base: opts.base, apiBase: opts.mode === "live" ? "/_haip/api" : null, assets, stay: opts.stay ?? null, query: opts.query };
}

export function queryOf(sp: Record<string, string | string[] | undefined>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(sp)) if (typeof v === "string" && v.length < 200) out[k] = v;
  return out;
}

// Signed storage URLs are https in production. The local copy (EXTERNAL_SERVICES=fake) serves files from the API on
// http://localhost, so development also accepts that host; production never does.
export function isStorageRedirect(loc: string | null | undefined): loc is string {
  if (!loc) return false;
  if (loc.startsWith("https://")) return true;
  return process.env.NODE_ENV !== "production" && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(loc);
}
