// One short line on a My day row: how this person was last reached (icon = channel) and when, or that nobody has.
import { FileText, Phone, Smartphone } from "@/lib/icons";
import { InstagramIcon, WhatsAppIcon } from "@/components/inbox/ChannelIcon";
import { cn, timeAgo } from "@/lib/utils";
import { lastTouchText, type LastTouch } from "@/lib/lastTouch";

function TouchIcon({ channel }: { channel: string }) {
  if (channel === "whatsapp") return <WhatsAppIcon size={12} />;
  if (channel === "instagram") return <InstagramIcon size={12} />;
  if (channel === "personal_whatsapp") return <Smartphone size={12} aria-hidden />;
  if (channel === "quote") return <FileText size={12} aria-hidden />;
  return <Phone size={12} aria-hidden />;
}

export function LastTouchLine({ touch, newLead, className }: { touch?: LastTouch | null; newLead?: boolean; className?: string }) {
  const text = lastTouchText(touch, timeAgo, newLead);
  return (
    <span className={cn("inline-flex min-w-0 items-center gap-1 text-[11.5px]",
      !touch ? "font-semibold text-[var(--haip-status-warning-fg)]"
        : touch.kind === "attempt" ? "text-[var(--haip-status-danger-fg)]" : "text-[var(--haip-fg-subtle)]", className)}
      title={touch?.at ? new Date(touch.at).toLocaleString("en-IN") : undefined}>
      {touch && <TouchIcon channel={touch.channel} />}
      <span className="truncate">{text}</span>
    </span>
  );
}
