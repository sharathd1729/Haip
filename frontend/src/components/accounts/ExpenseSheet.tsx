"use client";
// Add or change an overhead (a cost that belongs to no one booking: salaries, rent, insurance...). POST/PATCH/DELETE
// /accounts/expenses (owner + manager, audited). Bills of one trip/stay are not typed here: they live on its ops file.
import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import api from "@/lib/api";
import { errorMessage } from "@/lib/bookings";
import { Drawer } from "@/components/ui/kit";
import { useToast } from "@/components/ui/toast";
import type { Expense, Expenses } from "@/lib/accounts";

const input = "min-h-12 w-full rounded-xl border border-[var(--haip-border)] bg-[var(--haip-card)] px-3 text-[16px] text-[var(--haip-fg)]";
const lbl = "flex flex-col gap-1.5 text-[14px] font-semibold text-[var(--haip-fg)]";
const hint = "text-[12.5px] font-normal text-[var(--haip-fg-subtle)]";
const todayIso = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });

interface Form {
  label: string; category: string; amount: string; gst_amount: string; spent_on: string; monthly: boolean; ends_on: string;
  property_id: string; vendor: string; note: string;
}

function initial(e: Expense | null, month: string): Form {
  if (e) {
    return { label: e.label, category: e.category, amount: String(e.amount), gst_amount: e.gst_amount == null ? "" : String(e.gst_amount),
      spent_on: e.spent_on, monthly: e.repeats === "monthly", ends_on: e.ends_on ?? "", property_id: e.property_id ?? "",
      vendor: e.vendor ?? "", note: e.note ?? "" };
  }
  const today = todayIso();
  return { label: "", category: "rent", amount: "", gst_amount: "", spent_on: today.startsWith(month) ? today : `${month}-01`,
    monthly: false, ends_on: "", property_id: "", vendor: "", note: "" };
}

export function ExpenseSheet({ open, expense, meta, month, onOpenChange, onDone }: {
  open: boolean; expense: Expense | null; meta: Pick<Expenses, "categories" | "units">; month: string;
  onOpenChange: (o: boolean) => void; onDone: () => void;
}) {
  const { toast } = useToast();
  const [f, setF] = useState<Form>(() => initial(expense, month));
  const [err, setErr] = useState<string | null>(null);
  const set = (p: Partial<Form>) => setF(prev => ({ ...prev, ...p }));
  const body = () => ({
    label: f.label.trim(), category: f.category, amount: Number(f.amount), gst_amount: f.gst_amount ? Number(f.gst_amount) : null,
    spent_on: f.spent_on, repeats: f.monthly ? "monthly" : "none", ends_on: f.monthly && f.ends_on ? f.ends_on : null,
    property_id: f.property_id || null, vendor: f.vendor.trim() || null, note: f.note.trim() || null,
  });
  const save = useMutation({
    mutationFn: () => (expense ? api.patch(`/accounts/expenses/${expense.id}`, body()) : api.post("/accounts/expenses", body())),
    onSuccess: () => { toast({ title: expense ? "Expense saved" : "Expense added", variant: "success" }); onOpenChange(false); onDone(); },
    onError: e => setErr(errorMessage(e, "Couldn't save. Check the amounts and try again.")),
  });
  const remove = useMutation({
    mutationFn: () => api.delete(`/accounts/expenses/${expense!.id}`),
    onSuccess: () => { toast({ title: "Expense removed", variant: "success" }); onOpenChange(false); onDone(); },
    onError: e => setErr(errorMessage(e, "Couldn't remove it. Try again.")),
  });
  const amount = Number(f.amount), gst = f.gst_amount ? Number(f.gst_amount) : 0;
  const problem = !f.label.trim() ? "Say what it was."
    : !(amount > 0) ? "Type the amount."
    : gst >= amount ? "GST must be less than the amount."
    : !f.spent_on ? "Pick the date."
    : f.monthly && f.ends_on && f.ends_on < f.spent_on ? "It can't stop before it starts." : null;

  const footer = (
    <div className="flex w-full flex-col gap-2">
      {err && <p role="alert" className="text-[13.5px] text-[var(--haip-status-danger-fg)]">{err}</p>}
      <div className="flex gap-2">
        {expense && (
          <button type="button" className="haip-btn-secondary min-h-12 px-4" disabled={remove.isPending}
            onClick={() => { if (window.confirm(`Remove "${expense.label}"? It stops counting in every month.`)) remove.mutate(); }}>
            {remove.isPending ? "Removing…" : "Remove"}
          </button>
        )}
        <button type="button" className="haip-btn-primary min-h-12 flex-1" disabled={!!problem || save.isPending} onClick={() => { setErr(null); save.mutate(); }}>
          {save.isPending ? "Saving…" : expense ? "Save changes" : "Save expense"}
        </button>
      </div>
      {problem && f.label && <p className={hint}>{problem}</p>}
    </div>
  );

  return (
    <Drawer open={open} onOpenChange={onOpenChange} title={expense ? "Change expense" : "Add expense"}
      description="A cost that belongs to no one booking. Bills of a trip or stay go on its file." footer={footer}>
      <div className="flex flex-col gap-4">
        <label className={lbl}>What it was
          <input className={input} value={f.label} maxLength={120} placeholder="Office rent" onChange={e => set({ label: e.target.value })} />
        </label>
        <label className={lbl}>Type
          <select className={input} value={f.category} onChange={e => set({ category: e.target.value })}>
            {meta.categories.map(c => <option key={c.key} value={c.key}>{c.label}</option>)}
          </select>
        </label>
        <div className="grid grid-cols-2 gap-3">
          <label className={lbl}>Amount, with GST (₹)
            <input className={input} inputMode="decimal" value={f.amount} onChange={e => set({ amount: e.target.value.replace(/[^\d.]/g, "") })} />
          </label>
          <label className={lbl}>GST on the bill (₹)
            <input className={input} inputMode="decimal" value={f.gst_amount} placeholder="None"
              onChange={e => set({ gst_amount: e.target.value.replace(/[^\d.]/g, "") })} />
          </label>
        </div>
        <label className={lbl}>Date
          <input type="date" className={input} value={f.spent_on} onChange={e => set({ spent_on: e.target.value })} />
        </label>
        <label className={lbl}>For
          <select className={input} value={f.property_id} onChange={e => set({ property_id: e.target.value })}>
            <option value="">Whole business</option>
            {meta.units.map(u => <option key={u.id} value={u.id}>{u.name}</option>)}
          </select>
        </label>
        <label className="flex min-h-12 items-center gap-3 text-[15px] text-[var(--haip-fg)]">
          <input type="checkbox" className="size-5 accent-[var(--primary)]" checked={f.monthly} onChange={e => set({ monthly: e.target.checked })} />
          Repeats every month until I stop it
        </label>
        {f.monthly && (
          <label className={lbl}>Last day it counts <span className={hint}>Leave empty to keep it going.</span>
            <input type="date" className={input} value={f.ends_on} min={f.spent_on} onChange={e => set({ ends_on: e.target.value })} />
          </label>
        )}
        <label className={lbl}>Paid to <span className={hint}>Optional</span>
          <input className={input} value={f.vendor} maxLength={120} onChange={e => set({ vendor: e.target.value })} />
        </label>
        <label className={lbl}>Note <span className={hint}>Optional</span>
          <textarea className={`${input} min-h-20 py-2`} value={f.note} maxLength={500} onChange={e => set({ note: e.target.value })} />
        </label>
      </div>
    </Drawer>
  );
}
