"use client";
// One bill beside the list (canvas "Bills" right panel): receipt, vendor GSTIN, MSME, unit, account, the amounts with
// TDS, pay from, what it posts, its payments. Paying = POST /accounts/bill-payments; how it was settled / vendor / number
// / due date = PATCH /accounts/bills/{type}/{ref}. TDS is only suggested (GET /accounts/tds-suggest): the person decides.
import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import api from "@/lib/api";
import { errorMessage } from "@/lib/bookings";
import { Card, EmptyState, StatusPill } from "@/components/ui/kit";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/components/ui/toast";
import { Camera, FileText } from "@/lib/icons";
import { shortDate } from "@/lib/accounts";
import { ApprovalBox } from "../approvals/Approvals";
import {
  TDS_SECTIONS, billStatus, money, netPay, tdsBase,
  type Bill, type BillDetail, type PayFrom, type TdsSuggestion, type Vendor,
} from "@/lib/payables";

const input = "min-h-12 w-full rounded-xl border border-[var(--haip-border)] bg-[var(--haip-card)] px-3 text-[16px] text-[var(--haip-fg)]";
const lbl = "flex flex-col gap-1.5 text-[14px] font-semibold text-[var(--haip-fg)]";
const row = "flex items-baseline justify-between gap-3 text-[14px]";

function Line({ label, value, strong, minus }: { label: string; value: string; strong?: boolean; minus?: boolean }) {
  return (
    <div className={`${row} ${strong ? "border-t border-[var(--haip-border)] pt-2 font-semibold" : ""}`}>
      <span className={strong ? "text-[var(--haip-fg)]" : "text-[var(--haip-fg-muted)]"}>{label}</span>
      <span className={`tabular-nums ${minus ? "text-[var(--haip-fg-muted)]" : "text-[var(--haip-fg)]"}`}>{value}</span>
    </div>
  );
}

export function usePayFrom() {
  return useQuery<{ accounts: PayFrom[]; advance_account_id: string | null }>({
    queryKey: ["accounts-pay-from"], staleTime: 300_000,
    queryFn: () => api.get("/accounts/pay-from").then(r => r.data),
  });
}

