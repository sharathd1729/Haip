"use client";
// Built-in Blog / Journal views (/blog and /blog/[slug]) shared by Puck preview and `sites/` SSR/ISR renderer.
import { useState } from "react";
import { ArrowLeft, Calendar, Tag } from "lucide-react";
import { hrefOf } from "../types";
import type { DesignRenderCtx } from "./blocks";
import type { BlogPost } from "./tokens";

function resolveCover(ref: string | undefined, ctx: DesignRenderCtx): string | null {
  if (!ref) return null;
  if (ref.startsWith("https://") || ref.startsWith("http://") || ref.startsWith("/")) return ref;
  const id = ref.startsWith("asset:") ? ref.slice(6) : ref;
  return ctx.env.assets[id]?.src || ctx.live?.assets?.[id]?.src || null;
}

export function BlogIndexView({
  posts,
  ctx,
  onOpenPost,
}: {
  posts: BlogPost[];
  ctx: DesignRenderCtx;
  onOpenPost?: (slug: string) => void;
}) {
  const visible = posts.filter(p => (ctx.isEditor ? true : p.status === "published"));
  const categories = Array.from(new Set(visible.map(p => p.category).filter(Boolean)));
  const [cat, setCat] = useState<string>("all");
  const filtered = cat === "all" ? visible : visible.filter(p => p.category === cat);

  return (
    <section className="sd-sec" data-block="BlogIndexView">
      <div className="sd-wrap">
        <header className="sd-head">
          <p className="sd-eyebrow">Journal &amp; Guides</p>
          <h1 className="sd-h1" style={{ fontSize: "clamp(2.2rem, 1.3rem + 3cqi, 3.8rem)" }}>
            Stories from {ctx.siteConfig.name}
          </h1>
          <p className="sd-lede">Seasonal travel notes, local guides, and trip planning insights.</p>
        </header>

        {categories.length > 0 && (
          <div className="sd-chip-row" style={{ marginBottom: 28 }}>
            <button
              type="button"
              className="sd-chip"
              onClick={() => setCat("all")}
              style={cat === "all" ? { background: "var(--site-accent)", color: "var(--site-on-accent)", borderColor: "var(--site-accent)" } : undefined}
            >
              All
            </button>
            {categories.map(c => (
              <button
                key={c}
                type="button"
                className="sd-chip"
                onClick={() => setCat(c)}
                style={cat === c ? { background: "var(--site-accent)", color: "var(--site-on-accent)", borderColor: "var(--site-accent)" } : undefined}
              >
                {c}
              </button>
            ))}
          </div>
        )}

        {filtered.length === 0 ? (
          <p className="sd-muted">{ctx.isEditor ? "No published journal posts yet. Add one in the Blog tab." : "No stories yet."}</p>
        ) : (
          <div className="sd-custom-grid sd-custom-grid--3">
            {filtered.map(post => {
              const cover = resolveCover(post.coverRef, ctx);
              const href = hrefOf(ctx.env, `/blog/${post.slug}`);
              return (
                <article key={post.id} className="sd-card">
                  {cover && (
                    <div className="sd-card__media" style={{ aspectRatio: "16 / 10" }}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={cover} alt={post.title} loading="lazy" />
                    </div>
                  )}
                  <div className="sd-card__body">
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                      {post.category && <span className="sd-addon-badge">{post.category}</span>}
                      {post.status === "draft" && (
                        <span className="sd-chip" style={{ fontSize: "0.7rem" }}>Draft</span>
                      )}
                    </div>
                    <h2 className="sd-h3" style={{ fontSize: "1.25rem" }}>{post.title}</h2>
                    {post.excerpt && <p className="sd-muted" style={{ fontSize: "0.92rem" }}>{post.excerpt}</p>}
                    <div className="sd-card__foot">
                      <span className="sd-muted" style={{ fontSize: "0.78rem", display: "inline-flex", alignItems: "center", gap: 4 }}>
                        <Calendar size={12} aria-hidden="true" />
                        {post.publishedAt || "Draft"}
                      </span>
                      <a
                        className="sd-btn sd-btn--ghost sd-btn--sm"
                        href={href}
                        onClick={e => {
                          if (onOpenPost) {
                            e.preventDefault();
                            onOpenPost(post.slug);
                          }
                        }}
                      >
                        Read guide
                      </a>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}

export function BlogPostView({
  post,
  ctx,
  onBack,
}: {
  post: BlogPost;
  ctx: DesignRenderCtx;
  onBack?: () => void;
}) {
  const cover = resolveCover(post.coverRef, ctx);
  const blocks = (post.body || "").split(/\n\s*\n/).map(b => b.trim()).filter(Boolean);

  return (
    <article className="sd-sec" data-block="BlogPostView">
      <div className="sd-wrap">
        <div className="sd-blog-article">
          <a
            href={hrefOf(ctx.env, "/blog")}
            onClick={e => {
              if (onBack) {
                e.preventDefault();
                onBack();
              }
            }}
            className="sd-muted"
            style={{ display: "inline-flex", alignItems: "center", gap: 6, textDecoration: "none", fontSize: "0.875rem", fontWeight: 600 }}
          >
            <ArrowLeft size={14} aria-hidden="true" />
            All journal posts
          </a>
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10 }}>
            {post.category && <span className="sd-addon-badge">{post.category}</span>}
            {post.publishedAt && <span className="sd-muted" style={{ fontSize: "0.84rem" }}>{post.publishedAt}</span>}
          </div>
          <h1 className="sd-h1" style={{ fontSize: "clamp(2rem, 1.3rem + 2.8cqi, 3.3rem)" }}>
            {post.title}
          </h1>
          {post.excerpt && <p className="sd-lede">{post.excerpt}</p>}
          {cover && (
            // eslint-disable-next-line @next/next/no-img-element
            <img className="sd-blog-cover" src={cover} alt={post.title} />
          )}
          <div className="sd-prose">
            {blocks.map((b, i) => {
              if (b.startsWith("## ")) return <h2 key={i}>{b.slice(3)}</h2>;
              if (b.startsWith("> ")) return <blockquote key={i}>{b.slice(2)}</blockquote>;
              if (b.split("\n").every(line => line.trim().startsWith("- "))) {
                return (
                  <ul key={i}>
                    {b.split("\n").map((line, j) => (
                      <li key={j}>{line.trim().slice(2)}</li>
                    ))}
                  </ul>
                );
              }
              return <p key={i}>{b}</p>;
            })}
          </div>
          {post.tags?.length > 0 && (
            <div className="sd-chip-row" style={{ paddingTop: 12, borderTop: "1px solid var(--site-line)" }}>
              {post.tags.map(t => (
                <span key={t} className="sd-chip" style={{ gap: 4 }}>
                  <Tag size={12} aria-hidden="true" />
                  {t}
                </span>
              ))}
            </div>
          )}
        </div>
      </div>
    </article>
  );
}
