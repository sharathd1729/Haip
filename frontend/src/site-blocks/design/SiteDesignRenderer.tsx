"use client";
// Must be a client component: the blocks are "use client" modules, and a server component that looks one up in
// DESIGN_BLOCKS gets nothing back (a published site showed its header and an empty page). Still server-rendered to HTML.
// SSR/ISR renderer for Puck Design Studio sites (zero dependency on @puckeditor/core).
// Supports multi-page sites, blog views, auto-populated global header, and a persistent global footer.
import { type CSSProperties } from "react";
import type { SiteEnv } from "../types";
import type { LiveDataV2 } from "../v2/types";
import { DESIGN_BLOCKS, DesignSiteHeader, type DesignRenderCtx } from "./blocks";
import { ConciergeFooter } from "./blocks-extra";
import { BlogIndexView, BlogPostView } from "./blocks-blog";
import {
  designCssVars,
  googleFontsHref,
  normalizeDocPages,
  type BlogPost,
  type DesignStudioDoc,
  type PuckPageData,
} from "./tokens";

/** One block as its own component, so the state inside a block never depends on which blocks sit around it. */
function DesignBlock({ item, ctx }: { item: PuckPageData["content"][number]; ctx: DesignRenderCtx }) {
  return <>{DESIGN_BLOCKS[item.type]?.(item.props, ctx)}</>;
}

export function SiteDesignRenderer({
  doc,
  live,
  env,
  activeSlug = "/",
  blogPost,
  isEditor = false,
  showHeader = true,
  showGlobalFooter = true,
  onNavigate,
}: {
  doc: DesignStudioDoc;
  live: LiveDataV2 | null;
  env: SiteEnv;
  activeSlug?: string;
  blogPost?: BlogPost | null;
  isEditor?: boolean;
  showHeader?: boolean;
  showGlobalFooter?: boolean;
  onNavigate?: (slug: string) => void;
}) {
  const { siteConfig } = doc;
  const pages = normalizeDocPages(doc);
  const currentPage = pages.find(p => p.slug === activeSlug) || pages[0];
  const puck: PuckPageData = activeSlug === "/" && !doc.pages?.length ? doc.puck : currentPage?.puck || doc.puck;

  const hasPolicies = pages.some(p => p.slug === "/policies" && p.published !== false);
  const ctx: DesignRenderCtx = { env, live, siteConfig, isEditor, hasPolicies };
  const vars = designCssVars(siteConfig.design) as CSSProperties;
  const fontsUrl = googleFontsHref(siteConfig.design);
  const isBlogIndex = activeSlug === "/blog" && !blogPost;
  const isBlogArticle = Boolean(blogPost);

  const navLinks = pages
    .filter(p => p.published !== false && p.nav !== false)
    .map(p => ({ label: p.title, href: p.slug }));

  const firstIsFullbleed =
    !isBlogIndex &&
    !isBlogArticle &&
    puck.content[0]?.type === "EditorialHero" &&
    (puck.content[0]?.props?.layout || "fullbleed") === "fullbleed";

  const hasFooterBlock =
    !isBlogIndex && !isBlogArticle && (puck.content || []).some(item => item.type === "ConciergeFooter");
  const gf = siteConfig.globalFooter;

  return (
    <div
      className="sd"
      data-color-mode={siteConfig.design.mode}
      data-header-style={siteConfig.design.headerStyle}
      style={{
        ...vars,
        position: "relative",
        paddingTop:
          showHeader && siteConfig.design.headerStyle === "overlay" && !firstIsFullbleed ? "70px" : undefined,
      }}
    >
      <link rel="stylesheet" href={fontsUrl} />
      {showHeader && (
        <DesignSiteHeader
          ctx={ctx}
          navLinks={navLinks.length > 0 ? navLinks : undefined}
          onNavigate={onNavigate}
        />
      )}
      <main id="sd-main">
        {isBlogArticle && blogPost ? (
          <BlogPostView post={blogPost} ctx={ctx} onBack={onNavigate ? () => onNavigate("/blog") : undefined} />
        ) : isBlogIndex ? (
          <BlogIndexView
            posts={doc.blogPosts || []}
            ctx={ctx}
            onOpenPost={onNavigate ? slug => onNavigate(`/blog/${slug}`) : undefined}
          />
        ) : (
          (puck.content || []).map(item => <DesignBlock key={item.props.id} item={item} ctx={ctx} />)
        )}
      </main>
      {showGlobalFooter && !hasFooterBlock &&
        ConciergeFooter(
          {
            id: "global-footer",
            tagline: gf?.tagline,
            ctaLabel: gf?.ctaLabel,
            showPolicies: gf?.showPolicies,
          },
          ctx,
        )}
    </div>
  );
}
