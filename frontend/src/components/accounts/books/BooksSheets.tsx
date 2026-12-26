"use client";
// Accounts › Books side panels: one entry with its lines, one account's ledger, a manual journal, a new account.
// Posting rules live on the server (services/ledger_*); these only show what the books hold or send what a person typed.
import { useState } from "react";
import Link from "next/link";
import { useMutation, useQuery } from "@tanstack/react-query";
import api from "@/lib/api";
import { errorMessage } from "@/lib/bookings";
import { Drawer, EmptyState, StatusPill } from "@/components/ui/kit";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/components/ui/toast";
import { Plus, Trash2 } from "@/lib/icons";
import { amt, rs, shortDate } from "@/lib/accounts";
import {
  GROUP_LABELS, entrySourceLabel, journalGap, openLabel, usableLines,
  type AccountLedger, type DraftLine, type EntryDetail, type LedgerAccount,
} from "@/lib/ledger";

const input = "min-h-12 w-full rounded-xl border border-[var(--haip-border)] bg-[var(--haip-card)] px-3 text-[16px] text-[var(--haip-fg)]";
const lbl = "flex flex-col gap-1.5 text-[14px] font-semibold text-[var(--haip-fg)]";
const hint = "text-[12.5px] font-normal text-[var(--haip-fg-subtle)]";

function Loading() {
  return <div className="flex flex-col gap-3" aria-busy="true"><Skeleton className="h-16" /><Skeleton className="h-40" /></div>;
}