export function BillPanel({ bill, today, canEdit, onChanged, bare }: {
  bill: Bill; today: string; canEdit: boolean; onChanged: () => void; bare?: boolean;
}) {
  const { toast } = useToast();
  const detail = useQuery<BillDetail>({
    queryKey: ["accounts-bill", bill.bill_type, bill.bill_ref], staleTime: 15_000,
    queryFn: () => api.get(`/accounts/bills/${bill.bill_type}/${bill.bill_ref}`).then(r => r.data),
  });
  const payFrom = usePayFrom();
  const [mode, setMode] = useState<"view" | "pay" | "edit" | "settle">("view");
  useEffect(() => { setMode("view"); }, [bill.bill_type, bill.bill_ref]);
  const d = detail.data;

  const receipt = useMutation({
    mutationFn: () => api.get(`/accounts/bills/${bill.bill_type}/${bill.bill_ref}/receipt`).then(r => r.data.url as string),
    onSuccess: url => window.open(url, "_blank", "noopener"),
    onError: e => toast({ title: errorMessage(e, "Couldn't open the receipt."), variant: "error" }),
  });
  const upload = useMutation({
    mutationFn: (file: File) => {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("bill_type", bill.bill_type);
      fd.append("bill_ref", bill.bill_ref);
      return api.post("/accounts/receipts", fd);
    },
    onSuccess: () => { toast({ title: "Receipt added", variant: "success" }); detail.refetch(); onChanged(); },
    onError: e => toast({ title: errorMessage(e, "Couldn't add the receipt."), variant: "error" }),
  });

  const body = !d ? (
    detail.isError ? <EmptyState title="This bill didn't load" action={<button type="button" className="haip-btn-secondary min-h-11 px-4" onClick={() => detail.refetch()}>Try again</button>} />
      : <div className="flex flex-col gap-3" aria-busy="true"><Skeleton className="h-10" /><Skeleton className="h-40" /></div>
  ) : (
    <div className="flex flex-col gap-3">
      {!bare && (
        <div className="flex items-baseline justify-between gap-3">
          <h2 className="min-w-0 truncate font-[family-name:var(--font-display)] text-[19px] font-semibold text-[var(--haip-fg)]">
            {d.vendor ?? d.label}{d.bill_number ? ` · ${d.bill_number}` : ""}
          </h2>
          <span className="shrink-0 text-[13px] text-[var(--haip-fg-subtle)]">{d.due_on ? `Due ${shortDate(d.due_on)}` : shortDate(d.bill_date)}</span>
        </div>
      )}
      <div className="flex flex-wrap gap-1.5">
        <StatusPill tone={billStatus(d, today).tone}>{billStatus(d, today).text}</StatusPill>
        {d.repeats && <StatusPill tone="neutral">Every month</StatusPill>}
        {d.msme && <StatusPill tone="neutral">MSME</StatusPill>}
      </div>

      <div className="flex items-center gap-3 rounded-xl border border-dashed border-[var(--haip-border)] px-3 py-2.5 text-[14px]">
        <FileText size={18} className="shrink-0 text-[var(--haip-fg-subtle)]" />
        <span className="min-w-0 flex-1 text-[var(--haip-fg-muted)]">{d.has_receipt ? "Receipt photo" : "No receipt yet"}</span>
        {d.has_receipt ? (
          <button type="button" className="haip-btn-secondary min-h-10 px-3" disabled={receipt.isPending} onClick={() => receipt.mutate()}>Open</button>
        ) : canEdit && d.bill_type === "overhead" ? (
          <label className="haip-btn-secondary inline-flex min-h-10 cursor-pointer items-center gap-1.5 px-3">
            <Camera size={16} />{upload.isPending ? "Adding…" : "Add"}
            <input type="file" accept="image/*,application/pdf" className="sr-only" onChange={e => { const f = e.target.files?.[0]; if (f) upload.mutate(f); }} />
          </label>
        ) : null}
      </div>

      <div className="flex flex-col gap-1.5">
        <Line label="Unit" value={d.unit ?? "Whole business"} />
        <Line label="Account" value={d.account} />
        {d.vendor && <Line label="Vendor" value={d.vendor} />}
      </div>

      <div className="flex flex-col gap-1.5 rounded-xl bg-[var(--haip-app-bg)] p-3">
        <Line label={d.label} value={money(d.amount - d.gst)} />
        {d.gst > 0 && <Line label="GST on the bill" value={money(d.gst)} />}
        <Line label="Bill total" value={money(d.amount)} strong />
        {d.paid > 0 && d.settle === "owed" && <Line label="Paid so far" value={`−${money(d.paid)}`} minus />}
        {d.settle === "owed" && d.open > 0 && <Line label="Still owed" value={money(d.open)} strong />}
        {d.settle === "paid" && <Line label="Paid from" value={d.paid_from ?? "—"} />}
      </div>

      {d.approval && (d.approval.status === "pending" || d.state === "rejected") && (
        <ApprovalBox a={d.approval} onChanged={() => { detail.refetch(); onChanged(); }} />
      )}

      {d.warnings.map(w => <p key={w} className="rounded-xl bg-[var(--haip-accent-light)] px-3 py-2 text-[13.5px] text-[var(--haip-accent-ink)]">{w}</p>)}

      {mode === "pay" && <PayForm bill={d} today={today} accounts={payFrom.data?.accounts ?? []} advanceAccount={payFrom.data?.advance_account_id ?? null} onDone={() => { setMode("view"); detail.refetch(); onChanged(); }} onCancel={() => setMode("view")} />}
      {(mode === "edit" || mode === "settle") && (
        <EditForm bill={d} settleOnly={mode === "settle"} accounts={payFrom.data?.accounts ?? []}
          onDone={() => { setMode("view"); detail.refetch(); onChanged(); }} onCancel={() => setMode("view")} />
      )}

      <div>
        <p className="text-[13px] font-semibold text-[var(--haip-fg)]">What it posts</p>
        <p className="mt-1 text-[13px] text-[var(--haip-fg-muted)]">{d.posts}</p>
      </div>

      {d.payments.length > 0 && <Payments bill={d} canEdit={canEdit} onChanged={() => { detail.refetch(); onChanged(); }} />}

      {canEdit && mode === "view" && (d.state === "draft" || d.state === "rejected") && (
        <ConfirmDraft bill={d} onDone={() => { detail.refetch(); onChanged(); }} />
      )}
      {canEdit && mode === "view" && (
        <div className="flex flex-wrap gap-2">
          {d.settle === "owed" && d.open > 0 && (
            <button type="button" className="haip-btn-primary min-h-11 px-5" onClick={() => setMode("pay")}>Pay {money(d.open)}</button>
          )}
          {d.status === "not_recorded" && (
            <button type="button" className="haip-btn-primary min-h-11 px-5" onClick={() => setMode("settle")}>Say how it was paid</button>
          )}
          <button type="button" className="haip-btn-secondary min-h-11 px-4" onClick={() => setMode("edit")}>Edit</button>
        </div>
      )}
    </div>
  );
  return bare ? body : <Card className="px-4 py-4">{body}</Card>;
}

