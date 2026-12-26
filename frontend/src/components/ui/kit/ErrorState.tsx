import type { ReactNode } from "react";
import { AlertCircle, RefreshCw } from "@/lib/icons";
import { cn } from "@/lib/utils";

/** What to show when a fetch fails, so a broken request never reads as "no data". Says what failed, why if known, and
 *  offers a Retry. Default is a bordered card; `inline` is a slim banner for a failed block inside a loaded page. */
export function ErrorState({ title = "Could not load this", detail, onRetry, retrying, inline, action, className }: {
  title?: ReactNode; detail?: ReactNode; onRetry?: () => void; retrying?: boolean; inline?: boolean; action?: ReactNode; className?: string;
}) {
  const retry = onRetry && (
    <button type="button" onClick={onRetry} disabled={retrying}
      className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-[var(--haip-border-strong)] bg-[var(--haip-card)] px-4 text-[13.5px] font-semibold text-[var(--haip-fg)] hover:bg-[var(--hover-bg)] active:scale-[0.98] disabled:opacity-60">
      <RefreshCw size={15} className={cn(retrying && "animate-spin")} />
      Retry
    </button>
  );
  if (inline) {
    return (
      <div role="alert" className={cn("flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl bg-[var(--haip-status-danger-bg)] px-3.5 py-2.5 text-[13px] text-[var(--haip-status-danger-fg)]", className)}>
        <AlertCircle size={16} className="shrink-0" />
        <span className="min-w-0 flex-1"><span className="font-semibold">{title}</span>{detail && <> · {detail}</>}</span>
        {retry}
      </div>
    );
  }
  return (
    <div role="alert" className={cn("flex flex-col items-center gap-1.5 rounded-[calc(var(--radius)+4px)] border border-[var(--haip-border)] bg-[var(--haip-card)] px-6 py-12 text-center", className)}>
      <span className="flex size-11 items-center justify-center rounded-full bg-[var(--haip-status-danger-bg)] text-[var(--haip-status-danger-fg)]">
        <AlertCircle size={22} />
      </span>
      <p className="mt-2 font-[family-name:var(--font-display)] text-[17px] font-semibold text-[var(--haip-fg)]">{title}</p>
      {detail && <p className="max-w-sm text-[13.5px] leading-relaxed text-[var(--haip-fg-subtle)]">{detail}</p>}
      {(retry || action) && <div className="mt-3 flex flex-wrap items-center justify-center gap-2">{retry}{action}</div>}
    </div>
  );
}
