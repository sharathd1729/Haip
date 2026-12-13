"use client";
// A quote the AI sales agent prepared and that waits for a person: what it is, what would stop it, and Approve / Reject.
// Shown in the inbox thread (by conversation) and on the lead page (by lead). Renders nothing when there is nothing pending,
// or when the caller may not read leads. Approve sends THAT quote + its payment link (the same path as the quote builder's
// "Send quote"); the server re-checks everything and answers 409 if someone already decided.
// Look = the Inbox mockup's "Quote waits for your OK" card (claude.ai/artifact/QWAms1yEpabvrc65PMGSZZ, Resort evergreen,
// 13 Dec 2026). `className` replaces the outer wrapper: the Inbox puts it in its banner strip, the lead page keeps the default.
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, Send } from "@/lib/icons";
import api from "@/lib/api";
import { cn, formatINR } from "@/lib/utils";
import { useSegment } from "@/lib/segments";
import { useToast } from "@/components/ui/toast";
import { eyebrow, gbtn, Pill, pbtn, sbtn } from "@/components/inbox/inboxUi";

type QuoteOption = {
  quote_id: string; package_name: string | null; destination: string | null; check_in: string | null; check_out: string | null;
  guests: number | null; total: string | null; advance: string | null; valid_until: string | null; at_actuals: string[];
};
export type SalesAction = {
  id: string; inquiry_id: string; conversation_id: string | null; quote_id: string; mode: "suggest" | "autopilot";
  status: "pending" | "sending" | "sent" | "rejected" | "superseded" | "failed";
  summary: QuoteOption & { quote_number?: string; fallback: QuoteOption | null };
  hold_reasons: string[]; last_error: string | null; can_decide: boolean;
  readiness: { can_send: boolean; blockers: { code: string; message: string }[]; warnings: { code: string; message: string }[] } | null;
};

