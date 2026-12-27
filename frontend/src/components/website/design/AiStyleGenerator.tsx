"use client";
// Compact AI Style Generator card inside the Design Panel (HAIP design system chrome).
// Tabs: Describe | Reference URL | Brand Kit.
// Clicking any of the 3 returned directions live-previews its CSS variables on the Puck canvas
// WITHOUT saving until the user clicks "Apply Style" (Cancel reverts cleanly).
import { useEffect, useRef, useState } from "react";
import { Check, Compass, Globe, Loader2, Palette, X } from "lucide-react";
import api from "@/lib/api";
import {
  BODY_FONTS,
  DISPLAY_FONTS,
  fontByKey,
  type BrandKitSeed,
  type SiteDesignConfig,
} from "@/site-blocks/design/tokens";

export type GenerateMode = "prompt" | "url" | "brand_kit";

export interface GeneratedDirection {
  id: string;
  label: string;
  rationale: string;
  design: SiteDesignConfig & {
    textPrimary?: string;
    textMuted?: string;
    onAccent?: string;
    contrast?: {
      inkOnBg: number;
      inkOnSurface: number;
      mutedOnBg: number;
      onAccentRatio: number;
    };
  };
}

export interface GenerateResponse {
  mode: GenerateMode;
  source: "llm" | "heuristic";
  warning?: string | null;
  directions: GeneratedDirection[];
}

interface AiStyleGeneratorProps {
  currentDesign: SiteDesignConfig;
  brandKit?: BrandKitSeed | null;
  /** Preview a generated direction on the canvas WITHOUT committing to saved state. */
  onPreview: (design: SiteDesignConfig) => void;
  /** Commit the selected direction into the client's saved design state. */
  onApply: (design: SiteDesignConfig) => void;
  /** Revert canvas back to the previously committed design. */
  onCancel: () => void;
  /** Optional override for tests or offline dev-lab previews. */
  generateFn?: (payload: { mode: GenerateMode; prompt?: string; url?: string }) => Promise<GenerateResponse>;
}

const TABS: { key: GenerateMode; label: string; Icon: typeof Compass }[] = [
  { key: "prompt", label: "Describe", Icon: Compass },
  { key: "url", label: "Reference URL", Icon: Globe },
  { key: "brand_kit", label: "Brand Kit", Icon: Palette },
];

export interface GenerateJobResponse {
  job_id: string;
  status: "pending" | "ready" | "failed";
  mode?: GenerateMode;
  result?: GenerateResponse;
  error?: string;
}

const POLL_INTERVAL_MS = 1200;
const POLL_MAX_ATTEMPTS = 125; // about 150 s: the AI call itself may take up to 120 s

