"use client";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, ChevronLeft, ChevronRight, ExternalLink } from "@/lib/icons";
import { StatusPill, type Tone } from "@/components/ui/kit";
import {
  formatDuration,
  OUTCOME_LABEL,
  type EchoCallDetail,
  type EchoOutcome,
} from "@/lib/echo";
import { Waveform } from "./Waveform";
import { ToolCallBadge } from "./ToolCallBadge";
import { cn } from "@/lib/utils";

const OUTCOME_TONE: Record<EchoOutcome, Tone> = {
  quoted: "info",
  hold_sent: "success",
  escalated: "danger",
  dropped: "neutral",
};

type TimelineEntry =
  | { kind: "turn"; at: number; index: number; turn: EchoCallDetail["turns"][number] }
  | { kind: "tool"; at: number; tool: EchoCallDetail["tool_calls"][number] };

export function TranscriptInspector({
  call,
  audioUrl,
  onPrev,
  onNext,
  hasPrev,
  hasNext,
}: {
  call: EchoCallDetail;
  audioUrl: string | null;
  onPrev?: () => void;
  onNext?: () => void;
  hasPrev?: boolean;
  hasNext?: boolean;
}) {
  const [currentTime, setCurrentTime] = useState(0);
  const [seekRequest, setSeekRequest] = useState<{ time: number; nonce: number } | null>(null);
  const [userScrolled, setUserScrolled] = useState(false);
  const activeRef = useRef<HTMLLIElement | null>(null);

  useEffect(() => {
    setCurrentTime(0);
    setSeekRequest(null);
    setUserScrolled(false);
  }, [call.id]);

  const timeline = useMemo<TimelineEntry[]>(() => {
    const out: TimelineEntry[] = [
      ...call.turns.map((turn, index) => ({ kind: "turn" as const, at: turn.start, index, turn })),
      ...call.tool_calls.map(tool => ({ kind: "tool" as const, at: tool.at, tool })),
    ];
    out.sort((a, b) => a.at - b.at || (a.kind === "turn" ? -1 : 1));
    return out;
  }, [call.turns, call.tool_calls]);

  const activeTurnIndex = useMemo(() => {
    if (!call.turns.length) return -1;
    let found = -1;
    for (let i = 0; i < call.turns.length; i++) {
      if (call.turns[i].start <= currentTime) found = i;
    }
    return found;
  }, [call.turns, currentTime]);

  useEffect(() => {
    if (userScrolled || activeTurnIndex < 0) return;
    activeRef.current?.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
  }, [activeTurnIndex, userScrolled]);

  const seekTo = (time: number) => {
    setCurrentTime(time);
    setSeekRequest({ time, nonce: Date.now() });
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--haip-border)] pb-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="truncate font-[family-name:var(--font-display)] text-[19px] font-semibold text-[var(--haip-fg)]">
              {call.guest_name || call.guest_phone_masked || "Caller"}
            </h3>
            <StatusPill tone={OUTCOME_TONE[call.outcome]}>{OUTCOME_LABEL[call.outcome]}</StatusPill>
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-3 text-[12.5px] tabular-nums text-[var(--haip-fg-subtle)]">
            {call.guest_phone_masked && <span>{call.guest_phone_masked}</span>}
            <span>{formatDuration(call.duration_s)}</span>
            {call.lead_id && (
              <Link
                href={`/dashboard/leads?lead=${call.lead_id}`}
                className="inline-flex items-center gap-1 font-semibold text-primary hover:underline"
              >
                Open lead <ExternalLink size={12} />
              </Link>
            )}
          </div>
        </div>

        {(onPrev || onNext) && (
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={onPrev}
              disabled={!hasPrev}
              aria-label="Previous call"
              className="flex size-10 items-center justify-center rounded-xl border border-[var(--haip-border)] bg-[var(--haip-card)] text-[var(--haip-fg-2)] disabled:opacity-40"
            >
              <ChevronLeft size={16} />
            </button>
            <button
              type="button"
              onClick={onNext}
              disabled={!hasNext}
              aria-label="Next call"
              className="flex size-10 items-center justify-center rounded-xl border border-[var(--haip-border)] bg-[var(--haip-card)] text-[var(--haip-fg-2)] disabled:opacity-40"
            >
              <ChevronRight size={16} />
            </button>
          </div>
        )}
      </div>

      {call.escalated && (
        <div className="mt-3 flex items-center gap-2 rounded-xl bg-[var(--haip-status-danger-bg)] px-3.5 py-2 text-[13px] font-medium text-[var(--haip-status-danger-fg)]">
          <AlertCircle size={15} className="shrink-0" />
          <span>Escalated to human{call.transfer_reason ? `: ${call.transfer_reason}` : ""}</span>
        </div>
      )}

      <div className="mt-3 border-b border-[var(--haip-border)] pb-3">
        <Waveform
          peaks={call.peaks}
          src={audioUrl}
          durationSeconds={call.duration_s}
          currentTimeOverride={currentTime}
          onTimeChange={setCurrentTime}
          seekRequest={seekRequest}
          markers={call.tool_calls.map(tc => ({ at: tc.at, ok: tc.ok, label: tc.name }))}
          segments={call.turns.map(t => ({ speaker: t.speaker, start: t.start, end: Math.max(t.end, t.start + 1) }))}
          label="Call recording scrubber"
        />
      </div>

      <ol
        aria-label="Call transcript"
        onScroll={() => setUserScrolled(true)}
        className="mt-3 min-h-0 flex-1 space-y-2.5 overflow-y-auto pr-1"
      >
        {timeline.length === 0 ? (
          <li className="py-8 text-center text-[13.5px] text-[var(--haip-fg-subtle)]">
            No transcript turns recorded for this call.
          </li>
        ) : (
          timeline.map((entry, idx) => {
            if (entry.kind === "tool") {
              return (
                <li key={`tool-${idx}`}>
                  <ToolCallBadge toolCall={entry.tool} active={entry.at <= currentTime} />
                </li>
              );
            }
            const isEcho = entry.turn.speaker === "echo";
            const isActive = entry.index === activeTurnIndex;
            return (
              <li
                key={`turn-${entry.index}`}
                ref={isActive ? activeRef : undefined}
                aria-current={isActive ? "true" : undefined}
                className={cn("flex", isEcho ? "justify-start" : "justify-end")}
              >
                <button
                  type="button"
                  onClick={() => seekTo(entry.turn.start)}
                  className={cn(
                    "max-w-[85%] rounded-2xl border px-3.5 py-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary",
                    isEcho
                      ? "border-[var(--haip-border)] bg-[var(--haip-surface)] text-[var(--haip-fg)]"
                      : "border-[var(--haip-band-border)] bg-[var(--haip-primary-tint)] text-[var(--haip-fg)]",
                    isActive && "ring-2 ring-primary/40",
                  )}
                >
                  <div className="mb-1 flex items-center gap-2 text-[11px] font-semibold text-[var(--haip-fg-subtle)]">
                    <span>{isEcho ? "Echo" : "Guest"}</span>
                    <span className="tabular-nums">{formatDuration(entry.turn.start)}</span>
                  </div>
                  <p className="text-[13.5px] leading-snug">{entry.turn.text}</p>
                </button>
              </li>
            );
          })
        )}
      </ol>
    </div>
  );
}