const day = (d: string | null) => (d ? new Date(`${d}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short" }) : "?");
const money = (v: string | null) => (v == null ? "to confirm" : formatINR(Number(v)));

function errorText(e: unknown): string {
  const d = (e as { response?: { data?: { detail?: { message?: string } | string } } })?.response?.data?.detail;
  return typeof d === "string" ? d : d?.message ?? "Something went wrong. Try again.";
}

function nights(a: string | null, b: string | null): number | null {
  if (!a || !b) return null;
  const n = Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function Option({ title, o }: { title?: string; o: QuoteOption }) {
  const booking = useSegment().booking.One;
  const n = nights(o.check_in, o.check_out);
  const when = [`${day(o.check_in)} → ${day(o.check_out)}`, n && `${n} night${n === 1 ? "" : "s"}`, `${o.guests ?? "?"} guests`].filter(Boolean).join(" · ");
  const small = [o.at_actuals.length > 0 && `At actuals, outside the total: ${o.at_actuals.join(", ")}`, o.valid_until && `Valid until ${day(o.valid_until)}`]
    .filter(Boolean).join(" · ");
  return (
    <div className="min-w-0">
      {title && <p className={eyebrow}>{title}</p>}
      <p className="mt-0.5 break-words text-[15px] font-bold text-[var(--haip-fg)]">
        {o.destination ? `${o.destination} · ` : ""}{o.package_name ?? booking}
        <span className="text-[13.5px] font-normal text-[var(--haip-fg-2)]"> · {when}</span>
      </p>
      <p className="mt-1 text-[13.5px] text-[var(--haip-fg-2)]">
        <b className="num text-[16px] text-[var(--haip-fg)]">{money(o.total)}</b> incl. GST · advance <span className="num font-semibold">{money(o.advance)}</span> by payment link
      </p>
      {small && <p className="mt-0.5 text-[12.5px] text-[var(--haip-fg-subtle)]">{small}</p>}
    </div>
  );
}

// An overnight quote can be sent only once a person has confirmed where the guests sleep (the AI confirms only plans marked
// auto-bookable). POST /sales-actions/{id}/confirm-stay records it on the quote; only its meta changes, never the price.
function ConfirmStay({ actionId }: { actionId: string }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [name, setName] = useState("");
  const confirm = useMutation({
    mutationFn: () => api.post(`/sales-actions/${actionId}/confirm-stay`, { stay_name: name || null }).then(r => r.data),
    onSuccess: () => { toast({ variant: "success", title: "Stay confirmed", description: "You can send the quote now." }); qc.invalidateQueries({ queryKey: ["sales-actions"] }); },
    onError: e => toast({ variant: "error", title: "Couldn't confirm", description: errorText(e) }),
  });
  return (
    <div className="mt-2.5 flex flex-wrap items-end gap-2 rounded-[10px] bg-[var(--haip-status-warning-bg)] p-3">
      <label className="min-w-0 flex-1 text-[13px] font-semibold text-[var(--haip-fg-2)]">
        Where do they stay overnight? (optional)
        <input value={name} onChange={e => setName(e.target.value)} maxLength={120} placeholder="e.g. Riverside camp, Kabini"
          className="mt-1 block h-11 w-full rounded-[10px] border border-[var(--haip-border)] bg-card px-3 text-[16px] font-normal text-[var(--haip-fg)] focus-visible:outline-2 focus-visible:outline-primary md:h-9 md:text-[14px]" />
      </label>
      <button type="button" className={cn(sbtn, "max-md:h-11")} disabled={confirm.isPending} onClick={() => confirm.mutate()}>
        {confirm.isPending ? <Loader2 size={14} className="animate-spin" /> : "I've confirmed the stay"}
      </button>
    </div>
  );
}

export function SalesActionCard({ conversationId, inquiryId, className }: { conversationId?: string | null; inquiryId?: string | null; className?: string }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const params = inquiryId ? { inquiry_id: inquiryId, status: "pending" } : { conversation_id: conversationId, status: "pending" };
  const key = ["sales-actions", inquiryId ?? null, conversationId ?? null];
  const { data, isPending, isError } = useQuery<SalesAction[]>({
    queryKey: key,
    queryFn: () => api.get("/sales-actions", { params }).then(r => r.data),
    enabled: Boolean(inquiryId || conversationId),
    retry: (n, e) => (e as { response?: { status?: number } })?.response?.status !== 403 && n < 1,
  });
  const decide = useMutation({
    mutationFn: ({ id, verb }: { id: string; verb: "approve" | "reject" }) => api.post(`/sales-actions/${id}/${verb}`).then(r => r.data),
    onSuccess: (_d, v) => {
      toast({ variant: "success", title: v.verb === "approve" ? "Quote and payment link sent" : "Quote dismissed" });
      qc.invalidateQueries({ queryKey: ["sales-actions"] });
      qc.invalidateQueries({ queryKey: ["quotes"] });
    },
    onError: e => {
      toast({ variant: "error", title: "Not sent", description: errorText(e) });
      qc.invalidateQueries({ queryKey: ["sales-actions"] });
    },
  });

  if (isPending || isError || !data?.length) return null;          // only shown when something waits for a person

  const big = "max-md:h-11 max-md:flex-1";        // phones: the two main buttons share the row, 44px high
  return (
    <div className={className ?? "space-y-2 px-3 pt-2 sm:px-4"}>
      {data.map(a => {
        const blockers = a.readiness?.blockers ?? [];
        const busy = decide.isPending && decide.variables?.id === a.id;
        const holds = a.hold_reasons.filter(r => !blockers.some(b => b.message === r));
        const meta = ["Prepared by HAIP", a.summary.quote_number, "nothing sent yet"].filter(Boolean).join(" · ");
        return (
          <section key={a.id} aria-label="Quote prepared by HAIP"
            className="@container min-w-0 rounded-xl border border-[var(--haip-status-warning-fg)] bg-card px-3.5 py-3 text-[var(--haip-fg)]">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <Pill tone={blockers.length ? "late" : "soon"}>{blockers.length ? "Needs a fix before it can go" : "Quote waits for your OK"}</Pill>
              <span className="text-[12.5px] text-[var(--haip-fg-subtle)]">{meta}</span>
            </div>
            <div className={cn("mt-2 grid gap-3", a.summary.fallback && "@[540px]:grid-cols-2")}>
              <Option title={a.summary.fallback ? "Option 1" : undefined} o={a.summary} />
              {a.summary.fallback && <Option title="Option 2" o={a.summary.fallback} />}
            </div>
            {(blockers.length > 0 || holds.length > 0 || a.last_error) && (
              <ul className="mt-2 space-y-0.5 text-[13px]">
                {a.last_error && <li className="text-[var(--haip-accent-ink)]">Last try: {a.last_error}</li>}
                {blockers.map(b => <li key={b.code} className="text-[var(--haip-accent-ink)]">{b.message}</li>)}
                {holds.map(r => <li key={r} className="text-[var(--haip-fg-2)]">{r}</li>)}
              </ul>
            )}
            {a.can_decide && blockers.some(b => b.code === "stay_not_confirmed") && <ConfirmStay actionId={a.id} />}
            {a.can_decide ? (
              <div className="mt-2.5 flex flex-wrap gap-2">
                <button type="button" className={cn(pbtn, big)} disabled={busy || blockers.length > 0}
                  onClick={() => decide.mutate({ id: a.id, verb: "approve" })}>
                  {busy && decide.variables?.verb === "approve" ? <Loader2 size={14} className="animate-spin" /> : <><Send size={14} aria-hidden /> Send quote</>}
                </button>
                <button type="button" className={cn(sbtn, big)} disabled={busy} onClick={() => decide.mutate({ id: a.id, verb: "reject" })}>
                  Don’t send
                </button>
                <a className={gbtn} href="/dashboard/quotes">Open the quote builder</a>
              </div>
            ) : (
              <p className="mt-2 text-[13px] text-[var(--haip-fg-subtle)]">A teammate who can send quotes will review this.</p>
            )}
          </section>
        );
      })}
    </div>
  );
}
