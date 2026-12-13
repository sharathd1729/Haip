"use client";
// Calls folder inside the Inbox (mockup claude.ai/artifact/QWAms1yEpabvrc65PMGSZZ). Four lists over the last 7 days, picked
// from one strip of tabs: To call back (missed calls and "call me back" calls, Not yet first), Called back, Needs wrap-up, All.
// "Called back" = a connected call with the same guest within 24 hours, either direction (backend call_callback_service).
// The round call button offers My phone / Office line (ContactChoice). Tapping a row opens the call; the full log stays at
// /dashboard/calls.
import { useRef, type ReactNode } from "react";
import { usePhoneTopHide } from "@/hooks/usePhoneTopHide";
import Link from "next/link";
import { useMutation, useQuery } from "@tanstack/react-query";
import api from "@/lib/api";
import { Phone, PhoneIncoming, PhoneMissed, PhoneOutgoing, RefreshCw } from "@/lib/icons";
import { cn } from "@/lib/utils";
import { shortAgo } from "@/lib/waitText";
import { useIsPhone } from "@/lib/useIsPhone";
import { useToast } from "@/components/ui/toast";
import { useContactChoice } from "@/components/contact/ContactChoice";
import { OUTCOMES } from "@/components/calls/CallDetailPanel";
import { fmt, type CallItem } from "@/components/calls/CallListParts";
import { sbtn } from "./inboxUi";

export type CallsView = "not_yet" | "called_back" | "needs_wrap_up" | "all";
interface InboxCall extends CallItem { asked_callback?: boolean }

const VIEWS: { value: CallsView; label: string; empty: { title: string; hint: string } }[] = [
  { value: "not_yet", label: "To call back", empty: { title: "Nobody is waiting for a call back", hint: "Missed calls and guests who asked for a call back show here." } },
  { value: "called_back", label: "Called back", empty: { title: "No call backs yet", hint: "A call that reached the guest within 24 hours counts as called back." } },
  { value: "needs_wrap_up", label: "Needs wrap-up", empty: { title: "Every answered call is wrapped up", hint: "Answered calls nobody has noted an outcome for show here." } },
  { value: "all", label: "All calls", empty: { title: "No calls in the last 7 days", hint: "Calls through the office line and the calls app show here." } },
];

function params(v: CallsView): Record<string, string | number> {
  const base = { date_preset: "last_7d", limit: 50 };
  if (v === "not_yet" || v === "called_back") return { ...base, view: "to_call_back", callback_state: v };
  if (v === "needs_wrap_up") return { ...base, view: "needs_wrap_up" };
  return base;
}

