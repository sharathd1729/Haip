"use client";
// 5 Payment: what the guest has already paid (several payments, each with its own day, method and reference), what is left
// of the advance and the balance, and the security deposit kept apart. Plus "Tell the guest" for the review: HAIP WhatsApp
// now, the agent's own WhatsApp after Create, or later. Every amount shown comes from the server's preview.
import { useState } from "react";
import { Building2, Calendar, Check, IndianRupee, Link2, Plus, QrCode, X } from "@/lib/icons";
import { ChannelIcon } from "@/components/inbox/ChannelIcon";
import { BottomSheet } from "@/components/ui/kit";
import { BTN_PRIMARY, Chip, Field, INPUT } from "@/components/quotes/ui";
import { cn } from "@/lib/utils";
import { useSegment } from "@/lib/segments";
import { addDays, cleanNumber, day, firstName, masked, METHOD_LABEL, money, paidDay, rowId, termsAdvance } from "./helpers";
import { MAX_PAYMENTS, type BookingForm, type ComposeSetup, type PaymentRow, type PayMethod, type Preview } from "./types";
import { HINT, Note, useWonLabel } from "./ui";

type SetFn = (patch: Partial<BookingForm>) => void;
const METHODS: PayMethod[] = ["upi", "cash", "bank_transfer", "razorpay"];
const METHOD_ICON = { upi: QrCode, cash: IndianRupee, bank_transfer: Building2, razorpay: Link2 } as const;
const LABEL = "text-xs font-semibold text-[var(--haip-fg-2)]";
const BOX = "divide-y divide-[var(--haip-border)] overflow-hidden rounded-xl border border-[var(--haip-border)]";
const LINE = "flex min-h-11 flex-wrap items-center gap-x-2.5 gap-y-1 px-3 py-1.5 text-[14px]";
const SMALL = "h-9 rounded-full border border-[var(--haip-border)] bg-[var(--haip-card)] px-2.5 text-[16px] font-semibold text-[var(--haip-fg)] outline-none focus:ring-2 focus:ring-primary sm:text-[13px]";

export function Switch({ on, onChange, label, disabled }: { on: boolean; onChange: (on: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled} onClick={() => onChange(!on)}
      className={cn("relative h-6 w-10 shrink-0 cursor-pointer rounded-full transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50 disabled:cursor-not-allowed disabled:opacity-50",
        "before:absolute before:-inset-2.5 before:content-['']", on ? "bg-primary" : "bg-[var(--haip-border-strong)]")}>
      <span aria-hidden className={cn("absolute top-0.5 size-5 rounded-full bg-[var(--haip-card)] transition-transform duration-150", on ? "translate-x-[18px]" : "translate-x-0.5")} />
    </button>
  );
}

/** Received / advance left / balance as one bar with its three numbers. The widths are the server's own amounts. */
function MoneyBar({ got, left, balance }: { got: number; left: number; balance: number }) {
  const cell = "grid min-w-0 gap-px text-[11.5px] font-bold text-[var(--haip-fg-subtle)]";
  const num = "num truncate text-[15px]";
  return (
    <div className="grid gap-1.5" data-testid="money-bar">
      <div role="img" aria-label={`Received ${money(got)}, advance left ${money(left)}, balance ${money(balance)}`}
        className="flex h-3 gap-0.5 overflow-hidden rounded-full">
        {got > 0 && <i className="min-w-1.5 bg-[var(--haip-status-success-fg)]" style={{ flexGrow: got }} />}
        {left > 0 && <i className="min-w-1.5 bg-[var(--haip-accent)]" style={{ flexGrow: left }} />}
        {balance > 0 && <i className="min-w-1.5 bg-[var(--haip-border-strong)]" style={{ flexGrow: balance }} />}
      </div>
      <div className="grid grid-cols-3 gap-1.5">
        <div className={cell}>Received<b className={cn(num, "text-[var(--haip-status-success-fg)]")}>{money(got)}</b></div>
        <div className={cell}>Advance left<b className={cn(num, "text-[var(--haip-accent-ink)]")}>{money(left)}</b></div>
        <div className={cell}>Balance<b className={cn(num, "text-[var(--haip-fg)]")}>{money(balance)}</b></div>
      </div>
    </div>
  );
}

