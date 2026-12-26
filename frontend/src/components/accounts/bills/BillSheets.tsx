"use client";
// Accounts › Bills side panels: Add bill (optionally from a receipt photo HAIP reads first) and Vendors (who we buy from,
// their GSTIN / PAN / MSME / TDS section / payment terms). POST /accounts/receipts, /accounts/bills, /accounts/vendors.
// The receipt read only FILLS the form; a person checks it and saves (plan design rule 5).
import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import api from "@/lib/api";
import { errorMessage } from "@/lib/bookings";
import { Drawer, EmptyState, StatusPill } from "@/components/ui/kit";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/components/ui/toast";
import { Camera, Plus } from "@/lib/icons";
import type { Expenses } from "@/lib/accounts";
import { OVERHEAD_CATEGORIES, TDS_SECTIONS, money, type ReceiptRead, type Vendor } from "@/lib/payables";
import { usePayFrom } from "./BillPanel";
import { VendorDetail } from "./VendorDetail";

const input = "min-h-12 w-full rounded-xl border border-[var(--haip-border)] bg-[var(--haip-card)] px-3 text-[16px] text-[var(--haip-fg)]";
const lbl = "flex flex-col gap-1.5 text-[14px] font-semibold text-[var(--haip-fg)]";
const hint = "text-[12.5px] font-normal text-[var(--haip-fg-subtle)]";
const num = (v: string) => v.replace(/[^\d.]/g, "");

interface BillForm {
  label: string; category: string; amount: string; gst: string; bill_date: string; due_on: string; property_id: string;
  party_id: string; bill_number: string; settle: "owed" | "paid"; paid_from: string; note: string; receipt_key: string | null;
}

function useVendors(enabled = true) {
  return useQuery<{ vendors: Vendor[] }>({
    queryKey: ["accounts-vendors"], enabled, staleTime: 60_000, queryFn: () => api.get("/accounts/vendors").then(r => r.data),
  });
}

