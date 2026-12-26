"use client";
// Accounts › Petty cash (plan Phase 4): each float (a fixed sum a named person holds), its cash book with a running
// balance, top-ups and spends (PC/2026-27/0001 per float), review of each spend (not your own unless owner), month-end
// count and the top-up that brings it back to the fixed amount. Caretakers' WhatsApp bill photos arrive here as spends
// waiting review. Backend: /accounts/petty*, services/petty_cash.py. Not on the design canvas: built in the Bills look.
import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import api from "@/lib/api";
import { errorMessage } from "@/lib/bookings";
import { Card, Drawer, EmptyState, StatusPill } from "@/components/ui/kit";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/components/ui/toast";
import { Camera, Plus } from "@/lib/icons";
import { shortDate } from "@/lib/accounts";
import { money } from "@/lib/payables";
import { usePayFrom } from "../bills/BillPanel";

const input = "min-h-12 w-full rounded-xl border border-[var(--haip-border)] bg-[var(--haip-card)] px-3 text-[16px] text-[var(--haip-fg)]";
const lbl = "flex flex-col gap-1.5 text-[14px] font-semibold text-[var(--haip-fg)]";
const hint = "text-[12.5px] font-normal text-[var(--haip-fg-subtle)]";
const num = (v: string) => v.replace(/[^\d.]/g, "");

export const PETTY_CATEGORIES: { value: string; label: string }[] = [
  { value: "groceries", label: "Groceries" }, { value: "consumables", label: "Supplies" }, { value: "repair", label: "Repair" },
  { value: "fuel", label: "Fuel" }, { value: "toll", label: "Toll" }, { value: "parking", label: "Parking" },
  { value: "maintenance", label: "Maintenance" }, { value: "utilities", label: "Electricity, water, gas" },
  { value: "software_phone", label: "Phone and internet" }, { value: "salaries", label: "Wages" },
  { value: "marketing", label: "Marketing" }, { value: "other", label: "Other" },
];

export interface PettyFloat {
  id: string; name: string; ledger_account_id: string; holder_name: string | null; holder_staff_id: string | null; fixed_amount: number; is_active: boolean;
  balance: number; waiting: number; after_waiting: number; top_up: number;
  last_count: { on: string; counted: number; difference: number } | null;
}
interface Voucher {
  kind: "voucher"; id: string; number: string; date: string; direction: "in" | "out"; amount: number; category: string | null;
  label: string | null; status: "pending" | "approved" | "rejected"; source: string; has_receipt: boolean; from_account: string | null;
  submitted_by: string | null; reviewed_by: string | null; reason: string | null; note: string | null; running: number | null;
}
interface CountRow { kind: "count"; id: string; date: string; counted: number; book: number; difference: number; note: string | null; running: number }
interface Book { float: PettyFloat; from: string; to: string; opening: number; rows: (Voucher | CountRow)[]; closing: number }

const catLabel = (c: string | null) => PETTY_CATEGORIES.find(x => x.value === c)?.label ?? c ?? "";

