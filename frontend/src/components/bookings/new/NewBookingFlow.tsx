"use client";
// New booking, layout "A · One page": seven numbered sections (each number becomes a tick, or "!" after Create finds a problem
// there); desktop (>= 1024px) keeps a sticky side card with the summary, the clickable "Still needed" list and Create; a phone
// keeps a bottom bar (total + the first missing thing + Review) that opens a review sheet. Create with problems scrolls to the
// first bad section. The server prices, checks the caravans and decides what is missing (POST /bookings/compose/preview);
// Create (POST /bookings/compose) answers with a receipt of what HAIP did.
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import api from "@/lib/api";
import { useSegment } from "@/lib/segments";
import { ArrowLeft } from "@/lib/icons";
import { useToast } from "@/components/ui/toast";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/ui/kit";
import { BTN, BTN_PRIMARY } from "@/components/quotes/ui";
import { useDebounced } from "@/components/quotes/calc/useDebounced";
import { GuestSection } from "./GuestSection";
import { TripSection } from "./TripSection";
import { VehicleSection } from "./VehicleSection";
import { AddonsSection, PriceSection } from "./PriceSections";
import { PaymentSection } from "./PaySections";
import { BottomBar, Receipt, ReviewSheet, SummaryAside, type MineSend } from "./Summary";
import { allProblems, applyQuote, applyTrip, day, defaultForm, firstProblemSection, money, pickGuest, SECTIONS, shownProblems, span, stepMark, stepOf, STEPS, toPayload } from "./helpers";
import type { BookingForm, ComposeContext, ComposeReceipt, CreateError, ComposeSetup, GuestCard, Preview, Problem, QuoteCard, Section, SourceKey, Step } from "./types";
import { Messages, StepList, StepRow } from "./ui";

export interface FlowParams { inquiry?: string | null; guest?: string | null; quote?: string | null; property?: string | null; from?: string | null; to?: string | null }

const errDetail = (e: unknown) => (e as { response?: { status?: number; data?: { detail?: { message?: string; problems?: Problem[] } | string } } })?.response;

