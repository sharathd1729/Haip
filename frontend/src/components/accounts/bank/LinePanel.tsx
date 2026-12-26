"use client";
// One statement line beside the list (canvas "Bank" right panel): what HAIP suggests it is, the Razorpay payments inside
// a payout with their real fees, "The entry HAIP will post" (Dr / Cr rows from the server), and Confirm match / Not this
// one / Create a cost instead / Leave out / Undo. POST /accounts/bank/lines/{id}/match|exclude|undo.
import { useEffect, useState } from "react";
import Link from "next/link";
import { useMutation, useQuery } from "@tanstack/react-query";
import api from "@/lib/api";
import { errorMessage } from "@/lib/bookings";
import { Card, EmptyState, StatusPill } from "@/components/ui/kit";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/components/ui/toast";
import { shortDate } from "@/lib/accounts";
import { GROUP_LABELS, type Chart } from "@/lib/ledger";
import { money, signed } from "@/lib/payables";
import { AUTO_KEYS, KIND_LABELS, lineHint, recordsGap, type LineDetail, type MatchKind, type RecordRef } from "@/lib/banking";

const input = "min-h-12 w-full rounded-xl border border-[var(--haip-border)] bg-[var(--haip-card)] px-3 text-[16px] text-[var(--haip-fg)]";
const row = "flex items-baseline justify-between gap-3 text-[13.5px]";

type Mode = "view" | "pick" | "several" | "cost" | "exclude";
type MatchBody = { kind: MatchKind; ref?: string; note?: string; refs?: RecordRef[]; fee_account_id?: string; split?: "nights" };

