"use client";
// "Is this a lead?" for a new number whose calls all went unanswered (backend call_lead_check, owner 14 Dec 2026). When
// someone spoke, the transcript and the AI read tell a guest from a supplier or a friend; when nobody did, there is nothing to
// read, so the agent decides. Until they do, the person counts as a lead. The answer is the person's contact type
// (PUT /leads/{id}/contact-type): guest = a lead; vendor / other = off every lead list. Undo = the lead page's "Who it is".
// `NumberCheckCard` = one question (lead page); `NumberChecksPanel` = My day's list (renders nothing when there is none).
import Link from "next/link";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import api from "@/lib/api";
import { timeAgo } from "@/lib/utils";
import { useToast } from "@/components/ui/toast";
import { Card, CardBody } from "@/components/ui/kit";

export type NumberCheck = {
  guest_id?: string;
  inquiry_id?: string;
  name?: string | null;
  number_end?: string | null;
  direction: "inbound" | "outbound" | string;
  last_call_at: string | null;
  calls: number;
};

/** "You called, no one picked up · 2h ago" / "They called, nobody answered · 5m ago" (3 calls). */
export function numberCheckLine(c: NumberCheck): string {
  const what = c.direction === "outbound" ? "You called, no one picked up" : "They called, nobody answered";
  const times = c.calls > 1 ? ` (${c.calls} calls)` : "";
  return `${what}${times} · ${timeAgo(c.last_call_at)}`;
}

/** Who to call them: their name, else the last 4 digits (never the whole number on a list). */
export function numberCheckWho(c: NumberCheck): string {
  return c.name || (c.number_end ? `Number ending ${c.number_end}` : "A new number");
}

function useAnswer(inquiryId: string) {
  const qc = useQueryClient();
  const { toast } = useToast();
  return useMutation({
    mutationFn: (contact_type: "guest" | "vendor" | "other") => api.put(`/leads/${inquiryId}/contact-type`, { contact_type }),
    onSuccess: (_d, t) => {
      for (const key of [["lead", inquiryId], ["leads"], ["number-checks"], ["work-queue"]]) qc.invalidateQueries({ queryKey: key });
      toast(t === "guest"
        ? { title: "Kept as a lead" }
        : { title: "Taken off the leads", description: "Change it any time on the lead under Who it is." });
    },
    onError: () => toast({ variant: "error", title: "Not saved", description: "Check your connection and try again." }),
  });
}

const btn = "min-h-11 rounded-lg px-3 text-[13.5px] font-semibold disabled:opacity-60 sm:min-h-8";

/** The two answers. "Not a lead" asks who it is, so a supplier and a wrong number are told apart. */
function Answers({ inquiryId }: { inquiryId: string }) {
  const answer = useAnswer(inquiryId);
  const [why, setWhy] = useState(false);
  const busy = answer.isPending;
  if (why) {
    return (
      <span className="flex flex-wrap items-center gap-1.5">
        <span className="text-[13px] font-semibold">Who is it?</span>
        <button type="button" disabled={busy} onClick={() => answer.mutate("vendor")} className={`${btn} bg-[var(--haip-card)] text-[var(--haip-fg)]`}>A supplier or business</button>
        <button type="button" disabled={busy} onClick={() => answer.mutate("other")} className={`${btn} bg-[var(--haip-card)] text-[var(--haip-fg)]`}>Someone else</button>
        <button type="button" disabled={busy} onClick={() => setWhy(false)} className={btn}>Back</button>
      </span>
    );
  }
  return (
    <span className="flex flex-wrap gap-1.5">
      <button type="button" disabled={busy} onClick={() => answer.mutate("guest")} className={`${btn} bg-primary text-primary-foreground`}>Yes, a lead</button>
      <button type="button" disabled={busy} onClick={() => setWhy(true)} className={`${btn} bg-[var(--haip-card)] text-[var(--haip-fg)]`}>Not a lead</button>
    </span>
  );
}

/** Lead page: this person's question, or nothing. */
export function NumberCheckCard({ inquiryId, check, canEdit }: { inquiryId: string; check?: NumberCheck | null; canEdit: boolean }) {
  if (!check) return null;
  return (
    <div role="status" className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-[var(--haip-border)] bg-[var(--haip-accent-light)] px-3 py-2 text-[13.5px] text-[var(--haip-accent-ink)]">
      <p className="min-w-0 flex-1 basis-56">
        <span className="font-semibold">Is this a lead?</span> {numberCheckLine(check)}, so there is no call to read.
        {" "}Until someone decides, it counts as a lead.
      </p>
      {canEdit && <Answers inquiryId={inquiryId} />}
    </div>
  );
}

const noRetryOn403 = (n: number, e: unknown) => (e as { response?: { status?: number } })?.response?.status !== 403 && n < 1;

/** My day: every new number waiting for an answer (scoped like the queue: mine, or the team). */
export function NumberChecksPanel({ mineOnly = false }: { mineOnly?: boolean }) {
  const { data, isError, refetch } = useQuery<{ count: number; items: NumberCheck[] }>({
    queryKey: ["number-checks", mineOnly ? "mine" : "team"],
    queryFn: () => api.get("/work-queue/number-checks", { params: mineOnly ? { mine_only: true } : {} }).then(r => r.data),
    staleTime: 15_000,
    refetchInterval: 60_000,
    retry: noRetryOn403,
  });
  if (isError) {
    return (
      <Card><CardBody className="flex flex-wrap items-center gap-2 text-sm text-[var(--haip-fg-subtle)]">
        Couldn&apos;t load the new numbers to check. <button type="button" className="min-h-11 font-semibold text-primary underline sm:min-h-0" onClick={() => refetch()}>Try again</button>
      </CardBody></Card>
    );
  }
  const items = data?.items ?? [];
  if (!items.length) return null;
  const shown = items.slice(0, 5);
  return (
    <section aria-labelledby="number-checks-heading" className="space-y-2">
      <div>
        <h2 id="number-checks-heading" className="text-sm font-semibold text-[var(--haip-fg)]">Is this a lead? ({data?.count ?? items.length})</h2>
        <p className="text-[13px] text-[var(--haip-fg-subtle)]">New numbers nobody spoke to. Until you decide, they count as leads.</p>
      </div>
      <Card>
        <ul className="divide-y divide-[var(--haip-border)]">
          {shown.map(c => (
            <li key={c.guest_id ?? c.inquiry_id} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2.5">
              <div className="min-w-0 flex-1 basis-48">
                <Link href={`/dashboard/leads/${c.inquiry_id}`} className="block truncate font-semibold text-[var(--haip-fg)] hover:underline">{numberCheckWho(c)}</Link>
                <p className="truncate text-[13px] text-[var(--haip-fg-2)]">{numberCheckLine(c)}</p>
              </div>
              {c.inquiry_id && <Answers inquiryId={c.inquiry_id} />}
            </li>
          ))}
        </ul>
        {items.length > shown.length && (
          <p className="border-t border-[var(--haip-border)] px-3 py-2 text-[13px] text-[var(--haip-fg-subtle)]">
            {items.length - shown.length} more. Answer these and the next ones show here.
          </p>
        )}
      </Card>
    </section>
  );
}
