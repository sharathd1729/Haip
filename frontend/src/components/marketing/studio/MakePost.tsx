"use client";
// Side-by-side Visual Creative Desk (replaces the plain 90-second polling drawer).
// Left: live Brand Kit canvas preview + 1-click consent-safe photo swap.
// Right: live caption editor with real-time banned-cliché scrubbing + non-blocking step progress.
import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import api from "@/lib/api";
import { useSegment } from "@/lib/segments";
import { AlertTriangle, Check, Image as ImageIcon } from "@/lib/icons";
import { Drawer, StatusPill } from "@/components/ui/kit";
import { findCliches, scrubCliches } from "./cliches";
import { STUDIO, btn, btnPrimary, inputCls, studioError, type Asset, type ContentItem } from "./types";

interface BrandKit {
  logo_asset_id: string | null;
  primary: string | null;
  accent: string | null;
  font: "plain" | "sans" | "serif";
  logo_position: "top_left" | "top_right" | "none";
}

type LookStyle = "overlay" | "panel" | "photo";
type DraftKind = "post" | "carousel" | "story";

const LOOKS: { value: LookStyle; label: string }[] = [
  { value: "overlay", label: "Text on photo" },
  { value: "panel", label: "Brand panel" },
  { value: "photo", label: "Photo only" },
];

const STEPS = [
  "Creating draft",
  "Writing grounded copy",
  "Choosing consent-safe photo",
  "Checking clichés & ready",
] as const;

const ideas = (unit: string) => [
  "A weekend getaway for couples",
  "Monsoon offer",
  "What guests loved last month",
  `Our ${unit} at night`,
];

function isConsentSafe(a: Asset): boolean {
  if (!a.mime_type?.startsWith("image/") || !a.url || (a.status ?? "active") !== "active") return false;
  const tags = a.tags as ({ people?: boolean; has_people?: boolean } | null | undefined);
  const hasPeople = Boolean(tags?.people || tags?.has_people);
  return !hasPeople || Boolean(a.people_ok);
}

function previewFontClass(font: BrandKit["font"] | undefined): string {
  if (font === "serif") return "font-[family-name:var(--font-display)]";
  return "font-sans";
}

function extractCaption(item: ContentItem): string {
  const p = item.current?.payload as { caption?: string } | undefined;
  return typeof p?.caption === "string" ? p.caption : "";
}

function extractOverlay(item: ContentItem): string {
  const p = item.current?.payload as {
    overlay_text?: string; headline?: string; slides?: { headline?: string }[]; frames?: { text?: string }[];
  } | undefined;
  return p?.overlay_text ?? p?.headline ?? p?.slides?.[0]?.headline ?? p?.frames?.[0]?.text ?? "";
}

function extractMediaId(item: ContentItem): string | null {
  type Shot = { media?: { asset_id?: string } };
  const p = item.current?.payload as (Shot & { slides?: Shot[]; frames?: Shot[] }) | undefined;
  return p?.media?.asset_id ?? p?.slides?.[0]?.media?.asset_id ?? p?.frames?.[0]?.media?.asset_id ?? null;
}

/** What is saved: the written draft with the desk's edits on top, in the shape its format uses (schemas/marketing.py). */
export function deskPayload(
  kind: DraftKind,
  base: Record<string, unknown> | null,
  edit: { caption: string; headline: string; look: LookStyle; photoId: string | null },
): Record<string, unknown> {
  const design = { ...(base?.design as object | undefined), style: edit.look };
  const media = edit.photoId ? { media: { asset_id: edit.photoId } } : {};
  if (kind === "story") {
    const [first, ...rest] = (base?.frames as Record<string, unknown>[] | undefined) ?? [{}];
    return { ...base, design, frames: [{ ...first, ...media, text: edit.headline || null }, ...rest] };
  }
  if (kind === "carousel") {
    const [first, ...rest] = (base?.slides as Record<string, unknown>[] | undefined) ?? [];
    return { ...base, design, caption: edit.caption, slides: [{ ...first, ...media, headline: edit.headline.slice(0, 80) || null }, ...rest] };
  }
  return { ...base, design, caption: edit.caption, overlay_text: edit.headline || null, ...media };
}