function ConfirmDraft({ bill, onDone }: { bill: BillDetail; onDone: () => void }) {
  const { toast } = useToast();
  const go = useMutation({
    mutationFn: () => api.post(`/accounts/bills/overhead/${bill.bill_ref}/confirm`),
    onSuccess: r => { toast({ title: r.data.state === "pending" ? "Sent for approval" : "Bill counted", variant: "success" }); onDone(); },
    onError: e => toast({ title: errorMessage(e, "Couldn't confirm it."), variant: "error" }),
  });
  return (
    <div className="flex flex-col gap-2 rounded-xl bg-[var(--haip-app-bg)] p-3 text-[13.5px] text-[var(--haip-fg)]">
      <p>{bill.state === "draft"
        ? "This bill came in by email and is not counted yet. Check the amount, vendor and date (Edit), then confirm it."
        : "This bill was not approved. Change what is wrong, then send it again."}</p>
      <button type="button" className="haip-btn-primary min-h-11 self-start px-5" disabled={go.isPending || !(bill.amount > 0)} onClick={() => go.mutate()}>
        {bill.state === "draft" ? "Confirm bill" : "Send again"}
      </button>
      {!(bill.amount > 0) && <p className="text-[12.5px] text-[var(--haip-fg-subtle)]">HAIP could not read a total: type it under Accounts › Expenses first.</p>}
    </div>
  );
}

