"use client";
// "Ask a manager": a question the AI held back for a person (GET /consults). Shows what the guest asked, the AI's proposed answer,
// why it asked (reasons + sources) and Send HAIP's reply / Write my own / Take over. The server sends the answer through the normal
// send path (or raises a "Reply needed" task when the 24 h window is closed) and answers 409 when someone already dealt with it.
// Look = the Inbox mockup's "HAIP asked you" card (claude.ai/artifact/QWAms1yEpabvrc65PMGSZZ, Resort evergreen, 13 Dec 2026):
// a soft green card, used the same in the Inbox thread and on My day.
import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, Loader2 } from "@/lib/icons";
import api from "@/lib/api";
import { cn } from "@/lib/utils";
import { useToast } from "@/components/ui/toast";
import { shortAgo } from "@/lib/waitText";
import { eyebrow, gbtn, Pill, pbtn, sbtn } from "@/components/inbox/inboxUi";

export type Consult = {
  id: string; conversation_id: string; guest_id: string | null; guest_name: string; inquiry_id: string | null; channel: string | null;
  status: "open" | "answered" | "taken_over" | "expired"; level: "agent" | "manager" | "owner";
  reasons: { code: string; label: string }[]; question: string; proposed_answer: string | null;
  options: { id: string; text: string }[];
  evidence: { flags?: string[]; sources?: { kind?: string; key?: string; version?: number }[]; holding_not_sent?: string };
  sla_due_at: string | null; overdue: boolean; created_at: string; holding_sent: boolean; window_open: boolean | null;
  assigned_name: string | null; answered_name: string | null; answer_mode: string | null; delivery: string | null;
};

const LEVEL: Record<Consult["level"], string> = { agent: "for the lead's owner", manager: "for a manager", owner: "for the owner" };

function due(iso: string | null): string {
  if (!iso) return "";
  return new Date(iso).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
}

function errorText(e: unknown): string {
  const d = (e as { response?: { data?: { detail?: { message?: string } | string } } })?.response?.data?.detail;
  return typeof d === "string" ? d : d?.message ?? "Something went wrong. Try again.";
}

type Answer = { mode: "approve_proposed" | "edited" | "option"; text?: string; option_id?: string; save_to_kb?: boolean };

