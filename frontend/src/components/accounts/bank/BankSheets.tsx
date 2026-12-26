"use client";
// Accounts › Bank side panels: add a bank account (a new Bank / Cash account in the chart, or an existing one), import a
// statement (preview first, map the columns once if HAIP can't find them; remembered on the account), and a matching
// rule ("BESCOM" -> Electricity). POST /accounts/bank/accounts, .../preview, .../import, /accounts/bank/rules.
import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import api from "@/lib/api";
import { errorMessage } from "@/lib/bookings";
import { Drawer } from "@/components/ui/kit";
import { useToast } from "@/components/ui/toast";
import { Upload } from "@/lib/icons";
import { dateRange } from "@/lib/accounts";
import { GROUP_LABELS, type Chart } from "@/lib/ledger";
import { money, signed } from "@/lib/payables";
import { AUTO_KEYS, COLUMN_FIELDS, accountLabel, mapReady, mappingNeeded, type BankAccount, type BankAccounts, type Preview, type Rule } from "@/lib/banking";

const input = "min-h-12 w-full rounded-xl border border-[var(--haip-border)] bg-[var(--haip-card)] px-3 text-[16px] text-[var(--haip-fg)]";
const lbl = "flex flex-col gap-1.5 text-[14px] font-semibold text-[var(--haip-fg)]";
const hint = "text-[12.5px] font-normal text-[var(--haip-fg-subtle)]";

export function AddBankSheet({ open, data, onOpenChange, onDone }: {
  open: boolean; data: BankAccounts | undefined; onOpenChange: (o: boolean) => void; onDone: (id: string) => void;
}) {
  const { toast } = useToast();
  const [name, setName] = useState("");
  const [bank, setBank] = useState("hdfc");
  const [last4, setLast4] = useState("");
  const [kind, setKind] = useState<"current" | "savings" | "card" | "cash">("current");
  const [existing, setExisting] = useState("");
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { if (open) { setName(""); setLast4(""); setExisting(""); setErr(null); setKind("current"); } }, [open]);
  const save = useMutation({
    mutationFn: () => api.post("/accounts/bank/accounts", {
      name: name.trim(), bank: kind === "cash" ? null : bank, last4: last4 || null, kind, ledger_account_id: existing || null,
    }).then(r => r.data as BankAccount),
    onSuccess: a => { toast({ title: `${accountLabel(a)} added`, variant: "success" }); onOpenChange(false); onDone(a.id); },
    onError: e => setErr(errorMessage(e, "Couldn't add it.")),
  });
  return (
    <Drawer open={open} onOpenChange={onOpenChange} title="Add bank account"
      description="Each account here is also an account in your books. Import its statement to match the lines."
      footer={
        <div className="flex w-full flex-col gap-2">
          {err && <p role="alert" className="text-[13.5px] text-[var(--haip-status-danger-fg)]">{err}</p>}
          <button type="button" className="haip-btn-primary min-h-12 w-full" disabled={!name.trim() || (!!last4 && last4.length !== 4) || save.isPending} onClick={() => { setErr(null); save.mutate(); }}>
            {save.isPending ? "Adding…" : "Add account"}
          </button>
        </div>
      }>
      <div className="flex flex-col gap-4">
        <label className={lbl}>Name<input className={input} value={name} maxLength={120} placeholder="HDFC current" onChange={e => setName(e.target.value)} /></label>
        <div className="grid grid-cols-2 gap-3">
          <label className={lbl}>Type
            <select className={input} value={kind} onChange={e => setKind(e.target.value as typeof kind)}>
              <option value="current">Current account</option><option value="savings">Savings account</option>
              <option value="card">Credit card</option><option value="cash">Cash book</option>
            </select>
          </label>
          {kind !== "cash" && (
            <label className={lbl}>Bank
              <select className={input} value={bank} onChange={e => setBank(e.target.value)}>
                {Object.entries(data?.banks ?? { other: "Other bank" }).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </label>
          )}
        </div>
        {kind !== "cash" && (
          <label className={lbl}>Last 4 digits <span className={hint}>Only to tell accounts apart. The full number is never stored.</span>
            <input className={input} inputMode="numeric" value={last4} onChange={e => setLast4(e.target.value.replace(/\D/g, "").slice(0, 4))} />
          </label>
        )}
        {!!data?.ledger_choices.length && (
          <label className={lbl}>In the books <span className={hint}>Use an account already in your chart (its opening balance carries over), or make a new one.</span>
            <select className={input} value={existing} onChange={e => setExisting(e.target.value)}>
              <option value="">A new account</option>
              {data.ledger_choices.map(c => <option key={c.id} value={c.id}>{c.code} {c.name}</option>)}
            </select>
          </label>
        )}
      </div>
    </Drawer>
  );
}