export function AddBillSheet({ open, snap, month, today, onOpenChange, onDone }: {
  open: boolean; snap: boolean; month: string | null; today: string; onOpenChange: (o: boolean) => void; onDone: () => void;
}) {
  const { toast } = useToast();
  const blank: BillForm = { label: "", category: "maintenance", amount: "", gst: "", bill_date: today, due_on: "", property_id: "",
    party_id: "", bill_number: "", settle: "owed", paid_from: "", note: "", receipt_key: null };
  const [f, setF] = useState<BillForm>(blank);
  const [job, setJob] = useState<string | null>(null);
  const [readNote, setReadNote] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const set = (p: Partial<BillForm>) => setF(prev => ({ ...prev, ...p }));
  useEffect(() => { if (open) { setF({ ...blank, bill_date: today }); setJob(null); setReadNote(null); setErr(null); } }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const vendors = useVendors(open);
  const payFrom = usePayFrom();
  const meta = useQuery<Expenses>({
    queryKey: ["accounts-expenses", month], enabled: open && !!month, staleTime: 60_000,
    queryFn: () => api.get("/accounts/expenses", { params: { month } }).then(r => r.data),
  });

  const upload = useMutation({
    mutationFn: (file: File) => { const fd = new FormData(); fd.append("file", file); return api.post("/accounts/receipts", fd).then(r => r.data); },
    onSuccess: (d: { job_id: string; receipt_key: string; reading: boolean }) => {
      set({ receipt_key: d.receipt_key });
      if (d.reading) { setJob(d.job_id); setReadNote("Reading the receipt…"); } else setReadNote("PDF saved with the bill. Type the details below.");
    },
    onError: e => setErr(errorMessage(e, "Couldn't upload the photo.")),
  });
  const read = useQuery<ReceiptRead>({
    queryKey: ["accounts-receipt", job], enabled: !!job,
    refetchInterval: q => (q.state.data && q.state.data.status !== "pending" ? false : 2000),
    queryFn: () => api.get(`/accounts/receipts/${job}`).then(r => r.data),
  });
  useEffect(() => {
    const d = read.data;
    if (!d || d.status === "pending") return;
    setJob(null);
    if (d.status === "failed" || !d.fields) { setReadNote(d.reason ?? "HAIP couldn't read it. Type the details below."); return; }
    const x = d.fields;
    const match = x.vendor && vendors.data?.vendors.find(v => v.name.toLowerCase() === x.vendor!.toLowerCase() || (x.gstin && v.gstin === x.gstin));
    setF(prev => ({
      ...prev,
      label: x.label ?? prev.label, category: x.category || prev.category,
      amount: x.amount != null ? String(x.amount) : prev.amount, gst: x.gst_amount != null ? String(x.gst_amount) : prev.gst,
      bill_date: x.bill_date && x.bill_date <= today ? x.bill_date : prev.bill_date, due_on: x.due_on ?? prev.due_on,
      bill_number: x.bill_number ?? prev.bill_number, party_id: match ? match.id : prev.party_id,
    }));
    setReadNote(`Filled by HAIP from the photo${x.confident ? "" : " (not sure of everything)"}. Check every field before saving.${!match && x.vendor ? ` Vendor on the bill: ${x.vendor}${x.gstin ? ` (${x.gstin})` : ""}. Add them under Vendors.` : ""}`);
  }, [read.data]); // eslint-disable-line react-hooks/exhaustive-deps

  const amount = Number(f.amount), gst = Number(f.gst) || 0;
  const problem = !f.label.trim() ? "Say what it was for." : !(amount > 0) ? "Type the bill total." : gst >= amount ? "GST must be less than the total."
    : f.settle === "paid" && !f.paid_from ? "Pick where it was paid from." : f.due_on && f.due_on < f.bill_date ? "Due date is before the bill date." : null;
  const save = useMutation({
    mutationFn: () => api.post("/accounts/bills", {
      label: f.label.trim(), category: f.category, amount, gst_amount: gst || null, bill_date: f.bill_date,
      property_id: f.property_id || null, party_id: f.party_id || null, bill_number: f.bill_number.trim() || null,
      due_on: f.settle === "owed" ? f.due_on || null : null, settle: f.settle, paid_from_account_id: f.settle === "paid" ? f.paid_from : null,
      receipt_key: f.receipt_key, note: f.note.trim() || null,
    }),
    onSuccess: () => { toast({ title: "Bill added", variant: "success" }); onOpenChange(false); onDone(); },
    onError: e => setErr(errorMessage(e, "Couldn't save the bill.")),
  });

  return (
    <Drawer open={open} onOpenChange={onOpenChange} title={snap ? "Snap a receipt" : "Add bill"}
      description="A cost that belongs to no one booking. Bills of a trip or stay come in on its file."
      footer={
        <div className="flex w-full flex-col gap-2">
          {err && <p role="alert" className="text-[13.5px] text-[var(--haip-status-danger-fg)]">{err}</p>}
          <button type="button" className="haip-btn-primary min-h-12 w-full" disabled={!!problem || save.isPending || !!job} onClick={() => { setErr(null); save.mutate(); }}>
            {save.isPending ? "Saving…" : "Save bill"}
          </button>
          {problem && f.label && <p className={hint}>{problem}</p>}
        </div>
      }>
      <div className="flex flex-col gap-4">
        <label className={`flex min-h-14 cursor-pointer items-center gap-3 rounded-xl border border-dashed border-[var(--haip-border)] px-4 text-[15px] ${snap ? "bg-[var(--haip-primary-tint)]" : ""}`}>
          <Camera size={20} className="shrink-0 text-[var(--primary)]" />
          <span className="min-w-0 flex-1">
            {f.receipt_key ? "Receipt added" : "Photo of the bill"}
            <span className={`block ${hint}`}>{readNote ?? "HAIP reads the vendor, number, date and amounts for you to check."}</span>
          </span>
          {(upload.isPending || job) && <span className={hint}>…</span>}
          <input type="file" accept="image/*,application/pdf" capture={snap ? "environment" : undefined} className="sr-only"
            onChange={e => { const file = e.target.files?.[0]; if (file) { setErr(null); upload.mutate(file); } }} />
        </label>
        {job && <Skeleton className="h-6" />}
        <label className={lbl}>Vendor
          <select className={input} value={f.party_id} onChange={e => set({ party_id: e.target.value })}>
            <option value="">Not picked</option>
            {vendors.data?.vendors.map(v => <option key={v.id} value={v.id}>{v.name}</option>)}
          </select>
        </label>
        <label className={lbl}>What it was for<input className={input} value={f.label} maxLength={120} placeholder="AC service, 2 units" onChange={e => set({ label: e.target.value })} /></label>
        <div className="grid grid-cols-2 gap-3">
          <label className={lbl}>Account
            <select className={input} value={f.category} onChange={e => set({ category: e.target.value })}>
              {OVERHEAD_CATEGORIES.map(c => <option key={c.value} value={c.value}>{c.label}</option>)}
            </select>
          </label>
          <label className={lbl}>Bill no.<input className={input} value={f.bill_number} maxLength={60} onChange={e => set({ bill_number: e.target.value })} /></label>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <label className={lbl}>Bill total, with GST (₹)<input className={input} inputMode="decimal" value={f.amount} onChange={e => set({ amount: num(e.target.value) })} /></label>
          <label className={lbl}>GST on the bill (₹)<input className={input} inputMode="decimal" value={f.gst} placeholder="None" onChange={e => set({ gst: num(e.target.value) })} /></label>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <label className={lbl}>Bill date<input type="date" className={input} value={f.bill_date} max={today} onChange={e => set({ bill_date: e.target.value })} /></label>
          <label className={lbl}>For
            <select className={input} value={f.property_id} onChange={e => set({ property_id: e.target.value })}>
              <option value="">Whole business</option>
              {meta.data?.units.map(u => <option key={u.id} value={u.id}>{u.name}</option>)}
            </select>
          </label>
        </div>
        <fieldset className="flex flex-col gap-1">
          <legend className="mb-1 text-[14px] font-semibold text-[var(--haip-fg)]">How it is paid</legend>
          <label className="flex min-h-11 items-center gap-3 text-[15px]"><input type="radio" className="size-5 accent-[var(--primary)]" checked={f.settle === "owed"} onChange={() => set({ settle: "owed" })} />We owe the vendor (pay later)</label>
          <label className="flex min-h-11 items-center gap-3 text-[15px]"><input type="radio" className="size-5 accent-[var(--primary)]" checked={f.settle === "paid"} onChange={() => set({ settle: "paid", paid_from: f.paid_from || (payFrom.data?.accounts[0]?.id ?? "") })} />Paid already</label>
        </fieldset>
        {f.settle === "owed" ? (
          <label className={lbl}>Due on <span className={hint}>Empty = the vendor&apos;s payment terms</span>
            <input type="date" className={input} value={f.due_on} min={f.bill_date} onChange={e => set({ due_on: e.target.value })} />
          </label>
        ) : (
          <label className={lbl}>Paid from
            <select className={input} value={f.paid_from} onChange={e => set({ paid_from: e.target.value })}>
              {payFrom.data?.accounts.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </label>
        )}
        <label className={lbl}>Note <span className={hint}>Optional</span>
          <textarea className={`${input} min-h-20 py-2`} value={f.note} maxLength={500} onChange={e => set({ note: e.target.value })} />
        </label>
      </div>
    </Drawer>
  );
}

interface VendorForm {
  id: string | null; name: string; gstin: string; pan: string; msme: boolean; tds_section: string; terms: string; note: string;
  holder: string; ifsc: string; account: string; upi: string; guest_id: string; guest_name: string;
}

export function VendorsSheet({ open, canEdit, today, onOpenChange, onDone }: {
  open: boolean; canEdit: boolean; today: string; onOpenChange: (o: boolean) => void; onDone: () => void;
}) {
  const { toast } = useToast();
  const list = useVendors(open);
  const [edit, setEdit] = useState<VendorForm | null>(null);
  const [viewing, setViewing] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [guestQ, setGuestQ] = useState("");
  useEffect(() => { if (!open) { setEdit(null); setViewing(null); setErr(null); } }, [open]);
  const guests = useQuery<{ id: string; name: string | null }[]>({
    queryKey: ["guest-search", guestQ.trim()], enabled: !!edit && guestQ.trim().length >= 2,
    queryFn: () => api.get("/guests", { params: { search: guestQ.trim(), limit: 8 } }).then(r => r.data),
  });
  const shown = list.data?.vendors.find(v => v.id === viewing) ?? null;
  const save = useMutation({
    mutationFn: (v: VendorForm) => {
      const body = {
        name: v.name.trim(), gstin: v.gstin.trim() || null, msme: v.msme, tds_section: v.tds_section || null,
        payment_terms_days: v.terms ? Number(v.terms) : null, note: v.note.trim() || null,
        ...(v.pan.trim() ? { pan: v.pan.trim() } : {}),
        bank_holder: v.holder.trim() || null, bank_ifsc: v.ifsc.trim() || null, guest_id: v.guest_id || null,
        ...(v.account.trim() ? { bank_account: v.account.trim() } : {}),
        ...(v.upi.trim() ? { upi: v.upi.trim() } : {}),
      };
      return v.id ? api.patch(`/accounts/vendors/${v.id}`, body) : api.post("/accounts/vendors", body);
    },
    onSuccess: () => { toast({ title: "Vendor saved", variant: "success" }); setEdit(null); list.refetch(); onDone(); },
    onError: e => setErr(errorMessage(e, "Couldn't save the vendor.")),
  });
  const start = (v: Vendor | null) => {
    setErr(null);
    const bank = { holder: v?.bank_holder ?? "", ifsc: v?.bank_ifsc ?? "", account: "", upi: "", guest_id: v?.guest_id ?? "", guest_name: v?.guest_name ?? "" };
    setGuestQ("");
    setEdit(v ? { id: v.id, name: v.name, gstin: v.gstin ?? "", pan: "", msme: v.msme, tds_section: v.tds_section ?? "", terms: v.payment_terms_days == null ? "" : String(v.payment_terms_days), note: v.note ?? "", ...bank }
      : { id: null, name: "", gstin: "", pan: "", msme: false, tds_section: "", terms: "", note: "", ...bank });
  };
  const s = (p: Partial<VendorForm>) => setEdit(prev => (prev ? { ...prev, ...p } : prev));

  return (
    <Drawer open={open} onOpenChange={onOpenChange} title={edit ? (edit.id ? "Change vendor" : "Add vendor") : shown ? shown.name : "Vendors"}
      description={edit ? "Their GSTIN and PAN set the TDS suggested when you pay them." : "Who you buy from, and what you owe each."}
      footer={edit ? (
        <div className="flex w-full flex-col gap-2">
          {err && <p role="alert" className="text-[13.5px] text-[var(--haip-status-danger-fg)]">{err}</p>}
          <div className="flex gap-2">
            <button type="button" className="haip-btn-secondary min-h-12 px-4" onClick={() => setEdit(null)}>Back</button>
            <button type="button" className="haip-btn-primary min-h-12 flex-1" disabled={!edit.name.trim() || save.isPending} onClick={() => save.mutate(edit)}>{save.isPending ? "Saving…" : "Save vendor"}</button>
          </div>
        </div>
      ) : shown ? (
        <button type="button" className="haip-btn-secondary min-h-12 w-full" onClick={() => setViewing(null)}>Back to vendors</button>
      ) : canEdit ? (
        <button type="button" className="haip-btn-primary inline-flex min-h-12 w-full items-center justify-center gap-1.5" onClick={() => start(null)}><Plus size={16} />Add vendor</button>
      ) : undefined}>
      {edit ? (
        <div className="flex flex-col gap-4">
          <label className={lbl}>Name<input className={input} value={edit.name} maxLength={200} onChange={e => s({ name: e.target.value })} /></label>
          <label className={lbl}>GSTIN <span className={hint}>Optional. Its PAN is read from it.</span>
            <input className={`${input} uppercase`} value={edit.gstin} maxLength={15} onChange={e => s({ gstin: e.target.value.toUpperCase() })} />
          </label>
          <label className={lbl}>PAN <span className={hint}>{edit.id ? "Type it again only to change it. Stored encrypted." : "Stored encrypted. Without it TDS is 20%."}</span>
            <input className={`${input} uppercase`} value={edit.pan} maxLength={10} onChange={e => s({ pan: e.target.value.toUpperCase() })} />
          </label>
          <label className={lbl}>TDS section
            <select className={input} value={edit.tds_section} onChange={e => s({ tds_section: e.target.value })}>
              <option value="">No TDS</option>
              {TDS_SECTIONS.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
            </select>
          </label>
          <label className={lbl}>Pays in (days) <span className={hint}>Sets each bill&apos;s due date</span>
            <input className={input} inputMode="numeric" value={edit.terms} onChange={e => s({ terms: e.target.value.replace(/\D/g, "").slice(0, 3) })} />
          </label>
          <label className="flex min-h-12 items-center gap-3 text-[15px] text-[var(--haip-fg)]">
            <input type="checkbox" className="size-5 accent-[var(--primary)]" checked={edit.msme} onChange={e => s({ msme: e.target.checked })} />
            MSME registered (Udyam) <span className={hint}>bills are flagged after 45 days</span>
          </label>
          <fieldset className="flex flex-col gap-3 border-t border-[var(--haip-border)] pt-4">
            <legend className="text-[14px] font-semibold text-[var(--haip-fg)]">Where to pay them <span className={hint}>Optional. Stored encrypted.</span></legend>
            <label className={lbl}>Account holder<input className={input} value={edit.holder} maxLength={120} onChange={e => s({ holder: e.target.value })} /></label>
            <div className="grid grid-cols-2 gap-3">
              <label className={lbl}>IFSC<input className={`${input} uppercase`} value={edit.ifsc} maxLength={11} onChange={e => s({ ifsc: e.target.value.toUpperCase() })} /></label>
              <label className={lbl}>Account no.<input className={input} inputMode="numeric" value={edit.account} maxLength={18}
                placeholder={edit.id ? "Type only to change" : ""} onChange={e => s({ account: e.target.value.replace(/\D/g, "") })} /></label>
            </div>
            <label className={lbl}>UPI id<input className={input} value={edit.upi} maxLength={130} placeholder={edit.id ? "Type only to change" : "name@bank"} onChange={e => s({ upi: e.target.value.trim() })} /></label>
          </fieldset>
          <div className="flex flex-col gap-1.5 border-t border-[var(--haip-border)] pt-4">
            <span className="text-[14px] font-semibold text-[var(--haip-fg)]">Also a guest or agent? <span className={hint}>To set what they owe us against what we owe them</span></span>
            {edit.guest_id ? (
              <div className="flex items-center gap-3 text-[15px]">
                <span className="min-w-0 flex-1 truncate">{edit.guest_name || "Linked"}</span>
                <button type="button" className="min-h-10 text-[13px] text-[var(--haip-status-danger-fg)]" onClick={() => s({ guest_id: "", guest_name: "" })}>Unlink</button>
              </div>
            ) : (
              <>
                <input className={input} placeholder="Search a guest by name or phone" value={guestQ} onChange={e => setGuestQ(e.target.value)} />
                {(guests.data ?? []).map(g => (
                  <button key={g.id} type="button" className="min-h-11 rounded-xl px-3 text-left text-[15px] hover:bg-[var(--hover-bg)]"
                    onClick={() => { s({ guest_id: g.id, guest_name: g.name ?? "Guest" }); setGuestQ(""); }}>{g.name ?? "Guest"}</button>
                ))}
              </>
            )}
          </div>
          <label className={lbl}>Note <span className={hint}>Optional</span>
            <textarea className={`${input} min-h-20 py-2`} value={edit.note} maxLength={500} onChange={e => s({ note: e.target.value })} />
          </label>
        </div>
      ) : shown ? (
        <VendorDetail v={shown} canEdit={canEdit} today={today} onEdit={() => start(shown)} onChanged={() => { list.refetch(); onDone(); }} />
      ) : list.isPending ? <Skeleton className="h-40" /> : list.isError ? (
        <EmptyState title="Vendors didn't load" action={<button type="button" className="haip-btn-secondary min-h-11 px-4" onClick={() => list.refetch()}>Try again</button>} />
      ) : !list.data?.vendors.length ? (
        <EmptyState title="No vendors yet" hint="Add the people and shops you buy from: their bills, TDS and what you owe show up here." />
      ) : (
        <ul className="divide-y divide-[var(--haip-border)]">
          {list.data.vendors.map(v => (
            <li key={v.id}>
              <button type="button" onClick={() => setViewing(v.id)} className="flex min-h-14 w-full items-center gap-3 py-2 text-left">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[15px] font-semibold text-[var(--haip-fg)]">{v.name}</span>
                  <span className="block truncate text-[12.5px] text-[var(--haip-fg-subtle)]">
                    {[v.gstin ?? (v.has_pan ? `PAN ··${v.pan_last4}` : "No GSTIN or PAN"), v.tds_section ? `TDS ${v.tds_section}` : null, v.payment_terms_days != null ? `${v.payment_terms_days} days` : null].filter(Boolean).join(" · ")}
                  </span>
                </span>
                {v.msme && <StatusPill tone="neutral">MSME</StatusPill>}
                {!!v.open && <span className="shrink-0 font-semibold tabular-nums">{money(v.open)}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </Drawer>
  );
}
