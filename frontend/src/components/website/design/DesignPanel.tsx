"use client";
// Design Panel inside the Puck Website Builder v2 chrome (styled in HAIP tokens).
// Gives clients 100% control over their site's runtime CSS variables (--site-*) with live WCAG contrast badges,
// auto-calculated onAccent, Google Font pairings, light/dark mode, radius, spacing, and header style.
import { Moon, RotateCcw, ShieldCheck, Sun } from "lucide-react";
import {
  BODY_FONTS,
  DISPLAY_FONTS,
  FONT_PAIRINGS,
  deriveDesignTokens,
  designCssVars,
  designFromBrandKit,
  switchColorMode,
  type BrandKitSeed,
  type HeaderStyle,
  type RadiusScale,
  type SiteDesignConfig,
  type SpacingDensity,
} from "@/site-blocks/design/tokens";
import { AiStyleGenerator, type GenerateMode, type GenerateResponse } from "./AiStyleGenerator";

interface DesignPanelProps {
  design: SiteDesignConfig;
  brandKit?: BrandKitSeed | null;
  onChange: (next: SiteDesignConfig) => void;
  /** Optional non-destructive live preview callback for AI Style Generator cards. */
  onPreviewDesign?: (next: SiteDesignConfig | null) => void;
  /** Optional generator override (e.g., for tests or dev-lab). */
  generateFn?: (payload: { mode: GenerateMode; prompt?: string; url?: string }) => Promise<GenerateResponse>;
}

const COLOR_FIELDS: { key: "bg" | "surface" | "ink" | "accent"; label: string; cssVar: string; hint: string }[] = [
  { key: "bg", label: "Page background", cssVar: "--site-bg", hint: "Main canvas behind sections" },
  { key: "surface", label: "Card surface", cssVar: "--site-surface", hint: "Cards, booking bar, tables" },
  { key: "ink", label: "Text ink", cssVar: "--site-ink", hint: "Headings and body copy" },
  { key: "accent", label: "Brand accent", cssVar: "--site-accent", hint: "Buttons, eyebrows, highlights" },
];