export function PaymentSection({ form, set, setup, preview }: { form: BookingForm; set: SetFn; setup: ComposeSetup; preview: Preview | undefined }) {
  const seg = useSegment();
  const [editing, setEditing] = useState<PaymentRow | "new" | null>(null);
  const s = preview?.schedule;
  const total = Number(s?.total ?? 0);
  const left = Number(s?.advance_left ?? s?.advance ?? 0);
  const balance = Number(s?.balance_left ?? s?.balance ?? 0);
  const due = form.advanceDue || s?.advance_due || "";
  const last4 = form.guest?.phone_last4 ?? (form.newGuest ? form.newGuest.phone.replace(/\D/g, "").slice(-4) : null);
  const full = form.payments.length >= MAX_PAYMENTS;
  const save = (row: PaymentRow) => {
    set({ payments: form.payments.some(p => p.id === row.id) ? form.payments.map(p => (p.id === row.id ? row : p)) : [...form.payments, row] });
    setEditing(null);
  };
  return (
    <>
      {total > 0 && <MoneyBar got={Number(s?.paid ?? 0)} left={left} balance={balance} />}
      <div className="grid gap-1">
        <span className={LABEL}>Advance to confirm</span>
        <div className="flex flex-wrap gap-1.5">
          {[...new Set(["25", "50", termsAdvance(setup), "100"])].sort((a, b) => Number(a) - Number(b)).concat("other").map(x => (
            <Chip key={x} on={form.advance === x} onClick={() => set({ advance: x })}>{x === "other" ? "Other" : x === "100" ? "Full" : `${x}%`}</Chip>
          ))}
        </div>
      </div>
      {form.advance === "other" && (
        <Field label="Advance amount (₹)" htmlFor="nb-adv">
          <input id="nb-adv" className={cn(INPUT, "num")} inputMode="numeric" value={form.advanceAmount} onChange={e => set({ advanceAmount: cleanNumber(e.target.value) })} />
        </Field>
      )}

      <div className="grid gap-1">
        <span className={LABEL}>Received so far</span>
        <div className={BOX}>
          {form.payments.map(p => {
            const Icon = METHOD_ICON[p.method];
            const what = `${money(p.amount)} ${METHOD_LABEL[p.method]} payment`;
            return (
              <div key={p.id} className="flex min-h-12 items-center gap-2.5 py-1 pl-3 pr-1" data-testid="payment-row">
                <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-[10px] bg-[var(--haip-status-success-bg)] text-[var(--haip-status-success-fg)]"><Icon size={16} /></span>
                <button type="button" onClick={() => setEditing(p)} aria-label={`Change the ${what}`} className="grid min-w-0 flex-1 cursor-pointer gap-px text-left">
                  <b className="num text-[15px]">{money(p.amount)}</b>
                  <span className="truncate text-[12.5px] text-[var(--haip-fg-subtle)]">
                    {METHOD_LABEL[p.method]} · {paidDay(p.paidOn, setup.today)} · {p.method === "cash" ? "received by you" : p.reference || "no reference yet"}
                  </span>
                </button>
                <button type="button" aria-label={`Remove the ${what}`} onClick={() => set({ payments: form.payments.filter(x => x.id !== p.id) })}
                  className="grid size-11 shrink-0 cursor-pointer place-items-center rounded-xl text-[var(--haip-fg-2)] active:scale-[0.97]"><X size={18} /></button>
              </div>
            );
          })}
          <button type="button" onClick={() => setEditing("new")} disabled={full}
            className="flex min-h-11 w-full cursor-pointer items-center gap-1.5 px-3 text-[14px] font-bold text-primary active:bg-[var(--haip-surface)] disabled:cursor-not-allowed disabled:text-[var(--haip-fg-subtle)]">
            <Plus size={16} aria-hidden />{full ? `${MAX_PAYMENTS} payments is the most one booking takes here` : form.payments.length ? "Add another payment" : "Add a payment"}
          </button>
        </div>
        {!form.payments.length && <span className={HINT}>Nothing paid yet? Leave this empty. HAIP reminds you on {due ? day(due) : "the due date"}.</span>}
      </div>

      <div className={BOX}>
        {total > 0 && left <= 0 ? (
          <div className={cn(LINE, "text-[var(--haip-status-success-fg)]")}><Check size={16} aria-hidden /><span className="min-w-0 flex-1 font-semibold">The advance is covered</span></div>
        ) : (
          <>
            <label htmlFor="nb-advdue" className={LINE}>
              <Calendar size={16} aria-hidden className="shrink-0 text-[var(--haip-icon-neutral)]" />
              <span className="min-w-0 flex-1">Advance left <b className="num">{money(left)}</b> due</span>
              <input id="nb-advdue" type="date" aria-label="Advance due" className={SMALL} min={setup.today} max={form.checkIn || undefined} value={due}
                onChange={e => set({ advanceDue: e.target.value })} />
            </label>
            <div className={LINE}>
              <ChannelIcon channel="whatsapp" showBg={false} />
              <span className="grid min-w-0 flex-1 gap-px">
                <span>Send a payment link for <b className="num">{money(left)}</b></span>
                <span className="text-[12.5px] text-[var(--haip-fg-subtle)]">
                  {setup.payments.razorpay_connected ? `Razorpay link to ${masked(last4)}. The booking marks it paid by itself.` : "Razorpay is not connected yet. Connect it in Settings, Payments."}
                </span>
              </span>
              <Switch on={form.sendLink && setup.payments.razorpay_connected} disabled={!setup.payments.razorpay_connected}
                onChange={on => set({ sendLink: on })} label="Send a payment link on WhatsApp" />
            </div>
          </>
        )}
        {balance > 0 && (
          <label htmlFor="nb-bal" className={LINE}>
            <span className="min-w-0 flex-1">Balance <b className="num">{money(balance)}</b> due{s?.balance_due ? ` ${day(s.balance_due)}` : ""}</span>
            <select id="nb-bal" aria-label="Balance due" className={SMALL} value={form.balanceRule} onChange={e => set({ balanceRule: e.target.value as BookingForm["balanceRule"] })}>
              <option value="pickup">Before {seg.start}</option>
              <option value="7_days">7 days before</option>
            </select>
          </label>
        )}
        <div className={LINE}>
          <label htmlFor="nb-dep" className="min-w-0 flex-1">Security deposit (₹), kept apart</label>
          <input id="nb-dep" className={cn(SMALL, "num w-24 text-right")} inputMode="numeric" value={form.deposit} onChange={e => set({ deposit: cleanNumber(e.target.value) })} />
          <select id="nb-depw" aria-label="Collect the deposit" className={SMALL} value={form.depositCollect} onChange={e => set({ depositCollect: e.target.value as BookingForm["depositCollect"] })}>
            <option value="pickup">At {seg.start}</option>
            <option value="balance">With the balance</option>
          </select>
        </div>
      </div>
      <span className={HINT}>The deposit is refunded after {seg.end} and never counted as revenue.</span>

      {editing && <PaymentSheet key={editing === "new" ? "new" : editing.id} row={editing === "new" ? null : editing} today={setup.today}
        receivedBy={setup.user.name} suggest={left > 0 ? String(left) : ""} onSave={save} onClose={() => setEditing(null)} />}
    </>
  );
}

