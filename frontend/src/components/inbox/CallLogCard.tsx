"use client";
import { useState } from "react";
import { useSession } from "next-auth/react";
import { ChevronDown, PhoneIncoming, PhoneMissed, PhoneOutgoing } from "@/lib/icons";
import { CallSourceIcon } from "@/components/calls/CallSourceTag";
import { OUTCOMES } from "@/components/calls/AiCheck";
import { callSource } from "@/lib/callSource";
import { cn } from "@/lib/utils";
import Link from "next/link";
import { CallPlayer } from "@/components/calls/CallPlayer";
import { SendQuoteButton } from "@/components/quotes/SendQuoteButton";

/** One call in the chat thread (GET /conversations/{id}/timeline), compact (Inbox restructure, Dec 2026): direction,
 * whether anyone spoke, the outcome, length and the AI's one-line summary. Recording and transcript open on demand. */
export interface CallTimelineItem {
  id: string;
  direction: "inbound" | "outbound";
  duration_seconds: number;
  started_at?: string | null;
  recording_url?: string | null;
  ai_summary?: string | null;
  conversion_probability?: number | null;
  /** Call.ivr_provider: office IVR (vobiz, acefone...), mobile_app = a person's own phone, manual, upload */
  ivr_provider?: string | null;
  agent_name?: string | null;
  /** A person and the guest spoke (backend call_status_service); false = missed or not picked up. */
  connected?: boolean;
  /** The outcome: a person's wrap-up, else the AI's (booked, hot, quoted, callback, lost...). */
  outcome?: string | null;
  needs_wrap_up?: boolean;
  turns: { speaker: string; text: string; t0: number; t1: number }[];
}

function formatDuration(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return m ? `${m}m ${s}s` : `${s}s`;
}

export function callHeadline(call: Pick<CallTimelineItem, "direction" | "connected" | "duration_seconds">): string {
  const out = call.direction === "outbound";
  if (call.connected === false) return out ? "Outgoing call, not picked up" : "Missed call";
  return `${out ? "Outgoing" : "Incoming"} call · ${formatDuration(call.duration_seconds)}`;
}

export function CallLogCard({ call }: { call: CallTimelineItem }) {
  const [open, setOpen] = useState(false);
  const { data: session } = useSession();
  const source = callSource(call.ivr_provider, call.agent_name);
  const missed = call.connected === false;
  const Icon = missed ? PhoneMissed : call.direction === "outbound" ? PhoneOutgoing : PhoneIncoming;
  const outcome = call.outcome ? OUTCOMES.find(o => o.value === call.outcome) : undefined;
  const hasMore = !!call.recording_url || call.turns.length > 0 || (call.ai_summary?.length ?? 0) > 90;

  // Local recordings come back as a relative /api/v1/... path; the bare <audio> element needs the token as a query param
  // (same as /dashboard/calls/[id]).
  const resolvedRecordingUrl = call.recording_url
    ? call.recording_url.startsWith("/")
      ? (() => {
          const base = (process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000/api/v1").replace(/\/api\/v1$/, "");
          const tok = (session as { accessToken?: string } | null)?.accessToken ?? "";
          return `${base}${call.recording_url}?token=${encodeURIComponent(tok)}`;
        })()
      : call.recording_url
    : null;

  return (
    <div className="my-2 max-w-2xl mx-auto w-full">
      <div className="rounded-2xl border border-[var(--haip-dom-call-bd)] bg-[var(--haip-card)] px-3 py-2.5">
        <div className="flex items-center gap-2.5">
          <span aria-hidden className={cn("flex size-8 shrink-0 items-center justify-center rounded-full",
            missed ? "bg-[var(--haip-status-danger-bg)] text-[var(--haip-status-danger-fg)]" : "bg-[var(--haip-dom-call-bg)] text-[var(--haip-dom-call-ink)]")}>
            <Icon size={15} />
          </span>
          <div className="min-w-0 flex-1">
            <p className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[13px] font-bold text-[var(--haip-fg)]">
              <span>{callHeadline(call)}</span>
              {outcome && <span className={cn("rounded-full border px-1.5 text-[11px] font-semibold", outcome.tone)}>{outcome.label}</span>}
              {call.needs_wrap_up && <span className="rounded-full bg-[var(--haip-accent-light)] px-1.5 text-[11px] font-bold text-[var(--haip-accent-ink)]">Wrap-up</span>}
            </p>
            <p className="flex min-w-0 items-center gap-1 text-[11.5px] text-[var(--haip-fg-subtle)]">
              <CallSourceIcon kind={source.kind} size={11} />
              <span className="truncate">{source.label}{call.agent_name && source.kind === "office" ? ` · ${call.agent_name}` : ""}</span>
            </p>
          </div>
        </div>

        {call.ai_summary && (
          <p className={cn("mt-1.5 text-[12.5px] leading-relaxed text-[var(--haip-fg-muted)]", !open && "line-clamp-1")}>{call.ai_summary}</p>
        )}

        {open && (
          <div className="mt-2 grid gap-2">
            {resolvedRecordingUrl && <CallPlayer recordingUrl={resolvedRecordingUrl} duration={call.duration_seconds} className="p-2.5" />}
            {call.turns.length > 0 && (
              <div className="max-h-56 space-y-1.5 overflow-y-auto rounded-xl bg-[var(--haip-surface)] p-2.5 text-[12px]">
                {call.turns.map((t, i) => (
                  <p key={i} className="flex gap-1.5 text-[var(--haip-fg-2)]">
                    <span className="shrink-0 font-bold text-primary">{t.speaker}:</span>
                    <span className="text-[var(--haip-fg-muted)]">{t.text}</span>
                  </p>
                ))}
              </div>
            )}
          </div>
        )}

        <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1">
          {hasMore && (
            <button type="button" onClick={() => setOpen(v => !v)} aria-expanded={open}
              className="inline-flex min-h-9 cursor-pointer items-center gap-1 rounded-lg text-[12.5px] font-semibold text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50">
              {open ? "Less" : call.recording_url ? "Play and transcript" : "More"}
              <ChevronDown size={13} aria-hidden className={cn("transition-transform duration-150", open && "rotate-180")} />
            </button>
          )}
          <Link href={`/dashboard/calls/${call.id}`} className="inline-flex min-h-9 items-center text-[12.5px] font-semibold text-primary hover:underline">
            Open call
          </Link>
          {/* After the call: quote the trip the guest just asked for, prefilled from the call summary. */}
          {!missed && <span className="ml-auto"><SendQuoteButton variant="link" args={{ callId: call.id, from: "call" }} /></span>}
        </div>
      </div>
    </div>
  );
}
