"use client";
// Leads list parts, as approved on the design canvas (Leads 360, Dec 2026): where the lead came from as a logo, the dates
// as two stops with the nights between, the owner (or a loud "Not assigned"), and which group a lead sits in. Pure display:
// every value comes from GET /leads cards and GET /leads/attention.
import { Check, ChevronRight, Globe, Phone, Users } from "@/lib/icons";
import { cn } from "@/lib/utils";
import { ChannelIcon, InstagramIcon, WhatsAppIcon, channelLabel } from "@/components/inbox/ChannelIcon";
import { UserAvatar } from "@/components/crm/UserAvatar";
import type { LeadCard } from "@/components/leads/LeadCard";

export type Band = "late" | "due_now" | "due_today" | "ok";
export interface Attention {
  scope: "team" | "mine";
  totals: { late: number; due_now: number; due_today: number };
  by_stage: Record<string, { late: number; due: number }>;
  // Leads nobody has attended yet count here, not in their stage (they show once, under New).
  new?: { late: number; due: number };
  // New split by the workspace's lead rules (owner, 14 Dec 2026).
  new_valid?: { late: number; due: number };
  new_needs?: { late: number; due: number };
  leads: Record<string, { band: Exclude<Band, "ok">; kind?: string | null; since?: string | null; stage_key?: string | null; new?: boolean; new_valid?: boolean }>;
  lists: { late: string[]; came_back: string[] };
}

export const BAND_TITLE: Record<Band, string> = { late: "Late", due_now: "Due now", due_today: "Due today", ok: "On track" };
export const BAND_ORDER: Band[] = ["late", "due_now", "due_today", "ok"];

export const bandOf = (lead: LeadCard, att?: Attention): Band => att?.leads[lead.inquiry_id]?.band ?? "ok";

/** Leads in the canvas's groups, most urgent first; inside a group the server's order stands. */
export function bandLeads(leads: LeadCard[], att?: Attention): { band: Band; leads: LeadCard[] }[] {
  const out: Record<Band, LeadCard[]> = { late: [], due_now: [], due_today: [], ok: [] };
  for (const l of leads) out[bandOf(l, att)].push(l);
  return BAND_ORDER.filter(b => out[b].length).map(b => ({ band: b, leads: out[b] }));
}

const DAY = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short" });
const WEEKDAY = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", weekday: "short" });
const at = (ymd: string) => new Date(`${ymd.slice(0, 10)}T06:30:00Z`);   // noon IST: the day never shifts