function CallLine({ call, view, selected, phone, onSelect, onOffice }: {
  call: InboxCall; view: CallsView; selected: boolean; phone: boolean; onSelect: () => void; onOffice: (phone: string) => void;
}) {
  const name = call.guest_name || call.guest_phone || "Unknown caller";
  const choice = useContactChoice({ kind: "call", inquiryId: "", name, canReveal: false, phone: call.guest_phone, onOffice: () => onOffice(call.guest_phone) });
  const outcome = OUTCOMES.find(o => o.value === call.disposition)?.label;
  const why = call.is_missed ? `Missed${(call.repeat ?? 1) > 1 ? ` ×${call.repeat}` : ""}`
    : call.asked_callback ? "Asked for a call back"
    : [outcome, call.duration_seconds > 0 ? fmt(call.duration_seconds) : null, call.agent_name].filter(Boolean).join(" · ") || "Answered";
  const due = view === "not_yet" || (view !== "called_back" && call.called_back === false);
  const Icon = call.is_missed ? PhoneMissed : call.direction === "outbound" ? PhoneOutgoing : PhoneIncoming;
  const tag = view === "called_back" ? "Called back" : view !== "not_yet" && call.needs_wrap_up ? "Wrap-up" : null;
  return (
    <div className={cn("relative border-b border-[var(--haip-border)]", selected ? "bg-[var(--haip-status-info-bg)]" : "hover:bg-muted active:bg-muted")}>
      <button type="button" onClick={onSelect} aria-label={`${name}, open call`} aria-current={selected ? "true" : undefined}
        className={cn("flex w-full cursor-pointer items-center gap-3 text-left text-[var(--haip-fg)] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary",
          phone ? "py-3 pl-4 pr-[68px]" : "py-3 pl-4 pr-16")}>
        <span aria-hidden className={cn("flex shrink-0 items-center justify-center rounded-full", phone ? "size-10" : "size-9",
          call.is_missed ? "bg-[var(--haip-accent-light)] text-[var(--haip-accent-ink)]" : "bg-[var(--haip-status-info-bg)] text-[var(--haip-status-info-fg)]")}>
          <Icon size={phone ? 17 : 16} />
        </span>
        <span className="min-w-0 flex-1">
          <span className={cn("block truncate font-semibold", phone ? "text-[15.5px]" : "text-[14.5px]")}>{name}</span>
          <span className={cn("mt-0.5 flex min-w-0 items-center gap-1.5", phone ? "text-[13.5px]" : "text-[13px]")}>
            <span className={cn("truncate", call.is_missed ? "text-[var(--haip-accent-ink)]" : "text-[var(--haip-fg-subtle)]")}>{why}</span>
            {due && call.guest_phone && <span className="shrink-0 text-[var(--haip-fg-subtle)]">· {shortAgo(call.created_at || call.started_at || "")}</span>}
            {tag && <span className={cn("inline-flex h-5 shrink-0 items-center rounded-full px-1.5 text-[11.5px] font-bold",
              tag === "Wrap-up" ? "bg-[var(--haip-accent-light)] text-[var(--haip-accent-ink)]" : "bg-[var(--haip-status-success-bg)] text-[var(--haip-status-success-fg)]")}>{tag}</span>}
          </span>
        </span>
        {!(due && call.guest_phone) && <span className="shrink-0 text-[12px] text-[var(--haip-fg-subtle)]">{shortAgo(call.created_at || call.started_at || "")}</span>}
      </button>
      {due && call.guest_phone && (
        <>
          <button type="button" onClick={choice.start} aria-label={`Call ${name} back`} title="Call back"
            className={cn("absolute right-3 top-1/2 flex -translate-y-1/2 cursor-pointer items-center justify-center rounded-full border border-[var(--haip-border)] bg-card text-[var(--haip-status-info-fg)] hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary",
              phone ? "size-11" : "size-10 pointer-coarse:size-11")}>
            <Phone size={phone ? 18 : 16} aria-hidden />
          </button>
        </>
      )}
      {choice.sheet}
    </div>
  );
}

