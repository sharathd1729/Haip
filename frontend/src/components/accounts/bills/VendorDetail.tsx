"use client";
// One vendor inside Bills › Vendors: their statement (bills, payments, advances, netting, running balance), paying an
// advance before a bill exists, and setting what we owe them against what they owe us on a booking (a partner who is
// both). GET /accounts/vendors/{id}/statement, POST .../advance, GET/POST .../netting, GET .../bank (audited reveal).
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import api from "@/lib/api";
import { errorMessage } from "@/lib/bookings";
import { EmptyState } from "@/components/ui/kit";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/components/ui/toast";
import { shortDate } from "@/lib/accounts";
import { TDS_SECTIONS, money, type StatementRow, type Vendor } from "@/lib/payables";
import { usePayFrom } from "./BillPanel";

const input = "min-h-12 w-full rounded-xl border border-[var(--haip-border)] bg-[var(--haip-card)] px-3 text-[16px] text-[var(--haip-fg)]";
const lbl = "flex flex-col gap-1.5 text-[14px] font-semibold text-[var(--haip-fg)]";
const num = (v: string) => v.replace(/[^\d.]/g, "");

interface Statement { opening: number; closing: number; advance_left: number; rows: StatementRow[] }

export function VendorDetail({ v, canEdit, today, onEdit, onChanged }: {
  v: Vendor; canEdit: boolean; today: string; onEdit: () => void; onChanged: () => void;
}) {
  const { toast } = useToast();
  const [form, setForm] = useState<"advance" | "net" | null>(null);
  const st = useQuery<Statement>({
    queryKey: ["accounts-vendor-statement", v.id], staleTime: 15_000,
    queryFn: () => api.get(`/accounts/vendors/${v.id}/statement`).then(r => r.data),
  });
  const bank = useMutation({
    mutationFn: () => api.get(`/accounts/vendors/${v.id}/bank`).then(r => r.data as { account: string | null; upi: string | null }),
    onError: e => toast({ title: errorMessage(e, "Couldn't show it."), variant: "error" }),
  });
  const done = () => { setForm(null); st.refetch(); onChanged(); };
  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-3">
        <div className="rounded-xl bg-[var(--haip-app-bg)] p-3">
          <p className="text-[12.5px] text-[var(--haip-fg-subtle)]">{(st.data?.closing ?? 0) < 0 ? "They hold our advance" : "We owe them"}</p>
          <p className="text-[19px] font-semibold tabular-nums">{st.data ? money(Math.abs(st.data.closing)) : "—"}</p>
        </div>
        <div className="rounded-xl bg-[var(--haip-app-bg)] p-3">
          <p className="text-[12.5px] text-[var(--haip-fg-subtle)]">Advance left</p>
          <p className="text-[19px] font-semibold tabular-nums">{money(st.data?.advance_left ?? v.advance)}</p>
        </div>
      </div>

      <div className="flex flex-col gap-1 text-[14px] text-[var(--haip-fg)]">
        {v.has_bank || v.has_upi ? (
          <p>
            Pay to: {v.bank_holder ?? v.name}{v.bank_ifsc ? ` · ${v.bank_ifsc}` : ""}{v.bank_last4 ? ` · ··${v.bank_last4}` : ""}{v.has_upi ? " · UPI" : ""}
            {canEdit && !bank.data && (
              <button type="button" className="ml-2 min-h-10 text-[13px] font-semibold text-[var(--primary)] underline" onClick={() => bank.mutate()}>Show in full</button>
            )}
          </p>
        ) : <p className="text-[var(--haip-fg-muted)]">No bank account or UPI saved (Edit to add).</p>}
        {bank.data && <p className="font-mono text-[13.5px]">{[bank.data.account, bank.data.upi].filter(Boolean).join(" · ")}</p>}
        {v.guest_name && <p className="text-[var(--haip-fg-muted)]">Also a guest or agent: {v.guest_name}</p>}
      </div>

      {canEdit && !form && (
        <div className="flex flex-wrap gap-2">
          <button type="button" className="haip-btn-secondary min-h-11 px-4" onClick={onEdit}>Edit</button>
          <button type="button" className="haip-btn-secondary min-h-11 px-4" onClick={() => setForm("advance")}>Pay an advance</button>
          {v.guest_id && <button type="button" className="haip-btn-secondary min-h-11 px-4" onClick={() => setForm("net")}>Set against their booking</button>}
        </div>
      )}
      {form === "advance" && <AdvanceForm v={v} today={today} onDone={done} onCancel={() => setForm(null)} />}
      {form === "net" && <NetForm v={v} today={today} onDone={done} onCancel={() => setForm(null)} />}

      <div>
        <h3 className="mb-2 text-[14px] font-semibold text-[var(--haip-fg)]">Statement</h3>
        {st.isPending ? <Skeleton className="h-32" /> : st.isError ? (
          <EmptyState title="The statement didn't load" action={<button type="button" className="haip-btn-secondary min-h-11 px-4" onClick={() => st.refetch()}>Try again</button>} />
        ) : !st.data?.rows.length ? <p className="text-[13.5px] text-[var(--haip-fg-muted)]">Nothing with this vendor yet.</p> : (
          <ul className="divide-y divide-[var(--haip-border)] text-[13.5px]">
            {st.data.rows.map((r, i) => (
              <li key={i} className="flex items-baseline justify-between gap-3 py-2">
                <span className="min-w-0">
                  <span className="block truncate text-[var(--haip-fg)]">{r.text}</span>
                  <span className="block text-[12.5px] text-[var(--haip-fg-subtle)]">{shortDate(r.on)}{r.note ? ` · ${r.note}` : ""}</span>
                </span>
                <span className="shrink-0 text-right tabular-nums">
                  <span className="block font-semibold">{r.debit ? money(r.debit) : r.credit ? `−${money(r.credit)}` : "—"}</span>
                  <span className="block text-[12px] text-[var(--haip-fg-subtle)]">{money(r.balance)}</span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function AdvanceForm({ v, today, onDone, onCancel }: { v: Vendor; today: string; onDone: () => void; onCancel: () => void }) {
  const { toast } = useToast();
  const payFrom = usePayFrom();
  const accounts = payFrom.data?.accounts ?? [];
  const [amount, setAmount] = useState("");
  const [on, setOn] = useState(today);
  const [from, setFrom] = useState("");
  const [tds, setTds] = useState("");
  const [section, setSection] = useState(v.tds_section ?? "");
  const acct = from || accounts.find(a => a.group === "bank")?.id || "";
  const n = Number(amount), t = Number(tds) || 0;
  const go = useMutation({
    mutationFn: () => api.post(`/accounts/vendors/${v.id}/advance`, {
      party_id: v.id, paid_on: on, account_id: acct, amount: n, tds_amount: t, tds_section: t > 0 ? section : null,
    }),
    onSuccess: r => { toast({ title: r.data.status === "pending" ? "Advance sent for approval" : "Advance recorded", variant: "success" }); onDone(); },
    onError: e => toast({ title: errorMessage(e, "Couldn't record it."), variant: "error" }),
  });
  return (
    <div className="flex flex-col gap-3 rounded-xl border border-[var(--haip-border)] p-3">
      <div className="grid grid-cols-2 gap-3">
        <label className={lbl}>Paid (₹)<input className={input} inputMode="decimal" value={amount} onChange={e => setAmount(num(e.target.value))} /></label>
        <label className={lbl}>On<input type="date" className={input} value={on} max={today} onChange={e => setOn(e.target.value)} /></label>
      </div>
      <label className={lbl}>From
        <select className={input} value={acct} onChange={e => setFrom(e.target.value)}>
          {accounts.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
        </select>
      </label>
      <div className="grid grid-cols-2 gap-3">
        <label className={lbl}>TDS held back (₹)<input className={input} inputMode="decimal" value={tds} placeholder="None" onChange={e => setTds(num(e.target.value))} /></label>
        <label className={lbl}>Section
          <select className={input} value={section} onChange={e => setSection(e.target.value)}>
            <option value="">None</option>
            {TDS_SECTIONS.map(s => <option key={s.value} value={s.value}>{s.value}</option>)}
          </select>
        </label>
      </div>
      <p className="text-[12.5px] text-[var(--haip-fg-subtle)]">Their next bills can be paid from this advance (Pay from: Their advance).</p>
      <div className="flex gap-2">
        <button type="button" className="haip-btn-primary min-h-11 flex-1" disabled={!(n > 0) || !acct || (t > 0 && !section) || go.isPending} onClick={() => go.mutate()}>Record advance</button>
        <button type="button" className="haip-btn-secondary min-h-11 px-4" onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
}

function NetForm({ v, today, onDone, onCancel }: { v: Vendor; today: string; onDone: () => void; onCancel: () => void }) {
  const { toast } = useToast();
  const list = useQuery<{ bookings: { stay_id: string; check_in: string; unit: string | null; owed: number }[] }>({
    queryKey: ["accounts-netting", v.id], queryFn: () => api.get(`/accounts/vendors/${v.id}/netting`).then(r => r.data),
  });
  const [stay, setStay] = useState("");
  const [amount, setAmount] = useState("");
  const pick = list.data?.bookings.find(b => b.stay_id === stay);
  const cap = Math.min(pick?.owed ?? 0, v.open ?? 0);
  const n = Number(amount);
  const go = useMutation({
    mutationFn: () => api.post(`/accounts/vendors/${v.id}/netting`, { stay_id: stay, amount: n, on: today }),
    onSuccess: () => { toast({ title: "Set off recorded", variant: "success" }); onDone(); },
    onError: e => toast({ title: errorMessage(e, "Couldn't record it."), variant: "error" }),
  });
  return (
    <div className="flex flex-col gap-3 rounded-xl border border-[var(--haip-border)] p-3">
      {list.isPending ? <Skeleton className="h-12" /> : !list.data?.bookings.length ? (
        <p className="text-[13.5px] text-[var(--haip-fg-muted)]">None of their bookings owes money now.</p>
      ) : (
        <>
          <label className={lbl}>Their booking
            <select className={input} value={stay} onChange={e => { setStay(e.target.value); setAmount(""); }}>
              <option value="">Pick a booking</option>
              {list.data.bookings.map(b => <option key={b.stay_id} value={b.stay_id}>{shortDate(b.check_in)}{b.unit ? ` · ${b.unit}` : ""} · owes {money(b.owed)}</option>)}
            </select>
          </label>
          <label className={lbl}>Set off (₹) {pick && <span className="text-[12.5px] font-normal text-[var(--haip-fg-subtle)]">up to {money(cap)}</span>}
            <input className={input} inputMode="decimal" value={amount} onChange={e => setAmount(num(e.target.value))} />
          </label>
          <p className="text-[12.5px] text-[var(--haip-fg-subtle)]">Records a payment on the booking and a payment of their oldest open bills, of the same amount. No money moves.</p>
        </>
      )}
      <div className="flex gap-2">
        <button type="button" className="haip-btn-primary min-h-11 flex-1" disabled={!stay || !(n > 0) || n > cap + 0.005 || go.isPending} onClick={() => go.mutate()}>Set off</button>
        <button type="button" className="haip-btn-secondary min-h-11 px-4" onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
}
