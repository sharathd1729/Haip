"use client";
// Pay several bills at once (Bills tab, ticked rows): one payment per vendor, all saved together or none
// (POST /accounts/bill-payments/batch). TDS per vendor is suggested (GET /accounts/tds-suggest); the person decides.
// Also the bills mailbox card: the business's OWN mailbox HAIP reads for mailed bills (/accounts/bill-mailbox).
import { useEffect, useMemo, useState } from "react";
import { useMutation, useQueries, useQuery } from "@tanstack/react-query";
import api from "@/lib/api";
import { errorMessage } from "@/lib/bookings";
import { Card, Drawer, StatusPill } from "@/components/ui/kit";
import { useToast } from "@/components/ui/toast";
import { TDS_SECTIONS, groupForPay, money, netPay, tdsBase, type Bill, type TdsSuggestion } from "@/lib/payables";
import { usePayFrom } from "./BillPanel";

const input = "min-h-12 w-full rounded-xl border border-[var(--haip-border)] bg-[var(--haip-card)] px-3 text-[16px] text-[var(--haip-fg)]";
const lbl = "flex flex-col gap-1.5 text-[14px] font-semibold text-[var(--haip-fg)]";
const num = (v: string) => v.replace(/[^\d.]/g, "");

export function PayManySheet({ bills, today, open, onOpenChange, onDone }: {
  bills: Bill[]; today: string; open: boolean; onOpenChange: (o: boolean) => void; onDone: () => void;
}) {
  const { toast } = useToast();
  const payFrom = usePayFrom();
  const accounts = payFrom.data?.accounts ?? [];
  const [from, setFrom] = useState("");
  const [paidOn, setPaidOn] = useState(today);
  const groups = useMemo(() => [...groupForPay(bills).entries()], [bills]);
  const names = useMemo(() => Object.fromEntries(bills.map(b => [b.party_id ?? "", b.vendor ?? "No vendor"])), [bills]);
  const [tds, setTds] = useState<Record<string, { amount: string; section: string }>>({});
  const sugs = useQueries({
    queries: groups.map(([party]) => {
      const base = bills.filter(b => (b.party_id ?? "") === party).reduce((a, b) => a + tdsBase(b.open, b.amount, b.gst), 0);
      return {
        queryKey: ["accounts-tds", party, Math.round(base * 100) / 100, paidOn], enabled: open && !!party && base > 0,
        queryFn: () => api.get("/accounts/tds-suggest", { params: { party_id: party, base: Math.round(base * 100) / 100, paid_on: paidOn } })
          .then(r => r.data as TdsSuggestion),
      };
    }),
  });
  useEffect(() => {
    if (!open) return;
    setTds(prev => {
      const next = { ...prev };
      groups.forEach(([party], i) => {
        const d = sugs[i]?.data;
        if (d && !next[party]) next[party] = { amount: d.amount ? String(d.amount) : "", section: d.section ?? "" };
      });
      return next;
    });
  }, [open, groups, sugs]);
  useEffect(() => { if (open) { setPaidOn(today); setTds({}); } }, [open, today]);
  const acct = from || accounts.find(a => a.group === "bank")?.id || "";
  const body = groups.map(([party, lines]) => {
    const t = Number(tds[party]?.amount) || 0;
    return { paid_on: paidOn, account_id: acct, lines, tds_amount: t, tds_section: t > 0 ? tds[party]?.section || null : null };
  });
  const total = body.reduce((a, b) => a + netPay(b.lines.reduce((x, l) => x + l.amount, 0), b.tds_amount), 0);
  const problem = !acct ? "Pick where it was paid from." : body.some(b => b.tds_amount > 0 && !b.tds_section) ? "Pick the TDS section for each vendor holding TDS." : null;
  const go = useMutation({
    mutationFn: () => api.post("/accounts/bill-payments/batch", body),
    onSuccess: r => {
      const pending = (r.data.payments as { status: string }[]).filter(p => p.status === "pending").length;
      toast({ title: pending ? `${groups.length} payments saved, ${pending} waiting approval` : `${groups.length} payment${groups.length === 1 ? "" : "s"} recorded`, variant: "success" });
      onDone(); onOpenChange(false);
    },
    onError: e => toast({ title: errorMessage(e, "Couldn't record the payments."), variant: "error" }),
  });
  return (
    <Drawer open={open} onOpenChange={onOpenChange} title={`Pay ${bills.length} bill${bills.length === 1 ? "" : "s"}`}
      description="One payment per vendor, saved together."
      footer={
        <div className="flex w-full flex-col gap-2">
          {problem && <p className="text-[13px] text-[var(--haip-fg-subtle)]">{problem}</p>}
          <button type="button" className="haip-btn-primary min-h-12 w-full" disabled={!!problem || go.isPending || !bills.length} onClick={() => go.mutate()}>
            {go.isPending ? "Saving…" : `Pay ${money(total)}`}
          </button>
        </div>
      }>
      <div className="flex flex-col gap-4">
        <div className="grid grid-cols-2 gap-3">
          <label className={lbl}>Pay from
            <select className={input} value={acct} onChange={e => setFrom(e.target.value)}>
              {accounts.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </label>
          <label className={lbl}>Paid on<input type="date" className={input} value={paidOn} max={today} onChange={e => setPaidOn(e.target.value)} /></label>
        </div>
        {groups.map(([party, lines], i) => {
          const gross = lines.reduce((a, l) => a + l.amount, 0);
          const t = tds[party] ?? { amount: "", section: "" };
          return (
            <div key={party || "none"} className="flex flex-col gap-2 rounded-xl border border-[var(--haip-border)] p-3">
              <div className="flex items-baseline justify-between gap-3">
                <span className="font-semibold text-[var(--haip-fg)]">{names[party]}</span>
                <span className="text-[13px] text-[var(--haip-fg-subtle)]">{lines.length} bill{lines.length === 1 ? "" : "s"} · {money(gross)}</span>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <label className={lbl}>TDS (₹)<input className={input} inputMode="decimal" placeholder="None" value={t.amount}
                  onChange={e => setTds(p => ({ ...p, [party]: { ...t, amount: num(e.target.value) } }))} /></label>
                <label className={lbl}>Section
                  <select className={input} value={t.section} onChange={e => setTds(p => ({ ...p, [party]: { ...t, section: e.target.value } }))}>
                    <option value="">None</option>
                    {TDS_SECTIONS.map(s => <option key={s.value} value={s.value}>{s.value}</option>)}
                  </select>
                </label>
              </div>
              {sugs[i]?.data?.note && <p className="text-[12.5px] text-[var(--haip-fg-subtle)]">{sugs[i].data!.note}</p>}
              <div className="flex justify-between text-[14px] font-semibold"><span>Pay them</span><span className="tabular-nums">{money(netPay(gross, Number(t.amount) || 0))}</span></div>
            </div>
          );
        })}
      </div>
    </Drawer>
  );
}

interface Mailbox { connected: boolean; status?: string; address?: string; last_checked?: string | null; last_error?: string | null; bills_made?: number }

export function MailboxCard({ canEdit }: { canEdit: boolean }) {
  const { toast } = useToast();
  const q = useQuery<Mailbox>({ queryKey: ["accounts-bill-mailbox"], staleTime: 60_000, queryFn: () => api.get("/accounts/bill-mailbox").then(r => r.data) });
  const [form, setForm] = useState(false);
  const [f, setF] = useState({ address: "", password: "", imap_host: "", imap_port: "" });
  const connect = useMutation({
    mutationFn: () => api.post("/accounts/bill-mailbox", {
      address: f.address.trim(), password: f.password, imap_host: f.imap_host.trim() || null, imap_port: f.imap_port ? Number(f.imap_port) : null,
    }),
    onSuccess: () => { toast({ title: "Bills mailbox connected", variant: "success" }); setForm(false); setF({ address: "", password: "", imap_host: "", imap_port: "" }); q.refetch(); },
    onError: e => toast({ title: errorMessage(e, "Couldn't connect the mailbox."), variant: "error" }),
  });
  const off = useMutation({ mutationFn: () => api.delete("/accounts/bill-mailbox"), onSuccess: () => q.refetch() });
  const check = useMutation({ mutationFn: () => api.post("/accounts/bill-mailbox/check"), onSuccess: () => toast({ title: "Checking the mailbox now", variant: "success" }) });
  const m = q.data;
  return (
    <Card className="flex flex-col gap-3 px-4 py-4">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="flex-1 font-[family-name:var(--font-display)] text-[19px] font-semibold text-[var(--haip-fg)]">Bills by email</h2>
        {m?.connected && <StatusPill tone={m.status === "active" ? "success" : "danger"}>{m.status === "active" ? "Reading" : "Problem"}</StatusPill>}
      </div>
      {m?.connected ? (
        <>
          <p className="text-[14px] text-[var(--haip-fg)]">
            HAIP reads <strong>{m.address}</strong> every 10 minutes. Each PDF or photo bill becomes a draft here for you to check.
            {m.bills_made ? ` ${m.bills_made} so far.` : ""}
          </p>
          {m.last_error && <p className="text-[13.5px] text-[var(--haip-status-danger-fg)]">{m.last_error}</p>}
          {canEdit && (
            <div className="flex flex-wrap gap-2">
              <button type="button" className="haip-btn-secondary min-h-11 px-4" disabled={check.isPending} onClick={() => check.mutate()}>Check now</button>
              <button type="button" className="haip-btn-secondary min-h-11 px-4" onClick={() => { if (window.confirm("Stop reading this mailbox? Bills already in HAIP stay.")) off.mutate(); }}>Disconnect</button>
            </div>
          )}
        </>
      ) : form ? (
        <div className="flex flex-col gap-3">
          <label className={lbl}>Mailbox address<input className={input} type="email" placeholder="bills@yourdomain.com" value={f.address} onChange={e => setF({ ...f, address: e.target.value })} /></label>
          <label className={lbl}>Its password<input className={input} type="password" autoComplete="new-password" value={f.password} onChange={e => setF({ ...f, password: e.target.value })} /></label>
          <div className="grid grid-cols-[1fr_7rem] gap-3">
            <label className={lbl}>IMAP server <span className="text-[12.5px] font-normal text-[var(--haip-fg-subtle)]">blank = GoDaddy</span>
              <input className={input} placeholder="imap.secureserver.net" value={f.imap_host} onChange={e => setF({ ...f, imap_host: e.target.value })} /></label>
            <label className={lbl}>Port<input className={input} inputMode="numeric" placeholder="993" value={f.imap_port} onChange={e => setF({ ...f, imap_port: e.target.value.replace(/\D/g, "") })} /></label>
          </div>
          <div className="flex gap-2">
            <button type="button" className="haip-btn-primary min-h-11 flex-1" disabled={!f.address || !f.password || connect.isPending} onClick={() => connect.mutate()}>{connect.isPending ? "Checking…" : "Connect"}</button>
            <button type="button" className="haip-btn-secondary min-h-11 px-4" onClick={() => setForm(false)}>Cancel</button>
          </div>
        </div>
      ) : (
        <>
          <p className="text-[14px] text-[var(--haip-fg-muted)]">
            Make a mailbox of your own for bills (for example bills@ your domain) and ask vendors to send bills there.
            HAIP reads only new mail with a PDF or photo attached, and never sends from it.
          </p>
          {canEdit && <button type="button" className="haip-btn-secondary min-h-11 self-start px-4" onClick={() => setForm(true)}>Connect a bills mailbox</button>}
        </>
      )}
    </Card>
  );
}

const AGED: [keyof AgedMap, string][] = [["not_due", "Not due"], ["1_30", "1-30 days late"], ["31_60", "31-60"], ["61_90", "61-90"], ["over_90", "Over 90"]];
type AgedMap = Record<"not_due" | "1_30" | "31_60" | "61_90" | "over_90", number>;

/** What we owe vendors by how late it is (aged payables). */
export function AgedStrip({ aged }: { aged: AgedMap }) {
  const total = Object.values(aged).reduce((a, b) => a + b, 0);
  if (!total) return null;
  return (
    <Card className="px-4 py-3">
      <p className="mb-2 text-[13px] font-semibold text-[var(--haip-fg)]">What we owe, by how late</p>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
        {AGED.map(([k, l]) => (
          <div key={k} className="rounded-xl bg-[var(--haip-app-bg)] px-3 py-2">
            <p className="text-[12.5px] text-[var(--haip-fg-subtle)]">{l}</p>
            <p className={`text-[15px] font-semibold tabular-nums ${k !== "not_due" && aged[k] ? "text-[var(--haip-status-danger-fg)]" : "text-[var(--haip-fg)]"}`}>{money(aged[k])}</p>
          </div>
        ))}
      </div>
    </Card>
  );
}