function PayForm({ bill, today, accounts, advanceAccount, onDone, onCancel }: {
  bill: BillDetail; today: string; accounts: PayFrom[]; advanceAccount: string | null; onDone: () => void; onCancel: () => void;
}) {
  const { toast } = useToast();
  const vendors = useQuery<{ vendors: Vendor[] }>({
    queryKey: ["accounts-vendors"], staleTime: 60_000, enabled: !!bill.party_id,
    queryFn: () => api.get("/accounts/vendors").then(r => r.data),
  });
  const advance = vendors.data?.vendors.find(v => v.id === bill.party_id)?.advance ?? 0;
  const [how, setHow] = useState<"pay" | "tds_only">("pay");
  const [amount, setAmount] = useState(String(bill.open));
  const [paidOn, setPaidOn] = useState(today);
  const [from, setFrom] = useState(accounts.find(a => a.group === "bank")?.id ?? accounts[0]?.id ?? "");
  const [tds, setTds] = useState("");
  const [section, setSection] = useState(bill.tds_section ?? "");
  const [reference, setReference] = useState("");
  const base = tdsBase(Number(amount) || 0, bill.amount, bill.gst);
  const sug = useQuery<TdsSuggestion>({
    queryKey: ["accounts-tds", bill.party_id, base, paidOn], enabled: !!bill.party_id && base > 0,
    queryFn: () => api.get("/accounts/tds-suggest", { params: { party_id: bill.party_id, base, paid_on: paidOn } }).then(r => r.data),
  });
  useEffect(() => {
    if (sug.data?.section) { setSection(sug.data.section); setTds(sug.data.amount ? String(sug.data.amount) : ""); }
  }, [sug.data]);
  useEffect(() => { if (!from && accounts.length) setFrom(accounts.find(a => a.group === "bank")?.id ?? accounts[0].id); }, [accounts, from]);
  const fromAdvance = !!advanceAccount && from === advanceAccount;
  const tdsOnly = how === "tds_only";
  const n = tdsOnly ? Number(tds) || 0 : Number(amount), t = fromAdvance ? 0 : Number(tds) || 0;
  const problem = !(n > 0) ? (tdsOnly ? "Type the TDS." : "Type the amount.") : n > bill.open + 0.005 ? `Only ${money(bill.open)} is left to pay.`
    : !tdsOnly && t >= n ? "TDS must be less than the amount." : t > 0 && !section ? "Pick the TDS section."
    : !tdsOnly && !from ? "Pick where it was paid from." : fromAdvance && n > advance + 0.005 ? `Only ${money(advance)} of their advance is left.` : null;
  const pay = useMutation({
    mutationFn: () => api.post("/accounts/bill-payments", {
      paid_on: paidOn, mode: how, account_id: tdsOnly ? null : from, tds_amount: t, tds_section: t > 0 ? section : null,
      reference: reference.trim() || null, lines: [{ bill_type: bill.bill_type, bill_ref: bill.bill_ref, amount: n }],
    }),
    onSuccess: r => { toast({ title: r.data.status === "pending" ? "Payment sent for approval" : tdsOnly ? "TDS recorded" : "Payment recorded", variant: "success" }); onDone(); },
    onError: e => toast({ title: errorMessage(e, "Couldn't record the payment."), variant: "error" }),
  });
  return (
    <div className="flex flex-col gap-3 rounded-xl border border-[var(--haip-border)] p-3">
      <label className={lbl}>What to record
        <select className={input} value={how} onChange={e => setHow(e.target.value as typeof how)}>
          <option value="pay">Pay the vendor (TDS held back if any)</option>
          <option value="tds_only">Only the TDS, no money paid yet</option>
        </select>
      </label>
      <div className="grid grid-cols-2 gap-3">
        {!tdsOnly && <label className={lbl}>Amount (₹)<input className={input} inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value.replace(/[^\d.]/g, ""))} /></label>}
        <label className={lbl}>{tdsOnly ? "Dated" : "Paid on"}<input type="date" className={input} value={paidOn} max={today} onChange={e => setPaidOn(e.target.value)} /></label>
      </div>
      {!tdsOnly && (
        <label className={lbl}>Pay from
          <select className={input} value={from} onChange={e => setFrom(e.target.value)}>
            {accounts.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
            {advanceAccount && advance > 0 && <option value={advanceAccount}>Their advance ({money(advance)} left)</option>}
          </select>
        </label>
      )}
      {!fromAdvance && <div className="grid grid-cols-2 gap-3">
        <label className={lbl}>TDS held back (₹)<input className={input} inputMode="decimal" value={tds} placeholder="None" onChange={e => setTds(e.target.value.replace(/[^\d.]/g, ""))} /></label>
        <label className={lbl}>Section
          <select className={input} value={section} onChange={e => setSection(e.target.value)}>
            <option value="">None</option>
            {TDS_SECTIONS.map(s => <option key={s.value} value={s.value}>{s.value}</option>)}
          </select>
        </label>
      </div>}
      {sug.data?.note && <p className="text-[12.5px] text-[var(--haip-fg-subtle)]">{sug.data.note}{sug.data.no_pan ? " No PAN on this vendor: TDS is 20%." : ""}</p>}
      <label className={lbl}>Reference <span className="text-[12.5px] font-normal text-[var(--haip-fg-subtle)]">UTR or cheque no., optional</span>
        <input className={input} value={reference} maxLength={80} onChange={e => setReference(e.target.value)} />
      </label>
      {!tdsOnly && <div className={`${row} border-t border-[var(--haip-border)] pt-2 font-semibold`}><span>{fromAdvance ? "Taken from their advance" : "Pay the vendor"}</span><span className="tabular-nums">{money(netPay(n || 0, t))}</span></div>}
      {problem && (amount || tds) && <p className="text-[12.5px] text-[var(--haip-fg-subtle)]">{problem}</p>}
      <div className="flex gap-2">
        <button type="button" className="haip-btn-primary min-h-11 flex-1" disabled={!!problem || pay.isPending} onClick={() => pay.mutate()}>{pay.isPending ? "Saving…" : tdsOnly ? `Record TDS ${money(n || 0)}` : `Pay ${money(netPay(n || 0, t))}`}</button>
        <button type="button" className="haip-btn-secondary min-h-11 px-4" onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
}