export function InboxCallsList({ view, onViewChange, counts, activeCallId, onSelect, header }: {
  view: CallsView; onViewChange: (v: CallsView) => void;
  counts?: { to_call_back?: number; needs_wrap_up?: number };
  activeCallId: string | null; onSelect: (call: CallItem) => void;
  /** List top (desktop title + folder strip, or the phone search row), shown above the call tabs. */
  header: ReactNode;
}) {
  const { toast } = useToast();
  const phone = useIsPhone();
  const scroller = useRef<HTMLDivElement>(null);
  usePhoneTopHide(scroller);
  const q = useQuery<{ total: number; items: InboxCall[] }>({
    queryKey: ["inbox-calls", view], queryFn: () => api.get("/calls", { params: params(view) }).then(r => r.data), staleTime: 30_000,
  });
  const officeCall = useMutation({
    mutationFn: (guest_number: string) => api.post("/calls/click-to-call", { guest_number }),
    onSuccess: () => toast({ variant: "success", title: "Calling", description: "Your phone rings first, then the guest." }),
    onError: (e: unknown) => {
      const msg = (e as { response?: { data?: { detail?: string } } })?.response?.data?.detail;
      toast({ variant: "error", title: "Couldn't start the call", description: typeof msg === "string" ? msg : "Try again, or use My phone." });
    },
  });
  const current = VIEWS.find(v => v.value === view)!;
  const countOf = (v: CallsView) => v === "not_yet" ? counts?.to_call_back : v === "needs_wrap_up" ? counts?.needs_wrap_up : v === view ? q.data?.total : undefined;
  const items = q.data?.items ?? [];

  return (
    <div ref={scroller} className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain bg-card">
      <div className="haip-phone-row sticky top-0 z-10 bg-card">
        {header}
        <div role="tablist" aria-label="Calls"
          className={cn("flex gap-1 overflow-x-auto border-b border-[var(--haip-border)] [scrollbar-width:none] [mask-image:linear-gradient(to_right,black_calc(100%-36px),transparent)] [&::-webkit-scrollbar]:hidden",
            phone ? "gap-1.5 py-2.5 pl-4 pr-10" : "pb-2.5 pl-3 pr-10")}>
          {VIEWS.map(v => {
            const on = v.value === view;
            const n = countOf(v.value);
            return (
              <button key={v.value} type="button" role="tab" aria-selected={on} onClick={() => onViewChange(v.value)}
                className={cn("shrink-0 cursor-pointer whitespace-nowrap font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary",
                  phone
                    ? cn("h-10 rounded-full border px-3.5 text-[14px]", on ? "border-primary bg-primary text-primary-foreground" : "border-[var(--haip-border)] bg-card text-[var(--haip-fg)]")
                    : cn("h-8 rounded-lg px-2.5 text-[13px] pointer-coarse:h-11", on ? "bg-[var(--haip-status-info-bg)] text-[var(--haip-status-info-fg)]" : "text-[var(--haip-fg-2)] hover:bg-muted"))}>
                {v.label}{n != null && <span className={cn("ml-1 tabular-nums", on ? (phone ? "text-primary-foreground" : "text-[var(--haip-status-info-fg)]") : "text-[var(--haip-fg-subtle)]")}>{n}</span>}
              </button>
            );
          })}
        </div>
      </div>
      <div className="flex-1">
        {q.isLoading ? (
          <div role="status" aria-busy="true" aria-label="Loading calls">
            {[0, 1, 2, 3, 4].map(i => (
              <div key={i} className="flex items-center gap-3 border-b border-[var(--haip-border)] px-4 py-3.5">
                <span className="size-9 shrink-0 rounded-full bg-muted" />
                <span className="flex flex-1 flex-col gap-2"><span className="h-[11px] w-1/2 rounded-md bg-muted" /><span className="h-2.5 w-1/3 rounded-md bg-muted" /></span>
              </div>
            ))}
          </div>
        ) : q.isError ? (
          <div role="alert" className="m-4 flex flex-col items-start gap-2.5 rounded-xl bg-[var(--haip-accent-light)] p-4">
            <p className="text-[14px] font-bold text-[var(--haip-fg)]">Couldn&apos;t load calls</p>
            <p className="text-[13px] leading-[1.45] text-[var(--haip-fg-2)]">Check your connection, then try again.</p>
            <button type="button" onClick={() => q.refetch()} className={sbtn}><RefreshCw size={15} aria-hidden /> Try again</button>
          </div>
        ) : items.length === 0 ? (
          <div className="flex flex-col items-center gap-2.5 px-6 py-10 text-center">
            <span aria-hidden className="flex size-12 items-center justify-center rounded-full bg-[var(--haip-status-info-bg)] text-[var(--haip-status-info-fg)]"><Phone size={20} /></span>
            <p className="text-[15px] font-bold text-[var(--haip-fg)]">{current.empty.title}</p>
            <p className="max-w-[260px] text-[13.5px] leading-normal text-[var(--haip-fg-subtle)]">{current.empty.hint}</p>
          </div>
        ) : (
          <div role="list" aria-label={current.label}>
            {items.map(c => (
              <div role="listitem" key={c.id}>
                <CallLine call={c} view={view} phone={phone} selected={c.id === activeCallId} onSelect={() => onSelect(c)}
                  onOffice={num => officeCall.mutate(num)} />
              </div>
            ))}
          </div>
        )}
        {q.data && q.data.total > items.length && (
          <p className="mt-3 text-center text-[12.5px] text-[var(--haip-fg-subtle)]">Showing the newest {items.length} of {q.data.total}.</p>
        )}
        <Link href="/dashboard/calls" className="flex min-h-12 items-center justify-center text-[13.5px] font-semibold text-[var(--haip-status-info-fg)] hover:underline">
          Open the full call log
        </Link>
      </div>
    </div>
  );
}
