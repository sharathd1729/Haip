"use client";
// Calls tab inside the Inbox (Dec 2026). Three lists over the last 7 days, picked from one thin line (a bottom sheet, the
// phone rule): To call back (missed calls and "call me back" calls, Not yet first), Called back, Needs wrap-up, All.
// "Called back" = a connected call with the same guest within 24 hours, either direction (backend call_callback_service).
// Call back offers My phone / Office line (ContactChoice). Tapping a row opens the call; the full log stays at /dashboard/calls.
import { useRef, useState, type ReactNode } from "react";
import { usePhoneTopHide } from "@/hooks/usePhoneTopHide";
import Link from "next/link";
import { useMutation, useQuery } from "@tanstack/react-query";
import api from "@/lib/api";
import { Check, ChevronDown, Phone, PhoneIncoming, PhoneMissed, PhoneOutgoing } from "@/lib/icons";
import { cn } from "@/lib/utils";
import { shortAgo } from "@/lib/waitText";
import { useToast } from "@/components/ui/toast";
import { Skeleton } from "@/components/ui/skeleton";
import { BottomSheet, CompactRow, EmptyState, RowAction, RowList } from "@/components/ui/kit";
import { useContactChoice } from "@/components/contact/ContactChoice";
import { OUTCOMES } from "@/components/calls/CallDetailPanel";
import { fmt, type CallItem } from "@/components/calls/CallListParts";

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

const pickCls = (on: boolean) => cn(
  "flex min-h-11 w-full cursor-pointer items-center justify-between gap-2 rounded-xl border px-3 text-left text-[14.5px] font-semibold text-[var(--haip-fg)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50",
  on ? "border-primary bg-[var(--haip-primary-tint)]" : "border-[var(--haip-border)] bg-[var(--haip-card)]");

function DirectionMark({ call }: { call: InboxCall }) {
  const Icon = call.is_missed ? PhoneMissed : call.direction === "outbound" ? PhoneOutgoing : PhoneIncoming;
  return (
    <span aria-hidden className={cn("flex size-10 shrink-0 items-center justify-center rounded-full",
      call.is_missed ? "bg-[var(--haip-status-danger-bg)] text-[var(--haip-status-danger-fg)]" : "bg-[var(--haip-dom-call-bg)] text-[var(--haip-dom-call-ink)]")}>
      <Icon size={17} />
    </span>
  );
}

function CallLine({ call, view, selected, onSelect, onOffice }: {
  call: InboxCall; view: CallsView; selected: boolean; onSelect: () => void; onOffice: (phone: string) => void;
}) {
  const name = call.guest_name || call.guest_phone || "Unknown caller";
  const choice = useContactChoice({ kind: "call", inquiryId: "", name, canReveal: false, phone: call.guest_phone, onOffice: () => onOffice(call.guest_phone) });
  const outcome = OUTCOMES.find(o => o.value === call.disposition)?.label;
  const why = call.is_missed ? `Missed${(call.repeat ?? 1) > 1 ? ` ×${call.repeat}` : ""}`
    : call.asked_callback ? "Asked for a call back"
    : [outcome, call.duration_seconds > 0 ? fmt(call.duration_seconds) : null, call.agent_name].filter(Boolean).join(" · ") || "Answered";
  const due = view === "not_yet" || (view !== "called_back" && call.called_back === false);
  const meta: { text?: string; tone: "danger" | "success" | "highlight" | "neutral" } =
    view === "not_yet" ? { text: "Not yet", tone: "danger" }
    : view === "called_back" ? { text: "Called back", tone: "success" }
    : call.needs_wrap_up ? { text: "Wrap-up", tone: "highlight" } : { tone: "neutral" };
  return (
    <>
      <CompactRow onClick={onSelect} selected={selected} label={`${name}, open call`}
        avatar={<DirectionMark call={call} />} title={name} subtitle={why}
        meta={meta.text} metaTone={meta.tone} metaSub={shortAgo(call.created_at || call.started_at || "")}
        actions={due && call.guest_phone ? <RowAction icon={Phone} primary label={`Call ${name} back`} onClick={choice.start} /> : undefined} />
      {choice.sheet}
    </>
  );
}

