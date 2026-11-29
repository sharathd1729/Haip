"use client";
// The rate calculator (docs: quote-simple mock-up). ONE component used two ways: inline on /dashboard/quotes, and inside the
// "Send quote" sheet opened from anywhere (QuoteSheetProvider), prefilled from the lead / chat / call / number it was opened on.
// The server prices every change (POST /quote-calculator/price, debounced) and returns the exact WhatsApp text; Copy, Send and
// Save re-price on the server and save the quote to the lead (POST /quote-calculator/quotes).
import { useEffect, useMemo, useState } from "react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, ChevronDown, ChevronUp, Copy, Loader2, UserPlus } from "@/lib/icons";
import api from "@/lib/api";
import { cn } from "@/lib/utils";
import { useToast } from "@/components/ui/toast";
import { Skeleton } from "@/components/ui/skeleton";
import { BottomSheet, Card, EmptyState } from "@/components/ui/kit";
import { ChannelIcon } from "@/components/inbox/ChannelIcon";
import { GuestAvatar } from "@/components/crm/GuestAvatar";
import { contactHref, openContact } from "@/components/contact/ContactChoice";
import { apiProblems } from "../ui";
import { AddonsCard, TaxCard } from "./AddonsCard";
import { PricePart, QuotePanel, SendPart, type QuoteAction } from "./QuotePanel";
import { SendTo } from "./SendTo";
import { TripCard } from "./TripCard";
import { useDebounced } from "./useDebounced";
import { useWide } from "./useWide";
import { actionGate, applyTrip, copyText, defaultForm, fromLine, money, toPayload, withoutPayLine } from "./calcHelpers";
import type { CalcContext, CalcForm, CalcSetup, LeadRow, PriceResult, QuoteOpenArgs, Receipt } from "./types";

/** React Query keys the opening list / card / thread read: refreshed after a quote is saved. */
export const REFRESH_KEYS = ["leads", "lead", "lead-detail", "work-queue", "conversation", "conversations", "calls"];

function hasTarget(a?: QuoteOpenArgs): boolean {
  return !!(a && (a.inquiryId || a.guestId || a.conversationId || a.callId || a.phone));
}