export function EntryDrawer({ entryId, canEdit, onOpenChange, onChanged }: {
  entryId: string | null; canEdit: boolean; onOpenChange: (o: boolean) => void; onChanged: () => void;
}) {
  const { toast } = useToast();
  const { data, isPending, isError, refetch } = useQuery<EntryDetail>({
    queryKey: ["ledger-entry", entryId], enabled: !!entryId,
    queryFn: () => api.get(`/accounts/ledger/entries/${entryId}`).then(r => r.data),
  });
  const [reason, setReason] = useState("");
  const reverse = useMutation({
    mutationFn: () => api.post(`/accounts/ledger/entries/${entryId}/reverse`, { reason: reason.trim() }),
    onSuccess: () => { toast({ title: "Entry reversed", variant: "success" }); onChanged(); refetch(); setReason(""); },
    onError: e => toast({ title: errorMessage(e, "Couldn't reverse it."), variant: "error" }),
  });
  const personal = data && (data.source_type === "manual" || data.source_type === "opening");
  const canReverse = canEdit && personal && data?.status === "posted" && !data.reversal_of;
  const total = data ? data.lines.reduce((s, l) => s + l.debit, 0) : 0;
  return (
    <Drawer open={!!entryId} onOpenChange={onOpenChange} wide
      title={data ? `${data.number ?? "Draft"} · ${entrySourceLabel(data)}` : "Entry"}
      description={data ? `${shortDate(data.date)} · ${data.memo ?? ""}` : undefined}
      footer={data?.link ? <Link href={data.link} className="haip-btn-secondary inline-flex min-h-11 items-center px-4">{openLabel(data.source_type)}</Link> : undefined}>
      {isPending ? <Loading /> : isError || !data ? (
        <EmptyState title="This entry didn't load" action={<button type="button" className="haip-btn-secondary min-h-11 px-4" onClick={() => refetch()}>Try again</button>} />
      ) : (
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap gap-2">
            <StatusPill tone={data.status === "posted" ? "success" : data.status === "draft" ? "neutral" : "warning"}>
              {data.status === "posted" ? "Posted" : data.status === "draft" ? "Draft" : "Reversed"}
            </StatusPill>
            {!data.by_person && <StatusPill tone="info">Posted by HAIP</StatusPill>}
            {data.reverse_on && <StatusPill tone="neutral">Reverses itself on {shortDate(data.reverse_on)}</StatusPill>}
          </div>
          <table className="w-full border-separate border-spacing-0 text-[14px]">
            <thead>
              <tr className="text-[12px] text-[var(--haip-fg-subtle)]">
                <th className="border-b border-[var(--haip-border)] py-2 text-left font-medium">Account</th>
                <th className="border-b border-[var(--haip-border)] py-2 text-right font-medium">Debit</th>
                <th className="border-b border-[var(--haip-border)] py-2 text-right font-medium">Credit</th>
              </tr>
            </thead>
            <tbody>
              {data.lines.map((l, i) => (
                <tr key={i}>
                  <td className="border-b border-[var(--haip-border)] py-2 pr-2">
                    <span className="block">{l.account}</span>
                    {(l.unit || l.text) && <span className="block text-[12.5px] text-[var(--haip-fg-subtle)]">{[l.unit, l.text].filter(Boolean).join(" · ")}</span>}
                  </td>
                  <td className="num border-b border-[var(--haip-border)] py-2 text-right tabular-nums">{l.debit ? amt(l.debit) : ""}</td>
                  <td className="num border-b border-[var(--haip-border)] py-2 text-right tabular-nums">{l.credit ? amt(l.credit) : ""}</td>
                </tr>
              ))}
              <tr className="font-semibold">
                <td className="py-2">Total</td>
                <td className="num py-2 text-right tabular-nums">{amt(total)}</td>
                <td className="num py-2 text-right tabular-nums">{amt(total)}</td>
              </tr>
            </tbody>
          </table>
          {!personal && (
            <p className="text-[13px] text-[var(--haip-fg-subtle)]">
              HAIP posted this from {data.link ? "the record linked below" : "your records"}. To change it, change that record: the books correct themselves with a reversal and a new entry within 15 minutes.
            </p>
          )}
          {canReverse && (
            <div className="flex flex-col gap-2 rounded-xl border border-[var(--haip-border)] p-3">
              <label className={lbl}>Reverse this entry
                <span className={hint}>Posts its mirror image on the same date. The original stays in the books.</span>
                <input className={input} value={reason} maxLength={200} placeholder="Why (e.g. typed twice)" onChange={e => setReason(e.target.value)} />
              </label>
              <button type="button" className="haip-btn-secondary min-h-11 self-start px-4" disabled={!reason.trim() || reverse.isPending}
                onClick={() => reverse.mutate()}>{reverse.isPending ? "Reversing…" : "Reverse"}</button>
            </div>
          )}
        </div>
      )}
    </Drawer>
  );
}

export function AccountDrawer({ account, from, to, onOpenChange, onOpenEntry }: {
  account: LedgerAccount | null; from: string; to: string; onOpenChange: (o: boolean) => void; onOpenEntry: (id: string) => void;
}) {
  const { data, isPending, isError, refetch } = useQuery<AccountLedger>({
    queryKey: ["ledger-account", account?.id, from, to], enabled: !!account,
    queryFn: () => api.get(`/accounts/ledger/accounts/${account!.id}/lines`, { params: { from, to } }).then(r => r.data),
  });
  return (
    <Drawer open={!!account} onOpenChange={onOpenChange} wide
      title={account ? `${account.code} ${account.name}` : "Account"}
      description={data ? `${shortDate(data.from)} to ${shortDate(data.to)} · opening ${rs(data.opening)} · closing ${rs(data.closing)}` : undefined}>
      {isPending ? <Loading /> : isError || !data ? (
        <EmptyState title="This account didn't load" action={<button type="button" className="haip-btn-secondary min-h-11 px-4" onClick={() => refetch()}>Try again</button>} />
      ) : data.lines.length === 0 ? (
        <EmptyState title="Nothing posted in these dates" hint="Pick other dates on the trial balance." />
      ) : (
        <ul className="divide-y divide-[var(--haip-border)]">
          {data.lines.map((l, i) => (
            <li key={`${l.id}-${i}`}>
              <button type="button" className="flex min-h-14 w-full items-center gap-3 py-2 text-left hover:bg-[var(--hover-bg)]" onClick={() => onOpenEntry(l.id)}>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[14px] font-medium">{l.memo ?? entrySourceLabel(l)}</span>
                  <span className="block truncate text-[12.5px] text-[var(--haip-fg-subtle)]">{shortDate(l.date)} · {l.number} · {entrySourceLabel(l)}</span>
                </span>
                <span className="num w-24 shrink-0 text-right tabular-nums">{l.debit ? amt(l.debit) : `(${amt(l.credit)})`}</span>
                <span className="num hidden w-28 shrink-0 text-right tabular-nums text-[var(--haip-fg-muted)] sm:block">{amt(l.balance)}</span>
              </button>
            </li>
          ))}
          {data.capped && <li className="py-3 text-[13px] text-[var(--haip-fg-subtle)]">Showing the first 500 lines. Pick shorter dates for the rest.</li>}
        </ul>
      )}
    </Drawer>
  );
}

