"use client";
import type { EchoToolItem } from "@/lib/echo";
import { cn } from "@/lib/utils";

export function ToolToggleRow({
  tool,
  onToggle,
  disabled,
  note,
}: {
  tool: EchoToolItem;
  onToggle: (key: EchoToolItem["key"], next: boolean) => void;
  disabled?: boolean;
  note?: string | null;
}) {
  return (
    <div className="border-t border-[var(--haip-border)] py-3.5 first:border-t-0 first:pt-0 last:pb-0">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="text-[14px] font-semibold text-[var(--haip-fg)]">{tool.label}</div>
          <p className="mt-0.5 text-[13px] leading-snug text-[var(--haip-fg-subtle)]">{tool.why}</p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={tool.enabled}
          aria-label={tool.label}
          disabled={disabled}
          onClick={() => onToggle(tool.key, !tool.enabled)}
          className={cn(
            "relative flex h-11 w-[56px] shrink-0 items-center rounded-full p-1 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary",
            tool.enabled ? "bg-primary" : "bg-[var(--haip-border-strong)]",
            disabled && "opacity-50",
          )}
        >
          <span
            aria-hidden
            className={cn(
              "size-9 rounded-full bg-[var(--haip-card)] shadow-[var(--haip-shadow-sm)] transition-transform duration-150 ease-out",
              tool.enabled ? "translate-x-3" : "translate-x-0",
            )}
          />
        </button>
      </div>
      {note && (
        <p className="mt-2 rounded-lg bg-[var(--haip-status-warning-bg)] px-2.5 py-1.5 text-[12px] text-[var(--haip-status-warning-fg)]">
          {note}
        </p>
      )}
    </div>
  );
}
