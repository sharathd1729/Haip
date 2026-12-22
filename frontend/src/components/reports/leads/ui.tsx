"use client";
// Shared pieces of the lead reports (canvas boards "Leads", "Daily report", "Your lead sources"): valid is the evergreen,
// invalid the sand. Bars are SVG attributes (no inline styles).
import { cn } from "@/lib/utils";

export interface VI { valid: number; invalid: number }
export interface Source { key: string; name: string; hint: string }

export const card = "rounded-[16px] border border-[var(--haip-border)] bg-[var(--haip-card)] p-4 sm:p-6";
export const h2 = "font-[family-name:var(--font-display)] text-[20px] font-semibold text-[var(--haip-fg)]";
export const pill = "inline-flex min-h-11 items-center justify-center gap-1.5 rounded-full border border-[var(--haip-border)] bg-[var(--haip-card)] px-4 text-[14px] font-semibold text-[var(--haip-fg)] disabled:opacity-50 md:min-h-10 [@media(hover:hover)]:hover:bg-[var(--haip-surface)]";
export const solid = "inline-flex min-h-11 items-center justify-center gap-1.5 rounded-full bg-primary px-5 text-[14px] font-semibold text-primary-foreground disabled:opacity-60";
export const link = "font-semibold text-primary underline underline-offset-2";

export const n = (v: number) => v.toLocaleString("en-IN");
/** "21 Dec" from "2026-12-21". */
export const shortDay = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
export const longDay = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
export const weekday = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-IN", { weekday: "short", timeZone: "UTC" });

export function Legend() {
  return (
    <span className="flex items-center gap-3 text-[13px] text-[var(--haip-fg-2)]">
      <span className="flex items-center gap-1.5"><span aria-hidden className="size-2.5 rounded-[2px] bg-primary" />Valid</span>
      <span className="flex items-center gap-1.5"><span aria-hidden className="size-2.5 rounded-[2px] bg-[var(--haip-invalid)]" />Invalid</span>
    </span>
  );
}

/** A horizontal valid + invalid bar, its length against `max`. */
export function SplitBar({ v, max, className }: { v: VI; max: number; className?: string }) {
  const scale = 1000 / Math.max(1, max);
  const a = v.valid * scale, b = v.invalid * scale;
  return (
    <svg viewBox="0 0 1000 20" preserveAspectRatio="none" role="img" aria-label={`${v.valid} valid, ${v.invalid} invalid`} className={cn("block h-5 w-full rounded-[4px]", className)}>
      {!v.valid && !v.invalid && <rect x="0" y="9.5" width="1000" height="1" className="fill-[var(--haip-border-strong)]" />}
      {a > 0 && <rect x="0" y="0" width={Math.max(2, a - (b ? 3 : 0))} height="20" className="fill-primary" />}
      {b > 0 && <rect x={a} y="0" width={Math.max(2, b)} height="20" className="fill-[var(--haip-invalid)]" />}
    </svg>
  );
}

/** One column of a day: invalid stacked on valid, out of `max`. */
export function Column({ v, max, className }: { v: VI; max: number; className?: string }) {
  const s = 100 / Math.max(1, max);
  const a = v.valid * s, b = v.invalid * s;
  return (
    <svg viewBox="0 0 10 100" preserveAspectRatio="none" aria-hidden className={cn("block w-full", className)}>
      {!a && !b && <rect x="0" y="98" width="10" height="2" className="fill-[var(--haip-border-strong)]" />}
      {a > 0 && <rect x="0" y={100 - a} width="10" height={a} className="fill-primary" />}
      {b > 0 && <rect x="0" y={100 - a - b} width="10" height={Math.max(0, b - (a ? 1.5 : 0))} className="fill-[var(--haip-invalid)]" />}
    </svg>
  );
}
