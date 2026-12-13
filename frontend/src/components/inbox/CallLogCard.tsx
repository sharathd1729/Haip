"use client";
import { useState } from "react";
import { useSession } from "next-auth/react";
import { PhoneIncoming, PhoneMissed, PhoneOutgoing, Play } from "@/lib/icons";
import { AlignLeft } from "lucide-react";
import { gbtn, sbtn } from "./inboxUi";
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
  const [show, setShow] = useState<"none" | "play" | "words">("none");
  const { data: session } = useSession();
  const source = callSource(call.ivr_provider, call.agent_name);
  const missed = call.connected === false;
  const Icon = missed ? PhoneMissed : call.direction === "outbound" ? PhoneOutgoing : PhoneIncoming;
  const outcome = call.outcome ? OUTCOMES.find(o => o.value === call.outcome) : undefined;
  const at = call.started_at ? new Date(call.started_at).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" }) : null;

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
  const toggle = (v: "play" | "words") => setShow(s => (s === v ? "none" : v));

  return (
    // A call sits in the middle of the chat (mockup: centred card, HAIP call summary, Play recording / Transcript).
    <div className="w-[min(92%,560px)] self-center rounded-[14px] border border-[var(--haip-border)] bg-card px-3.5 py-3">
      <div className="flex items-center gap-2.5">
        <span aria-hidden className={cn("flex size-[34px] shrink-0 items-center justify-center rounded-full",
          missed ? "bg-[var(--haip-accent-light)] text-[var(--haip-accent-ink)]" : "bg-[var(--haip-status-info-bg)] text-[var(--haip-status-info-fg)]")}>
          <Icon size={15} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[14px] font-bold text-[var(--haip-fg)]">
            <span>{callHeadline(call)}</span>
            {outcome && <span className={cn("rounded-full border px-1.5 text-[11px] font-semibold", outcome.tone)}>{outcome.label}</span>}
            {call.needs_wrap_up && <span className="rounded-full bg-[var(--haip-accent-light)] px-1.5 text-[11px] font-bold text-[var(--haip-accent-ink)]">Wrap-up</span>}
          </p>
          <p className="flex min-w-0 items-center gap-1 text-[12.5px] text-[var(--haip-fg-subtle)]">
            <CallSourceIcon kind={source.kind} size={12} />
            <span className="truncate">{[source.label, call.agent_name && source.kind === "office" ? call.agent_name : null, at].filter(Boolean).join(" · ")}</span>
          </p>
        </div>
      </div>

      {call.ai_summary && (
        <div className="mt-2.5 rounded-[10px] bg-[var(--haip-status-info-bg)] px-[11px] py-[9px]">
          <p className="text-[11.5px] font-bold text-[var(--haip-status-info-fg)]">HAIP call summary</p>
          <p className={cn("mt-[3px] text-[13.5px] leading-[1.45] text-[var(--haip-fg)]", show === "none" && "line-clamp-3")}>{call.ai_summary}</p>
        </div>
      )}
      {missed && !call.ai_summary && (
        <p className="mt-2 text-[13px] leading-[1.45] text-[var(--haip-fg-2)]">No recording: nobody picked up.</p>
      )}

      {show === "play" && resolvedRecordingUrl && <CallPlayer recordingUrl={resolvedRecordingUrl} duration={call.duration_seconds} className="mt-2.5 p-2.5" />}
      {show === "words" && call.turns.length > 0 && (
        <div className="mt-2.5 max-h-56 space-y-1.5 overflow-y-auto rounded-[10px] bg-muted p-2.5 text-[13px]">
          {call.turns.map((t, i) => (
            <p key={i} className="flex gap-1.5 text-[var(--haip-fg-2)]">
              <span className="shrink-0 font-bold text-[var(--haip-status-info-fg)]">{t.speaker}:</span>
              <span>{t.text}</span>
            </p>
          ))}
        </div>
      )}

      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
        {resolvedRecordingUrl && (
          <button type="button" onClick={() => toggle("play")} aria-expanded={show === "play"} className={sbtn}>
            <Play size={13} aria-hidden /> {show === "play" ? "Hide recording" : "Play recording"}
          </button>
        )}
        {call.turns.length > 0 && (
          <button type="button" onClick={() => toggle("words")} aria-expanded={show === "words"} className={sbtn}>
            <AlignLeft size={13} aria-hidden /> {show === "words" ? "Hide transcript" : "Transcript"}
          </button>
        )}
        <Link href={`/dashboard/calls/${call.id}`} className={gbtn}>Open call</Link>
        {/* After the call: quote the trip the guest just asked for, prefilled from the call summary. */}
        {!missed && <span className="ml-auto"><SendQuoteButton variant="link" args={{ callId: call.id, from: "call" }} /></span>}
      </div>
    </div>
  );
}
