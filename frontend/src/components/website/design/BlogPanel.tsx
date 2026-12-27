"use client";
// Built-in Blog / Journal Manager sidebar panel inside PuckDesignStudio (HAIP chrome).
// Create, edit, publish/draft toggle, pick consent-cleared cover photo, and preview `/blog/[slug]`.
import { useState } from "react";
import { Eye, Plus, Trash2 } from "lucide-react";
import type { MediaItem } from "@/lib/website";
import type { BlogPost } from "@/site-blocks/design/tokens";
import { PhotoThumb } from "../FieldPanel";

function slugify(raw: string): string {
  return (raw || "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 72) || "new-post";
}

interface BlogPanelProps {
  posts: BlogPost[];
  media: MediaItem[];
  onPickPhoto: (cb: (ref: string) => void) => void;
  onChange: (next: BlogPost[]) => void;
  onPreviewBlog: (slug?: string) => void;
}

export function BlogPanel({ posts, media, onPickPhoto, onChange, onPreviewBlog }: BlogPanelProps) {
  const [editingId, setEditingId] = useState<string | null>(posts[0]?.id || null);
  const current = posts.find(p => p.id === editingId) || null;

  const createPost = () => {
    const id = `post-${Date.now().toString(36)}`;
    const post: BlogPost = {
      id,
      title: "New seasonal guide",
      slug: `guide-${Date.now().toString(36).slice(-4)}`,
      excerpt: "Short summary shown on the /blog index and in search previews.",
      coverRef: "",
      category: "Travel Guide",
      tags: ["local"],
      body: "Write your article using blank lines between paragraphs.\n\n## Subheading\n\nAdd tips, distances, and best months for guests and AI search engines.",
      publishedAt: new Date().toISOString().slice(0, 10),
      status: "draft",
    };
    onChange([post, ...posts]);
    setEditingId(id);
  };

  const update = (patch: Partial<BlogPost>) => {
    if (!current) return;
    onChange(posts.map(p => (p.id === current.id ? { ...p, ...patch } : p)));
  };

  const remove = (id: string) => {
    const next = posts.filter(p => p.id !== id);
    onChange(next);
    if (editingId === id) setEditingId(next[0]?.id || null);
  };

  return (
    <div className="flex h-full flex-col gap-4 overflow-y-auto bg-[var(--haip-card)] p-4 text-sm text-[var(--haip-fg)]">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold tracking-tight">Blog / Journal</h2>
          <p className="text-xs text-[var(--haip-fg-muted)]">
            Emits BlogPosting JSON-LD &amp; OpenGraph tags automatically.
          </p>
        </div>
        <button
          type="button"
          onClick={createPost}
          className="flex min-h-8 items-center gap-1 rounded-lg bg-[var(--primary)] px-2.5 text-xs font-semibold text-[var(--primary-foreground)]"
        >
          <Plus size={13} aria-hidden="true" />
          New
        </button>
      </div>

      <button
        type="button"
        onClick={() => onPreviewBlog(undefined)}
        className="flex min-h-9 items-center justify-center gap-1.5 rounded-lg border border-[var(--haip-border)] bg-[var(--haip-surface)] text-xs font-semibold hover:border-[var(--primary)]"
      >
        <Eye size={13} aria-hidden="true" />
        Preview /blog index
      </button>

      {posts.length === 0 ? (
        <p className="rounded-xl border border-dashed border-[var(--haip-border)] p-4 text-center text-xs text-[var(--haip-fg-muted)]">
          No posts yet. Click <strong>New</strong> to write your first SEO/AEO travel guide.
        </p>
      ) : (
        <ul className="grid gap-1.5">
          {posts.map(p => (
            <li
              key={p.id}
              className={`flex items-center gap-1 rounded-xl border p-1.5 ${
                p.id === editingId ? "border-[var(--primary)] bg-[var(--haip-primary-tint)]" : "border-[var(--haip-border)] bg-[var(--haip-surface)]"
              }`}
            >
              <button type="button" onClick={() => setEditingId(p.id)} className="min-w-0 flex-1 px-2 py-1 text-left">
                <span className="block truncate text-xs font-semibold">{p.title}</span>
                <span className="block text-[10px] text-[var(--haip-fg-muted)]">
                  /blog/{p.slug} · {p.status}
                </span>
              </button>
              <button
                type="button"
                onClick={() => onPreviewBlog(p.slug)}
                aria-label={`Preview ${p.title}`}
                className="grid h-7 w-7 place-items-center rounded-md hover:bg-[var(--haip-card)]"
              >
                <Eye size={13} />
              </button>
              <button
                type="button"
                onClick={() => remove(p.id)}
                aria-label={`Delete ${p.title}`}
                className="grid h-7 w-7 place-items-center rounded-md text-[var(--haip-status-danger-fg)] hover:bg-[var(--haip-card)]"
              >
                <Trash2 size={13} />
              </button>
            </li>
          ))}
        </ul>
      )}

      {current && (
        <div className="grid gap-3 rounded-xl border border-[var(--haip-border)] p-3">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--haip-fg-muted)]">
              Edit post
            </span>
            <button
              type="button"
              onClick={() => update({ status: current.status === "published" ? "draft" : "published" })}
              className={`rounded-full px-2.5 py-0.5 text-[10.5px] font-semibold ${
                current.status === "published"
                  ? "bg-[var(--haip-status-success-bg,rgba(34,197,94,0.16))] text-[var(--haip-status-success-fg,#15803d)]"
                  : "bg-[var(--haip-surface)] text-[var(--haip-fg-muted)]"
              }`}
            >
              {current.status === "published" ? "Published" : "Draft"}
            </button>
          </div>
          <label className="grid gap-1">
            <span className="text-xs font-semibold">Title</span>
            <input
              value={current.title}
              onChange={e => update({ title: e.target.value })}
              className="h-9 rounded-lg border border-[var(--haip-border)] bg-[var(--haip-surface)] px-2.5 text-xs"
            />
          </label>
          <label className="grid gap-1">
            <span className="text-xs font-semibold">Slug</span>
            <input
              value={current.slug}
              onChange={e => update({ slug: slugify(e.target.value) })}
              className="h-9 rounded-lg border border-[var(--haip-border)] bg-[var(--haip-surface)] px-2.5 font-mono text-[11px]"
            />
          </label>
          <div className="grid grid-cols-2 gap-2">
            <label className="grid gap-1">
              <span className="text-xs font-semibold">Category</span>
              <input
                value={current.category}
                onChange={e => update({ category: e.target.value })}
                className="h-9 rounded-lg border border-[var(--haip-border)] bg-[var(--haip-surface)] px-2 text-xs"
              />
            </label>
            <label className="grid gap-1">
              <span className="text-xs font-semibold">Publish date</span>
              <input
                type="date"
                value={current.publishedAt}
                onChange={e => update({ publishedAt: e.target.value })}
                className="h-9 rounded-lg border border-[var(--haip-border)] bg-[var(--haip-surface)] px-2 text-xs"
              />
            </label>
          </div>
          <label className="grid gap-1">
            <span className="text-xs font-semibold">Tags (comma separated)</span>
            <input
              value={(current.tags || []).join(", ")}
              onChange={e => update({ tags: e.target.value.split(",").map(s => s.trim()).filter(Boolean) })}
              className="h-9 rounded-lg border border-[var(--haip-border)] bg-[var(--haip-surface)] px-2.5 text-xs"
            />
          </label>
          <div className="grid gap-1">
            <span className="text-xs font-semibold">Cover image (consent-cleared)</span>
            <PhotoThumb
              refValue={current.coverRef || ""}
              media={media}
              onPick={() => onPickPhoto(ref => update({ coverRef: ref }))}
              onClear={() => update({ coverRef: "" })}
            />
          </div>
          <label className="grid gap-1">
            <span className="text-xs font-semibold">Excerpt</span>
            <textarea
              rows={2}
              value={current.excerpt}
              onChange={e => update({ excerpt: e.target.value })}
              className="rounded-lg border border-[var(--haip-border)] bg-[var(--haip-surface)] p-2 text-xs"
            />
          </label>
          <label className="grid gap-1">
            <span className="text-xs font-semibold">Article body</span>
            <textarea
              rows={6}
              value={current.body}
              onChange={e => update({ body: e.target.value })}
              className="rounded-lg border border-[var(--haip-border)] bg-[var(--haip-surface)] p-2 font-mono text-[11px] leading-relaxed"
            />
          </label>
        </div>
      )}
    </div>
  );
}
