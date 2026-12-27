"use client";
// Multi-Page Manager sidebar panel inside PuckDesignStudio (HAIP chrome).
// Switch, reorder, toggle nav/published, edit per-page SEO, delete non-home pages, or add starters.
import { useState } from "react";
import { ArrowDown, ArrowUp, FileText, Plus, Trash2 } from "lucide-react";
import type { SitePage } from "@/site-blocks/design/tokens";

function slugify(raw: string): string {
  const s = (raw || "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return s ? `/${s}` : "/page";
}

function starterPage(kind: "about" | "contact" | "blog" | "custom", siteName: string, title?: string): SitePage {
  if (kind === "about") {
    return {
      slug: "/about",
      title: "About Us",
      nav: true,
      published: true,
      seo: { title: `About ${siteName}`, description: `Learn the story, people, and craft behind ${siteName}.` },
      puck: {
        root: { props: {} },
        content: [
          {
            type: "CustomSplitSection",
            props: {
              id: `about-story-${Date.now().toString(36)}`,
              imageSide: "left",
              eyebrow: "Our Story",
              heading: `Hosting philosophy at ${siteName}`,
              body: "Share how your property began, who runs it, and what makes a stay here feel unhurried and personal.\n\n## Thoughtful details\n\n- Locally sourced materials and cuisine\n- Direct concierge support before arrival\n- Quiet spaces built for restoration",
            },
          },
          {
            type: "SpacesAndAmenities",
            props: {
              id: `about-spaces-${Date.now().toString(36)}`,
              layout: "editorial",
              eyebrow: "Spaces",
              heading: "Designed for calm living",
            },
          },
        ],
      },
    };
  }
  if (kind === "contact") {
    return {
      slug: "/contact",
      title: "Contact",
      nav: true,
      published: true,
      seo: { title: `Contact ${siteName}`, description: `Reach ${siteName} on WhatsApp, phone, or email for direct bookings.` },
      puck: {
        root: { props: {} },
        content: [
          {
            type: "ContactFormAndMap",
            props: {
              id: `contact-form-${Date.now().toString(36)}`,
              eyebrow: "Direct Concierge",
              heading: "Talk to our team",
              intro: "Send your dates or questions below. Enquiries go straight into HAIP Leads.",
            },
          },
          {
            type: "LocalAreaGuide",
            props: {
              id: `contact-area-${Date.now().toString(36)}`,
              eyebrow: "Directions",
              heading: "Getting here",
            },
          },
        ],
      },
    };
  }
  if (kind === "blog") {
    return {
      slug: "/blog",
      title: "Journal",
      nav: true,
      published: true,
      seo: { title: `Journal & Guides · ${siteName}`, description: `Travel guides and seasonal stories from ${siteName}.` },
      puck: { root: { props: {} }, content: [] },
    };
  }
  const cleanTitle = (title || "Custom Page").trim().slice(0, 60);
  return {
    slug: slugify(cleanTitle),
    title: cleanTitle,
    nav: true,
    published: true,
    seo: { title: `${cleanTitle} · ${siteName}`, description: `${cleanTitle} at ${siteName}.` },
    puck: {
      root: { props: {} },
      content: [
        {
          type: "RichTextSection",
          props: {
            id: `rich-${Date.now().toString(36)}`,
            eyebrow: siteName,
            heading: cleanTitle,
            body: "Add custom editorial content here or drag any block from the Blocks tab.",
          },
        },
      ],
    },
  };
}

interface PagesPanelProps {
  pages: SitePage[];
  activeSlug: string;
  siteName: string;
  onSelect: (slug: string) => void;
  onChange: (next: SitePage[]) => void;
}

export function PagesPanel({ pages, activeSlug, siteName, onSelect, onChange }: PagesPanelProps) {
  const [customTitle, setCustomTitle] = useState("");
  const current = pages.find(p => p.slug === activeSlug) || pages[0];

  const addStarter = (kind: "about" | "contact" | "blog" | "custom") => {
    const page = starterPage(kind, siteName, customTitle);
    let slug = page.slug;
    let n = 2;
    while (pages.some(p => p.slug === slug)) {
      slug = `${page.slug}-${n++}`;
    }
    const created = { ...page, slug };
    onChange([...pages, created]);
    onSelect(created.slug);
    setCustomTitle("");
  };

  const move = (idx: number, delta: number) => {
    const target = idx + delta;
    if (target < 0 || target >= pages.length) return;
    const copy = [...pages];
    [copy[idx], copy[target]] = [copy[target], copy[idx]];
    onChange(copy);
  };

  const updateCurrent = (patch: Partial<SitePage>) => {
    if (!current) return;
    onChange(pages.map(p => (p.slug === current.slug ? { ...p, ...patch } : p)));
  };

  const remove = (slug: string) => {
    if (slug === "/") return;
    const next = pages.filter(p => p.slug !== slug);
    onChange(next);
    if (activeSlug === slug) onSelect("/");
  };

  return (
    <div className="flex h-full flex-col gap-4 overflow-y-auto bg-[var(--haip-card)] p-4 text-sm text-[var(--haip-fg)]">
      <div>
        <h2 className="text-base font-semibold tracking-tight">Pages</h2>
        <p className="text-xs text-[var(--haip-fg-muted)]">
          Manage site navigation and per-page SEO. Header updates automatically.
        </p>
      </div>

      {/* Page list */}
      <ul className="grid gap-1.5">
        {pages.map((p, idx) => {
          const active = p.slug === activeSlug;
          return (
            <li
              key={p.slug}
              className={`flex items-center gap-1 rounded-xl border p-1.5 ${
                active ? "border-[var(--primary)] bg-[var(--haip-primary-tint)]" : "border-[var(--haip-border)] bg-[var(--haip-surface)]"
              }`}
            >
              <button
                type="button"
                onClick={() => onSelect(p.slug)}
                className="flex min-w-0 flex-1 items-center gap-2 px-2 py-1.5 text-left"
              >
                <FileText size={14} className="shrink-0 opacity-70" aria-hidden="true" />
                <span className="min-w-0">
                  <span className="block truncate text-xs font-semibold">{p.title}</span>
                  <span className="block truncate font-mono text-[10px] text-[var(--haip-fg-muted)]">{p.slug}</span>
                </span>
              </button>
              <button
                type="button"
                disabled={idx === 0}
                onClick={() => move(idx, -1)}
                aria-label={`Move ${p.title} up`}
                className="grid h-7 w-7 place-items-center rounded-md hover:bg-[var(--haip-card)] disabled:opacity-30"
              >
                <ArrowUp size={13} />
              </button>
              <button
                type="button"
                disabled={idx === pages.length - 1}
                onClick={() => move(idx, 1)}
                aria-label={`Move ${p.title} down`}
                className="grid h-7 w-7 place-items-center rounded-md hover:bg-[var(--haip-card)] disabled:opacity-30"
              >
                <ArrowDown size={13} />
              </button>
              {p.slug !== "/" && (
                <button
                  type="button"
                  onClick={() => remove(p.slug)}
                  aria-label={`Delete ${p.title}`}
                  className="grid h-7 w-7 place-items-center rounded-md text-[var(--haip-status-danger-fg)] hover:bg-[var(--haip-card)]"
                >
                  <Trash2 size={13} />
                </button>
              )}
            </li>
          );
        })}
      </ul>

      {/* Add Starter Pages */}
      <div className="grid gap-2 rounded-xl border border-[var(--haip-border)] bg-[var(--haip-surface)] p-3">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--haip-fg-muted)]">
          Add page
        </span>
        <div className="grid grid-cols-3 gap-1.5">
          {!pages.some(p => p.slug === "/about") && (
            <button type="button" onClick={() => addStarter("about")} className="min-h-8 rounded-lg border border-[var(--haip-border)] bg-[var(--haip-card)] text-xs font-semibold hover:border-[var(--primary)]">
              + About
            </button>
          )}
          {!pages.some(p => p.slug === "/contact") && (
            <button type="button" onClick={() => addStarter("contact")} className="min-h-8 rounded-lg border border-[var(--haip-border)] bg-[var(--haip-card)] text-xs font-semibold hover:border-[var(--primary)]">
              + Contact
            </button>
          )}
          {!pages.some(p => p.slug === "/blog") && (
            <button type="button" onClick={() => addStarter("blog")} className="min-h-8 rounded-lg border border-[var(--haip-border)] bg-[var(--haip-card)] text-xs font-semibold hover:border-[var(--primary)]">
              + Blog
            </button>
          )}
        </div>
        <div className="flex gap-1.5">
          <input
            value={customTitle}
            onChange={e => setCustomTitle(e.target.value)}
            placeholder="Custom page name…"
            className="h-9 min-w-0 flex-1 rounded-lg border border-[var(--haip-border)] bg-[var(--haip-card)] px-2.5 text-xs"
          />
          <button
            type="button"
            disabled={!customTitle.trim()}
            onClick={() => addStarter("custom")}
            className="flex h-9 items-center gap-1 rounded-lg bg-[var(--primary)] px-3 text-xs font-semibold text-[var(--primary-foreground)] disabled:opacity-50"
          >
            <Plus size={13} aria-hidden="true" />
            Add
          </button>
        </div>
      </div>

      {/* Active Page SEO & Visibility */}
      {current && (
        <div className="grid gap-3 rounded-xl border border-[var(--haip-border)] p-3">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--haip-fg-muted)]">
            Page settings ({current.slug})
          </span>
          <label className="grid gap-1">
            <span className="text-xs font-semibold">Menu label</span>
            <input
              value={current.title}
              onChange={e => updateCurrent({ title: e.target.value })}
              className="h-9 rounded-lg border border-[var(--haip-border)] bg-[var(--haip-surface)] px-2.5 text-xs"
            />
          </label>
          <div className="flex gap-4 text-xs">
            <label className="flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={current.nav !== false}
                onChange={e => updateCurrent({ nav: e.target.checked })}
                className="accent-[var(--primary)]"
              />
              Show in header
            </label>
            <label className="flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={current.published !== false}
                onChange={e => updateCurrent({ published: e.target.checked })}
                className="accent-[var(--primary)]"
              />
              Published
            </label>
          </div>
          <label className="grid gap-1">
            <span className="text-xs font-semibold">SEO Title</span>
            <input
              maxLength={70}
              value={current.seo.title}
              onChange={e => updateCurrent({ seo: { ...current.seo, title: e.target.value } })}
              className="h-9 rounded-lg border border-[var(--haip-border)] bg-[var(--haip-surface)] px-2.5 text-xs"
            />
          </label>
          <label className="grid gap-1">
            <span className="text-xs font-semibold">SEO Meta Description</span>
            <textarea
              rows={2}
              maxLength={170}
              value={current.seo.description}
              onChange={e => updateCurrent({ seo: { ...current.seo, description: e.target.value } })}
              className="rounded-lg border border-[var(--haip-border)] bg-[var(--haip-surface)] p-2 text-xs"
            />
          </label>
        </div>
      )}
    </div>
  );
}
