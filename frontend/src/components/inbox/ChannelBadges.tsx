"use client";
// Brand-coloured channel badges (Instagram / WhatsApp / Call). Used under a
// guest's avatar to show every channel they've talked to us on -- a guest
// who shared a number in an Instagram DM and was then called shows both.
import { cn } from "@/lib/utils";
import type { GuestChannel } from "@/store/inbox";
import { ClipboardList, Mail } from "@/lib/icons";
import { CallIcon, InstagramIcon, WhatsAppIcon } from "./ChannelIcon";

const META: Record<GuestChannel, { label: string; bg: string; Glyph: typeof CallIcon }> = {
  instagram: { label: "Instagram", bg: "#D62976", Glyph: InstagramIcon },
  whatsapp:  { label: "WhatsApp",  bg: "#25D366", Glyph: WhatsAppIcon },
  call:      { label: "Call",      bg: "var(--primary)", Glyph: CallIcon },
  lead_form: { label: "Lead form",  bg: "var(--haip-brand-panel)", Glyph: ClipboardList },
  email:     { label: "Email",      bg: "var(--haip-brand-panel)", Glyph: Mail },
};

/** Maps a conversation/message channel value to a badge key. */
export function toGuestChannel(channel?: string | null): GuestChannel | null {
  if (!channel) return null;
  if (channel === "instagram" || channel === "meta_ig") return "instagram";
  if (channel === "whatsapp" || channel === "wa_direct" || channel === "click_to_wa") return "whatsapp";
  if (channel === "voice" || channel === "call" || channel.endsWith("_call")) return "call";
  if (channel === "lead_form" || channel === "facebook") return "lead_form";
  if (channel === "email") return "email";
  return null;
}

export function ChannelBadge({
  channel, size = 16, className, ringed = false,
}: { channel: GuestChannel; size?: number; className?: string; ringed?: boolean }) {
  const { label, bg, Glyph } = META[channel];
  return (
    <span
      title={label}
      aria-label={label}
      className={cn("inline-flex items-center justify-center rounded-full text-white flex-shrink-0", className)}
      // ringed: a card-coloured outline so the badge reads as attached to
      // whatever it overlaps (the avatar), in light and dark themes.
      style={{ width: size, height: size, background: bg, boxShadow: ringed ? "0 0 0 2px var(--haip-card)" : undefined }}
    >
      <Glyph size={Math.round(size * 0.62)} />
    </span>
  );
}

/** A row of badges, one per channel, in a stable order. */
export function ChannelBadges({
  channels, size = 14, className,
}: { channels?: GuestChannel[] | null; size?: number; className?: string }) {
  if (!channels?.length) return null;
  return (
    <span className={cn("inline-flex items-center gap-0.5", className)}>
      {channels.map(ch => <ChannelBadge key={ch} channel={ch} size={size} />)}
    </span>
  );
}

/** Badges pinned to the bottom edge of an avatar, overlapping it like a
 * status dot. Wrap the avatar in a `relative` element and render this
 * inside it. Multiple channels overlap slightly, centred. */
export function AvatarChannelBadges({ channels, size = 16 }: { channels?: GuestChannel[] | null; size?: number }) {
  if (!channels?.length) return null;
  return (
    <span className="absolute left-1/2 -translate-x-1/2 flex items-center" style={{ bottom: -size / 3 }}>
      {channels.map((ch, i) => (
        <ChannelBadge key={ch} channel={ch} size={size} ringed className={i > 0 ? "-ml-1" : undefined} />
      ))}
    </span>
  );
}

/** "Talked on" list with labels: [icon] Instagram  [icon] Call */
export function TalkedOn({ channels, size = 16 }: { channels?: GuestChannel[] | null; size?: number }) {
  if (!channels?.length) return null;
  return (
    // A channel is its icon (owner, 28 Nov 2026): no word beside it. The badge carries the name as its tooltip and for screen readers.
    <span className="inline-flex flex-wrap items-center gap-1.5">
      {channels.map(ch => <ChannelBadge key={ch} channel={ch} size={size} />)}
    </span>
  );
}

export function channelLabel(channel: GuestChannel): string {
  return META[channel].label;
}
