"use client";
import { useState } from "react";
import { AlertCircle, Check, CheckCircle2, Copy, Loader2, RefreshCw } from "@/lib/icons";
import { StatusPill } from "@/components/ui/kit";
import type { EchoBuildJob } from "@/lib/echo";
import { cn } from "@/lib/utils";

const STAGES: Array<{ key: string; label: string }> = [
  { key: "transcribing", label: "Transcribe" },
  { key: "extracting", label: "Extract style" },
  { key: "reference", label: "Render reference" },
  { key: "cloning", label: "Register voice" },
];

function stageIndex(status?: string | null): number {
  if (!status || status === "queued") return -1;
  if (status === "transcribing") return 0;
  if (status === "extracting") return 1;
  if (status === "reference") return 2;
  if (status === "cloning") return 3;
  if (status === "ready") return 4;
  return -1;
}

export function CloneStatus({
  clone,
  job,
  onRebuild,
  rebuilding,
  canRebuild,
}: {
  clone: { voice_id: string; voice_id_masked: string; status: "none" | "ready" | "failed"; created_at: string | null };
  job: EchoBuildJob | null;
  onRebuild: () => void;
  rebuilding?: boolean;
  canRebuild?: boolean;
}) {
  const [copied, setCopied] = useState(false);
  const running = !!job && ["queued", "transcribing", "extracting", "cloning"].includes(job.status);
  const failed = job?.status === "failed";
  const current = running ? stageIndex(job?.status) : clone.status === "ready" ? 4 : -1;

  const copyId = async () => {
    if (!clone.voice_id) return;
    try {
      await navigator.clipboard.writeText(clone.voice_id);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // clipboard unavailable
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <StatusPill tone={clone.status === "ready" ? "success" : failed ? "danger" : running ? "info" : "neutral"}>
            {clone.status === "ready" ? "Voice ready" : failed ? "Build failed" : running ? "Building" : "Not registered"}
          </StatusPill>
          {clone.voice_id_masked && (
            <button
              type="button"
              onClick={() => void copyId()}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-[var(--haip-border)] bg-[var(--haip-surface)] px-2.5 text-[12.5px] font-medium tabular-nums text-[var(--haip-fg-2)] hover:border-[var(--haip-border-strong)] active:scale-[0.98]"
            >
              <span>{clone.voice_id_masked}</span>
              {copied ? <Check size={13} className="text-primary" /> : <Copy size={13} />}
            </button>
          )}
          <span aria-live="polite" className="sr-only">{copied ? "Copied" : ""}</span>
          {copied && <span className="text-[12px] font-medium text-primary">Copied</span>}
        </div>

        <button
          type="button"
          onClick={onRebuild}
          disabled={running || rebuilding || !canRebuild}
          className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-primary px-4 text-[13.5px] font-semibold text-primary-foreground transition-transform active:scale-[0.98] disabled:opacity-50"
        >
          {running || rebuilding ? <Loader2 size={15} className="animate-spin" /> : <RefreshCw size={15} />}
          {failed ? "Retry build" : "Rebuild twin"}
        </button>
      </div>

      <ol className="grid grid-cols-2 gap-2 sm:grid-cols-4" aria-label="Twin build progress">
        {STAGES.map((stage, idx) => {
          const done = current > idx;
          const active = running && current === idx;
          return (
            <li
              key={stage.key}
              className={cn(
                "flex items-center gap-2 rounded-xl border px-3 py-2.5 text-[13px]",
                done
                  ? "border-[var(--haip-band-border)] bg-[var(--haip-primary-tint)] text-primary"
                  : active
                    ? "border-primary bg-[var(--haip-card)] font-semibold text-[var(--haip-fg)]"
                    : "border-[var(--haip-border)] bg-[var(--haip-surface)] text-[var(--haip-fg-subtle)]",
              )}
            >
              {done ? (
                <CheckCircle2 size={15} className="shrink-0" />
              ) : active ? (
                <Loader2 size={15} className="shrink-0 animate-spin text-primary" />
              ) : (
                <span className="flex size-[15px] shrink-0 items-center justify-center rounded-full border border-current text-[10px] font-bold">
                  {idx + 1}
                </span>
              )}
              <span className="truncate">{stage.label}</span>
            </li>
          );
        })}
      </ol>

      {failed && job?.error && (
        <div
          role="alert"
          data-testid="clone-build-error"
          className="flex items-start gap-2 rounded-xl border border-[var(--haip-status-danger-bg)] bg-[var(--haip-status-danger-bg)] px-3.5 py-2.5 text-[13px] text-[var(--haip-status-danger-fg)]"
        >
          <AlertCircle size={16} className="mt-0.5 shrink-0" />
          <span className="min-w-0 flex-1">{job.error}</span>
        </div>
      )}
    </div>
  );
}