export function LinePanel({ lineId, canEdit, onChanged, onRule, bare }: {
  lineId: string; canEdit: boolean; onChanged: () => void; onRule: (contains: string) => void; bare?: boolean;
}) {
  const { toast } = useToast();
  const q = useQuery<LineDetail>({
    queryKey: ["accounts-bank-line", lineId], staleTime: 10_000,
    queryFn: () => api.get(`/accounts/bank/lines/${lineId}`).then(r => r.data),
  });
  const [mode, setMode] = useState<Mode>("view");
  useEffect(() => { setMode("view"); }, [lineId]);
  const d = q.data;
  const done = (msg: string) => { toast({ title: msg, variant: "success" }); setMode("view"); q.refetch(); onChanged(); };
  const fail = (e: unknown) => toast({ title: errorMessage(e, "Couldn't save that."), variant: "error" });
  const match = useMutation({
    mutationFn: (b: MatchBody) => api.post(`/accounts/bank/lines/${lineId}/match`, b),
    onSuccess: () => done("Matched. The books post it in the next sync."), onError: fail,
  });
  const undo = useMutation({ mutationFn: () => api.post(`/accounts/bank/lines/${lineId}/undo`), onSuccess: () => done("Match undone"), onError: fail });

  if (!d) {
    const inner = q.isError
      ? <EmptyState title="This line didn't load" action={<button type="button" className="haip-btn-secondary min-h-11 px-4" onClick={() => q.refetch()}>Try again</button>} />
      : <div className="flex flex-col gap-3" aria-busy="true"><Skeleton className="h-10" /><Skeleton className="h-48" /></div>;
    return bare ? inner : <Card className="px-4 py-4">{inner}</Card>;
  }
  const sug = d.suggestion;
  const h = lineHint(d);
  const kind = d.match_kind ?? sug?.kind ?? null;

  const body = (
    <div className="flex flex-col gap-3">
      {!bare && (
        <div className="flex items-baseline justify-between gap-3">
          <h2 className="min-w-0 truncate font-[family-name:var(--font-display)] text-[19px] font-semibold text-[var(--haip-fg)]">
            {shortDate(d.date)} · {kind ? KIND_LABELS[kind] : "Not matched"}
          </h2>
          <span className="shrink-0 text-[14px] font-semibold tabular-nums">{signed(d.amount)}</span>
        </div>
      )}
      <p className="text-[14px] text-[var(--haip-fg)] [overflow-wrap:anywhere]">{d.description || "—"}{d.reference ? <span className="text-[var(--haip-fg-subtle)]"> · {d.reference}</span> : null}</p>
      <div className="flex flex-wrap gap-1.5">
        <StatusPill tone={h.tone}>{h.text}</StatusPill>
        {d.locked && <StatusPill tone="neutral">Reconciled</StatusPill>}
      </div>

      {d.settlement && (
        <div className="flex flex-col gap-1.5">
          <p className="text-[13.5px] text-[var(--haip-fg-muted)]">
            Razorpay paid {d.settlement.payments.length || "these"} guest payment{d.settlement.payments.length === 1 ? "" : "s"} into {d.account_name}, less its fee
            {d.settlement.fees ? ` of ${money(d.settlement.fees)} (GST ${money(d.settlement.tax)})` : ""}. HAIP read the fee from Razorpay, so each booking&apos;s P&amp;L shows the real fee.
          </p>
          {d.settlement.payments.map(p => (
            <div key={`${p.stay_id}-${p.amount}`} className={row}>
              <Link href={`/dashboard/bookings/${p.stay_id}`} className="min-w-0 truncate text-[var(--haip-fg-muted)] underline-offset-2 hover:underline">
                {p.guest}{p.unit ? ` · ${p.unit}` : ""}{p.check_in ? `, ${shortDate(p.check_in)}` : ""}
              </Link>
              <span className="tabular-nums">{money(p.amount)}</span>
            </div>
          ))}
          {d.settlement.payments.length > 0 && (
            <div className={`${row} border-t border-[var(--haip-border)] pt-1.5 font-semibold`}>
              <span>Total paid by guests</span><span className="tabular-nums">{money(d.settlement.payments.reduce((s, p) => s + p.amount, 0))}</span>
            </div>
          )}
        </div>
      )}

      {d.posts.rows.length > 0 && (
        <div>
          <p className="text-[13px] font-semibold text-[var(--haip-fg)]">{d.state === "matched" ? "The entry the books post" : "The entry HAIP will post"}</p>
          <table className="mt-1.5 w-full overflow-hidden rounded-xl border border-[var(--haip-border)] text-[13.5px]">
            <thead><tr className="bg-[var(--haip-app-bg)] text-left text-[12px] text-[var(--haip-fg-subtle)]"><th className="px-3 py-2 font-medium">Account</th><th className="px-3 py-2 text-right font-medium">Debit</th><th className="px-3 py-2 text-right font-medium">Credit</th></tr></thead>
            <tbody>
              {d.posts.rows.map((r, i) => (
                <tr key={i} className="border-t border-[var(--haip-border)]">
                  <td className="px-3 py-2">{r.account}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{r.debit ? money(r.debit) : ""}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{r.credit ? money(r.credit) : ""}</td>
                </tr>
              ))}
              <tr className="border-t border-[var(--haip-border)] font-semibold">
                <td className="px-3 py-2">{d.posts.balanced ? "Balanced" : "Does not balance"}</td>
                <td className="px-3 py-2 text-right tabular-nums">{money(d.posts.debit)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{money(d.posts.credit)}</td>
              </tr>
            </tbody>
          </table>
        </div>
      )}
      {d.posts.note && <p className="text-[12.5px] text-[var(--haip-fg-subtle)]">{d.posts.note}</p>}

      {mode === "pick" && d.candidates && <Pick d={d} busy={match.isPending} onPick={b => match.mutate(b)} onCancel={() => setMode("view")} />}
      {mode === "several" && d.candidates && <Several d={d} busy={match.isPending} onPick={b => match.mutate(b)} onCancel={() => setMode("view")} />}
      {mode === "cost" && <Cost d={d} busy={match.isPending} onPick={(id, note, split) => match.mutate({ kind: "account", ref: id, note, ...(split ? { split: "nights" as const } : {}) })} onCancel={() => setMode("view")} />}
      {mode === "exclude" && <Exclude lineId={lineId} onDone={() => done("Left out of the books")} onCancel={() => setMode("view")} />}

      {canEdit && mode === "view" && !d.locked && (
        <div className="flex flex-wrap gap-2">
          {d.state === "matched" || d.state === "excluded" ? (
            <button type="button" className="haip-btn-secondary min-h-11 px-4" disabled={undo.isPending} onClick={() => undo.mutate()}>Undo</button>
          ) : (
            <>
              {sug && <button type="button" className="haip-btn-primary min-h-11 px-5" disabled={match.isPending}
                onClick={() => match.mutate(sug.kind === "records"
                  ? { kind: "records", refs: (sug.refs ?? []).map(r => ({ kind: r.kind, ref: r.ref })) }
                  : { kind: sug.kind, ref: sug.ref, ...(sug.split ? { split: sug.split } : {}) })}>Confirm match</button>}
              <button type="button" className="haip-btn-secondary min-h-11 px-4" onClick={() => setMode("pick")}>{sug ? "Not this one" : "Find it"}</button>
              {!!d.candidates?.near?.length && <button type="button" className="haip-btn-secondary min-h-11 px-4" onClick={() => setMode("several")}>Several records</button>}
              <button type="button" className="haip-btn-secondary min-h-11 px-4" onClick={() => setMode("cost")}>{d.amount < 0 ? "Create a cost instead" : "Pick an account"}</button>
              <button type="button" className="min-h-11 rounded-full px-3 text-[14px] text-[var(--haip-fg-muted)] hover:bg-[var(--hover-bg)]" onClick={() => setMode("exclude")}>Leave out</button>
            </>
          )}
          {d.description && <button type="button" className="min-h-11 rounded-full px-3 text-[14px] text-[var(--primary)] hover:bg-[var(--hover-bg)]" onClick={() => onRule(d.description.split(/[\s/]+/).filter(w => w.length > 3)[0] ?? d.description.slice(0, 20))}>Make a rule</button>}
        </div>
      )}
    </div>
  );
  return bare ? body : <Card className="px-4 py-4">{body}</Card>;
}

function Several({ d, busy, onPick, onCancel }: { d: LineDetail; busy: boolean; onPick: (b: MatchBody) => void; onCancel: () => void }) {
  const near = d.candidates?.near ?? [];
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [feeAcct, setFeeAcct] = useState("");
  const chart = useQuery<Chart>({ queryKey: ["ledger-chart"], queryFn: () => api.get("/accounts/ledger/accounts").then(r => r.data) });
  const k = (r: { kind: string; ref: string }) => `${r.kind}|${r.ref}`;
  const sel = near.filter(r => picked.has(k(r)));
  const { total, diff } = recordsGap(d.amount, sel);
  const usable = (chart.data?.accounts ?? []).filter(a => a.is_active && a.group !== "bank" && a.group !== "cash");
  return (
    <div className="flex flex-col gap-2 rounded-xl border border-[var(--haip-border)] p-3">
      <p className="text-[13px] font-semibold">Tick what this line is made of</p>
      {near.map(r => (
        <label key={k(r)} className="flex min-h-11 items-center gap-3 text-[14px]">
          <input type="checkbox" className="size-5 accent-[var(--primary)]" checked={picked.has(k(r))}
            onChange={() => setPicked(p => { const n = new Set(p); if (n.has(k(r))) n.delete(k(r)); else n.add(k(r)); return n; })} />
          <span className="min-w-0 flex-1 truncate">{r.label}</span>
          <span className="tabular-nums">{money(r.amount)}</span>
        </label>
      ))}
      <div className={`${row} border-t border-[var(--haip-border)] pt-1.5 font-semibold`}><span>Picked</span><span className="tabular-nums">{money(total)}</span></div>
      {sel.length > 0 && diff !== 0 && (
        <>
          <p className="text-[13px] text-[var(--haip-fg-muted)]">
            {diff < 0 ? `The bank took ${money(-diff)} less than these (a fee or charge).` : `The line is ${money(diff)} more than these.`} Where should the difference go?
          </p>
          <select aria-label="Account for the difference" className={input} value={feeAcct} onChange={e => setFeeAcct(e.target.value)}>
            <option value="">{diff < 0 ? "Bank charges (default)" : "Pick an account"}</option>
            {usable.map(a => <option key={a.id} value={a.id}>{a.code} {a.name}</option>)}
          </select>
        </>
      )}
      <div className="flex gap-2">
        <button type="button" className="haip-btn-primary min-h-11 flex-1" disabled={!sel.length || busy}
          onClick={() => onPick({ kind: "records", refs: sel.map(r => ({ kind: r.kind, ref: r.ref })), ...(feeAcct ? { fee_account_id: feeAcct } : {}) })}>Match these</button>
        <button type="button" className="haip-btn-secondary min-h-11 px-4" onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
}

function Pick({ d, busy, onPick, onCancel }: { d: LineDetail; busy: boolean; onPick: (b: { kind: MatchKind; ref: string }) => void; onCancel: () => void }) {
  const c = d.candidates!;
  const any = c.records.length + c.open_bills.length + c.other_banks.length;
  const btn = "flex min-h-12 w-full items-center justify-between gap-3 rounded-xl border border-[var(--haip-border)] px-3 text-left text-[14px] hover:bg-[var(--hover-bg)]";
  return (
    <div className="flex flex-col gap-2 rounded-xl border border-[var(--haip-border)] p-3">
      <p className="text-[13px] font-semibold">Records of {money(Math.abs(d.amount))} within 30 days</p>
      {!any && <p className="text-[13px] text-[var(--haip-fg-subtle)]">Nothing in HAIP has this amount. Create a cost instead, or leave it out.</p>}
      {c.records.map(r => (
        <button key={`${r.kind}-${r.ref}`} type="button" className={btn} disabled={busy} onClick={() => onPick({ kind: r.kind, ref: r.ref })}>
          <span>{r.label}</span><span className="text-[12px] text-[var(--haip-fg-subtle)]">{KIND_LABELS[r.kind]}</span>
        </button>
      ))}
      {c.open_bills.filter(b => Math.abs(b.open - Math.abs(d.amount)) < 0.01).map(b => (
        <button key={`${b.bill_type}|${b.bill_ref}`} type="button" className={btn} disabled={busy} onClick={() => onPick({ kind: "pay_bill", ref: `${b.bill_type}|${b.bill_ref}` })}>
          <span>{b.vendor ?? b.label}{b.vendor ? ` · ${b.label}` : ""}</span><span className="text-[12px] text-[var(--haip-fg-subtle)]">Pays this bill</span>
        </button>
      ))}
      {c.other_banks.map(b => (
        <button key={b.id} type="button" className={btn} disabled={busy} onClick={() => onPick({ kind: "transfer", ref: b.id })}>
          <span>{d.amount < 0 ? "Moved to" : "Moved from"} {b.name}</span><span className="text-[12px] text-[var(--haip-fg-subtle)]">Transfer</span>
        </button>
      ))}
      <button type="button" className="haip-btn-secondary min-h-11 self-start px-4" onClick={onCancel}>Cancel</button>
    </div>
  );
}

function Cost({ d, busy, onPick, onCancel }: { d: LineDetail; busy: boolean; onPick: (id: string, note: string, split: boolean) => void; onCancel: () => void }) {
  const [split, setSplit] = useState(false);
  const chart = useQuery<Chart>({ queryKey: ["ledger-chart"], queryFn: () => api.get("/accounts/ledger/accounts").then(r => r.data) });
  const [id, setId] = useState("");
  const [note, setNote] = useState("");
  const usable = (chart.data?.accounts ?? []).filter(a => a.is_active && a.group !== "bank" && !(a.system_key && AUTO_KEYS.test(a.system_key)));
  const groups = Array.from(new Set(usable.map(a => a.group)));
  return (
    <div className="flex flex-col gap-2 rounded-xl border border-[var(--haip-border)] p-3">
      <label className="flex flex-col gap-1.5 text-[14px] font-semibold">{d.amount < 0 ? "What was it?" : "Where did it come from?"}
        <select className={input} value={id} onChange={e => setId(e.target.value)}>
          <option value="">Pick an account</option>
          {groups.map(g => (
            <optgroup key={g} label={GROUP_LABELS[g] ?? g}>
              {usable.filter(a => a.group === g).map(a => <option key={a.id} value={a.id}>{a.code} {a.name}</option>)}
            </optgroup>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1.5 text-[14px] font-semibold">Note <span className="text-[12.5px] font-normal text-[var(--haip-fg-subtle)]">Optional</span>
        <input className={input} value={note} maxLength={200} onChange={e => setNote(e.target.value)} />
      </label>
      {d.amount < 0 && (
        <label className="flex min-h-11 items-center gap-3 text-[14px]">
          <input type="checkbox" className="size-5 accent-[var(--primary)]" checked={split} onChange={e => setSplit(e.target.checked)} />
          Split over the units by nights sold this month
        </label>
      )}
      <div className="flex gap-2">
        <button type="button" className="haip-btn-primary min-h-11 flex-1" disabled={!id || busy} onClick={() => onPick(id, note.trim(), split)}>Match to this account</button>
        <button type="button" className="haip-btn-secondary min-h-11 px-4" onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
}

function Exclude({ lineId, onDone, onCancel }: { lineId: string; onDone: () => void; onCancel: () => void }) {
  const { toast } = useToast();
  const [reason, setReason] = useState("");
  const save = useMutation({
    mutationFn: () => api.post(`/accounts/bank/lines/${lineId}/exclude`, { reason: reason.trim() }),
    onSuccess: onDone,
    onError: e => toast({ title: errorMessage(e, "Couldn't leave it out."), variant: "error" }),
  });
  return (
    <div className="flex flex-col gap-2 rounded-xl border border-[var(--haip-border)] p-3">
      <label className="flex flex-col gap-1.5 text-[14px] font-semibold">Why leave it out of the books?
        <input className={input} value={reason} maxLength={200} placeholder="Already in the opening balance" onChange={e => setReason(e.target.value)} />
      </label>
      <div className="flex gap-2">
        <button type="button" className="haip-btn-primary min-h-11 flex-1" disabled={!reason.trim() || save.isPending} onClick={() => save.mutate()}>Leave it out</button>
        <button type="button" className="haip-btn-secondary min-h-11 px-4" onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
}