const blank = (): DraftLine => ({ account_id: "", debit: "", credit: "", text: "" });

export function JournalSheet({ open, accounts, startOn, today, onOpenChange, onDone }: {
  open: boolean; accounts: LedgerAccount[]; startOn: string; today: string; onOpenChange: (o: boolean) => void; onDone: () => void;
}) {
  const { toast } = useToast();
  const [date, setDate] = useState(today);
  const [memo, setMemo] = useState("");
  const [reverseOn, setReverseOn] = useState("");
  const [lines, setLines] = useState<DraftLine[]>([blank(), blank()]);
  const [err, setErr] = useState<string | null>(null);
  const active = accounts.filter(a => a.is_active);
  const used = usableLines(lines);
  const gap = journalGap(used);
  const set = (i: number, p: Partial<DraftLine>) => setLines(ls => ls.map((l, k) => (k === i ? { ...l, ...p } : l)));
  const save = useMutation({
    mutationFn: (post: boolean) => api.post("/accounts/ledger/entries", {
      entry_date: date, memo: memo.trim(), post, reverse_on: reverseOn || null,
      lines: used.map(l => ({ account_id: l.account_id, debit: Number(l.debit) || 0, credit: Number(l.credit) || 0, text: l.text.trim() || null })),
    }),
    onSuccess: (_r, post) => { toast({ title: post ? "Entry posted" : "Draft saved", variant: "success" }); onOpenChange(false); onDone(); },
    onError: e => setErr(errorMessage(e, "Couldn't save the entry.")),
  });
  const problem = !memo.trim() ? "Say what the entry is for." : used.length < 2 ? "Fill at least two lines." : date < startOn ? `Your books start on ${shortDate(startOn)}.` : null;
  return (
    <Drawer open={open} onOpenChange={onOpenChange} wide title="Journal entry"
      description="For what HAIP does not record itself: a loan, money you put in, an accountant's correction, an accrual."
      footer={
        <div className="flex w-full flex-wrap items-center gap-2">
          <span className={gap ? "mr-auto text-[13px] font-semibold text-[var(--haip-accent-ink)]" : "mr-auto text-[13px] text-[var(--haip-fg-subtle)]"}>
            {gap ? `Debits and credits differ by ${rs(Math.abs(gap))}` : used.length ? "Balanced" : ""}
          </span>
          <button type="button" className="haip-btn-secondary min-h-11 px-4" disabled={!!problem || save.isPending} onClick={() => save.mutate(false)}>Save draft</button>
          <button type="button" className="haip-btn-primary min-h-11 px-4" disabled={!!problem || !!gap || save.isPending} onClick={() => save.mutate(true)}>Post</button>
        </div>
      }>
      <div className="flex flex-col gap-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <label className={lbl}>Date<input type="date" className={input} value={date} min={startOn} onChange={e => setDate(e.target.value)} /></label>
          <label className={lbl}>Reverses itself on <span className={hint}>Optional, for an accrual: the books post its mirror on that day</span>
            <input type="date" className={input} value={reverseOn} min={date} onChange={e => setReverseOn(e.target.value)} /></label>
        </div>
        <label className={lbl}>What it is for<input className={input} value={memo} maxLength={300} onChange={e => setMemo(e.target.value)} placeholder="e.g. Vehicle loan received" /></label>
        <div className="flex flex-col gap-3">
          {lines.map((l, i) => (
            <div key={i} className="grid grid-cols-2 gap-2 rounded-xl border border-[var(--haip-border)] p-3 sm:grid-cols-[1fr_7rem_7rem_auto]">
              <select aria-label={`Account, line ${i + 1}`} className={`${input} col-span-2 sm:col-span-1`} value={l.account_id} onChange={e => set(i, { account_id: e.target.value })}>
                <option value="">Pick an account</option>
                {active.map(a => <option key={a.id} value={a.id}>{a.code} {a.name}</option>)}
              </select>
              <input aria-label={`Debit, line ${i + 1}`} inputMode="decimal" className={input} placeholder="Debit" value={l.debit}
                onChange={e => set(i, { debit: e.target.value, credit: e.target.value ? "" : l.credit })} />
              <input aria-label={`Credit, line ${i + 1}`} inputMode="decimal" className={input} placeholder="Credit" value={l.credit}
                onChange={e => set(i, { credit: e.target.value, debit: e.target.value ? "" : l.debit })} />
              <button type="button" aria-label={`Remove line ${i + 1}`} disabled={lines.length <= 2}
                className="col-span-2 flex min-h-11 items-center justify-center rounded-xl text-[var(--haip-fg-subtle)] hover:bg-[var(--hover-bg)] disabled:opacity-30 sm:col-span-1 sm:size-12"
                onClick={() => setLines(ls => ls.filter((_, k) => k !== i))}><Trash2 size={16} /></button>
            </div>
          ))}
          <button type="button" className="haip-btn-secondary inline-flex min-h-11 items-center gap-1.5 self-start px-4" onClick={() => setLines(ls => [...ls, blank()])}>
            <Plus size={16} />Add a line
          </button>
        </div>
        {(err || problem) && <p role={err ? "alert" : undefined} className="text-[13.5px] text-[var(--haip-accent-ink)]">{err ?? problem}</p>}
      </div>
    </Drawer>
  );
}

