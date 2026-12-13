"use client";
// Shared look for the Inbox (Resort evergreen, mockup claude.ai/artifact/QWAms1yEpabvrc65PMGSZZ, owner OK 13 Dec 2026).
// One place for the button, pill and menu shapes the mockup repeats, so every Inbox part reads as one system.
// Colours are theme tokens only. Small mouse-sized controls grow to 44px on touch (pointer-coarse).
import type { ReactNode } from "react";
import { ClipboardList, Globe, Mail, Smartphone } from "@/lib/icons";
import { CallIcon, InstagramIcon, WhatsAppIcon } from "./ChannelIcon";
import { cn } from "@/lib/utils";

const focus = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary";
const touch = "pointer-coarse:min-h-11";

/** Primary action (Send, Call). */
export const pbtn = cn("inline-flex h-[34px] shrink-0 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-[9px] bg-primary px-3 text-[13px] font-semibold text-primary-foreground transition-[filter] hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-60", focus, touch);
/** Secondary action: card with a border. */
export const sbtn = cn("inline-flex h-[34px] shrink-0 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-[9px] border border-[var(--haip-border)] bg-card px-3 text-[13px] font-semibold text-[var(--haip-fg)] hover:bg-muted disabled:cursor-not-allowed disabled:opacity-60", focus, touch);
/** Quiet text button. */
export const gbtn = cn("inline-flex h-[34px] shrink-0 cursor-pointer items-center justify-center gap-1 whitespace-nowrap rounded-[9px] px-2 text-[13px] font-semibold text-[var(--haip-fg-2)] hover:bg-muted disabled:cursor-not-allowed disabled:opacity-60", focus, touch);
/** Thread header: primary, secondary and icon buttons (38px, 44 on touch). */
export const hpri = cn("inline-flex h-[38px] min-w-[38px] shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-[10px] bg-primary px-3 text-[13.5px] font-semibold text-primary-foreground hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-60", focus, "pointer-coarse:h-11 pointer-coarse:min-w-11");
export const hsec = cn("inline-flex h-[38px] min-w-[38px] shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-[10px] border border-[var(--haip-border)] bg-card px-[11px] text-[13.5px] font-semibold text-[var(--haip-fg)] hover:bg-muted disabled:cursor-not-allowed disabled:opacity-60", focus, "pointer-coarse:h-11 pointer-coarse:min-w-11");
export const hicon = cn("inline-flex size-[38px] shrink-0 cursor-pointer items-center justify-center rounded-[10px] border border-[var(--haip-border)] bg-card text-[var(--haip-fg-2)] hover:bg-muted disabled:cursor-not-allowed disabled:opacity-60", focus, "pointer-coarse:size-11");
/** Small borderless icon button (close, previous, next). */
export const sicon = cn("inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-[var(--haip-fg-2)] hover:bg-muted", focus, "pointer-coarse:size-11");
/** Reply-box tool (Saved replies, Attach, Buttons...). */
export const tool = cn("inline-flex h-[34px] shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg px-2 text-[13px] font-semibold text-[var(--haip-fg-2)] hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50", focus, touch);
/** A row inside a menu. */
export const mitem = cn("flex min-h-10 w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 text-left text-[14px] text-[var(--haip-fg)] hover:bg-muted", focus);
/** The floating menu box. */
/** A full-width secondary button inside the guest panel (Send quote, Open booking). */
export const secfull = cn("flex h-[42px] w-full cursor-pointer items-center justify-center gap-1.5 rounded-[10px] border border-[var(--haip-border)] bg-card text-[13.5px] font-semibold text-[var(--haip-fg)] hover:bg-muted disabled:opacity-60", focus, "pointer-coarse:h-11");

export const menuBox = "rounded-xl border border-[var(--haip-border)] bg-card p-1.5 shadow-[var(--haip-shadow-lg)]";
/** Section title inside a menu or panel (SNOOZE, OWNER, WHOSE CHATS). */
export const eyebrow = "text-[11.5px] font-bold uppercase tracking-[0.05em] text-[var(--haip-fg-subtle)]";

export type PillTone = "late" | "soon" | "draft" | "ai" | "wait" | "ok" | "muted" | "warn";
const PILL: Record<PillTone, string> = {
  late: "bg-[var(--haip-accent-light)] text-[var(--haip-accent-ink)]",
  soon: "bg-[var(--haip-status-warning-bg)] text-[var(--haip-status-warning-fg)]",
  warn: "bg-[var(--haip-status-warning-bg)] text-[var(--haip-status-warning-fg)]",
  draft: "bg-[var(--haip-status-info-bg)] text-[var(--haip-status-info-fg)]",
  ai: "bg-muted text-[var(--haip-fg-2)]",
  wait: "bg-muted text-[var(--haip-fg-subtle)]",
  muted: "bg-muted text-[var(--haip-fg-2)]",
  ok: "bg-[var(--haip-status-success-bg)] text-[var(--haip-status-success-fg)]",
};
export const pillCls = (tone: PillTone) => cn("inline-flex h-6 items-center gap-[5px] whitespace-nowrap rounded-full px-[9px] text-[12px] font-semibold", PILL[tone]);

export function Pill({ tone, children, className }: { tone: PillTone; children: ReactNode; className?: string }) {
  return <span className={cn(pillCls(tone), className)}>{children}</span>;
}

/** The mark for the channel a chat is on. Personal WhatsApp shows a phone, so it never reads as the business number. */
export function ChannelGlyph({ channel, source, size = 14 }: { channel?: string | null; source?: string | null; size?: number }) {
  if (source === "personal_bridge") return <Smartphone size={size} aria-hidden />;
  switch ((channel || "").toLowerCase()) {
    case "whatsapp": return <WhatsAppIcon size={size} />;
    case "instagram": return <InstagramIcon size={size} />;
    case "voice": case "call": return <CallIcon size={size} />;
    case "facebook": case "lead_form": return <ClipboardList size={size} aria-hidden />;
    case "email": return <Mail size={size} aria-hidden />;
    default: return <Globe size={size} aria-hidden />;
  }
}

/** Words for the channel line under a name ("WhatsApp · Owner Priya"). */
export function channelWords(channel?: string | null, source?: string | null): string {
  if (source === "personal_bridge") return "Personal WhatsApp";
  switch ((channel || "").toLowerCase()) {
    case "whatsapp": return "WhatsApp";
    case "instagram": return "Instagram";
    case "voice": case "call": return "Office line";
    case "facebook": return "Facebook lead form";
    case "email": return "Email";
    default: return "Web chat";
  }
}

/** On / off switch drawn like the mockup (34 x 20 track). */
export function SwitchTrack({ on }: { on: boolean }) {
  return (
    <span aria-hidden className={cn("relative inline-block h-5 w-[34px] shrink-0 rounded-full transition-colors", on ? "bg-primary" : "bg-[var(--haip-border-strong)]")}>
      <span className={cn("absolute top-0.5 size-4 rounded-full bg-card shadow-sm transition-[left]", on ? "left-4" : "left-0.5")} />
    </span>
  );
}
