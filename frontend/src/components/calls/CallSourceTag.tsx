// The icon + short label that says where a call came from (lib/callSource.ts): office line, a person's own phone,
// logged by hand, uploaded recording. Used on the Calls list and the Inbox call card.
import { Building2, Pencil, Smartphone, Upload } from "@/lib/icons";
import { cn } from "@/lib/utils";
import { callSource, type CallSourceKind } from "@/lib/callSource";

const ICONS: Record<CallSourceKind, typeof Building2> = { office: Building2, personal: Smartphone, manual: Pencil, upload: Upload };

export function CallSourceIcon({ kind, size = 12 }: { kind: CallSourceKind; size?: number }) {
  const Icon = ICONS[kind];
  return <Icon size={size} aria-hidden />;
}

export function CallSourceTag({ provider, agentName, className }: { provider?: string | null; agentName?: string | null; className?: string }) {
  const s = callSource(provider, agentName);
  return (
    <span className={cn(
      "inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-[11px] font-semibold whitespace-nowrap",
      s.kind === "personal"
        ? "border-[var(--haip-status-warning-border)] bg-[var(--haip-status-warning-bg)] text-[var(--haip-status-warning-fg)]"
        : "border-[var(--haip-status-info-border)] bg-[var(--haip-status-info-bg)] text-[var(--haip-status-info-fg)]",
      className,
    )}>
      <CallSourceIcon kind={s.kind} size={11} />{s.label}
    </span>
  );
}