/** Add (or change) one payment: how much, how, when, and the reference accounts need to match it. */
function PaymentSheet({ row, today, receivedBy, suggest, onSave, onClose }: {
  row: PaymentRow | null; today: string; receivedBy: string; suggest: string; onSave: (row: PaymentRow) => void; onClose: () => void;
}) {
  const [amount, setAmount] = useState(row?.amount ?? suggest);
  const [method, setMethod] = useState<PayMethod>(row?.method ?? "upi");
  const [paidOn, setPaidOn] = useState(row?.paidOn ?? today);
  const [reference, setReference] = useState(row?.reference ?? "");
  const yesterday = addDays(today, -1);
  const other = paidOn !== today && paidOn !== yesterday;
  const [picking, setPicking] = useState(other);
  const needsRef = method !== "cash" && !reference.trim();
  const bad = !(Number(amount) > 0) ? "Enter how much the guest paid." : !paidOn ? "Pick the day it was paid."
    : needsRef ? (method === "razorpay" ? "Add the Razorpay payment id (starts with pay_)." : "Add the UPI or bank reference (UTR) so accounts can match it.") : null;
  return (
    <BottomSheet open onOpenChange={o => { if (!o) onClose(); }} title={row ? "Change this payment" : "Add a payment"} className="md:mx-auto md:max-w-[520px]"
      footer={
        <div className="grid gap-1.5">
          {bad && <span className="text-[12.5px] text-[var(--haip-fg-subtle)]">{bad}</span>}
          <button type="button" disabled={!!bad} className={cn(BTN_PRIMARY, "min-h-12 w-full")}
            onClick={() => onSave({ id: row?.id ?? rowId(), amount, method, paidOn, reference: method === "cash" ? "" : reference.trim() })}>
            {Number(amount) > 0 ? `${row ? "Save" : "Add"} ${money(amount)}` : row ? "Save" : "Add"}
          </button>
        </div>
      }>
      <div className="grid gap-3">
        <label className="flex min-h-14 items-center gap-1.5 rounded-[14px] border-2 border-primary bg-[var(--haip-card)] px-3 font-[family-name:var(--font-display)] text-[26px] font-bold">
          <span aria-hidden>₹</span>
          <input autoFocus aria-label="Amount received, in rupees" inputMode="numeric" className="num min-w-0 flex-1 bg-transparent outline-none" value={amount}
            onChange={e => setAmount(cleanNumber(e.target.value))} />
        </label>
        <div className="grid gap-1">
          <span className={LABEL}>How it was paid</span>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="How it was paid">
            {METHODS.map(k => { const Icon = METHOD_ICON[k]; return <Chip key={k} on={method === k} onClick={() => setMethod(k)}><Icon size={15} aria-hidden className="mr-1 inline" />{METHOD_LABEL[k]}</Chip>; })}
          </div>
        </div>
        <div className="grid gap-1">
          <span className={LABEL}>When</span>
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="When it was paid">
            <Chip on={!picking && paidOn === today} onClick={() => { setPicking(false); setPaidOn(today); }}>Today</Chip>
            <Chip on={!picking && paidOn === yesterday} onClick={() => { setPicking(false); setPaidOn(yesterday); }}>Yesterday</Chip>
            <Chip on={picking} onClick={() => setPicking(true)}><Calendar size={15} aria-hidden className="mr-1 inline" />Pick a date</Chip>
          </div>
          {picking && <input type="date" aria-label="The day it was paid" className={INPUT} max={today} value={paidOn} onChange={e => setPaidOn(e.target.value)} />}
        </div>
        {method === "cash" ? (
          <Field label="Received by" htmlFor="nb-recv"><input id="nb-recv" className={INPUT} value={receivedBy} readOnly /></Field>
        ) : (
          <Field label={method === "razorpay" ? "Payment id" : "UTR / reference"} htmlFor="nb-ref">
            <input id="nb-ref" className={INPUT} autoComplete="off" maxLength={120} placeholder={method === "razorpay" ? "pay_Nx8…" : "e.g. 429817364512"}
              value={reference} onChange={e => setReference(e.target.value)} />
          </Field>
        )}
      </div>
    </BottomSheet>
  );
}