export function AccountSheet({ open, groups, onOpenChange, onDone }: {
  open: boolean; groups: string[]; onOpenChange: (o: boolean) => void; onDone: () => void;
}) {
  const { toast } = useToast();
  const [name, setName] = useState("");
  const [group, setGroup] = useState("bank");
  const [err, setErr] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: () => api.post("/accounts/ledger/accounts", { name: name.trim(), group }),
    onSuccess: () => { toast({ title: "Account added", variant: "success" }); onOpenChange(false); onDone(); },
    onError: e => setErr(errorMessage(e, "Couldn't add the account.")),
  });
  return (
    <Drawer open={open} onOpenChange={onOpenChange} title="Add an account" description="A bank account, a loan, a kind of cost the default list does not have."
      footer={<button type="button" className="haip-btn-primary min-h-11 px-4" disabled={!name.trim() || save.isPending} onClick={() => save.mutate()}>Add</button>}>
      <div className="flex flex-col gap-4">
        <label className={lbl}>Name<input className={input} value={name} maxLength={120} onChange={e => setName(e.target.value)} placeholder="e.g. HDFC current account" /></label>
        <label className={lbl}>What kind
          <select className={input} value={group} onChange={e => setGroup(e.target.value)}>
            {groups.map(g => <option key={g} value={g}>{GROUP_LABELS[g] ?? g}</option>)}
          </select>
        </label>
        {err && <p role="alert" className="text-[13.5px] text-[var(--haip-accent-ink)]">{err}</p>}
      </div>
    </Drawer>
  );
}
