"use client";
// The AI's open questions to the team. `ConsultsPanel` = My day (every open consult, with loading / error states; renders nothing
// when there is none, the queue below has its own empty state). `ConsultBanner` = the Inbox thread (this conversation's open
// consult only). Both refresh every 30 s; a push / WhatsApp alert deep-links here with ?consult=.
// The banner sits above the chat in the Inbox's banner strip (Inbox mockup, 13 Dec 2026), which caps its height and scrolls so
// the thread stays readable; the card shows open and folds to a one-line bar when the person wants the room.
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import api from "@/lib/api";
import { ChevronDown } from "@/lib/icons";
import { cn } from "@/lib/utils";
import { Card, CardBody } from "@/components/ui/kit";
import { eyebrow, Pill } from "@/components/inbox/inboxUi";
import { Skeleton } from "@/components/ui/skeleton";
import { ConsultCard, type Consult } from "./ConsultCard";

const noRetryOn403 = (n: number, e: unknown) => (e as { response?: { status?: number } })?.response?.status !== 403 && n < 1;

export function ConsultsPanel() {
  const { data, isPending, isError, refetch } = useQuery<Consult[]>({
    queryKey: ["consults", "open"],
    queryFn: () => api.get("/consults", { params: { status: "open" } }).then(r => r.data),
    refetchInterval: 30_000,
    retry: noRetryOn403,
  });
  if (isPending) return <Skeleton className="h-24 w-full rounded-2xl" />;
  if (isError) {
    return (
      <Card><CardBody className="flex flex-wrap items-center gap-2 text-sm text-[var(--haip-fg-subtle)]">
        Couldn't load the AI's questions. <button type="button" className="font-semibold text-primary underline" onClick={() => refetch()}>Try again</button>
      </CardBody></Card>
    );
  }
  if (!data?.length) return null;
  return (
    <section aria-labelledby="consults-heading" className="space-y-2">
      <h2 id="consults-heading" className="text-sm font-semibold text-[var(--haip-fg)]">
        HAIP is asking you ({data.length})
      </h2>
      <div className="grid gap-2 lg:grid-cols-2">
        {data.map(c => <ConsultCard key={c.id} consult={c} compact />)}
      </div>
    </section>
  );
}

export function ConsultBanner({ conversationId, className }: { conversationId: string | null; className?: string }) {
  const { data } = useQuery<Consult[]>({
    queryKey: ["consults", "conversation", conversationId],
    queryFn: () => api.get("/consults", { params: { status: "open", conversation_id: conversationId } }).then(r => r.data),
    enabled: Boolean(conversationId),
    refetchInterval: 30_000,
    retry: noRetryOn403,
  });
  if (!data?.length) return null;                 // nothing waiting on this thread (or no access): no banner
  return <div className={className ?? "space-y-2"}>{data.map(c => <CollapsibleConsult key={c.id} consult={c} />)}</div>;
}

function CollapsibleConsult({ consult: c }: { consult: Consult }) {
  const [open, setOpen] = useState(true);
  const panelId = `consult-${c.id}`;
  if (open) {
    return (
      <div id={panelId}>
        <ConsultCard consult={c} onHide={() => setOpen(false)} />
      </div>
    );
  }
  return (
    <button type="button" aria-expanded={false} onClick={() => setOpen(true)}
      className="flex min-h-11 w-full cursor-pointer items-center gap-2 rounded-xl bg-[var(--haip-status-info-bg)] px-3.5 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
      <span className={cn(eyebrow, "shrink-0 text-[var(--haip-status-info-fg)]")}>HAIP asked you</span>
      <span className="min-w-0 flex-1 truncate text-[13.5px] text-[var(--haip-fg)]">
        <span className="font-semibold">{c.guest_name} asked:</span> “{c.question}”
      </span>
      {c.overdue && <Pill tone="late">Overdue</Pill>}
      <ChevronDown aria-hidden size={15} className="shrink-0 text-[var(--haip-fg-subtle)]" />
    </button>
  );
}