function EditForm({ bill, settleOnly, accounts, onDone, onCancel }: {
  bill: BillDetail; settleOnly: boolean; accounts: PayFrom[]; onDone: () => void; onCancel: () => void;
}) {
  const { toast } = useToast();
  const vendors = useQuery<{ vendors: Vendor[] }>({
    queryKey: ["accounts-vendors"], staleTime: 60_000, queryFn: () => api.get("/accounts/vendors").then(r => r.data),
  });
  const [party, setParty] = useState(bill.party_id ?? "");
  const [number, setNumber] = useState(bill.bill_number ?? "");
  const [due, setDue] = useState(bill.due_on ?? "");
  const [settle, setSettle] = useState<"paid" | "owed" | "">(bill.settle ?? (settleOnly ? "paid" : ""));
  const [from, setFrom] = useState(bill.paid_from_account_id ?? accounts[0]?.id ?? "");
  const save = useMutation({
    mutationFn: () => api.patch(`/accounts/bills/${bill.bill_type}/${bill.bill_ref}`, {
      ...(settleOnly ? {} : { party_id: party || null, bill_number: number.trim() || null, due_on: due || null }),
      ...(settle ? { settle, paid_from_account_id: settle === "paid" ? from : null } : { settle: null }),
    }),
    onSuccess: () => { toast({ title: "Bill saved", variant: "success" }); onDone(); },
    onError: e => toast({ title: errorMessage(e, "Couldn't save the bill."), variant: "error" }),
  });
  return (
    <div className="flex flex-col gap-3 rounded-xl border border-[var(--haip-border)] p-3">
      {!settleOnly && (
        <>
          <label className={lbl}>Vendor
            <select className={input} value={party} onChange={e => setParty(e.target.value)}>
              <option value="">Not picked</option>
              {vendors.data?.vendors.map(v => <option key={v.id} value={v.id}>{v.name}</option>)}
            </select>
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className={lbl}>Bill no.<input className={input} value={number} maxLength={60} onChange={e => setNumber(e.target.value)} /></label>
            <label className={lbl}>Due on<input type="date" className={input} value={due} onChange={e => setDue(e.target.value)} /></label>
          </div>
        </>
      )}
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-[14px] font-semibold text-[var(--haip-fg)]">How it is paid</legend>
        {([["paid", "Paid already"], ["owed", "We owe the vendor (pay later)"], ...(settleOnly ? [] : [["", "Not recorded"]])] as [string, string][]).map(([v, l]) => (
          <label key={v || "none"} className="flex min-h-11 items-center gap-3 text-[15px] text-[var(--haip-fg)]">
            <input type="radio" name="settle" className="size-5 accent-[var(--primary)]" checked={settle === v} onChange={() => setSettle(v as typeof settle)} />{l}
          </label>
        ))}
      </fieldset>
      {settle === "paid" && (
        <label className={lbl}>Paid from
          <select className={input} value={from} onChange={e => setFrom(e.target.value)}>
            {accounts.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        </label>
      )}
      <div className="flex gap-2">
        <button type="button" className="haip-btn-primary min-h-11 flex-1" disabled={save.isPending || (settle === "paid" && !from)} onClick={() => save.mutate()}>{save.isPending ? "Saving…" : "Save"}</button>
        <button type="button" className="haip-btn-secondary min-h-11 px-4" onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
}

function Payments({ bill, canEdit, onChanged }: { bill: BillDetail; canEdit: boolean; onChanged: () => void }) {
  const { toast } = useToast();
  const voidIt = useMutation({
    mutationFn: (id: string) => api.post(`/accounts/bill-payments/${id}/void`, { reason: "Recorded by mistake" }),
    onSuccess: () => { toast({ title: "Payment voided", variant: "success" }); onChanged(); },
    onError: e => toast({ title: errorMessage(e, "Couldn't void it."), variant: "error" }),
  });
  return (
    <div className="flex flex-col gap-1.5">
      <p className="text-[13px] font-semibold text-[var(--haip-fg)]">Payments</p>
      {bill.payments.map(p => (
        <div key={p.payment_id} className={`${row} border-t border-[var(--haip-border)] pt-1.5`}>
          <span className={`min-w-0 ${p.status === "void" ? "text-[var(--haip-fg-subtle)] line-through" : "text-[var(--haip-fg-muted)]"}`}>
            {shortDate(p.paid_on)} · {p.account ?? "—"}{p.tds_amount ? ` · TDS ${p.tds_section} ${money(p.tds_amount)}` : ""}
          </span>
          <span className="flex shrink-0 items-center gap-2">
            <span className="tabular-nums">{money(p.applied)}</span>
            {canEdit && p.status === "posted" && (
              <button type="button" className="min-h-10 rounded-full px-2 text-[13px] text-[var(--haip-status-danger-fg)] hover:bg-[var(--hover-bg)]"
                onClick={() => { if (window.confirm("Void this payment? The bill is owed again and the books reverse it.")) voidIt.mutate(p.payment_id); }}>Void</button>
            )}
          </span>
        </div>
      ))}
    </div>
  );
}
