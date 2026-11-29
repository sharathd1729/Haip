"use client";
// The frame and form parts shared by sign in and sign up (design canvas, "Sign in" / "Create a workspace", 29 Nov 2026).
// Desktop (>=1024px): a forest panel on the left that says what HAIP is, the form on the right.
// Phone: designed on its own. No panel; the form gets the screen and the main button sits at the bottom, where a thumb reaches.
import { useState, type InputHTMLAttributes, type ReactNode } from "react";
import Link from "next/link";
import { AlertCircle, Eye, EyeOff, Loader2 } from "@/lib/icons";
import { cn } from "@/lib/utils";

export function AuthLogo({ onPanel }: { onPanel?: boolean }) {
  return (
    <Link href="/" className="inline-flex items-center" aria-label="HAIP home">
      {/* bg-white/100, not bg-white: globals.css repaints .bg-white as the card colour in dark mode; the wordmark needs white. */}
      <span className={cn("inline-flex items-center rounded-xl", onPanel && "bg-white/100 px-2.5 py-1")}>
        {/* eslint-disable-next-line @next/next/no-img-element -- the wordmark is a static file in /public */}
        <img src="/logo-wordmark.png" alt="HAIP" className={cn("w-auto object-contain", onPanel ? "h-6" : "h-7")} />
      </span>
    </Link>
  );
}

export function AuthShell({ aside, children }: { aside: ReactNode; children: ReactNode }) {
  return (
    <div className="flex min-h-[100dvh] bg-background">
      <aside className="relative hidden w-[46%] max-w-[620px] flex-col justify-between gap-8 overflow-hidden bg-[var(--haip-brand-panel)] px-12 py-10 text-white lg:flex">
        {aside}
      </aside>
      <main className="flex min-w-0 flex-1 flex-col">{children}</main>
    </div>
  );
}

/** The panel's headline and the line under it. */
export function PanelHeadline({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div>
      <h2 className="max-w-[12ch] text-balance font-[family-name:var(--font-display)] text-[clamp(2.25rem,4vw,3.25rem)] font-bold leading-[1.02] tracking-[-0.03em]">{title}</h2>
      {children && <p className="mt-3.5 max-w-[38ch] text-pretty text-base leading-relaxed text-white/75">{children}</p>}
    </div>
  );
}

export function LegalLine() {
  return (
    <p className="flex flex-wrap items-center justify-center gap-1.5 text-[12.5px] text-muted-foreground">
      © {new Date().getFullYear()} HAIP Technologies Pvt. Ltd.
      <span aria-hidden>·</span><Link href="/privacy" className="hover:text-foreground">Privacy</Link>
      <span aria-hidden>·</span><Link href="/terms" className="hover:text-foreground">Terms</Link>
    </p>
  );
}

export const authLink = "font-semibold text-primary underline-offset-2 hover:underline";

export function Field({ label, htmlFor, aside, error, hint, children }: {
  label: string; htmlFor: string; aside?: ReactNode; error?: ReactNode; hint?: ReactNode; children: ReactNode;
}) {
  return (
    <div className="grid grid-cols-1 gap-1.5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-2">
        <label htmlFor={htmlFor} className="text-[13px] font-bold text-foreground">{label}</label>
        {aside}
      </div>
      {children}
      {hint}
      {error && <ErrorNote id={`${htmlFor}-error`}>{error}</ErrorNote>}
    </div>
  );
}

export function ErrorNote({ id, children }: { id?: string; children: ReactNode }) {
  return (
    <p id={id} role="alert" className="flex items-start gap-2 text-[13.5px] leading-snug text-[var(--haip-status-danger-fg)]">
      <AlertCircle size={16} className="mt-px shrink-0" aria-hidden /><span>{children}</span>
    </p>
  );
}

const box = "flex min-h-12 items-center gap-2.5 rounded-xl border bg-[var(--haip-card)] pl-3 pr-1 transition-[border-color,box-shadow] duration-150 focus-within:border-primary focus-within:shadow-[0_0_0_3px_color-mix(in_srgb,var(--primary)_18%,transparent)]";

/** A text input with its icon on the left. Inputs are 16px so a phone never zooms in. */
export function IconInput({ icon, invalid, trailing, className, ...rest }: InputHTMLAttributes<HTMLInputElement> & {
  icon: ReactNode; invalid?: boolean; trailing?: ReactNode;
}) {
  return (
    <div className={cn(box, invalid ? "border-[var(--haip-status-danger-fg)]" : "border-[var(--haip-border-strong)]", className)}>
      <span aria-hidden className="shrink-0 text-[var(--haip-icon-neutral)]">{icon}</span>
      <input {...rest} aria-invalid={invalid || undefined}
        className="min-h-11 min-w-0 flex-1 bg-transparent pr-2 text-base text-foreground outline-none placeholder:text-muted-foreground" />
      {trailing}
    </div>
  );
}

export function PasswordInput(props: InputHTMLAttributes<HTMLInputElement> & { icon: ReactNode; invalid?: boolean }) {
  const [show, setShow] = useState(false);
  return (
    <IconInput {...props} type={show ? "text" : "password"}
      trailing={
        <button type="button" onClick={() => setShow(v => !v)} aria-label={show ? "Hide password" : "Show password"} aria-pressed={show}
          className="flex size-10 shrink-0 items-center justify-center rounded-lg text-[var(--haip-icon-neutral)] hover:bg-[var(--hover-bg)]">
          {show ? <EyeOff size={18} /> : <Eye size={18} />}
        </button>
      } />
  );
}

export function AuthButton({ busy, busyText, children, className, ...rest }: React.ButtonHTMLAttributes<HTMLButtonElement> & { busy?: boolean; busyText?: string }) {
  return (
    <button {...rest} disabled={rest.disabled || busy}
      className={cn("flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-primary px-4 text-base font-bold text-primary-foreground transition-transform duration-150 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-55", className)}>
      {busy ? <><Loader2 size={18} className="motion-safe:animate-spin" aria-hidden />{busyText}</> : children}
    </button>
  );
}

/** A real checkbox drawn at 22px, with a 44px row to tap. */
export function CheckRow({ id, checked, onChange, children }: { id: string; checked: boolean; onChange: (v: boolean) => void; children: ReactNode }) {
  return (
    <label htmlFor={id} className="flex min-h-11 cursor-pointer items-start gap-2.5 py-2.5 text-[14px] text-foreground">
      <input id={id} type="checkbox" checked={checked} onChange={e => onChange(e.target.checked)}
        className="mt-px size-[22px] shrink-0 cursor-pointer rounded-md accent-[var(--primary)]" />
      <span className="min-w-0">{children}</span>
    </label>
  );
}