export function PettyCashTab({ canEdit, today }: { canEdit: boolean; today: string }) {
  const floats = useQuery<{ floats: PettyFloat[] }>({ queryKey: ["accounts-petty"], staleTime: 15_000, queryFn: () => api.get("/accounts/petty").then(r => r.data) });
  const [picked, setPicked] = useState<string | null>(null);
  const [sheet, setSheet] = useState<"float" | "in" | "out" | "count" | null>(null);
  const list = floats.data?.floats ?? [];
  useEffect(() => { if (!picked && list.length) setPicked(list[0].id); }, [list, picked]);
  const f = list.find(x => x.id === picked) ?? null;
  const book = useQuery<Book>({
    queryKey: ["accounts-petty-book", picked], enabled: !!picked, staleTime: 10_000,
    queryFn: () => api.get(`/accounts/petty/${picked}/book`).then(r => r.data),
  });
  const refresh = () => { floats.refetch(); if (picked) book.refetch(); };  // a new float's book loads when it is picked

  if (floats.isPending) return <Skeleton className="h-60" />;
  if (floats.isError) return <EmptyState title="Petty cash didn't load" action={<button type="button" className="haip-btn-secondary min-h-11 px-4" onClick={() => floats.refetch()}>Try again</button>} />;
  if (!list.length) {
    return (
      <>
        <EmptyState title="No petty cash yet"
          hint="Give someone a fixed amount of cash (a caretaker, the office). Each spend gets a voucher number and a receipt, and you top it back up to the fixed amount."
          action={canEdit ? <button type="button" className="haip-btn-primary inline-flex min-h-11 items-center gap-1.5 px-5" onClick={() => setSheet("float")}><Plus size={16} />Start a petty cash float</button> : undefined} />
        <FloatSheet open={sheet === "float"} onOpenChange={o => setSheet(o ? "float" : null)} onDone={id => { setPicked(id); refresh(); }} />
      </>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap gap-2">
        {list.map(x => (
          <button key={x.id} type="button" aria-pressed={x.id === picked} onClick={() => setPicked(x.id)}
            className={`min-h-11 rounded-full px-4 text-[14px] font-medium ${x.id === picked ? "bg-[var(--primary)] text-primary-foreground" : "border border-[var(--haip-border)] bg-[var(--haip-card)] text-[var(--haip-fg)] hover:bg-[var(--hover-bg)]"}`}>
            {x.name}{x.waiting > 0 ? " ·" : ""}
          </button>
        ))}
        {canEdit && <button type="button" className="haip-btn-secondary inline-flex min-h-11 items-center gap-1.5 px-4" onClick={() => setSheet("float")}><Plus size={16} />New float</button>}
      </div>

      {f && (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Card className="px-4 py-3"><p className={hint}>Cash in hand (books)</p><p className="text-[22px] font-semibold tabular-nums">{money(f.balance)}</p></Card>
          <Card className="px-4 py-3"><p className={hint}>Spends waiting review</p><p className="text-[22px] font-semibold tabular-nums">{money(f.waiting)}</p></Card>
          <Card className="px-4 py-3"><p className={hint}>Left after them</p>
            <p className={`text-[22px] font-semibold tabular-nums ${f.after_waiting < 0 ? "text-[var(--haip-status-danger-fg)]" : ""}`}>{money(f.after_waiting)}</p></Card>
          <Card className="px-4 py-3"><p className={hint}>{f.fixed_amount ? `Top up to ${money(f.fixed_amount)}` : "No fixed amount"}</p>
            <p className="text-[22px] font-semibold tabular-nums">{f.fixed_amount ? money(f.top_up) : "—"}</p></Card>
        </div>
      )}
      {f && (
        <p className="text-[13.5px] text-[var(--haip-fg-muted)]">
          {f.holder_name ? `Held by ${f.holder_name}. ` : "No holder named. "}
          {f.last_count ? `Last counted ${shortDate(f.last_count.on)}: ${money(f.last_count.counted)}${f.last_count.difference ? ` (${f.last_count.difference > 0 ? "over" : "short"} by ${money(Math.abs(f.last_count.difference))})` : ", matched"}.` : "Not counted yet."}
          {f.holder_staff_id ? " Bill photos they send on WhatsApp land here as spends to review." : ""}
        </p>
      )}

      {canEdit && f?.is_active && (
        <div className="flex flex-wrap gap-2">
          <button type="button" className="haip-btn-primary inline-flex min-h-11 items-center gap-1.5 px-5" onClick={() => setSheet("out")}><Camera size={16} />Record a spend</button>
          <button type="button" className="haip-btn-secondary min-h-11 px-4" onClick={() => setSheet("in")}>Top up</button>
          <button type="button" className="haip-btn-secondary min-h-11 px-4" onClick={() => setSheet("count")}>Count the cash</button>
        </div>
      )}

      <Card className="overflow-hidden px-0 py-0">
        <div className="flex items-baseline justify-between gap-3 px-4 py-3">
          <h2 className="font-[family-name:var(--font-display)] text-[19px] font-semibold text-[var(--haip-fg)]">Cash book</h2>
          {book.data && <span className={hint}>{shortDate(book.data.from)} to {shortDate(book.data.to)}</span>}
        </div>
        {book.isPending ? <div className="px-4 pb-4"><Skeleton className="h-40" /></div> : book.isError ? (
          <EmptyState title="The cash book didn't load" action={<button type="button" className="haip-btn-secondary min-h-11 px-4" onClick={() => book.refetch()}>Try again</button>} />
        ) : book.data && (
          <ul className="divide-y divide-[var(--haip-border)] border-t border-[var(--haip-border)]">
            <li className="flex justify-between px-4 py-2.5 text-[14px] text-[var(--haip-fg-muted)]"><span>Opening</span><span className="tabular-nums">{money(book.data.opening)}</span></li>
            {book.data.rows.map(r => r.kind === "count" ? (
              <li key={r.id} className="flex items-baseline justify-between gap-3 px-4 py-2.5 text-[14px]">
                <span className="min-w-0"><span className="block font-semibold">Cash counted: {money(r.counted)}</span>
                  <span className={`block ${hint}`}>{shortDate(r.date)} · {r.difference ? `${r.difference > 0 ? "Over" : "Short"} by ${money(Math.abs(r.difference))}` : "Matched the book"}{r.note ? ` · ${r.note}` : ""}</span></span>
                <span className="shrink-0 tabular-nums">{money(r.running)}</span>
              </li>
            ) : <VoucherRow key={r.id} v={r} canEdit={canEdit} onChanged={refresh} />)}
            <li className="flex justify-between px-4 py-2.5 text-[14px] font-semibold"><span>Closing</span><span className="tabular-nums">{money(book.data.closing)}</span></li>
          </ul>
        )}
      </Card>

      <FloatSheet open={sheet === "float"} onOpenChange={o => setSheet(o ? "float" : null)} onDone={id => { setPicked(id); refresh(); }} />
      {f && <VoucherSheet f={f} direction={sheet === "in" ? "in" : "out"} open={sheet === "in" || sheet === "out"} today={today}
        onOpenChange={o => { if (!o) setSheet(null); }} onDone={refresh} />}
      {f && <CountSheet f={f} open={sheet === "count"} today={today} onOpenChange={o => { if (!o) setSheet(null); }} onDone={refresh} />}
    </div>
  );
}

function VoucherRow({ v, canEdit, onChanged }: { v: Voucher; canEdit: boolean; onChanged: () => void }) {
  const { toast } = useToast();
  const [why, setWhy] = useState<string | null>(null);
  const decide = useMutation({
    mutationFn: (ok: boolean) => api.post(`/accounts/petty/vouchers/${v.id}/${ok ? "approve" : "reject"}`, ok ? undefined : { reason: why }),
    onSuccess: (_d, ok) => { toast({ title: ok ? "Spend approved" : "Spend turned down", variant: "success" }); setWhy(null); onChanged(); },
    onError: e => toast({ title: errorMessage(e, "Couldn't save that."), variant: "error" }),
  });
  const receipt = useMutation({
    mutationFn: () => api.get(`/accounts/petty/vouchers/${v.id}/receipt`).then(r => r.data.url as string),
    onSuccess: url => window.open(url, "_blank", "noopener"),
    onError: e => toast({ title: errorMessage(e, "Couldn't open the receipt."), variant: "error" }),
  });
  const out = v.direction === "out";
  return (
    <li className="flex flex-col gap-2 px-4 py-2.5 text-[14px]">
      <div className="flex items-baseline justify-between gap-3">
        <span className="min-w-0">
          <span className={`block truncate font-semibold ${v.status === "rejected" ? "text-[var(--haip-fg-subtle)] line-through" : "text-[var(--haip-fg)]"}`}>
            {out ? v.label ?? catLabel(v.category) : `Top up${v.from_account ? ` from ${v.from_account}` : ""}`}
          </span>
          <span className={`block ${hint}`}>
            {v.number} · {shortDate(v.date)}{out && v.category ? ` · ${catLabel(v.category)}` : ""}
            {v.source === "whatsapp" ? " · WhatsApp photo" : ""}{v.submitted_by ? ` · ${v.submitted_by}` : ""}
            {v.reason ? ` · ${v.reason}` : ""}
          </span>
        </span>
        <span className="flex shrink-0 flex-col items-end">
          <span className="font-semibold tabular-nums">{out ? "−" : "+"}{money(v.amount)}</span>
          {v.status === "approved" && v.running != null && <span className={`tabular-nums ${hint}`}>{money(v.running)}</span>}
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {v.status === "pending" && <StatusPill tone="highlight">Waiting review</StatusPill>}
        {v.status === "rejected" && <StatusPill tone="danger">Turned down</StatusPill>}
        {v.has_receipt && <button type="button" className="min-h-10 rounded-full px-2 text-[13px] text-[var(--primary)] hover:bg-[var(--hover-bg)]" onClick={() => receipt.mutate()}>Receipt</button>}
        {canEdit && v.status === "pending" && why === null && (
          <>
            <button type="button" className="haip-btn-primary min-h-10 px-4" disabled={decide.isPending} onClick={() => decide.mutate(true)}>Approve</button>
            <button type="button" className="haip-btn-secondary min-h-10 px-3" onClick={() => setWhy("")}>Turn down…</button>
          </>
        )}
      </div>
      {why !== null && (
        <div className="flex flex-wrap gap-2">
          <input className={`${input} flex-1`} placeholder="Why" value={why} maxLength={300} autoFocus onChange={e => setWhy(e.target.value)} />
          <button type="button" className="haip-btn-secondary min-h-11 px-4" disabled={!why.trim() || decide.isPending} onClick={() => decide.mutate(false)}>Turn down</button>
          <button type="button" className="min-h-11 px-3 text-[14px]" onClick={() => setWhy(null)}>Cancel</button>
        </div>
      )}
    </li>
  );
}

function FloatSheet({ open, onOpenChange, onDone }: { open: boolean; onOpenChange: (o: boolean) => void; onDone: (id: string) => void }) {
  const { toast } = useToast();
  const [f, setF] = useState({ name: "", holder_name: "", holder_staff_id: "", fixed_amount: "" });
  useEffect(() => { if (open) setF({ name: "", holder_name: "", holder_staff_id: "", fixed_amount: "" }); }, [open]);
  const staff = useQuery<{ id: string; name: string; active: boolean }[]>({
    queryKey: ["ops-staff"], enabled: open, staleTime: 60_000, retry: false, queryFn: () => api.get("/ops/staff").then(r => r.data),
  });
  const save = useMutation({
    mutationFn: () => api.post("/accounts/petty", {
      name: f.name.trim(), holder_name: f.holder_name.trim() || null, holder_staff_id: f.holder_staff_id || null,
      fixed_amount: f.fixed_amount ? Number(f.fixed_amount) : 0,
    }).then(r => r.data as PettyFloat),
    onSuccess: x => { toast({ title: "Petty cash float started", variant: "success" }); onOpenChange(false); onDone(x.id); },
    onError: e => toast({ title: errorMessage(e, "Couldn't start it."), variant: "error" }),
  });
  const people = (staff.data ?? []).filter(s => s.active);
  return (
    <Drawer open={open} onOpenChange={onOpenChange} title="New petty cash float" description="HAIP makes a cash account for it in the books."
      footer={<button type="button" className="haip-btn-primary min-h-12 w-full" disabled={!f.name.trim() || save.isPending} onClick={() => save.mutate()}>{save.isPending ? "Saving…" : "Start float"}</button>}>
      <div className="flex flex-col gap-4">
        <label className={lbl}>Name<input className={input} placeholder="Villa caretaker cash" value={f.name} maxLength={120} onChange={e => setF({ ...f, name: e.target.value })} /></label>
        <label className={lbl}>Who holds the cash
          {people.length ? (
            <select className={input} value={f.holder_staff_id} onChange={e => {
              const p = people.find(x => x.id === e.target.value);
              setF({ ...f, holder_staff_id: e.target.value, holder_name: p?.name ?? f.holder_name });
            }}>
              <option value="">Someone not on the staff list</option>
              {people.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          ) : null}
          {!f.holder_staff_id && <input className={input} placeholder="Their name" value={f.holder_name} maxLength={120} onChange={e => setF({ ...f, holder_name: e.target.value })} />}
          <span className={hint}>A staff member&apos;s WhatsApp bill photos become spends of this float.</span>
        </label>
        <label className={lbl}>Fixed amount (₹) <span className={hint}>Optional. Each top-up brings it back to this.</span>
          <input className={input} inputMode="decimal" value={f.fixed_amount} onChange={e => setF({ ...f, fixed_amount: num(e.target.value) })} />
        </label>
      </div>
    </Drawer>
  );
}

function VoucherSheet({ f, direction, open, today, onOpenChange, onDone }: {
  f: PettyFloat; direction: "in" | "out"; open: boolean; today: string; onOpenChange: (o: boolean) => void; onDone: () => void;
}) {
  const { toast } = useToast();
  const payFrom = usePayFrom();
  const sources = (payFrom.data?.accounts ?? []).filter(a => (a.group === "bank" || a.group === "cash") && a.id !== f.ledger_account_id);
  const blank = { date: today, amount: "", gst: "", category: "groceries", label: "", from: "", note: "", receipt_key: "" as string };
  const [v, setV] = useState(blank);
  const [warning, setWarning] = useState<string | null>(null);
  useEffect(() => { if (open) { setV({ ...blank, date: today, amount: direction === "in" && f.top_up ? String(f.top_up) : "" }); setWarning(null); } }, [open, direction]); // eslint-disable-line react-hooks/exhaustive-deps
  const upload = useMutation({
    mutationFn: (file: File) => { const fd = new FormData(); fd.append("file", file); return api.post("/accounts/receipts", fd).then(r => r.data.receipt_key as string); },
    onSuccess: key => setV(p => ({ ...p, receipt_key: key })),
    onError: e => toast({ title: errorMessage(e, "Couldn't add the photo."), variant: "error" }),
  });
  const n = Number(v.amount);
  const out = direction === "out";
  const after = f.after_waiting - (out ? n || 0 : -(n || 0));
  const save = useMutation({
    mutationFn: () => api.post(`/accounts/petty/${f.id}/vouchers`, {
      direction, voucher_date: v.date, amount: n,
      ...(out ? { category: v.category, label: v.label.trim(), gst_amount: v.gst ? Number(v.gst) : null, receipt_key: v.receipt_key || null }
        : { from_account_id: v.from || sources[0]?.id }),
      note: v.note.trim() || null,
    }).then(r => r.data as { warning: string | null }),
    onSuccess: d => {
      toast({ title: out ? "Spend recorded, waiting review" : "Top up recorded", variant: "success" });
      onDone();
      if (d.warning) setWarning(d.warning); else onOpenChange(false);
    },
    onError: e => toast({ title: errorMessage(e, "Couldn't save it."), variant: "error" }),
  });
  const ready = n > 0 && (out ? !!v.label.trim() && !!v.receipt_key : !!(v.from || sources[0]));
  return (
    <Drawer open={open} onOpenChange={onOpenChange} title={out ? "Record a spend" : "Top up the float"}
      description={out ? `From ${f.name}. Counts once someone else reviews it.` : `Cash put into ${f.name}.`}
      footer={warning ? (
        <div className="flex w-full flex-col gap-2">
          <p role="alert" className="rounded-xl bg-[var(--haip-accent-light)] px-3 py-2 text-[13.5px] text-[var(--haip-accent-ink)]">{warning} Top it up soon.</p>
          <button type="button" className="haip-btn-secondary min-h-12 w-full" onClick={() => onOpenChange(false)}>Close</button>
        </div>
      ) : (
        <div className="flex w-full flex-col gap-2">
          {out && n > 0 && after < 0 && <p className="text-[13.5px] text-[var(--haip-status-danger-fg)]">This takes the float {money(-after)} below zero.</p>}
          <button type="button" className="haip-btn-primary min-h-12 w-full" disabled={!ready || save.isPending} onClick={() => save.mutate()}>{save.isPending ? "Saving…" : out ? "Save spend" : "Save top up"}</button>
        </div>
      )}>
      <div className="flex flex-col gap-4">
        <div className="grid grid-cols-2 gap-3">
          <label className={lbl}>Amount (₹)<input className={input} inputMode="decimal" value={v.amount} onChange={e => setV({ ...v, amount: num(e.target.value) })} /></label>
          <label className={lbl}>Date<input type="date" className={input} value={v.date} max={today} onChange={e => setV({ ...v, date: e.target.value })} /></label>
        </div>
        {out ? (
          <>
            <label className={lbl}>What for<input className={input} placeholder="Vegetables for the guests" value={v.label} maxLength={200} onChange={e => setV({ ...v, label: e.target.value })} /></label>
            <div className="grid grid-cols-2 gap-3">
              <label className={lbl}>Kind
                <select className={input} value={v.category} onChange={e => setV({ ...v, category: e.target.value })}>
                  {PETTY_CATEGORIES.map(c => <option key={c.value} value={c.value}>{c.label}</option>)}
                </select>
              </label>
              <label className={lbl}>GST on it (₹)<input className={input} inputMode="decimal" placeholder="None" value={v.gst} onChange={e => setV({ ...v, gst: num(e.target.value) })} /></label>
            </div>
            <label className={`haip-btn-secondary inline-flex min-h-12 cursor-pointer items-center justify-center gap-1.5 ${v.receipt_key ? "border-[var(--primary)]" : ""}`}>
              <Camera size={16} />{upload.isPending ? "Adding…" : v.receipt_key ? "Receipt added (change)" : "Add the receipt photo"}
              <input type="file" accept="image/*,application/pdf" className="sr-only" onChange={e => { const x = e.target.files?.[0]; if (x) upload.mutate(x); }} />
            </label>
            {!v.receipt_key && <p className={hint}>Every spend needs its receipt.</p>}
          </>
        ) : (
          <label className={lbl}>Taken from
            <select className={input} value={v.from || sources[0]?.id || ""} onChange={e => setV({ ...v, from: e.target.value })}>
              {sources.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </label>
        )}
        <label className={lbl}>Note <span className={hint}>Optional</span><input className={input} value={v.note} maxLength={500} onChange={e => setV({ ...v, note: e.target.value })} /></label>
      </div>
    </Drawer>
  );
}

function CountSheet({ f, open, today, onOpenChange, onDone }: {
  f: PettyFloat; open: boolean; today: string; onOpenChange: (o: boolean) => void; onDone: () => void;
}) {
  const { toast } = useToast();
  const [counted, setCounted] = useState("");
  const [note, setNote] = useState("");
  useEffect(() => { if (open) { setCounted(""); setNote(""); } }, [open]);
  const diff = counted ? Math.round((Number(counted) - f.balance) * 100) / 100 : 0;
  const save = useMutation({
    mutationFn: () => api.post(`/accounts/petty/${f.id}/count`, { counted_on: today, counted: Number(counted), note: note.trim() || null }),
    onSuccess: () => { toast({ title: "Count saved", variant: "success" }); onOpenChange(false); onDone(); },
    onError: e => toast({ title: errorMessage(e, "Couldn't save the count."), variant: "error" }),
  });
  return (
    <Drawer open={open} onOpenChange={onOpenChange} title="Count the cash" description={`The book says ${money(f.balance)}. Review waiting spends first.`}
      footer={<button type="button" className="haip-btn-primary min-h-12 w-full" disabled={counted === "" || (diff !== 0 && !note.trim()) || save.isPending} onClick={() => save.mutate()}>Save count</button>}>
      <div className="flex flex-col gap-4">
        <label className={lbl}>Cash counted (₹)<input className={input} inputMode="decimal" value={counted} onChange={e => setCounted(num(e.target.value))} /></label>
        {counted !== "" && (
          <p className="text-[14px] text-[var(--haip-fg)]">{diff ? `${diff > 0 ? "Over" : "Short"} by ${money(Math.abs(diff))}. It posts to Cash short or over.` : "Matches the book."}</p>
        )}
        <label className={lbl}>Note {diff !== 0 ? <span className={hint}>Say why it is different</span> : <span className={hint}>Optional</span>}
          <input className={input} value={note} maxLength={500} onChange={e => setNote(e.target.value)} /></label>
      </div>
    </Drawer>
  );
}