export function NewBookingFlow({ params }: { params: FlowParams }) {
  const { toast } = useToast();
  const qc = useQueryClient();
  const seg = useSegment();
  const setupQ = useQuery<ComposeSetup>({ queryKey: ["new-booking-setup"], queryFn: () => api.get("/bookings/compose/setup").then(r => r.data) });
  const [form, setForm] = useState<BookingForm | null>(null);
  const [ctx, setCtx] = useState<ComposeContext | undefined>();
  const [showErr, setShowErr] = useState(false);
  const [review, setReview] = useState(false);
  const [done, setDone] = useState<ComposeReceipt | null>(null);
  const [serverProblems, setServerProblems] = useState<Problem[] | null>(null);
  const [createError, setCreateError] = useState<CreateError | null>(null);
  const started = useRef(false);
  const setup = setupQ.data;
  // One step is open at a time; the rest fold to a line. A lead, guest or quote that fills the form opens the first step
  // that still needs something (else Payment, the step a person always decides).
  const [open, setOpen] = useState<Step>("guest");
  const pendingOpen = useRef(false);
  const [mine, setMine] = useState<MineSend | null>(null);

  // A phone gives this flow the whole screen: the app's top bar, bottom bar and Ask button step aside (globals.css uses the
  // same switch as an open chat), so the flow's own header is the one top row and its total bar sits at the bottom.
  useEffect(() => {
    if (done) return;
    document.documentElement.setAttribute("data-phone-chat", "");
    return () => document.documentElement.removeAttribute("data-phone-chat");
  }, [done]);

  const set = useCallback((patch: Partial<BookingForm>) => {
    setForm(f => (f ? { ...f, ...patch } : f)); setServerProblems(null); setCreateError(null);
  }, []);
  const loadCtx = useCallback((p: Record<string, string>) =>
    qc.fetchQuery<ComposeContext>({ queryKey: ["new-booking-context", p], queryFn: () => api.get("/bookings/compose/context", { params: p }).then(r => r.data) }), [qc]);

  // Start: an empty form, then whatever the page was opened with (a lead, a guest, a quote, a calendar slot).
  useEffect(() => {
    if (!setup || started.current) return;
    started.current = true;
    let f = defaultForm(setup, `Custom ${seg.booking.one}`);
    if (params.property && setup.vehicles.some(v => v.id === params.property)) f.vehicle = params.property;
    if (params.from && params.from >= setup.today) f = { ...f, checkIn: params.from, checkOut: params.to && params.to >= params.from ? params.to : params.from };
    setForm(f);
    const p: Record<string, string> = {};
    if (params.quote) p.quote_id = params.quote;
    else if (params.inquiry) p.inquiry_id = params.inquiry;
    else if (params.guest) p.guest_id = params.guest;
    if (!Object.keys(p).length) return;
    loadCtx(p).then(c => {
      setCtx(c);
      if (!c.guest) return;
      setForm(cur => {
        if (!cur) return cur;
        let next = pickGuest(cur, c.guest!, c);
        next.fromLead = !!params.inquiry;
        const q = c.quote_id ? c.quotes.find(x => x.quote_id === c.quote_id) : null;
        if (q) next = applyQuote(next, q.quote_id, q.prefill, setup);
        return next;
      });
      pendingOpen.current = true;
    }).catch(() => toast({ variant: "error", title: "Couldn't load that lead or guest", description: "Search for the guest below." }));
  }, [setup, params, loadCtx, toast]);

  const onPick = useCallback((g: GuestCard) => {
    set({ guest: g, newGuest: null, adding: false, guestQ: "" });
    loadCtx({ guest_id: g.guest_id }).then(c => { setCtx(c); setForm(cur => (cur ? pickGuest(cur, c.guest ?? g, c) : cur)); })
      .catch(() => setForm(cur => (cur ? { ...cur, start: "scratch" } : cur)));
  }, [set, loadCtx]);
  const onAddNew = useCallback((ng: { phone: string; name: string; source: SourceKey }) => {
    setCtx(undefined);
    set({ newGuest: ng, guest: null, adding: false, start: "scratch", inquiryId: null });
  }, [set]);
  const onUseQuote = useCallback((q: QuoteCard) => {
    if (!setup) return;
    setForm(cur => (cur ? applyQuote(cur, q.quote_id, q.prefill, setup) : cur));
    setServerProblems(null);
    toast({ variant: "success", title: `Filled from ${q.number}`, description: `Package, dates, ${q.guests ?? ""} guests, add-ons and ${money(q.total)}` });
  }, [setup, toast]);
  const onScratch = useCallback(() => setForm(cur => (cur ? applyTrip({ ...cur, start: "scratch" }, ctx?.trip) : cur)), [ctx]);

  const payload = useMemo(() => (form ? toPayload(form) : null), [form]);
  const debounced = useDebounced(payload, 300);
  const previewQ = useQuery<Preview>({
    queryKey: ["new-booking-preview", debounced],
    queryFn: () => api.post("/bookings/compose/preview", debounced).then(r => r.data),
    enabled: !!debounced && !done,
    placeholderData: prev => prev,
  });
  const preview = previewQ.data;

  // Once the checks for the prefilled form are back (not an older answer), open the first step that needs something.
  useEffect(() => {
    if (!pendingOpen.current || !preview || !form?.guest || debounced !== payload || previewQ.isFetching || previewQ.isPlaceholderData) return;
    pendingOpen.current = false;
    const first = firstProblemSection(preview.problems);
    setOpen(first ? stepOf(first) : "pay");
  }, [preview, form?.guest, debounced, payload, previewQ.isFetching, previewQ.isPlaceholderData]);

  const problems = useMemo(() => (form ? serverProblems ?? allProblems(form, preview) : []), [form, preview, serverProblems]);
  const ordered = useMemo(() => [...problems].sort((a, b) => SECTIONS.findIndex(s => s.key === a.section) - SECTIONS.findIndex(s => s.key === b.section)), [problems]);

  const jump = useCallback((s: Section) => {
    setReview(false);
    setOpen(stepOf(s));
    requestAnimationFrame(() => document.getElementById(`sec-${stepOf(s)}`)?.scrollIntoView({ behavior: "smooth", block: "start" }));
  }, []);

  const create = useMutation({
    mutationFn: (body: Record<string, unknown>) => api.post<ComposeReceipt>("/bookings/compose", body).then(r => r.data),
    onSuccess: r => {
      // "Mine": HAIP sent nothing; the receipt offers the agent's own WhatsApp with the confirmation text ready.
      const name = form?.guest?.name || form?.newGuest?.name || "the guest";
      setMine(form?.confirm === "mine" && preview?.message_text ? { text: preview.message_text, phone: form.guest ? null : form.newGuest?.phone ?? null, name } : null);
      setDone(r); setReview(false); qc.invalidateQueries({ queryKey: ["bookings"] }); window.scrollTo({ top: 0 });
    },
    onError: e => {
      // Every refusal is said in plain words in the side card and the review sheet (and as a toast); never swallowed.
      const res = errDetail(e);
      const d = res?.data?.detail;
      const list = typeof d === "object" && d?.problems?.length ? d.problems : null;
      const message = (typeof d === "string" ? d : d?.message)
        || (res ? `Something went wrong (error ${res.status ?? "unknown"}). Nothing was saved. Try again.`
          : "Couldn't reach HAIP. Check your connection. Nothing was saved.");
      setCreateError({ status: res?.status ?? null, message, problems: list ?? [] });
      if (list) {
        setServerProblems(list);
        setShowErr(true);
        const first = firstProblemSection(list);
        if (first) jump(first);
      }
      toast({ variant: "error", title: "The booking was not created", description: message });
    },
  });

  const onCreate = () => {
    if (!form || !payload) return;
    if (!preview && !serverProblems) {
      toast({ variant: "info", title: `Still checking the price and ${seg.unit.many}. Try again in a moment.` });
      return;
    }
    if (problems.length) {
      setShowErr(true);
      const first = firstProblemSection(problems);
      toast({ variant: "error", title: problems.length === 1 ? problems[0].message : `${problems.length} things to fix before creating. ${ordered[0].message}` });
      if (first) jump(first);
      return;
    }
    setCreateError(null);
    create.mutate(payload);
  };

  const again = () => { if (!setup) return; setForm(defaultForm(setup, `Custom ${seg.booking.one}`)); setCtx(undefined); setDone(null); setMine(null); setOpen("guest"); setShowErr(false); setServerProblems(null); setCreateError(null); window.scrollTo({ top: 0 }); };

  // A link is only for an advance that is still unpaid: once the payments cover it, the switch turns itself off.
  const advanceLeft = preview?.schedule.advance_left;
  useEffect(() => {
    if (form?.sendLink && advanceLeft != null && Number(preview?.schedule.total) > 0 && Number(advanceLeft) <= 0) set({ sendLink: false });
  }, [form?.sendLink, advanceLeft, preview?.schedule.total, set]);

  const back = params.inquiry ? { href: `/dashboard/leads/${params.inquiry}`, label: "Back to the lead" }
    : params.property || params.from ? { href: "/dashboard/portfolio/calendar", label: "Back to the calendar" } : { href: "/dashboard/bookings", label: "Back to Bookings" };
  const subtitle = form?.fromLead && form.guest ? `From ${form.guest.name || "the guest"}'s lead${ctx?.lead?.trip ? ` · ${ctx.lead.trip}` : ""}`
    : params.property || params.from ? "From the calendar" : "From Bookings";
  // ONE row on top (back, the title, which step is open), then one thin line saying where the booking came from. On a phone
  // this is the only header: the app's own bars are out of the way.
  const head = (
    <div className="grid gap-0.5">
      <div className="flex min-h-11 items-center gap-1.5">
        <Link href={back.href} aria-label={back.label} className="-ml-2 grid size-11 shrink-0 place-items-center rounded-xl text-[var(--haip-fg-2)] hover:bg-[var(--haip-surface)]"><ArrowLeft size={18} /></Link>
        <h1 className="min-w-0 flex-1 truncate font-[family-name:var(--font-display)] text-[19px] font-semibold leading-tight md:text-[24px]">New booking</h1>
        {form && !done && <span className="num shrink-0 rounded-full bg-[var(--haip-status-neutral-bg)] px-2.5 py-1 text-[12px] font-bold text-[var(--haip-fg-2)]" aria-label={`Step ${STEPS.indexOf(open) + 1} of ${STEPS.length}`}>{STEPS.indexOf(open) + 1} of {STEPS.length}</span>}
      </div>
      <span className="truncate text-[13px] font-semibold text-[var(--haip-fg-subtle)]">{subtitle}</span>
    </div>
  );

  if (setupQ.isError) return (
    <div className="mx-auto max-w-[1240px] px-4 py-6">{head}
      <EmptyState title="Couldn't load the booking form." hint="Check your connection and try again." action={<button type="button" className={BTN} onClick={() => setupQ.refetch()}>Try again</button>} />
    </div>
  );
  if (!setup || !form) return (
    <div className="mx-auto grid max-w-[1240px] gap-3.5 px-4 py-4" aria-busy>{head}{[0, 1, 2].map(i => <Skeleton key={i} className="h-40 w-full rounded-2xl" />)}</div>
  );
  // The receipt: the app's own bars are back on a phone and already name the page, so the flow's header shows from 768px up.
  if (done) return <div className="mx-auto grid max-w-[1240px] gap-3.5 px-4 pb-14 pt-3.5"><div className="hidden md:block">{head}</div><Receipt r={done} onAgain={again} mine={mine} /></div>;

  const shown = shownProblems(form, serverProblems ? { ...(preview as Preview), problems: serverProblems } : preview, showErr);
  const hasGuest = !!(form.guest || form.newGuest);
  // A step ticks only when nothing in it is missing AND it holds something: Price cannot be "done" before there is a price.
  const mark = (s: Step) => {
    const m = preview || serverProblems ? stepMark(s, problems, showErr, hasGuest) : "todo";
    return m === "ok" && !fine[s] ? "todo" : m;
  };
  const errs = (s: Section) => shown.filter(p => p.section === s);
  const warns = (s: Section) => (preview?.warnings ?? []).filter(w => w.section === s);
  const on = form.addons.filter(a => a.on).length;
  const sum = { form, setup, preview };
  const sch = preview?.schedule;
  const pkg = form.mode === "custom" ? form.customTitle : setup.packages.find(p => p.key === form.packageKey)?.name;
  const unitTitle = seg.ops.fleet ? `${seg.unit.One} and interior` : seg.unit.One;
  const titles: Record<Step, string> = { guest: "Guest", trip: seg.booking.One, veh: unitTitle, price: "Price", pay: "Payment" };
  // What a folded step says: what it holds when it is fine, else the first thing it still needs.
  const fine: Record<Step, string | undefined> = {
    guest: form.guest?.name || form.newGuest?.name || (form.newGuest ? "New guest" : undefined),
    trip: form.checkIn && form.checkOut ? `${pkg ? `${pkg} · ` : ""}${span(form.checkIn, form.checkOut)} · ${form.guests} guests` : undefined,
    veh: preview?.vehicle ? `${form.vehicle === "auto" ? "First free · " : ""}${preview.vehicle.name}` : undefined,
    price: preview?.price ? `${money(preview.price.total)}${preview.quote_match?.same ? " · same as the quote" : on ? ` · ${on} add-on${on > 1 ? "s" : ""}` : ""}` : undefined,
    pay: sch && Number(sch.total) > 0 ? (Number(sch.paid) > 0 ? `${money(sch.paid)} received` : `Advance ${money(sch.advance)} due ${day(form.advanceDue || sch.advance_due)}`) : undefined,
  };
  const waits = `After the ${seg.booking.one} is filled in`;
  const summary = (s: Step) => (mark(s) === "ok" ? fine[s] : ordered.find(p => stepOf(p.section) === s)?.message ?? fine[s] ?? (s === "guest" || s === "trip" ? undefined : waits));
  const step = (s: Step) => ({ id: `sec-${s}`, n: STEPS.indexOf(s) + 1, title: titles[s], mark: mark(s), summary: summary(s), open: open === s, onOpen: () => setOpen(s) });
  const next = (s: Step) => {
    const to = STEPS[STEPS.indexOf(s) + 1];
    return to ? <button type="button" className={`${BTN_PRIMARY} min-h-12 w-full`} onClick={() => jump(to)}>Next: {titles[to].toLowerCase()}</button>
      : <button type="button" className={`${BTN_PRIMARY} min-h-12 w-full lg:hidden`} onClick={() => setReview(true)}>Review</button>;
  };

  return (
    <div className="mx-auto grid max-w-[1240px] gap-2.5 px-4 pb-24 pt-2 md:gap-3.5 md:pt-3.5 lg:pb-14">
      {head}
      <div className="grid items-start gap-3.5 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className="grid min-w-0 gap-3.5">
          <StepList>
            <StepRow {...step("guest")}>
              <GuestSection form={form} set={set} setup={setup} ctx={ctx} onPick={onPick} onAddNew={onAddNew} onUseQuote={onUseQuote} onScratch={onScratch} showErr={showErr} />
              <Messages tone="bad" items={errs("guest")} />
              {next("guest")}
            </StepRow>
            <StepRow {...step("trip")}>
              <TripSection form={form} set={set} setup={setup} />
              <Messages tone="bad" items={errs("trip")} />
              <Messages tone="warn" items={warns("trip")} />
              {next("trip")}
            </StepRow>
            <StepRow {...step("veh")}>
              <VehicleSection form={form} set={set} setup={setup} preview={preview} />
              <Messages tone="bad" items={errs("veh").filter(p => !p.live)} />
              {next("veh")}
            </StepRow>
            <StepRow {...step("price")}>
              <h3 className="text-xs font-semibold text-[var(--haip-fg-2)]">Add-ons{on ? ` · ${on} added` : " · optional"}</h3>
              <AddonsSection form={form} set={set} preview={preview} />
              <Messages tone="bad" items={errs("addons")} />
              <PriceSection form={form} set={set} setup={setup} preview={preview} />
              <Messages tone="bad" items={errs("price")} />
              {next("price")}
            </StepRow>
            <StepRow {...step("pay")}>
              <PaymentSection form={form} set={set} setup={setup} preview={preview} />
              <Messages tone="bad" items={errs("pay")} />
              {next("pay")}
            </StepRow>
          </StepList>
          {previewQ.isError && <p role="alert" className="text-[13px] text-[var(--haip-status-danger-fg)]">Couldn&apos;t update the price and checks. They refresh when you change something, or <button type="button" className="underline" onClick={() => previewQ.refetch()}>try again</button>.</p>}
        </div>
        <aside className="sticky top-3.5 hidden max-h-[calc(100vh-28px)] gap-3 overflow-auto lg:grid">
          <SummaryAside {...sum} set={set} problems={ordered} showErr={showErr} onJump={jump} onCreate={onCreate} creating={create.isPending} createError={createError} />
        </aside>
      </div>
      <BottomBar problems={ordered} showErr={showErr} preview={preview} form={form} onReview={() => setReview(true)} />
      {review && <ReviewSheet {...sum} set={set} problems={ordered} onJump={jump} onClose={() => setReview(false)} onCreate={onCreate} creating={create.isPending} createError={createError} />}
    </div>
  );
}