export function QuoteCalculator({ args, onHeader, inSheet = false }: {
  args?: QuoteOpenArgs;
  /** Opened in the "Send quote" sheet (it covers the app's bottom bar, so the phone's total bar sits at the very bottom). */
  inSheet?: boolean;
  /** The sheet shows "Quote for <name>" and the "Opened from ..." line in its own header. */
  onHeader?: (h: { title: string; from: string }) => void;
}) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const setup = useQuery<CalcSetup>({ queryKey: ["quote-calc-setup"], queryFn: () => api.get("/quote-calculator/setup").then(r => r.data), retry: 1, staleTime: 60_000 });
  const wantsCtx = hasTarget(args);
  const ctx = useQuery<CalcContext>({
    queryKey: ["quote-calc-context", args?.inquiryId, args?.guestId, args?.conversationId, args?.callId, args?.phone],
    queryFn: () => api.get("/quote-calculator/context", { params: {
      inquiry_id: args?.inquiryId || undefined, guest_id: args?.guestId || undefined, conversation_id: args?.conversationId || undefined,
      call_id: args?.callId || undefined, phone: args?.phone || undefined,
    } }).then(r => r.data),
    enabled: wantsCtx, retry: 0, staleTime: 0,
  });

  const [form, setForm] = useState<CalcForm | null>(null);
  const [lead, setLead] = useState<LeadRow | null>(null);
  const [receipt, setReceipt] = useState<{ r: Receipt; lead: LeadRow | null } | null>(null);
  const [copied, setCopied] = useState<boolean | null>(null);
  const [acting, setActing] = useState<QuoteAction | null>(null);
  const wide = useWide();                                   // a computer keeps the side card; a phone gets the bar + sheets
  const [sheet, setSheet] = useState<"price" | "send" | null>(null);
  // While the phone's total bar is up, the floating Ask button would sit on top of Send: it steps aside (globals.css).
  useEffect(() => {
    if (wide) return;
    document.documentElement.setAttribute("data-phone-bar", "");
    return () => document.documentElement.removeAttribute("data-phone-bar");
  }, [wide]);
  const ctxReady = !wantsCtx || ctx.isSuccess || ctx.isError;

  useEffect(() => {
    if (form || !setup.data || !ctxReady) return;
    setForm(applyTrip(defaultForm(setup.data), ctx.data?.trip, setup.data));
    setLead(ctx.data?.lead ?? null);
  }, [form, setup.data, ctxReady, ctx.data]);

  const set = (patch: Partial<CalcForm>) => {
    setReceipt(null);
    setForm(f => {
      if (!f) return f;
      const next = { ...f, ...patch };
      if (patch.inclusive !== undefined && patch.inclusive !== f.inclusive && f.overrideOn) next.overridePrice = "";   // re-suggest in the new basis
      return next;
    });
  };

  const payload = useMemo(() => (form ? toPayload(form, lead?.inquiry_id ?? null) : null), [form, lead]);
  const debounced = useDebounced(payload, 250);
  const price = useQuery<PriceResult>({
    queryKey: ["quote-calc-price", debounced],
    queryFn: () => api.post("/quote-calculator/price", debounced).then(r => r.data),
    enabled: !!debounced, placeholderData: keepPreviousData, retry: 1, staleTime: 30_000,
  });
  const result = payload ? price.data : undefined;
  const pricing = price.isFetching || JSON.stringify(payload) !== JSON.stringify(debounced);

  // "Change the price" starts from the suggested price, in the basis of the inclusive switch.
  useEffect(() => {
    if (form?.overrideOn && !form.overridePrice && result?.ok && !result.override && result.net) {
      setForm(f => (f ? { ...f, overridePrice: String(Math.round(Number(result.net))) } : f));
    }
  }, [form?.overrideOn, form?.overridePrice, result]);

  const name = lead?.guest_name || ctx.data?.guest_name || args?.name || null;
  const from = fromLine(args?.from, ctx.data, args?.name);
  useEffect(() => { onHeader?.({ title: name ? `Quote for ${name}` : "New quote", from }); }, [name, from, onHeader]);

  const save = useMutation({
    mutationFn: (action: "send" | "copy" | "save") => {
      const target = lead!.kind === "new_trip" ? { guest_id: lead!.guest_id, inquiry_id: null } : { inquiry_id: lead!.inquiry_id };
      return api.post("/quote-calculator/quotes", { ...payload, ...target, action }).then(r => r.data as Receipt);
    },
  });

  // My WhatsApp: the quote is saved as copied (so the lead, the stage and the follow-up are recorded exactly as for Copy),
  // then the agent's own WhatsApp opens on the guest's chat with the text typed in. The number comes from the lead's logged
  // reveal. A price that still needs the owner's OK never reaches here (the button is off).
  const sendMine = async () => {
    if (!lead || !payload || !result?.ok) return;
    const before = lead;
    setActing("mine");
    setCopied(null);
    try {
      const r = await save.mutateAsync("copy");
      setReceipt({ r, lead: before });
      setLead({ ...before, kind: "lead", open: true, inquiry_id: r.lead.inquiry_id, stage_label: r.stage.to,
        stage_category: r.stage.moved ? "valid" : before.stage_category, created: false, moves_to: null });
      REFRESH_KEYS.forEach(k => qc.invalidateQueries({ queryKey: [k] }));
      if (r.how === "pending_approval") { toast({ variant: "success", title: "Sent to the owner for OK" }); return; }
      let phone: string | null = null;
      try { phone = (await api.post(`/leads/${r.lead.inquiry_id}/contact/reveal`)).data?.phone ?? null; } catch { /* said below */ }
      if (!phone) {
        toast({ variant: "error", title: "Saved, but couldn't open your WhatsApp", description: "The number is not open to your role or is missing. Use Copy quote and paste it in the chat." });
        return;
      }
      toast({ variant: "success", title: "Quote saved. Opening your WhatsApp." });
      openContact("whatsapp", `${contactHref("whatsapp", phone)}?text=${encodeURIComponent(r.message_text)}`);
    } catch (e) {
      toast({ variant: "error", title: "Couldn't save the quote", description: apiProblems(e).message });
    } finally {
      setActing(null);
    }
  };

  const act = async (action: QuoteAction) => {
    if (!form || !payload || !result?.ok) return;
    if (action === "mine") return sendMine();
    setCopied(null);
    if (!lead) {
      if (action === "copy") {
        const ok = await copyText(withoutPayLine(result.message_text ?? ""));
        toast({ variant: ok ? "success" : "error", title: ok ? "Copied. Pick a lead to save this quote." : "Couldn't copy. Select the message and copy it." });
      }
      return;
    }
    const before = lead;
    setActing(action);
    const run = save.mutateAsync(action);
    const copying = action === "copy"
      ? copyText(run.then(r => (r.how === "pending_approval" ? Promise.reject(new Error("waiting")) : r.message_text)))
      : Promise.resolve(null);
    try {
      const r = await run;
      const didCopy = await copying;
      setCopied(action === "copy" && r.how === "copied" ? didCopy : null);
      setReceipt({ r, lead: before });
      setLead({ ...before, kind: "lead", open: true, inquiry_id: r.lead.inquiry_id, stage_label: r.stage.to,
        stage_category: r.stage.moved ? "valid" : before.stage_category, created: false, moves_to: null });
      REFRESH_KEYS.forEach(k => qc.invalidateQueries({ queryKey: [k] }));
      const title = r.how === "pending_approval" ? "Sent to the owner for OK" : r.how === "sent" ? "Quote sent on WhatsApp"
        : r.how === "copied" ? "Quote copied and saved" : action === "send" ? "Saved, not sent" : "Saved to the lead";
      toast({ variant: r.message?.status === "not_sent" ? "error" : "success", title, description: r.message?.status === "not_sent" ? r.message.message : undefined });
    } catch (e) {
      await copying.catch(() => null);
      const p = apiProblems(e);
      toast({ variant: "error", title: "Couldn't save the quote", description: p.message });
    } finally {
      setActing(null);
    }
  };

  if (setup.isPending || (wantsCtx && ctx.isPending) || (!form && !setup.isError)) {
    return (
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_420px]">
        <div className="space-y-3">{[1, 2, 3].map(i => <Skeleton key={i} className="h-36 rounded-2xl" />)}</div>
        <Skeleton className="h-96 rounded-2xl" />
      </div>
    );
  }
  if (setup.isError || !setup.data || !form) {
    const status = (setup.error as { response?: { status?: number } } | null)?.response?.status;
    return status === 403 ? (
      <Card><EmptyState title="Quotes are not open to your role" hint="Ask the owner to give your role the quotes permission in Roles & permissions." /></Card>
    ) : (
      <div role="alert" className="flex items-start gap-3 rounded-xl border border-[var(--haip-status-danger-border)] bg-[var(--haip-status-danger-bg)] px-4 py-3 text-sm text-[var(--haip-status-danger-fg)]">
        <AlertCircle size={16} className="mt-0.5 shrink-0" />
        <span className="flex-1">Couldn&apos;t load the rate card.</span>
        <button type="button" onClick={() => setup.refetch()} className="min-h-11 rounded-lg border border-current px-3 text-xs font-semibold sm:min-h-9">Try again</button>
      </div>
    );
  }

  const s = setup.data;
  const gate = actionGate({ result, lead, busy: pricing || !!acting });
  const priceProps = { form, set, result, pricing, failed: price.isError, onRetry: () => price.refetch(), gate,
    threshold: s.settings.approval_threshold_percent, validDays: s.settings.valid_days };
  const sendProps = { form, set, result, gate, acting, onAct: act, receipt: receipt?.r ?? null, lead: receipt?.lead ?? null, copied,
    razorpay: s.send_setup.razorpay_connected,
    sendTo: <SendTo lead={lead} onLead={l => { setLead(l); setReceipt(null); }} sources={s.lead_sources}
      initialText={!ctx.data?.lead && ctx.data?.add?.phone ? ctx.data.add.phone : ""} /> };
  const ok = !!result?.ok;
  return (
    <div className={cn("grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_420px]", !wide && "pb-24")}>
      <div className="grid min-w-0 gap-3 lg:gap-4">
        {ctx.isError && (
          <p role="alert" className="rounded-xl border border-[var(--haip-status-warning-border)] bg-[var(--haip-status-warning-bg)] px-3 py-2 text-[13px] text-[var(--haip-status-warning-fg)]">
            Couldn&apos;t load that lead. Pick the lead under Send to.
          </p>
        )}
        {/* A phone says who the quote is for first (in the sheet the title already does); tap it to pick or change the lead. */}
        {!wide && !inSheet && (
          <button type="button" onClick={() => setSheet("send")} data-testid="quote-for"
            className="flex min-h-12 w-full cursor-pointer items-center gap-2.5 rounded-2xl border border-[var(--haip-border)] bg-[var(--haip-card)] px-3 py-1.5 text-left active:scale-[0.99]">
            {lead ? <GuestAvatar name={lead.guest_name} /> : <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-full bg-[var(--haip-status-neutral-bg)] text-[var(--haip-fg-2)]"><UserPlus size={17} /></span>}
            <span className="grid min-w-0 flex-1">
              <b className="truncate text-[15px]">{lead ? lead.guest_name : "Who is this quote for?"}</b>
              <span className="truncate text-[12.5px] text-[var(--haip-fg-subtle)]">{lead ? `Quote · ${lead.stage_label}` : "Pick a lead, or add a new one"}</span>
            </span>
            <ChevronDown size={16} aria-hidden className="shrink-0 text-[var(--haip-fg-subtle)]" />
          </button>
        )}
        <TripCard form={form} set={set} setup={s} result={result} />
        <AddonsCard form={form} set={set} />
        <TaxCard form={form} set={set} setup={s} />
      </div>
      {wide ? (
        <div className="min-w-0 lg:sticky lg:top-4"><QuotePanel {...priceProps} {...sendProps} /></div>
      ) : (
        <>
          {/* The total stays at the bottom with Send beside it: tap the total for the price lines. */}
          <div data-testid="quote-bar" className={cn("fixed inset-x-0 z-40 flex items-center gap-2 border-t border-[var(--haip-border)] bg-[var(--haip-card)] px-4 pt-2.5 shadow-[0_-10px_30px_-18px_rgba(0,0,0,.35)]",
            inSheet ? "bottom-0 pb-[calc(10px+env(safe-area-inset-bottom))]" : "bottom-[calc(60px+env(safe-area-inset-bottom))] pb-2.5 md:bottom-0 md:pb-[calc(10px+env(safe-area-inset-bottom))]")}>
            <button type="button" onClick={() => setSheet("price")} aria-haspopup="dialog" className="grid min-w-0 flex-1 cursor-pointer gap-px rounded-lg text-left"
              aria-label={ok ? `Total ${money(result!.total)}, advance ${money(result!.advance)}. Open the price` : "Open the price"}>
              <b className="num flex items-center gap-1 font-[family-name:var(--font-display)] text-[22px] leading-tight text-[var(--haip-accent-ink)]">
                {ok ? money(result!.total) : "No price yet"}{pricing ? <Loader2 size={13} className="animate-spin text-[var(--haip-fg-subtle)]" aria-hidden /> : <ChevronUp size={15} aria-hidden className="text-[var(--haip-fg-subtle)]" />}
              </b>
              <span className="num truncate text-[12.5px] font-semibold text-[var(--haip-fg-subtle)]">
                {ok ? `Advance ${Number(result!.advance_percent ?? 0)}% · ${money(result!.advance)}` : result && !result.ok ? result.message : "Pick a package and dates"}
              </span>
            </button>
            <button type="button" aria-label="Copy quote" disabled={!gate.canCopy || !!acting} onClick={() => act("copy")}
              className="grid size-12 shrink-0 cursor-pointer place-items-center rounded-xl border border-[var(--haip-border)] bg-[var(--haip-card)] text-[var(--haip-fg)] active:scale-[0.97] disabled:opacity-50">
              {acting === "copy" ? <Loader2 size={16} className="animate-spin" /> : <Copy size={19} aria-hidden />}
            </button>
            <button type="button" onClick={() => setSheet("send")} aria-haspopup="dialog" aria-label="Send on WhatsApp: choose how"
              className="flex min-h-12 shrink-0 cursor-pointer items-center gap-2 rounded-xl bg-primary px-4 text-[15px] font-bold text-primary-foreground active:scale-[0.97]">
              <ChannelIcon channel="whatsapp" showBg={false} className="text-primary-foreground" />Send
            </button>
          </div>
          <BottomSheet open={sheet === "price"} onOpenChange={o => setSheet(o ? "price" : null)} title="Price"
            footer={<button type="button" className="haip-btn-primary min-h-12 w-full cursor-pointer" onClick={() => setSheet(null)}>Done</button>}>
            <PricePart {...priceProps} />
          </BottomSheet>
          <BottomSheet open={sheet === "send"} onOpenChange={o => setSheet(o ? "send" : null)} title={name ? `Send to ${name}` : "Send the quote"}>
            <SendPart {...sendProps} />
          </BottomSheet>
        </>
      )}
    </div>
  );
}