export function MakePost({
  open,
  onClose,
  onReady,
  initial = "",
  initialKind = "post",
}: {
  open: boolean;
  onClose: () => void;
  onReady: (id: string) => void;
  initial?: string;
  initialKind?: DraftKind;
}) {
  const qc = useQueryClient();
  const unit = useSegment().unit.one;
  const runRef = useRef(0);              // goes up on open, close and each new draft; an older run then stops

  const [about, setAbout] = useState(initial);
  const [kind, setKind] = useState<DraftKind>(initialKind);
  const [look, setLook] = useState<LookStyle>("overlay");
  const [overlay, setOverlay] = useState("");
  const [caption, setCaption] = useState("");
  const [selectedAssetId, setSelectedAssetId] = useState<string | null>(null);
  const [itemId, setItemId] = useState<string | null>(null);
  const wroteRef = useRef(false);        // the words on the desk came from a draft, not from the person
  const [base, setBase] = useState<Record<string, unknown> | null>(null);   // the written draft: hashtags, slides, comment-to-DM...
  const [step, setStep] = useState<number>(-1);   // -1 idle, 0..3 active, 4 done
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState("");

  const kitQuery = useQuery<BrandKit>({
    queryKey: ["studio-brand-kit"],
    enabled: open,
    queryFn: () => api.get(`${STUDIO}/brand-kit`).then(r => r.data),
    staleTime: 60_000,
  });
  const mediaQuery = useQuery<Asset[]>({
    queryKey: ["studio-media"],
    enabled: open,
    queryFn: () => api.get(`${STUDIO}/media`).then(r => r.data),
    staleTime: 60_000,
  });

  const allImages = useMemo(
    () => (mediaQuery.data ?? []).filter(a => a.mime_type?.startsWith("image/") && a.url && (a.status ?? "active") === "active"),
    [mediaQuery.data],
  );
  const safeImages = useMemo(() => allImages.filter(isConsentSafe), [allImages]);
  const blockedCount = Math.max(0, allImages.length - safeImages.length);

  const kit = kitQuery.data;
  const logoAsset = useMemo(
    () => (kit?.logo_asset_id ? allImages.find(a => a.id === kit.logo_asset_id) ?? null : null),
    [allImages, kit?.logo_asset_id],
  );

  // Exclude logo from selectable post photos so logos aren't accidentally used as full-bleed photos.
  const photoChoices = useMemo(
    () => safeImages.filter(a => a.id !== kit?.logo_asset_id),
    [safeImages, kit?.logo_asset_id],
  );
  const activePhoto = useMemo(
    () => photoChoices.find(a => a.id === selectedAssetId) ?? photoChoices[0] ?? null,
    [photoChoices, selectedAssetId],
  );

  useEffect(() => {
    if (open) {
      runRef.current += 1;
      setAbout(initial);
      setKind(initialKind);
      setOverlay("");          // the preview shows the brief until there is a headline
      setCaption("");
      setItemId(null);
      setBase(null);
      wroteRef.current = false;
      setStep(-1);
      setErr("");
    } else {
      runRef.current += 1;
    }
  }, [open, initial, initialKind]);

  useEffect(() => {
    if (!selectedAssetId && photoChoices[0]) {
      setSelectedAssetId(photoChoices[0].id);
    }
  }, [photoChoices, selectedAssetId]);

  const clicheMatches = useMemo(() => findCliches(`${overlay}\n${caption}`), [overlay, caption]);
  const brandPrimary = kit?.primary || "var(--primary)";
  const brandAccent = kit?.accent || "var(--haip-primary-tint)";
  const fontCls = previewFontClass(kit?.font);
  const generating = step >= 0 && step < 4;

  async function generateDraft() {
    const title = about.trim();
    if (title.length < 3) return;
    const run = ++runRef.current;
    setErr("");
    setStep(0);
    // Never mix two drafts: the last draft's words, slides and comment-to-DM go before the new one is written.
    setItemId(null);
    setBase(null);
    if (wroteRef.current) {
      setCaption("");
      setOverlay("");
      wroteRef.current = false;
    }
    try {
      const created: ContentItem = (await api.post(`${STUDIO}/content`, { kind, title })).data;
      if (runRef.current !== run) return;
      setItemId(created.id);
      setStep(1);

      await api.post(`${STUDIO}/content/${created.id}/generate`, { brief: title });
      let latest: ContentItem = created;
      for (let i = 0; i < 45; i++) {
        if (runRef.current !== run) return;
        const cur: ContentItem = (await api.get(`${STUDIO}/content/${created.id}`)).data;
        latest = cur;
        if (cur.generation_status === "failed") {
          throw new Error(cur.generation_error || "HAIP couldn't write this one. Try rephrasing the brief.");
        }
        if (cur.generation_status !== "pending") break;
        await new Promise(r => setTimeout(r, 2000));
      }
      if (runRef.current !== run) return;

      // Populate editor immediately so the user can edit while photos are picked.
      setBase((latest.current?.payload as Record<string, unknown> | undefined) ?? null);
      wroteRef.current = true;
      const nextCaption = extractCaption(latest);
      const nextOverlay = extractOverlay(latest);
      if (nextCaption) setCaption(prev => prev.trim() ? prev : nextCaption);
      if (nextOverlay) setOverlay(prev => prev.trim() ? prev : nextOverlay);

      setStep(2);
      await api.post(`${STUDIO}/content/${created.id}/pick-photos`).catch(() => null);
      if (runRef.current !== run) return;

      const hydrated: ContentItem = (await api.get(`${STUDIO}/content/${created.id}`)).data;
      setBase((hydrated.current?.payload as Record<string, unknown> | undefined) ?? null);
      const pickedId = extractMediaId(hydrated);
      if (pickedId && photoChoices.some(a => a.id === pickedId)) {
        setSelectedAssetId(pickedId);
      }

      qc.invalidateQueries({ queryKey: ["studio-content"] });
      setStep(4);
    } catch (e) {
      if (runRef.current !== run) return;
      setStep(-1);
      setErr(e instanceof Error && !("response" in e) ? e.message : studioError(e, "That didn't work. Try again."));
    }
  }

  async function saveAndOpenReview() {
    const title = about.trim() || overlay.trim() || "New post";
    if (title.length < 3 && !caption.trim()) {
      setErr("Add a brief or caption before saving.");
      return;
    }
    if (kind === "carousel" && !Array.isArray(base?.slides)) {
      setErr("A carousel needs its slides first. Press “Write it for me”, then save.");
      return;
    }
    setSaving(true);
    setErr("");
    try {
      let targetId = itemId;
      if (!targetId) {
        const created: ContentItem = (await api.post(`${STUDIO}/content`, { kind, title })).data;
        targetId = created.id;
        setItemId(created.id);
      }
      await api.post(`${STUDIO}/content/${targetId}/versions`, {
        payload: deskPayload(kind, base, { caption: caption.trim(), headline: overlay.trim(), look, photoId: activePhoto?.id ?? null }),
        note: "Saved from Visual Creative Desk",
      });
      qc.invalidateQueries({ queryKey: ["studio-content"] });
      qc.invalidateQueries({ queryKey: ["studio-item", targetId] });
      onReady(targetId);
    } catch (e) {
      setErr(studioError(e, "Couldn't save this draft. Try again."));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Drawer
      open={open}
      onOpenChange={o => {
        if (!o) {
          runRef.current += 1;
          onClose();
        }
      }}
      wide
      title="Visual Creative Desk"
      description="Live Brand Kit preview, consent-cleared photos, and real-time cliché scrubbing."
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-xs text-[var(--haip-fg-subtle)]">
            {blockedCount > 0 ? `${blockedCount} guest photo${blockedCount === 1 ? "" : "s"} hidden pending consent.` : "Photos marked as showing guests stay hidden until you confirm consent."}
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className={btn}
              onClick={() => {
                runRef.current += 1;
                onClose();
              }}
            >
              Close
            </button>
            <button
              type="button"
              className={btnPrimary}
              disabled={saving || generating || (about.trim().length < 3 && !caption.trim())}
              onClick={saveAndOpenReview}
            >
              {saving ? "Saving…" : "Save & open review"}
            </button>
          </div>
        </div>
      }
    >
      <div className="grid gap-6 lg:grid-cols-[minmax(0,340px)_minmax(0,1fr)]">
        {/* Left: Live Brand Kit Canvas Preview + 1-click consent-safe swap */}
        <section className="space-y-3" aria-label="Live preview canvas">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold uppercase tracking-wide text-[var(--haip-fg-subtle)]">Live canvas</span>
            <div className="flex gap-1" role="radiogroup" aria-label="Canvas format">
              {(["post", "carousel", "story"] as DraftKind[]).map(f => (
                <button
                  key={f}
                  type="button"
                  role="radio"
                  aria-checked={kind === f}
                  disabled={generating}
                  onClick={() => {
                    if (f === kind) return;
                    setKind(f);              // a draft keeps the format it was written in, so a new format starts a new one
                    setItemId(null);
                    setBase(null);
                    setStep(-1);
                  }}
                  className={`min-h-11 rounded-full border px-2.5 text-xs font-semibold capitalize sm:min-h-8 ${
                    kind === f
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-[var(--haip-border)] bg-[var(--haip-card)] text-[var(--haip-fg-2)]"
                  }`}
                >
                  {f}
                </button>
              ))}
            </div>
          </div>

          <div
            className={`relative overflow-hidden rounded-2xl border border-[var(--haip-border)] bg-[var(--haip-surface)] shadow-sm ${
              kind === "story" ? "aspect-[9/16] max-h-[460px] w-full" : "aspect-[4/5] w-full"
            }`}
          >
            {activePhoto?.url ? (
              /* eslint-disable-next-line @next/next/no-img-element */
              <img src={activePhoto.url} alt={activePhoto.alt_text ?? "Selected property photo"} className="size-full object-cover" />
            ) : (
              <div className="flex size-full flex-col items-center justify-center gap-2 p-6 text-center text-[var(--haip-fg-subtle)]">
                <ImageIcon size={28} aria-hidden />
                <p className="text-xs">Upload a consent-cleared photo in Library to preview it here.</p>
              </div>
            )}

            {logoAsset?.url && kit?.logo_position !== "none" && (
              /* eslint-disable-next-line @next/next/no-img-element */
              <img
                src={logoAsset.url}
                alt="Brand logo"
                className={`absolute top-3 size-9 rounded-lg bg-[var(--haip-card)]/90 object-contain p-1 shadow-sm ${
                  kit?.logo_position === "top_right" ? "right-3" : "left-3"
                }`}
              />
            )}

            {look === "overlay" && (overlay.trim() || about.trim()) && (
              <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 via-black/40 to-transparent p-5 pt-14">
                <p className={`${fontCls} text-lg font-semibold leading-snug text-white`}>
                  {overlay.trim() || about.trim()}
                </p>
                <span className="mt-2 inline-block h-1 w-10 rounded-full" style={{ backgroundColor: brandAccent }} />
              </div>
            )}

            {look === "panel" && (
              <div className="absolute inset-x-0 bottom-0 p-4 text-white" style={{ backgroundColor: brandPrimary }}>
                <p className={`${fontCls} text-base font-semibold leading-snug`}>
                  {overlay.trim() || about.trim() || "Your headline appears here"}
                </p>
                <div className="mt-2 flex items-center gap-2">
                  <span className="inline-block h-1 w-8 rounded-full" style={{ backgroundColor: brandAccent }} />
                  <span className="text-[11px] uppercase tracking-wider opacity-85">{kind}</span>
                </div>
              </div>
            )}
          </div>

          {/* Look selector */}
          <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Look style">
            {LOOKS.map(l => (
              <button
                key={l.value}
                type="button"
                role="radio"
                aria-checked={look === l.value}
                onClick={() => setLook(l.value)}
                className={`min-h-11 rounded-full border px-3 text-xs font-semibold sm:min-h-9 ${
                  look === l.value
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-[var(--haip-border)] bg-[var(--haip-card)] text-[var(--haip-fg-2)]"
                }`}
              >
                {l.label}
              </button>
            ))}
          </div>

          {/* 1-click consent-safe photo swap */}
          <div className="space-y-1.5">
            <p className="text-xs font-semibold text-[var(--haip-fg-2)]">Swap consent-safe photo</p>
            {photoChoices.length ? (
              <div className="flex gap-2 overflow-x-auto pb-1 [scrollbar-width:thin]">
                {photoChoices.slice(0, 12).map(a => {
                  const selected = activePhoto?.id === a.id;
                  return (
                    <button
                      key={a.id}
                      type="button"
                      onClick={() => setSelectedAssetId(a.id)}
                      aria-label={`Use photo ${a.alt_text || a.id}`}
                      aria-pressed={selected}
                      className={`relative size-14 shrink-0 overflow-hidden rounded-xl border-2 transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary ${
                        selected ? "border-primary" : "border-transparent hover:border-[var(--haip-border-strong)]"
                      }`}
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={a.url!} alt="" className="size-full object-cover" />
                      {selected && (
                        <span className="absolute right-0.5 top-0.5 flex size-5 items-center justify-center rounded-full bg-primary text-primary-foreground">
                          <Check size={12} aria-hidden />
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            ) : (
              <p className="text-xs text-[var(--haip-fg-subtle)]">No consent-cleared photos in Library yet.</p>
            )}
          </div>
        </section>

        {/* Right: Brief, Non-Blocking Progress & Live Caption Editor */}
        <section className="space-y-4" aria-label="Brief and caption editor">
          <div className="space-y-2">
            <label htmlFor="desk-brief" className="block text-[13px] font-semibold text-[var(--haip-fg-2)]">
              Brief
            </label>
            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                id="desk-brief"
                className={inputCls}
                maxLength={160}
                placeholder="e.g. A quiet weekend in Coorg for couples"
                value={about}
                onChange={e => setAbout(e.target.value)}
              />
              <button
                type="button"
                className={`${btnPrimary} shrink-0`}
                disabled={generating || about.trim().length < 3}
                onClick={generateDraft}
              >
                {generating ? "Writing…" : "Write it for me"}
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {ideas(unit).map(i => (
                <button
                  key={i}
                  type="button"
                  onClick={() => {
                    setAbout(i);
                  }}
                  className="min-h-11 rounded-full border border-dashed border-[var(--haip-border)] px-3 text-xs text-[var(--haip-fg-muted)] hover:border-[var(--haip-border-strong)] sm:min-h-8"
                >
                  {i}
                </button>
              ))}
            </div>
          </div>

          {step >= 0 && (
            <ol
              className="grid gap-1.5 rounded-xl border border-[var(--haip-border)] bg-[var(--haip-surface)] p-3 text-xs sm:grid-cols-2"
              role="status"
              aria-label="Draft generation progress"
            >
              {STEPS.map((label, idx) => {
                const done = step > idx || step === 4;
                const active = step === idx;
                return (
                  <li
                    key={label}
                    className={`flex items-center gap-2 ${
                      done ? "font-semibold text-primary" : active ? "font-semibold text-[var(--haip-fg)]" : "text-[var(--haip-fg-subtle)]"
                    }`}
                  >
                    <span
                      className={`flex size-4 shrink-0 items-center justify-center rounded-full text-[10px] ${
                        done
                          ? "bg-primary text-primary-foreground"
                          : active
                            ? "border border-primary text-primary"
                            : "border border-[var(--haip-border)]"
                      }`}
                    >
                      {done ? <Check size={10} aria-hidden /> : idx + 1}
                    </span>
                    {label}
                  </li>
                );
              })}
            </ol>
          )}

          <div className="space-y-1.5">
            <label htmlFor="desk-overlay" className="block text-[13px] font-semibold text-[var(--haip-fg-2)]">
              On-image headline
            </label>
            <input
              id="desk-overlay"
              className={inputCls}
              maxLength={100}
              placeholder="Short hook shown on the photo"
              value={overlay}
              onChange={e => setOverlay(e.target.value)}
            />
          </div>

          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label htmlFor="desk-caption" className="text-[13px] font-semibold text-[var(--haip-fg-2)]">
                Caption
              </label>
              <span className="text-xs tabular-nums text-[var(--haip-fg-subtle)]">{caption.length} chars</span>
            </div>
            <textarea
              id="desk-caption"
              className="min-h-[160px] w-full rounded-xl border border-[var(--haip-border)] bg-[var(--haip-card)] p-3 text-base text-[var(--haip-fg)] placeholder:text-[var(--haip-fg-subtle)] focus:outline-none focus:ring-2 focus:ring-[var(--primary)] sm:text-sm"
              placeholder="Write or refine your caption here — cliché checks run live as you type."
              value={caption}
              onChange={e => setCaption(e.target.value)}
            />
          </div>

          {/* Real-time banned-cliché guard */}
          {clicheMatches.length > 0 ? (
            <div
              role="alert"
              className="flex flex-col gap-2 rounded-xl border border-[var(--haip-status-danger-fg)]/40 bg-[var(--haip-status-danger-bg)] p-3 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="flex items-start gap-2 text-xs text-[var(--haip-status-danger-fg)]">
                <AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden />
                <div className="space-y-1">
                  <p className="font-semibold">Cliché alert: swap out generic hospitality phrasing</p>
                  <div className="flex flex-wrap gap-1">
                    {clicheMatches.map(m => (
                      <StatusPill key={m} tone="danger">{m}</StatusPill>
                    ))}
                  </div>
                </div>
              </div>
              <button
                type="button"
                className={`${btn} shrink-0`}
                onClick={() => {
                  setOverlay(scrubCliches(overlay));
                  setCaption(scrubCliches(caption));
                }}
              >
                Scrub clichés
              </button>
            </div>
          ) : (caption.trim() || overlay.trim()) ? (
            <p className="flex items-center gap-1.5 text-xs font-medium text-primary">
              <Check size={14} aria-hidden /> Zero banned clichés detected.
            </p>
          ) : null}

          {err && (
            <p className="text-sm font-semibold text-[var(--haip-status-danger-fg)]" role="alert">
              {err}
            </p>
          )}
        </section>
      </div>
    </Drawer>
  );
}