export function nightsBetween(a?: string | null, b?: string | null): number | null {
  if (!a || !b) return null;
  const n = Math.round((at(b).getTime() - at(a).getTime()) / 86_400_000);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

function Stop({ ymd, compact }: { ymd: string; compact?: boolean }) {
  const d = at(ymd);
  if (Number.isNaN(d.getTime())) return <span className="text-[13px] text-[var(--haip-fg-subtle)]">{ymd}</span>;
  return (
    <span className="flex flex-col leading-tight">
      <strong className={cn("whitespace-nowrap font-semibold text-[var(--haip-fg)]", compact ? "text-[13px]" : "text-[14px]")}>{DAY.format(d)}</strong>
      {!compact && <span className="text-[11.5px] text-[var(--haip-fg-subtle)]">{WEEKDAY.format(d)}</span>}
    </span>
  );
}

/** "19 Dec · 1 night · 20 Dec": the dates they asked for. No dates = said so; no end date = a pill. */
export function LeadDates({ lead, compact }: { lead: Pick<LeadCard, "check_in" | "check_out">; compact?: boolean }) {
  if (!lead.check_in) return <span className={cn("text-[var(--haip-fg-subtle)]", compact ? "text-[12.5px]" : "text-[13.5px]")}>No dates yet</span>;
  const n = nightsBetween(lead.check_in, lead.check_out);
  return (
    <span className={cn("flex min-w-0 items-center", compact ? "gap-1.5" : "gap-2")}>
      <Stop ymd={lead.check_in} compact={compact} />
      <span aria-hidden className={cn("relative flex items-center justify-center self-stretch", compact ? "w-14" : "min-w-[64px] max-w-[96px] flex-1")}>
        <span className="absolute inset-x-0.5 top-1/2 border-t border-dashed border-[var(--haip-border-strong)]" />
        <span className="absolute left-0 top-[calc(50%-2.5px)] size-[5px] rounded-full bg-[var(--haip-fg-subtle)]" />
        <span className="absolute right-0 top-[calc(50%-2.5px)] size-[5px] rounded-full bg-[var(--haip-fg-subtle)]" />
        <span className="relative whitespace-nowrap rounded-full bg-[var(--haip-surface)] px-1.5 text-[11px] font-semibold leading-[18px] text-[var(--haip-fg-2)]">
          {n == null ? "end?" : `${n} night${n === 1 ? "" : "s"}`}
        </span>
      </span>
      {lead.check_out ? <Stop ymd={lead.check_out} compact={compact} />
        : <span className="whitespace-nowrap rounded-full bg-[var(--haip-status-warning-bg)] px-2 text-[11.5px] font-semibold leading-5 text-[var(--haip-status-warning-fg)]">Not fixed</span>}
    </span>
  );
}

type Mark = "wa" | "ig" | "fb" | "google" | "web" | "call" | "ref" | "other";
const MARK: Record<string, Mark> = {
  wa_direct: "wa", whatsapp: "wa", click_to_wa: "wa", meta_ig: "ig", instagram: "ig", meta_fb: "fb", facebook: "fb",
  google: "google", website: "web", web: "web", web_chat: "web", phone: "call", inbound_call: "call", outbound_call: "call",
  call: "call", voice: "call", organic_call: "call", referral: "ref", walk_in: "ref", travel_agent: "ref",
};
const TILE: Record<Mark, string> = {
  wa: "bg-[var(--haip-brand-wa)] text-[var(--primary-foreground)]", ig: "bg-[image:var(--haip-brand-ig)] text-[var(--primary-foreground)]", fb: "bg-[var(--haip-brand-fb)] text-[var(--primary-foreground)]",
  google: "border border-[var(--haip-border)] bg-[var(--haip-card)]", web: "bg-[var(--haip-primary-tint)] text-primary",
  call: "bg-[var(--haip-surface)] text-[var(--haip-fg-2)]", ref: "bg-[var(--haip-surface)] text-[var(--haip-fg-2)]", other: "bg-[var(--haip-surface)] text-[var(--haip-fg-2)]",
};

function GoogleG({ size }: { size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden>
      <path fill="var(--haip-brand-g-blue)" d="M21.6 12.2c0-.7-.1-1.4-.2-2H12v3.8h5.4a4.6 4.6 0 0 1-2 3v2.5h3.2c1.9-1.7 3-4.3 3-7.3z" />
      <path fill="var(--haip-brand-g-green)" d="M12 22c2.7 0 5-.9 6.6-2.4l-3.2-2.5c-.9.6-2 1-3.4 1-2.6 0-4.8-1.8-5.6-4.1H3.1v2.6A10 10 0 0 0 12 22z" />
      <path fill="var(--haip-brand-g-yellow)" d="M6.4 14a6 6 0 0 1 0-3.9V7.5H3.1a10 10 0 0 0 0 9z" />
      <path fill="var(--haip-brand-g-red)" d="M12 5.9c1.5 0 2.8.5 3.8 1.5l2.9-2.9A10 10 0 0 0 3.1 7.5l3.3 2.6C7.2 7.7 9.4 5.9 12 5.9z" />
    </svg>
  );
}

/** Where the lead came from, as the platform's own logo (WhatsApp, Instagram, Facebook, Google, a call, a referral...).
 *  The name is the tooltip and the accessible label. */
export function SourceLogo({ lead, size = 28 }: { lead: Pick<LeadCard, "source" | "primary_channel">; size?: 28 | 32 }) {
  const key = (lead.source || lead.primary_channel || "other").toLowerCase().replace(/ /g, "_");
  const mark = MARK[key] ?? "other";
  const g = size === 32 ? 17 : 15;
  const label = `Source: ${key === "google" ? "Google" : channelLabel(key)}`;
  return (
    <span role="img" aria-label={label} title={label}
      className={cn("grid shrink-0 place-items-center", size === 32 ? "size-8 rounded-[9px]" : "size-7 rounded-lg", TILE[mark])}>
      {mark === "wa" ? <WhatsAppIcon size={g} /> : mark === "ig" ? <InstagramIcon size={g} />
        : mark === "fb" ? <svg width={g} height={g} viewBox="0 0 24 24" aria-hidden><path fill="currentColor" d="M13.6 21v-7.6h2.6l.4-3h-3V8.5c0-.9.3-1.5 1.5-1.5h1.6V4.3c-.3 0-1.2-.1-2.3-.1-2.3 0-3.9 1.4-3.9 4v2.2H8v3h2.5V21z" /></svg>
          : mark === "google" ? <GoogleG size={g} /> : mark === "web" ? <Globe size={g} /> : mark === "call" ? <Phone size={g} />
            : mark === "ref" ? <Users size={g} /> : <ChannelIcon channel={key} showBg={false} />}
    </span>
  );
}

export function OwnerCell({ name, compact }: { name?: string | null; compact?: boolean }) {
  if (!name) return (
    <span className="inline-flex min-w-0 items-center gap-2">
      <span aria-hidden className={cn("shrink-0 rounded-full border-[1.5px] border-dashed border-[var(--haip-accent-ink)]", compact ? "size-5" : "size-6")} />
      <span className={cn("truncate font-semibold text-[var(--haip-accent-ink)]", compact ? "text-[12.5px]" : "text-[13.5px]")}>Not assigned</span>
    </span>
  );
  return (
    <span className="inline-flex min-w-0 items-center gap-2">
      <UserAvatar name={name} size="sm" className={compact ? "!size-5 !text-[10px]" : "!size-6 !text-[11px]"} />
      <span className={cn("truncate text-[var(--haip-fg-2)]", compact ? "text-[12.5px]" : "text-[13.5px]")}>{name}</span>
    </span>
  );
}

/** A stage or quick-list chip in the strip: dot, name, count, and how many are late. */
export function StripChip({ on, label, count, late, dot, title, onClick }: {
  on: boolean; label: string; count?: number | null; late?: number; dot?: string; title?: string; onClick: () => void;
}) {
  return (
    <button type="button" role="tab" aria-selected={on} title={title} onClick={onClick}
      className={cn("inline-flex min-h-10 shrink-0 items-center gap-2 whitespace-nowrap rounded-full border px-3.5 text-[13.5px] font-semibold transition-colors",
        on ? "border-primary bg-primary text-primary-foreground" : "border-[var(--haip-border)] bg-[var(--haip-card)] text-[var(--haip-fg)] hover:bg-[var(--haip-surface)]")}>
      {/* A stage's colour is tenant data (pipeline settings), so it stays a runtime value. */}
      {dot && <span aria-hidden className="size-2 shrink-0 rounded-full" style={{ background: dot }} />}
      {label}
      {count != null && <span className={cn("tabular-nums", on ? "opacity-85" : "text-[var(--haip-fg-subtle)]")}>{count.toLocaleString("en-IN")}</span>}
      {!!late && <span className="rounded-full bg-[var(--haip-accent-light)] px-1.5 text-[11.5px] font-bold leading-5 text-[var(--haip-accent-ink)]">{late} late</span>}
    </button>
  );
}

/** One row of the list: tick box (owners and managers), then the lead as one button. */
export function LeadRow({ lead, att, canPick, picked, onPick, onOpen, columns }: {
  lead: LeadCard; att?: Attention; canPick: boolean; picked: boolean; onPick: () => void; onOpen: () => void; columns: string;
}) {
  const cameBack = att?.leads[lead.inquiry_id]?.kind === "came_back";
  return (
    <div className={cn("flex min-w-0 items-stretch border-t border-[var(--haip-border)] first:border-t-0", picked && "bg-[var(--haip-primary-tint)]")}>
      {canPick && (
        <button type="button" role="checkbox" aria-checked={picked} aria-label={`Select ${lead.display_name}`} onClick={onPick}
          className="grid w-11 shrink-0 place-items-center">
          <span aria-hidden className={cn("grid size-[18px] place-items-center rounded-[5px] border-[1.5px]",
            picked ? "border-primary bg-primary text-primary-foreground" : "border-[var(--haip-fg-subtle)]")}>{picked && <Check size={12} />}</span>
        </button>
      )}
      <button type="button" onClick={onOpen}
        className={cn("grid min-h-[60px] min-w-0 flex-1 items-center gap-x-4 gap-y-1 py-2 pr-4 text-left hover:bg-[var(--haip-surface)] @max-[760px]:grid-cols-[minmax(0,1fr)_20px]", !canPick && "pl-4", columns)}>
        <span className="flex min-w-0 items-center gap-3">
          <SourceLogo lead={lead} />
          <span className="flex min-w-0 flex-wrap items-center gap-x-2">
            <span className="truncate text-[14.5px] font-semibold text-[var(--haip-fg)]">{lead.display_name}</span>
            {cameBack && <span className="rounded-full bg-[var(--haip-primary-tint)] px-2 text-[11.5px] font-semibold leading-5 text-primary">Came back</span>}
          </span>
        </span>
        <span className="min-w-0 @max-[760px]:col-start-1 @max-[760px]:pl-10"><LeadDates lead={lead} /></span>
        <span className="min-w-0 @max-[760px]:col-start-1 @max-[760px]:pl-10"><OwnerCell name={lead.assigned_agent_name} /></span>
        <ChevronRight size={16} className="text-[var(--haip-fg-subtle)] @max-[760px]:col-start-2 @max-[760px]:row-start-1" aria-hidden />
      </button>
    </div>
  );
}

/** The dates on one line, for phones: "19 Dec → 20 Dec · 1 night", "19 Dec · end not fixed", "No dates yet". */
export function datesLine(lead: Pick<LeadCard, "check_in" | "check_out">): string {
  if (!lead.check_in) return "No dates yet";
  const a = at(lead.check_in);
  if (Number.isNaN(a.getTime())) return lead.check_in;
  if (!lead.check_out) return `${DAY.format(a)} · end not fixed`;
  const n = nightsBetween(lead.check_in, lead.check_out);
  return `${DAY.format(a)} → ${DAY.format(at(lead.check_out))}${n == null ? "" : ` · ${n} night${n === 1 ? "" : "s"}`}`;
}

/** A phone row: logo, name and dates, the owner's face (a dashed circle when nobody owns it). Opens the lead. */
export function PhoneLeadRow({ lead, att, onOpen }: { lead: LeadCard; att?: Attention; onOpen: () => void }) {
  const cameBack = att?.leads[lead.inquiry_id]?.kind === "came_back";
  const owner = lead.assigned_agent_name;
  return (
    <button type="button" onClick={onOpen} aria-label={`${lead.display_name}, ${datesLine(lead)}, ${owner ? `owner ${owner}` : "not assigned"}`}
      className="flex min-h-[64px] w-full min-w-0 items-center gap-3 border-t border-[var(--haip-border)] px-3 py-2.5 text-left first:border-t-0 active:bg-[var(--haip-surface)]">
      <SourceLogo lead={lead} size={32} />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex min-w-0 items-center gap-2">
          <span className="truncate text-[15px] font-semibold text-[var(--haip-fg)]">{lead.display_name}</span>
          {cameBack && <span className="shrink-0 rounded-full bg-[var(--haip-primary-tint)] px-2 text-[11px] font-semibold leading-5 text-primary">Came back</span>}
        </span>
        <span className={cn("truncate text-[13px]", lead.check_in ? "font-medium text-[var(--haip-fg-2)]" : "text-[var(--haip-fg-subtle)]")}>{datesLine(lead)}</span>
      </span>
      {owner ? <UserAvatar name={owner} size="sm" className="!size-7 !text-[11px]" />
        : <span aria-hidden className="size-7 shrink-0 rounded-full border-[1.5px] border-dashed border-[var(--haip-accent-ink)]" />}
    </button>
  );
}