export function ImportSheet({ open, account, onOpenChange, onDone }: {
  open: boolean; account: BankAccount; onOpenChange: (o: boolean) => void; onDone: () => void;
}) {
  const { toast } = useToast();
  const [file, setFile] = useState<File | null>(null);
  const [headers, setHeaders] = useState<string[] | null>(null);
  const [map, setMap] = useState<Record<string, string>>({});
  const [preview, setPreview] = useState<Preview | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { if (open) { setFile(null); setHeaders(null); setMap({}); setPreview(null); setErr(null); } }, [open]);
  const form = (f: File) => {
    const fd = new FormData();
    fd.append("file", f);
    if (headers && mapReady(map)) fd.append("column_map", JSON.stringify(map));
    return fd;
  };
  const look = useMutation({
    mutationFn: (f: File) => api.post(`/accounts/bank/accounts/${account.id}/preview`, form(f)).then(r => r.data as Preview),
    onSuccess: p => { setPreview(p); setErr(null); },
    onError: e => {
      const h = mappingNeeded(e);
      if (h) { setHeaders(h); setPreview(null); setErr("HAIP couldn't find the date and amount columns. Pick them below."); }
      else setErr(errorMessage(e, "Couldn't read that file."));
    },
  });
  const save = useMutation({
    mutationFn: () => api.post(`/accounts/bank/accounts/${account.id}/import`, form(file!)).then(r => r.data),
    onSuccess: (d: { added: number; duplicates: number }) => {
      toast({ title: `${d.added} line${d.added === 1 ? "" : "s"} added${d.duplicates ? `, ${d.duplicates} already here` : ""}`, variant: "success" });
      onOpenChange(false); onDone();
    },
    onError: e => setErr(errorMessage(e, "Couldn't import it.")),
  });
  const undo = useMutation({
    mutationFn: () => api.post(`/accounts/bank/accounts/${account.id}/undo-import`).then(r => r.data),
    onSuccess: (d: { removed: number }) => { toast({ title: `Last import removed (${d.removed} lines)`, variant: "success" }); onOpenChange(false); onDone(); },
    onError: e => setErr(errorMessage(e, "Couldn't undo it.")),
  });
  return (
    <Drawer open={open} onOpenChange={onOpenChange} wide title={`Import statement · ${accountLabel(account)}`}
      description="Download it from net banking as CSV or Excel (.xlsx). A line imported twice is added once."
      footer={
        <div className="flex w-full flex-col gap-2">
          {err && <p role="alert" className="text-[13.5px] text-[var(--haip-status-danger-fg)]">{err}</p>}
          <div className="flex gap-2">
            <button type="button" className="haip-btn-secondary min-h-12 px-4" disabled={undo.isPending}
              onClick={() => { if (window.confirm("Remove the last import's lines? Only possible while none of them is matched.")) undo.mutate(); }}>Undo last import</button>
            <button type="button" className="haip-btn-primary min-h-12 flex-1" disabled={!preview || !preview.new || save.isPending} onClick={() => save.mutate()}>
              {save.isPending ? "Importing…" : preview ? `Import ${preview.new} new line${preview.new === 1 ? "" : "s"}` : "Import"}
            </button>
          </div>
        </div>
      }>
      <div className="flex flex-col gap-4">
        <label className="flex min-h-16 cursor-pointer items-center gap-3 rounded-xl border border-dashed border-[var(--haip-border)] px-4 text-[15px]">
          <Upload size={20} className="shrink-0 text-[var(--primary)]" />
          <span className="min-w-0 flex-1 truncate">{file ? file.name : "Pick the statement file"}<span className={`block ${hint}`}>CSV or .xlsx, up to 5 MB</span></span>
          <input type="file" accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className="sr-only"
            onChange={e => { const f = e.target.files?.[0] ?? null; setFile(f); setPreview(null); setHeaders(null); setMap({}); if (f) look.mutate(f); }} />
        </label>
        {headers && (
          <div className="grid gap-3 sm:grid-cols-2">
            {COLUMN_FIELDS.map(c => (
              <label key={c.key} className={lbl}>{c.label}{c.required ? "" : <span className={hint}>Optional</span>}
                <select className={input} value={map[c.key] ?? ""} onChange={e => setMap(m => ({ ...m, [c.key]: e.target.value }))}>
                  <option value="">Not in the file</option>
                  {headers.map(h => <option key={h} value={h}>{h}</option>)}
                </select>
              </label>
            ))}
            <button type="button" className="haip-btn-secondary min-h-11 px-4 sm:col-span-2" disabled={!file || !mapReady(map) || look.isPending} onClick={() => file && look.mutate(file)}>Read it with these columns</button>
          </div>
        )}
        {look.isPending && <p className={hint}>Reading the file…</p>}
        {preview && (
          <div className="flex flex-col gap-3">
            <p className="text-[14px] text-[var(--haip-fg)]">
              <b>{preview.lines} lines</b>, {dateRange(preview.from, preview.to)} · in {money(preview.money_in)} · out {money(preview.money_out)}
              {preview.duplicates ? ` · ${preview.duplicates} already imported` : ""}
            </p>
            <p className={hint}>Columns used: {Object.entries(preview.columns).map(([k, v]) => `${k} = “${v}”`).join(", ")}</p>
            <table className="w-full text-[13.5px]">
              <tbody>
                {preview.sample.map((s, i) => (
                  <tr key={i} className="border-t border-[var(--haip-border)]">
                    <td className="whitespace-nowrap py-2 pr-3 text-[var(--haip-fg-subtle)]">{s.date}</td>
                    <td className="w-full max-w-0 truncate py-2 pr-2">{s.description}</td>
                    <td className="py-2 text-right tabular-nums">{signed(s.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {preview.skipped.length > 0 && <p className={hint}>Skipped: {preview.skipped.join("; ")}</p>}
          </div>
        )}
      </div>
    </Drawer>
  );
}

export function RuleSheet({ open, rule, contains, accounts, onOpenChange, onDone }: {
  open: boolean; rule: Rule | null; contains?: string; accounts: BankAccount[]; onOpenChange: (o: boolean) => void; onDone: () => void;
}) {
  const { toast } = useToast();
  const chart = useQuery<Chart>({ queryKey: ["ledger-chart"], enabled: open, queryFn: () => api.get("/accounts/ledger/accounts").then(r => r.data) });
  const [f, setF] = useState({ name: "", contains: "", direction: "any", account_id: "", auto: false, bank_account_id: "", split: false });
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    setErr(null);
    setF(rule ? { name: rule.name, contains: rule.contains, direction: rule.direction, account_id: rule.account_id, auto: rule.auto, bank_account_id: rule.bank_account_id ?? "", split: rule.split === "nights" }
      : { name: contains ?? "", contains: contains ?? "", direction: "out", account_id: "", auto: false, bank_account_id: "", split: false });
  }, [open, rule, contains]);
  const usable = (chart.data?.accounts ?? []).filter(a => a.is_active && a.group !== "bank" && !(a.system_key && AUTO_KEYS.test(a.system_key)));
  const groups = Array.from(new Set(usable.map(a => a.group)));
  const body = () => ({ ...f, name: f.name.trim() || f.contains.trim(), contains: f.contains.trim(), bank_account_id: f.bank_account_id || null, split: f.split ? "nights" : null });
  const save = useMutation({
    mutationFn: () => (rule ? api.patch(`/accounts/bank/rules/${rule.id}`, body()) : api.post("/accounts/bank/rules", body())),
    onSuccess: () => { toast({ title: "Rule saved. Press Check again to use it on open lines.", variant: "success" }); onOpenChange(false); onDone(); },
    onError: e => setErr(errorMessage(e, "Couldn't save the rule.")),
  });
  const remove = useMutation({
    mutationFn: () => api.delete(`/accounts/bank/rules/${rule!.id}`),
    onSuccess: () => { toast({ title: "Rule removed", variant: "success" }); onOpenChange(false); onDone(); },
    onError: e => setErr(errorMessage(e, "Couldn't remove it.")),
  });
  return (
    <Drawer open={open} onOpenChange={onOpenChange} title={rule ? "Change rule" : "New matching rule"}
      description="A line whose words contain this goes to the account you pick."
      footer={
        <div className="flex w-full flex-col gap-2">
          {err && <p role="alert" className="text-[13.5px] text-[var(--haip-status-danger-fg)]">{err}</p>}
          <div className="flex gap-2">
            {rule && <button type="button" className="haip-btn-secondary min-h-12 px-4" disabled={remove.isPending} onClick={() => remove.mutate()}>Remove</button>}
            <button type="button" className="haip-btn-primary min-h-12 flex-1" disabled={f.contains.trim().length < 2 || !f.account_id || save.isPending} onClick={() => { setErr(null); save.mutate(); }}>
              {save.isPending ? "Saving…" : "Save rule"}
            </button>
          </div>
        </div>
      }>
      <div className="flex flex-col gap-4">
        <label className={lbl}>When the bank&apos;s words contain<input className={input} value={f.contains} maxLength={80} placeholder="BESCOM" onChange={e => setF(p => ({ ...p, contains: e.target.value }))} /></label>
        <label className={lbl}>For
          <select className={input} value={f.direction} onChange={e => setF(p => ({ ...p, direction: e.target.value }))}>
            <option value="out">Money out</option><option value="in">Money in</option><option value="any">Either</option>
          </select>
        </label>
        <label className={lbl}>Put it in
          <select className={input} value={f.account_id} onChange={e => setF(p => ({ ...p, account_id: e.target.value }))}>
            <option value="">Pick an account</option>
            {groups.map(g => (
              <optgroup key={g} label={GROUP_LABELS[g] ?? g}>
                {usable.filter(a => a.group === g).map(a => <option key={a.id} value={a.id}>{a.code} {a.name}</option>)}
              </optgroup>
            ))}
          </select>
        </label>
        {accounts.length > 1 && (
          <label className={lbl}>Bank account
            <select className={input} value={f.bank_account_id} onChange={e => setF(p => ({ ...p, bank_account_id: e.target.value }))}>
              <option value="">Every account</option>
              {accounts.map(a => <option key={a.id} value={a.id}>{accountLabel(a)}</option>)}
            </select>
          </label>
        )}
        <label className="flex min-h-12 items-center gap-3 text-[15px] text-[var(--haip-fg)]">
          <input type="checkbox" className="size-5 accent-[var(--primary)]" checked={f.auto} onChange={e => setF(p => ({ ...p, auto: e.target.checked }))} />
          <span>Match by itself <span className={`block ${hint}`}>Off: HAIP suggests it and you confirm. Any match can be undone.</span></span>
        </label>
        {f.direction !== "in" && (
          <label className="flex min-h-12 items-center gap-3 text-[15px] text-[var(--haip-fg)]">
            <input type="checkbox" className="size-5 accent-[var(--primary)]" checked={f.split} onChange={e => setF(p => ({ ...p, split: e.target.checked }))} />
            <span>Split over the units <span className={`block ${hint}`}>By nights sold that month (electricity, internet).</span></span>
          </label>
        )}
        <label className={lbl}>Name <span className={hint}>Optional</span><input className={input} value={f.name} maxLength={120} onChange={e => setF(p => ({ ...p, name: e.target.value }))} /></label>
      </div>
    </Drawer>
  );
}