export function AiStyleGenerator({
  brandKit,
  onPreview,
  onApply,
  onCancel,
  generateFn,
}: AiStyleGeneratorProps) {
  const [tab, setTab] = useState<GenerateMode>("prompt");
  const [prompt, setPrompt] = useState("");
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [warning, setWarning] = useState<string | null>(null);
  const [directions, setDirections] = useState<GeneratedDirection[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const cancelledRef = useRef(false);

  useEffect(() => {
    cancelledRef.current = false;
    return () => {
      cancelledRef.current = true;
    };
  }, []);

  const selected = directions.find(d => d.id === selectedId) || null;
  const hasBrandKit = Boolean(brandKit?.primary || brandKit?.accent || brandKit?.font);

  const pollJob = async (jobId: string): Promise<GenerateResponse> => {
    for (let attempt = 0; attempt < POLL_MAX_ATTEMPTS; attempt++) {
      if (cancelledRef.current) throw new Error("cancelled");
      await new Promise(resolve => setTimeout(resolve, POLL_INTERVAL_MS));
      if (cancelledRef.current) throw new Error("cancelled");
      const job = (await api.get<GenerateJobResponse>(`/website/design/generate/${encodeURIComponent(jobId)}`)).data;
      if (job.status === "ready" && job.result) return job.result;
      if (job.status === "failed") {
        throw new Error(job.error || "Could not generate style directions.");
      }
    }
    throw new Error("Style generation timed out. Please try again.");
  };

  const handleGenerate = async () => {
    setError(null);
    setWarning(null);
    if (tab === "prompt" && !prompt.trim()) {
      setError("Describe the look and mood you want.");
      return;
    }
    if (tab === "url" && !url.trim()) {
      setError("Enter a website URL to draw style cues from.");
      return;
    }
    cancelledRef.current = false;
    setBusy(true);
    try {
      const payload = {
        mode: tab,
        ...(tab === "prompt" ? { prompt: prompt.trim() } : {}),
        ...(tab === "url" ? { url: url.trim() } : {}),
      };
      let res: GenerateResponse;
      if (generateFn) {
        res = await generateFn(payload);
      } else {
        const queued = (await api.post<GenerateJobResponse | GenerateResponse>("/website/design/generate", payload)).data;
        if ("directions" in queued && Array.isArray(queued.directions)) {
          res = queued;
        } else if ("job_id" in queued && queued.job_id) {
          res = queued.status === "ready" && queued.result ? queued.result : await pollJob(queued.job_id);
        } else {
          throw new Error("Unexpected response from style generator.");
        }
      }
      if (cancelledRef.current) return;
      setDirections(res.directions || []);
      setWarning(res.warning || null);
      if (res.directions?.[0]) {
        setSelectedId(res.directions[0].id);
        onPreview(res.directions[0].design);
      }
    } catch (e: unknown) {
      if (cancelledRef.current || (e instanceof Error && e.message === "cancelled")) return;
      const detail = (e as { response?: { data?: { detail?: { message?: string } | string } } })?.response?.data?.detail;
      const msg =
        typeof detail === "string"
          ? detail
          : detail?.message || (e instanceof Error ? e.message : "Could not generate style directions.");
      setError(msg);
    } finally {
      if (!cancelledRef.current) setBusy(false);
    }
  };

  const handleSelect = (dir: GeneratedDirection) => {
    setSelectedId(dir.id);
    onPreview(dir.design);
  };

  const handleApply = () => {
    if (!selected) return;
    onApply(selected.design);
    setDirections([]);
    setSelectedId(null);
    setWarning(null);
  };

  const handleCancel = () => {
    onCancel();
    setDirections([]);
    setSelectedId(null);
    setWarning(null);
    setError(null);
  };

  return (
    <section
      aria-label="AI Style Generator"
      className="grid gap-3 rounded-xl border border-[var(--haip-border)] bg-[var(--haip-surface)] p-3"
    >
      <div className="grid gap-0.5">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--haip-fg)]">
          AI Style Generator
        </h3>
        <p className="text-[11px] leading-snug text-[var(--haip-fg-muted)]">
          Generate 3 WCAG-checked directions. Click to preview before applying.
        </p>
      </div>

      {/* Mode tabs */}
      <div className="grid grid-cols-3 gap-1 rounded-lg bg-[var(--haip-card)] p-0.5" role="tablist">
        {TABS.map(({ key, label, Icon }) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            onClick={() => {
              setTab(key);
              setError(null);
            }}
            className={`flex min-h-8 items-center justify-center gap-1 rounded-md px-1.5 text-[10.5px] font-semibold transition ${
              tab === key
                ? "bg-[var(--haip-surface)] text-[var(--haip-fg)] shadow-sm"
                : "text-[var(--haip-fg-muted)] hover:text-[var(--haip-fg)]"
            }`}
          >
            <Icon size={12} aria-hidden="true" />
            <span className="truncate">{label}</span>
          </button>
        ))}
      </div>

      {/* Mode input */}
      {tab === "prompt" && (
        <textarea
          rows={2}
          value={prompt}
          onChange={e => setPrompt(e.target.value)}
          placeholder="e.g. Warm minimalist desert villa with terracotta accents and serif headings"
          aria-label="Describe your style"
          className="w-full rounded-lg border border-[var(--haip-border)] bg-[var(--haip-card)] p-2 text-xs leading-relaxed text-[var(--haip-fg)] placeholder:text-[var(--haip-fg-muted)]"
        />
      )}

      {tab === "url" && (
        <div className="grid gap-1">
          <input
            type="url"
            value={url}
            onChange={e => setUrl(e.target.value)}
            placeholder="https://example-retreat.com"
            aria-label="Reference website URL"
            className="h-9 w-full rounded-lg border border-[var(--haip-border)] bg-[var(--haip-card)] px-2.5 text-xs text-[var(--haip-fg)] placeholder:text-[var(--haip-fg-muted)]"
          />
          <span className="text-[10px] text-[var(--haip-fg-muted)]">
            Extracts colors, font class, and radius only — never copy or images.
          </span>
        </div>
      )}

      {tab === "brand_kit" && (
        <p className="rounded-lg border border-[var(--haip-border)] bg-[var(--haip-card)] px-2.5 py-2 text-[11px] text-[var(--haip-fg-muted)]">
          {hasBrandKit
            ? `Uses your Brand Kit palette (${brandKit?.primary || brandKit?.accent}) and typeface.`
            : "No Brand Kit colors saved yet — generates balanced starter directions."}
        </p>
      )}

      {error && (
        <p role="alert" className="rounded-lg bg-[var(--haip-status-danger-bg)] px-2.5 py-1.5 text-[11px] text-[var(--haip-status-danger-fg)]">
          {error}
        </p>
      )}

      <button
        type="button"
        disabled={busy}
        onClick={handleGenerate}
        className="flex min-h-9 w-full items-center justify-center gap-1.5 rounded-lg bg-[var(--primary)] px-3 text-xs font-semibold text-[var(--primary-foreground)] transition hover:opacity-90 disabled:opacity-60"
      >
        {busy && <Loader2 size={13} className="animate-spin" aria-hidden="true" />}
        {busy ? "Designing 3 styles…" : "Generate 3 styles"}
      </button>

      {warning && (
        <p className="rounded-lg bg-[var(--haip-status-warning-bg)] px-2.5 py-1.5 text-[11px] text-[var(--haip-status-warning-fg)]">
          {warning}
        </p>
      )}

      {/* 3 Clickable Direction Swatch Cards */}
      {directions.length > 0 && (
        <div className="grid gap-2 pt-1">
          <div className="grid gap-1.5" role="radiogroup" aria-label="Generated style directions">
            {directions.map(dir => {
              const isSelected = dir.id === selectedId;
              const dName = fontByKey(DISPLAY_FONTS, dir.design.fontDisplay).family;
              const bName = fontByKey(BODY_FONTS, dir.design.fontBody).family;
              return (
                <button
                  key={dir.id}
                  type="button"
                  role="radio"
                  aria-checked={isSelected}
                  onClick={() => handleSelect(dir)}
                  className={`grid gap-1.5 rounded-lg border p-2.5 text-left transition ${
                    isSelected
                      ? "border-[var(--primary)] bg-[var(--haip-primary-tint)]"
                      : "border-[var(--haip-border)] bg-[var(--haip-card)] hover:border-[var(--haip-fg-muted)]"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold">{dir.label}</span>
                    <span className="rounded px-1.5 py-0.5 text-[10px] font-medium capitalize bg-[var(--haip-surface)] text-[var(--haip-fg-muted)]">
                      {dir.design.mode}
                    </span>
                  </div>
                  {/* Swatch strip */}
                  <div className="flex h-5 overflow-hidden rounded border border-[var(--haip-border)]" aria-hidden="true">
                    <span className="flex-1" style={{ background: dir.design.bg }} />
                    <span className="flex-1" style={{ background: dir.design.surface }} />
                    <span className="flex-1" style={{ background: dir.design.ink }} />
                    <span className="flex-1" style={{ background: dir.design.accent }} />
                  </div>
                  <div className="flex items-center justify-between gap-2 text-[10px] text-[var(--haip-fg-muted)]">
                    <span className="truncate">
                      {dName} / {bName}
                    </span>
                    <span className="shrink-0 capitalize">{dir.design.radius}</span>
                  </div>
                </button>
              );
            })}
          </div>

          <div className="flex gap-1.5 pt-1">
            <button
              type="button"
              onClick={handleCancel}
              className="flex min-h-9 flex-1 items-center justify-center gap-1 rounded-lg border border-[var(--haip-border)] bg-[var(--haip-card)] px-2 text-xs font-semibold hover:bg-[var(--haip-surface)]"
            >
              <X size={13} aria-hidden="true" />
              Cancel
            </button>
            <button
              type="button"
              disabled={!selected}
              onClick={handleApply}
              className="flex min-h-9 flex-1 items-center justify-center gap-1 rounded-lg bg-[var(--primary)] px-2 text-xs font-semibold text-[var(--primary-foreground)] transition hover:opacity-90 disabled:opacity-50"
            >
              <Check size={13} aria-hidden="true" />
              Apply Style
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