export function ConsultCard({ consult: c, compact = false, onHide }: { consult: Consult; compact?: boolean; onHide?: () => void }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(c.proposed_answer ?? "");
  const [saveKb, setSaveKb] = useState(false);
  const done = () => {
    qc.invalidateQueries({ queryKey: ["consults"] });
    qc.invalidateQueries({ queryKey: ["work-queue"] });
  };
  const answer = useMutation({
    mutationFn: (body: Answer) => api.post(`/consults/${c.id}/answer`, body).then(r => r.data),
    onSuccess: (d: { delivery: string }) => {
      toast({ variant: "success", title: d.delivery === "window_closed_task" ? "Saved: the 24-hour window is closed, a reply task was added" : "Sent to the guest" });
      done();
    },
    onError: e => { toast({ variant: "error", title: "Not sent", description: errorText(e) }); done(); },
  });
  const takeOver = useMutation({
    mutationFn: () => api.post(`/consults/${c.id}/take-over`).then(r => r.data),
    onSuccess: () => { toast({ variant: "success", title: "It's yours: reply in the Inbox" }); done(); },
    onError: e => { toast({ variant: "error", title: "Couldn't take over", description: errorText(e) }); done(); },
  });
  const busy = answer.isPending || takeOver.isPending;
  const sources = (c.evidence.sources ?? []).map(s => [s.kind, s.key].filter(Boolean).join(": ")).filter(Boolean);
  const ago = shortAgo(c.created_at);
  const meta = [c.guest_name, ago && (ago === "just now" ? ago : `${ago} ago`), LEVEL[c.level], c.sla_due_at && `answer by ${due(c.sla_due_at)}`,
    c.holding_sent && "the guest was told we're checking"].filter(Boolean).join(" · ");
  const big = "max-md:h-11 max-md:flex-1";        // phones: the two main buttons share the row, 44px high

  return (
    <section aria-label={`Question from ${c.guest_name}`} className="min-w-0 rounded-xl bg-[var(--haip-status-info-bg)] px-3.5 py-3 text-[var(--haip-fg)]">
      <div className="flex items-start gap-2">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-0.5">
          <span className={cn(eyebrow, "text-[var(--haip-status-info-fg)]")}>HAIP asked you</span>
          <span className="min-w-0 text-[12.5px] text-[var(--haip-fg-subtle)]">{meta}</span>
        </div>
        {c.overdue && <Pill tone="late">Overdue</Pill>}
        {onHide && (
          <button type="button" onClick={onHide} aria-label="Hide HAIP's question" className={cn(gbtn, "-my-1 h-7 px-1.5 pointer-coarse:min-w-11")}>
            <ChevronDown size={15} className="rotate-180" aria-hidden />
          </button>
        )}
      </div>
      <p className="mt-1.5 whitespace-pre-line break-words text-[14px] font-semibold">“{c.question}”</p>
      {c.reasons.length > 0 && (
        <p className="mt-1 text-[12.5px] text-[var(--haip-fg-subtle)]">
          <span>Why HAIP asked: </span>
          <span role="list" aria-label="Why HAIP asked" className="inline">
            {c.reasons.map((r, i) => <span role="listitem" key={r.code}>{i > 0 && " · "}<span>{r.label}</span></span>)}
          </span>
        </p>
      )}
      {!compact && sources.length > 0 && (
        <p className="mt-0.5 break-words text-[12px] text-[var(--haip-fg-subtle)]">Sources HAIP read: {sources.join(", ")}</p>
      )}

      {editing ? (
        <div className="mt-2.5">
          <label htmlFor={`consult-${c.id}`} className="block text-[12.5px] font-semibold text-[var(--haip-fg-2)]">Your answer to the guest</label>
          <textarea id={`consult-${c.id}`} value={text} onChange={e => setText(e.target.value)} maxLength={2000}
            className="mt-1 block h-28 w-full resize-y rounded-[10px] border border-[var(--haip-border)] bg-card px-3 py-2 text-[16px] text-[var(--haip-fg)] focus-visible:outline-2 focus-visible:outline-primary md:text-[14px]" />
        </div>
      ) : c.proposed_answer ? (
        <p className="mt-1.5 whitespace-pre-line break-words text-[13.5px] leading-[1.45] text-[var(--haip-fg-2)]">
          HAIP would reply: “<span>{c.proposed_answer}</span>”
        </p>
      ) : (
        <p className="mt-1.5 text-[13.5px] text-[var(--haip-fg-2)]">HAIP has no answer to suggest. Write your own or take over.</p>
      )}

      {c.options.length > 0 && !editing && (
        <div className="mt-2.5 flex flex-wrap gap-2">
          {c.options.map(o => (
            <button key={o.id} type="button" className={cn(sbtn, "h-auto min-h-[34px] whitespace-normal py-1.5 text-left")} disabled={busy}
              onClick={() => answer.mutate({ mode: "option", option_id: o.id })}>{o.text}</button>
          ))}
        </div>
      )}
      {c.window_open === false && (
        <p className="mt-2 text-[13px] text-[var(--haip-status-warning-fg)]">The guest's 24-hour window is closed: your answer is saved and a reply task is added.</p>
      )}
      <label className="mt-1 flex min-h-11 cursor-pointer items-center gap-2 text-[13px] text-[var(--haip-fg-2)] md:min-h-9">
        <input type="checkbox" checked={saveKb} onChange={e => setSaveKb(e.target.checked)} className="size-4 accent-primary" />
        Also save the answer to the knowledge base (the owner approves it first)
      </label>

      <div className="mt-1 flex flex-wrap gap-2">
        {editing ? (
          <>
            <button type="button" className={cn(pbtn, big)} disabled={busy || !text.trim()} onClick={() => answer.mutate({ mode: "edited", text, save_to_kb: saveKb })}>
              {answer.isPending ? <Loader2 size={14} className="animate-spin" /> : "Send my answer"}
            </button>
            <button type="button" className={cn(sbtn, big)} disabled={busy} onClick={() => setEditing(false)}>Cancel</button>
          </>
        ) : (
          <>
            {c.proposed_answer && (
              <button type="button" className={cn(pbtn, big)} disabled={busy} onClick={() => answer.mutate({ mode: "approve_proposed", save_to_kb: saveKb })}>
                {answer.isPending ? <Loader2 size={14} className="animate-spin" /> : "Send HAIP’s reply"}
              </button>
            )}
            <button type="button" className={cn(sbtn, big)} disabled={busy} onClick={() => setEditing(true)}>Write my own</button>
            <button type="button" className={gbtn} disabled={busy} onClick={() => takeOver.mutate()}>
              {takeOver.isPending ? <Loader2 size={14} className="animate-spin" /> : "Take over"}
            </button>
          </>
        )}
        {compact && <a className={gbtn} href={`/dashboard/inbox?conversation=${c.conversation_id}&consult=${c.id}`}>Open chat</a>}
      </div>
    </section>
  );
}
