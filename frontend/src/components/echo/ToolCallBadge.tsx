"use client";
import { useState } from "react";
import { AlertCircle, Check, ChevronDown, ChevronRight } from "@/lib/icons";
import { formatDuration, type EchoToolCall } from "@/lib/echo";
import { cn } from "@/lib/utils";

export function ToolCallBadge({ toolCall, active }: { toolCall: EchoToolCall; active?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <div
      className={cn(
        "my-2 flex justify-center transition-opacity duration-200",
        active ? "opacity-100" : "opacity-90",
      )}
    >
      <div
        className={cn(
          "max-w-[92%] rounded-xl border text-[12px]",
          toolCall.ok
            ? "border-[var(--haip-band-border)] bg-[var(--haip-primary-tint)] text-primary"
            : "border-[var(--haip-status-danger-bg)] bg-[var(--haip-status-danger-bg)] text-[var(--haip-status-danger-fg)]",
        )}
      >
        <button
          type="button"
          onClick={() => setOpen(v => !v)}
          aria-expanded={open}
          className="flex min-h-8 items-center gap-1.5 px-3 py-1.5 font-semibold"
        >
          {toolCall.ok ? <Check size={13} /> : <AlertCircle size={13} />}
          <span className="font-mono text-[11.5px]">{toolCall.name}</span>
          {toolCall.summary && (
            <span className="truncate font-normal opacity-90">· {toolCall.summary}</span>
          )}
          <span className="tabular-nums opacity-70">{formatDuration(toolCall.at)}</span>
          {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
        </button>
        {open && (
          <div className="border-t border-current/15 px-3 py-2 text-[12px] leading-snug opacity-95">
            <div><span className="font-semibold">Status:</span> {toolCall.ok ? "Completed" : "Failed"}</div>
            {toolCall.summary && <div className="mt-0.5"><span className="font-semibold">Summary:</span> {toolCall.summary}</div>}
          </div>
        )}
      </div>
    </div>
  );
}