export function InboxCallsList({ view, onViewChange, counts, activeCallId, onSelect, header }: {
  view: CallsView; onViewChange: (v: CallsView) => void;
  counts?: { to_call_back?: number; needs_wrap_up?: number };
  activeCallId: string | null; onSelect: (call: CallItem) => void;
  /** Folder control (desktop tabs, or the phone header row), shown above the list. */
  header: ReactNode;
}) {
  const { toast } = useToast();
  const [picking, setPicking] = useState(false);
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
  const countOf = (v: CallsView) => v === "not_yet" ? counts?.to_call_back : v === "needs_wrap_up" ? counts?.needs_wrap_up : undefined;
  const items = q.data?.items ?? [];

  return (
    <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
      {/* sticky on every width; on phones it also hides on scroll down (usePhoneTopHide, .haip-phone-row) */}
      <div className="haip-phone-row sticky top-0 z-10 grid gap-2 border-b border-[var(--haip-border)] bg-card px-4 pb-1.5 pt-[max(0.75rem,env(safe-area-inset-top))] md:px-3">
        {header}
        <button type="button" onClick={() => setPicking(true)} aria-haspopup="dialog"
          className="flex min-h-8 cursor-pointer items-center gap-1 self-start rounded-lg text-left text-[13px] font-semibold text-[var(--haip-fg-2)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50">
          <span>{current.label}</span>
          {q.data && <span className="tabular-nums text-[var(--haip-fg-subtle)]">· {q.data.total}</span>}
          <span className="text-[var(--haip-fg-subtle)]">· last 7 days</span>
          <ChevronDown size={14} aria-hidden className="text-[var(--haip-fg-subtle)]" />
        </button>
      </div>
      <div className="px-4 pb-6 pt-3 md:px-3">
        {q.isLoading ? (
          <div className="grid gap-1.5" aria-busy="true" aria-label="Loading calls">{[0, 1, 2, 3, 4].map(i => <Skeleton key={i} className="h-[64px] rounded-xl" />)}</div>
        ) : q.isError ? (
          <div className="haip-card"><EmptyState title="Couldn't load calls" hint="Check your connection, then try again."
            action={<button type="button" onClick={() => q.refetch()} className="haip-btn-secondary min-h-11 cursor-pointer px-4">Try again</button>} /></div>
        ) : items.length === 0 ? (
          <div className="haip-card"><EmptyState title={current.empty.title} hint={current.empty.hint} /></div>
        ) : (
          <RowList label={current.label}>
            {items.map(c => (
              <CallLine key={c.id} call={c} view={view} selected={c.id === activeCallId} onSelect={() => onSelect(c)}
                onOffice={phone => officeCall.mutate(phone)} />
            ))}
          </RowList>
        )}
        {q.data && q.data.total > items.length && (
          <p className="mt-3 text-center text-[12.5px] text-[var(--haip-fg-subtle)]">Showing the newest {items.length} of {q.data.total}.</p>
        )}
        <Link href="/dashboard/calls" className="mt-3 flex min-h-11 items-center justify-center rounded-xl text-[13.5px] font-semibold text-primary hover:underline">
          Open the full call log
        </Link>
      </div>

      <BottomSheet open={picking} onOpenChange={setPicking} title="Which calls" description="From the last 7 days.">
        <div role="radiogroup" aria-label="Which calls" className="grid gap-1.5">
          {VIEWS.map(v => (
            <button key={v.value} type="button" role="radio" aria-checked={view === v.value} className={pickCls(view === v.value)}
              onClick={() => { onViewChange(v.value); setPicking(false); }}>
              <span className="truncate">{v.label}</span>
              <span className="flex shrink-0 items-center gap-2 text-[13px] tabular-nums text-[var(--haip-fg-subtle)]">
                {countOf(v.value) ?? ""}{view === v.value && <Check size={16} className="text-primary" aria-hidden />}
              </span>
            </button>
          ))}
        </div>
      </BottomSheet>
    </div>
  );
}