/** How the guest hears about the booking: from HAIP's WhatsApp now, from the agent's own WhatsApp after Create, or later. */
export function TellGuest({ form, set, preview }: { form: BookingForm; set: SetFn; preview: Preview | undefined }) {
  const seg = useSegment();
  const won = useWonLabel();
  const g = form.guest;
  const name = firstName(g?.name || form.newGuest?.name);
  const opt = (v: BookingForm["confirm"], label: string, aria: string, wa: boolean) => (
    <button type="button" role="radio" aria-checked={form.confirm === v} aria-label={aria} onClick={() => set({ confirm: v })}
      className={cn("flex min-h-10 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-full px-2 text-[14px] font-semibold transition-colors duration-150",
        form.confirm === v ? "bg-[var(--haip-fg)] text-[var(--haip-app-bg)]" : "text-[var(--haip-fg-2)]")}>
      {wa && <ChannelIcon channel="whatsapp" showBg={false} />}{label}
    </button>
  );
  return (
    <div className="grid gap-2" data-testid="tell-guest">
      <span className={LABEL}>Tell the guest</span>
      <div role="radiogroup" aria-label="Tell the guest" className="flex gap-0.5 rounded-full border border-[var(--haip-border)] bg-[var(--haip-card)] p-0.5">
        {opt("now", "HAIP", "Send from HAIP WhatsApp now", true)}
        {opt("mine", "Mine", "Send from my WhatsApp after creating", true)}
        {opt("later", "Later", "Send later, from the booking", false)}
      </div>
      {form.confirm === "now" && (
        <label className="flex min-h-11 items-center gap-2.5 text-[14.5px]">
          <input type="checkbox" className="size-5 accent-[var(--primary)]" checked={form.invoice} onChange={e => set({ invoice: e.target.checked })} />
          Attach the invoice (PDF)
        </label>
      )}
      {form.confirm !== "later" && (preview?.message_text
        ? <div data-testid="wa-preview" className="whitespace-pre-wrap rounded-[12px_12px_12px_4px] bg-[var(--haip-status-success-bg)] px-3 py-2.5 text-[14px] leading-relaxed text-[var(--haip-fg)] [overflow-wrap:anywhere]">{preview.message_text}</div>
        : <p className={HINT}>The message appears here once the guest, {seg.booking.one}, {seg.unit.one} and price are filled in.</p>)}
      <p className={HINT}>
        {form.confirm === "later" ? "Nothing goes to the guest now. You can send the confirmation later from the inbox."
          : form.confirm === "mine" ? `After you create the booking, your own WhatsApp opens on ${name}'s chat with this text ready. HAIP sends nothing.`
          : g && preview?.window_open ? `${name} ${g.wrote ?? "wrote recently"}, so it goes as a normal message.`
          : "Goes with the approved booking confirmation template (with the invoice) if the guest has not written in the last 24 hours."}
        {form.confirm === "now" && form.sendLink && preview?.window_open ? " The payment link is in the same message." : ""}
      </p>
      {won && (g || form.newGuest) && <Note tone="info">{name}&apos;s lead moves to {won} when you create the booking.</Note>}
    </div>
  );
}