export function DesignPanel({ design, brandKit, onChange, onPreviewDesign, generateFn }: DesignPanelProps) {
  const derived = deriveDesignTokens(design);
  const vars = designCssVars(design);
  const hasBrandKit = Boolean(brandKit?.primary || brandKit?.accent || brandKit?.font);

  return (
    <div className="flex h-full flex-col gap-5 overflow-y-auto bg-[var(--haip-card)] p-4 text-sm text-[var(--haip-fg)]">
      <div className="grid gap-1">
        <h2 className="text-base font-semibold tracking-tight">Design System</h2>
        <p className="text-xs leading-relaxed text-[var(--haip-fg-muted)]">
          Every block reads live CSS variables from these settings. Change anything freely — nothing is locked.
        </p>
      </div>

      {/* AI Style Generator (Describe / Reference URL / Brand Kit) */}
      <AiStyleGenerator
        currentDesign={design}
        brandKit={brandKit}
        generateFn={generateFn}
        onPreview={preview => {
          if (onPreviewDesign) onPreviewDesign(preview);
        }}
        onApply={applied => {
          onChange(applied);
          onPreviewDesign?.(null);
        }}
        onCancel={() => {
          onPreviewDesign?.(null);
        }}
      />

      {/* Light / Dark mode */}
      <fieldset className="grid gap-2">
        <legend className="text-xs font-semibold uppercase tracking-wider text-[var(--haip-fg-muted)]">
          Color mode
        </legend>
        <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-[var(--haip-surface)] p-1">
          {(["light", "dark"] as const).map(mode => (
            <button
              key={mode}
              type="button"
              aria-pressed={design.mode === mode}
              onClick={() => onChange(switchColorMode(design, mode))}
              className={`flex min-h-9 items-center justify-center gap-1.5 rounded-lg px-3 text-xs font-semibold capitalize transition ${
                design.mode === mode
                  ? "bg-[var(--haip-card)] text-[var(--haip-fg)] shadow-sm"
                  : "text-[var(--haip-fg-muted)] hover:text-[var(--haip-fg)]"
              }`}
            >
              {mode === "light" ? <Sun size={14} aria-hidden="true" /> : <Moon size={14} aria-hidden="true" />}
              {mode}
            </button>
          ))}
        </div>
      </fieldset>

      {/* Colors + Auto onAccent + Brand Kit seed */}
      <fieldset className="grid gap-3">
        <div className="flex items-center justify-between gap-2">
          <legend className="text-xs font-semibold uppercase tracking-wider text-[var(--haip-fg-muted)]">
            Colors
          </legend>
          {hasBrandKit && (
            <button
              type="button"
              onClick={() => onChange(designFromBrandKit(brandKit, design.mode))}
              className="inline-flex items-center gap-1 rounded-md border border-[var(--haip-border)] px-2 py-1 text-[11px] font-semibold hover:bg-[var(--haip-surface)]"
            >
              <RotateCcw size={12} aria-hidden="true" />
              Brand Kit
            </button>
          )}
        </div>
        <div className="grid gap-2.5">
          {COLOR_FIELDS.map(f => (
            <label
              key={f.key}
              className="grid grid-cols-[44px_minmax(0,1fr)_76px] items-center gap-2.5 rounded-xl border border-[var(--haip-border)] p-2"
            >
              <input
                type="color"
                value={derived[f.key]}
                onChange={e => onChange({ ...design, [f.key]: e.target.value.toUpperCase() })}
                className="h-8 w-10 cursor-pointer rounded-md border border-[var(--haip-border)] bg-transparent p-0.5"
                aria-label={f.label}
              />
              <span className="min-w-0">
                <span className="block truncate text-xs font-semibold">{f.label}</span>
                <span className="block truncate text-[10.5px] text-[var(--haip-fg-muted)]">{f.cssVar}</span>
              </span>
              <input
                type="text"
                value={design[f.key]}
                onChange={e => onChange({ ...design, [f.key]: e.target.value })}
                aria-label={`${f.label} hex`}
                className="h-8 w-full rounded-md border border-[var(--haip-border)] bg-[var(--haip-surface)] px-1.5 font-mono text-[11px] uppercase"
              />
            </label>
          ))}
        </div>

        {/* Auto-calculated onAccent contrast readout */}
        <div className="flex items-center justify-between gap-2 rounded-xl border border-[var(--haip-border)] bg-[var(--haip-surface)] px-3 py-2">
          <div className="min-w-0">
            <span className="block text-[11px] font-semibold">Auto button text (--site-on-accent)</span>
            <span className="block text-[10.5px] text-[var(--haip-fg-muted)]">
              Accent {derived.accentRatio.toFixed(1)}:1 · Ink {derived.inkRatio.toFixed(1)}:1
            </span>
          </div>
          <span
            className="shrink-0 rounded-md px-2.5 py-1 text-[11px] font-semibold shadow-sm"
            style={{ background: derived.accent, color: derived.onAccent }}
          >
            {derived.onAccent}
          </span>
        </div>
        {!derived.passesInkAA && (
          <p className="rounded-lg bg-[var(--haip-status-warning-bg)] px-2.5 py-1.5 text-[11px] text-[var(--haip-status-warning-fg)]">
            Text ink contrast is below WCAG AA (4.5:1). Darken ink or lighten background for readability.
          </p>
        )}
      </fieldset>

      {/* Google Font Pairings */}
      <fieldset className="grid gap-2.5">
        <legend className="text-xs font-semibold uppercase tracking-wider text-[var(--haip-fg-muted)]">
          Typography (Google Fonts)
        </legend>
        <div className="grid gap-1.5">
          {FONT_PAIRINGS.map(pair => {
            const active = design.fontDisplay === pair.display && design.fontBody === pair.body;
            return (
              <button
                key={pair.label}
                type="button"
                aria-pressed={active}
                onClick={() => onChange({ ...design, fontDisplay: pair.display, fontBody: pair.body })}
                className={`rounded-lg border px-2.5 py-2 text-left text-xs transition ${
                  active
                    ? "border-[var(--primary)] bg-[var(--haip-primary-tint)] font-semibold"
                    : "border-[var(--haip-border)] hover:bg-[var(--haip-surface)]"
                }`}
              >
                {pair.label}
              </button>
            );
          })}
        </div>
        <div className="grid grid-cols-2 gap-2 pt-1">
          <label className="grid gap-1">
            <span className="text-[11px] font-semibold text-[var(--haip-fg-muted)]">Display</span>
            <select
              value={design.fontDisplay}
              onChange={e => onChange({ ...design, fontDisplay: e.target.value })}
              className="h-9 rounded-lg border border-[var(--haip-border)] bg-[var(--haip-surface)] px-2 text-xs"
            >
              {DISPLAY_FONTS.map(f => (
                <option key={f.key} value={f.key}>
                  {f.family}
                </option>
              ))}
            </select>
          </label>
          <label className="grid gap-1">
            <span className="text-[11px] font-semibold text-[var(--haip-fg-muted)]">Body</span>
            <select
              value={design.fontBody}
              onChange={e => onChange({ ...design, fontBody: e.target.value })}
              className="h-9 rounded-lg border border-[var(--haip-border)] bg-[var(--haip-surface)] px-2 text-xs"
            >
              {BODY_FONTS.map(f => (
                <option key={f.key} value={f.key}>
                  {f.family}
                </option>
              ))}
            </select>
          </label>
        </div>
      </fieldset>

      {/* Corner Radius */}
      <fieldset className="grid gap-2">
        <legend className="text-xs font-semibold uppercase tracking-wider text-[var(--haip-fg-muted)]">
          Corner radius
        </legend>
        <div className="grid grid-cols-3 gap-1.5">
          {(["sharp", "soft", "pill"] as RadiusScale[]).map(r => (
            <button
              key={r}
              type="button"
              aria-pressed={design.radius === r}
              onClick={() => onChange({ ...design, radius: r })}
              className={`min-h-9 rounded-lg border text-xs capitalize transition ${
                design.radius === r
                  ? "border-[var(--primary)] bg-[var(--haip-primary-tint)] font-semibold"
                  : "border-[var(--haip-border)] hover:bg-[var(--haip-surface)]"
              }`}
            >
              {r}
            </button>
          ))}
        </div>
      </fieldset>

      {/* Spacing Density */}
      <fieldset className="grid gap-2">
        <legend className="text-xs font-semibold uppercase tracking-wider text-[var(--haip-fg-muted)]">
          Spacing density
        </legend>
        <div className="grid grid-cols-3 gap-1.5">
          {(["compact", "balanced", "spacious"] as SpacingDensity[]).map(s => (
            <button
              key={s}
              type="button"
              aria-pressed={design.spacing === s}
              onClick={() => onChange({ ...design, spacing: s })}
              className={`min-h-9 rounded-lg border text-xs capitalize transition ${
                design.spacing === s
                  ? "border-[var(--primary)] bg-[var(--haip-primary-tint)] font-semibold"
                  : "border-[var(--haip-border)] hover:bg-[var(--haip-surface)]"
              }`}
            >
              {s}
            </button>
          ))}
        </div>
      </fieldset>

      {/* Header Style */}
      <fieldset className="grid gap-2">
        <legend className="text-xs font-semibold uppercase tracking-wider text-[var(--haip-fg-muted)]">
          Header style
        </legend>
        <div className="grid grid-cols-3 gap-1.5">
          {(["overlay", "solid", "minimal"] as HeaderStyle[]).map(h => (
            <button
              key={h}
              type="button"
              aria-pressed={design.headerStyle === h}
              onClick={() => onChange({ ...design, headerStyle: h })}
              className={`min-h-9 rounded-lg border text-xs capitalize transition ${
                design.headerStyle === h
                  ? "border-[var(--primary)] bg-[var(--haip-primary-tint)] font-semibold"
                  : "border-[var(--haip-border)] hover:bg-[var(--haip-surface)]"
              }`}
            >
              {h}
            </button>
          ))}
        </div>
      </fieldset>

      {/* Media Consent */}
      <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-[var(--haip-border)] p-3">
        <input
          type="checkbox"
          className="mt-0.5 h-4 w-4 accent-[var(--primary)]"
          checked={design.enforceGuestConsent}
          onChange={e => onChange({ ...design, enforceGuestConsent: e.target.checked })}
        />
        <span className="grid gap-0.5">
          <span className="flex items-center gap-1.5 text-xs font-semibold">
            <ShieldCheck size={14} aria-hidden="true" />
            Enforce guest consent
          </span>
          <span className="text-[11px] leading-snug text-[var(--haip-fg-muted)]">
            Filter media galleries strictly to approved, consent-cleared library assets.
          </span>
        </span>
      </label>

      {/* Live CSS variables inspector */}
      <details className="rounded-xl border border-[var(--haip-border)] bg-[var(--haip-surface)] p-2.5">
        <summary className="cursor-pointer text-[11px] font-semibold text-[var(--haip-fg-muted)]">
          Runtime CSS variables
        </summary>
        <pre className="mt-2 overflow-x-auto font-mono text-[10px] leading-relaxed text-[var(--haip-fg-muted)]">
          {Object.entries(vars)
            .map(([k, v]) => `${k}: ${v};`)
            .join("\n")}
        </pre>
      </details>
    </div>
  );
}
