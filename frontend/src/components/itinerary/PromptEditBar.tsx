"use client";
// Non-blocking AI Prompt-to-Edit bar (dispatches Celery job 202 + polls until ready).
import { useState } from "react";
import { Loader2 } from "lucide-react";
import { Sparkles, Wand2 } from "@/lib/icons";
import type { ItineraryDraft } from "@/lib/itinerary";

interface PromptEditBarProps {
  onStartJob: (prompt: string) => Promise<{ job_id: string }>;
  onPollJob: (jobId: string) => Promise<{
    status: "pending" | "ready" | "failed";
    summary?: string;
    itinerary?: ItineraryDraft;
    error?: string;
  }>;
  onApplied: (itinerary: ItineraryDraft, summary: string) => void;
  suggestions?: string[];
  compact?: boolean;
}

const DEFAULT_SUGGESTIONS = [
  "Make Day 2 kid-friendly with a sunset stop",
  "Add the Entertainment kit",
  "Apply ₹60,000 festive rate on Day 1",
  "Switch to per-day KM mode & add 2nd driver",
];

export function PromptEditBar({
  onStartJob,
  onPollJob,
  onApplied,
  suggestions = DEFAULT_SUGGESTIONS,
  compact = false,
}: PromptEditBarProps) {
  const [prompt, setPrompt] = useState("");
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  async function submitPrompt(text: string) {
    const clean = text.trim();
    if (!clean || busy) return;
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg("Applying your edit & recalculating quote…");
    try {
      const { job_id } = await onStartJob(clean);
      const started = Date.now();
      while (Date.now() - started < 60_000) {
        await new Promise((r) => setTimeout(r, 1200));
        const res = await onPollJob(job_id);
        if (res.status === "ready" && res.itinerary) {
          onApplied(res.itinerary, res.summary || "Itinerary updated");
          setPrompt("");
          setStatusMsg(res.summary || "Updated & recalculated deterministically.");
          setBusy(false);
          return;
        }
        if (res.status === "failed") {
          setErrorMsg(res.error || "Could not apply edit. Please try rephrasing.");
          setStatusMsg(null);
          setBusy(false);
          return;
        }
      }
      setErrorMsg("Edit timed out. Please try again or edit directly inline.");
      setStatusMsg(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not start AI edit.");
      setStatusMsg(null);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className="rounded-xl border p-3 transition-colors"
      style={{
        borderColor: "var(--it-border, #e5dfd3)",
        backgroundColor: "var(--it-surface, #fff)",
      }}
    >
      <div className="mb-2 flex items-center gap-1.5 text-xs font-medium uppercase tracking-wider" style={{ color: "var(--it-accent, #C5A059)" }}>
        <Sparkles className="h-3.5 w-3.5" />
        Prompt-to-Edit
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submitPrompt(prompt);
        }}
        className="flex flex-col gap-2 sm:flex-row"
      >
        <input
          type="text"
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          disabled={busy}
          placeholder='e.g. "Make Day 2 kid-friendly with sunset at Kaup Lighthouse & add Entertainment kit"'
          className="h-11 flex-1 rounded-lg border px-3 text-base outline-none transition sm:text-sm"
          style={{
            borderColor: "var(--it-border, #e5dfd3)",
            color: "var(--it-text, #1A1A1A)",
            backgroundColor: "var(--it-bg, #FAF9F6)",
          }}
        />
        <button
          type="submit"
          disabled={busy || !prompt.trim()}
          className="inline-flex h-11 shrink-0 items-center justify-center gap-2 rounded-lg px-4 text-sm font-semibold transition hover:opacity-90 disabled:opacity-50"
          style={{ backgroundColor: "var(--it-primary, #111111)", color: "#FFFFFF" }}
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" style={{ color: "#FFFFFF" }} /> : <Wand2 className="h-4 w-4" style={{ color: "#FFFFFF" }} />}
          {busy ? "Editing…" : "Apply Edit"}
        </button>
      </form>

      {!compact && (
        <div className="mt-2.5 flex flex-wrap gap-1.5">
          {suggestions.map((s) => (
            <button
              key={s}
              type="button"
              disabled={busy}
              onClick={() => {
                setPrompt(s);
                void submitPrompt(s);
              }}
              className="rounded-full border px-2.5 py-1 text-[11px] transition hover:opacity-80 disabled:opacity-50"
              style={{
                borderColor: "var(--it-border, #e5dfd3)",
                color: "var(--it-muted, #645E52)",
                backgroundColor: "var(--it-bg, #FAF9F6)",
              }}
            >
              {s}
            </button>
          ))}
        </div>
      )}

      {statusMsg && !errorMsg && (
        <p className="mt-2 text-xs font-medium" style={{ color: "var(--it-accent, #8A6D3B)" }}>
          {statusMsg}
        </p>
      )}
      {errorMsg && <p className="mt-2 text-xs font-medium text-red-700">{errorMsg}</p>}
    </div>
  );
}
