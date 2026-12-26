"use client";
// Accounts › Bank (plan Phase 4, canvas artboard "Bank", 15 Dec 2026): import each bank's statement (CSV or Excel), match
// every line to what HAIP already knows (guest payments, Razorpay payouts with their real fees, vendor payments, open
// bills, deposits, rules the client makes), and reconcile the month. Figures from /accounts/bank/* (backend
// services/bank_import.py, bank_matching.py, bank_reconcile.py, razorpay_fees.py). Matching links records; the books
// post the result in the next sync. A person confirms every match unless their own rule says "match by itself".
import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import api from "@/lib/api";
import { errorMessage } from "@/lib/bookings";
import { BottomSheet, Card, EmptyState, Stat, StatusPill } from "@/components/ui/kit";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/components/ui/toast";
import { useIsPhone } from "@/lib/useIsPhone";
import { longDate } from "@/lib/ledger";
import { monthName, shortDate } from "@/lib/accounts";
import { money, signed } from "@/lib/payables";
import { accountLabel, lineHint, type BankAccounts, type BankLine, type Rule, type Statement } from "@/lib/banking";
import { LinePanel } from "./LinePanel";
import { AddBankSheet, ImportSheet, RuleSheet } from "./BankSheets";

const chip = (on: boolean) =>
  `inline-flex min-h-11 items-center gap-1.5 rounded-full px-4 text-[14px] font-medium ${on ? "bg-[var(--primary)] text-primary-foreground" : "border border-[var(--haip-border)] bg-[var(--haip-card)] text-[var(--haip-fg)] hover:bg-[var(--hover-bg)]"}`;

type Show = "to_check" | "matched" | "excluded";

export function BankTab({ month, canEdit, sheet, onSheet }: {
  month: string | null; canEdit: boolean; sheet: "add" | "import" | null; onSheet: (s: "add" | "import" | null) => void;
}) {
  const qc = useQueryClient();
  const phone = useIsPhone();
  const { toast } = useToast();
  const [accountId, setAccountId] = useState<string | null>(null);
  const [show, setShow] = useState<Show>("to_check");
  const [picked, setPicked] = useState<string | null>(null);
  const [rule, setRule] = useState<{ rule: Rule | null; contains?: string } | null>(null);

  const accounts = useQuery<BankAccounts>({
    queryKey: ["accounts-bank"], staleTime: 30_000, queryFn: () => api.get("/accounts/bank/accounts").then(r => r.data),
  });
  const list = accounts.data?.accounts.filter(a => a.is_active) ?? [];
  const current = list.find(a => a.id === accountId) ?? list[0] ?? null;
  const statement = useQuery<Statement>({
    queryKey: ["accounts-bank-statement", current?.id, month, show], enabled: !!current && !!month, staleTime: 15_000,
    queryFn: () => api.get(`/accounts/bank/accounts/${current!.id}/statement`, { params: { month, show } }).then(r => r.data),
  });
  const rules = useQuery<{ rules: Rule[] }>({
    queryKey: ["accounts-bank-rules"], staleTime: 60_000, queryFn: () => api.get("/accounts/bank/rules").then(r => r.data),
  });
  const lines = useMemo(() => statement.data?.lines ?? [], [statement.data]);
  useEffect(() => {
    if (!phone && lines.length && (!picked || !lines.some(l => l.id === picked))) setPicked(lines[0].id);
    if (!lines.length) setPicked(null);
  }, [lines, phone, picked]);
  const refresh = () => {
    for (const k of ["accounts-bank", "accounts-bank-statement", "accounts-bank-line", "accounts-bank-rules", "accounts-bills", "accounts-bills-summary", "ledger-status"]) {
      qc.invalidateQueries({ queryKey: [k] });
    }
  };
  const runRules = useMutation({
    mutationFn: () => api.post(`/accounts/bank/accounts/${current!.id}/run-rules`).then(r => r.data),
    onSuccess: (d: { suggested: number; auto: number }) => { toast({ title: `${d.suggested} suggested, ${d.auto} matched by rules`, variant: "success" }); refresh(); },
    onError: e => toast({ title: errorMessage(e, "Couldn't run the rules."), variant: "error" }),
  });
  const fetchRzp = useMutation({
    mutationFn: () => api.post("/accounts/bank/razorpay/sync"),
    onSuccess: () => toast({ title: "Asked Razorpay for fees and payouts. Suggestions update in a minute.", variant: "success" }),
    onError: e => toast({ title: errorMessage(e, "Couldn't reach Razorpay."), variant: "error" }),
  });

  if (accounts.isPending) return <div className="flex flex-col gap-3" aria-busy="true"><Skeleton className="h-11 w-2/3" /><Skeleton className="h-28" /><Skeleton className="h-96" /></div>;
  if (accounts.isError) return <Card><EmptyState title="Bank didn't load" action={<button type="button" className="haip-btn-secondary min-h-11 px-4" onClick={() => accounts.refetch()}>Try again</button>} /></Card>;

  const sheets = (
    <>
      <AddBankSheet open={sheet === "add" || (sheet === "import" && !current)} data={accounts.data} onOpenChange={o => { if (!o) onSheet(null); }}
        onDone={id => { setAccountId(id); refresh(); }} />
      {current && <ImportSheet open={sheet === "import"} account={current} onOpenChange={o => { if (!o) onSheet(null); }} onDone={() => { setShow("to_check"); refresh(); }} />}
      <RuleSheet open={!!rule} rule={rule?.rule ?? null} contains={rule?.contains} accounts={list} onOpenChange={o => { if (!o) setRule(null); }} onDone={refresh} />
    </>
  );

  if (!current) {
    return (
      <>
        <Card>
          <EmptyState title="Add your bank account"
            hint="Then import its statement (CSV or Excel from net banking). HAIP matches each line to guest payments, Razorpay payouts and bills, and you confirm."
            action={canEdit ? <button type="button" className="haip-btn-primary min-h-11 px-5" onClick={() => onSheet("add")}>Add bank account</button> : undefined} />
        </Card>
        {sheets}
      </>
    );
  }

  const st = statement.data;
  const sel = lines.find(l => l.id === picked) ?? null;
  const monthLong = month ? monthName(month, "long", false) : "";

  const chips = (
    <div className="flex gap-2 overflow-x-auto pb-1">
      {list.map(a => (
        <button key={a.id} type="button" aria-pressed={a.id === current.id} className={`${chip(a.id === current.id)} shrink-0`} onClick={() => { setAccountId(a.id); setPicked(null); }}>
          {accountLabel(a)} · <b className="tabular-nums">{money(a.books_balance ?? 0)}</b>
          {!!a.to_check && <span className="rounded-full bg-[var(--haip-accent-light)] px-2 text-[12px] font-semibold text-[var(--haip-accent-ink)]">{a.to_check}</span>}
        </button>
      ))}
      {accounts.data?.razorpay_unsettled != null && Math.abs(accounts.data.razorpay_unsettled) >= 1 && (
        <span className={`${chip(false)} shrink-0 cursor-default`}>Razorpay: paid, not settled · <b className="tabular-nums">{money(accounts.data.razorpay_unsettled)}</b></span>
      )}
    </div>
  );

  const stats = st && (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <Stat label={`Statement, ${monthLong}`} value={`${st.counts.all} line${st.counts.all === 1 ? "" : "s"}`}
        hint={st.last_import ? `Last import ${st.last_import.at ? shortDate(st.last_import.at) : ""}${st.last_import.filename ? ` · ${st.last_import.filename}` : ""}` : "Nothing imported yet"} />
      <Stat label="Matched" value={String(st.counts.matched)} hint={st.counts.auto_matched ? `${st.counts.auto_matched} by your rules · any can be undone` : "Any match can be undone"} />
      <Stat label="Left to check" value={`${st.counts.to_check} line${st.counts.to_check === 1 ? "" : "s"}`}
        hint={st.counts.to_check ? <span className="font-semibold text-[var(--haip-accent-ink)]">{signed(st.to_check_net)} net</span> : "All done"} />
      <Stat label="Closing balance" value={st.counts.all ? money(st.closing) : "—"}
        hint={!st.counts.all ? "Nothing imported yet" : st.reconcile?.difference == null ? "The file had no balance column" : st.reconcile.difference === 0 ? "Agrees with the books" : `Books differ by ${money(st.reconcile.difference)}`} />
    </div>
  );

  const showChips = st && (
    <div className="flex flex-wrap gap-2">
      {([["to_check", `To check (${st.counts.to_check})`], ["matched", `Matched (${st.counts.matched})`], ["excluded", `Left out (${st.counts.excluded})`]] as [Show, string][]).map(([v, l]) => (
        <button key={v} type="button" aria-pressed={show === v} onClick={() => { setShow(v); setPicked(null); }}
          className={`min-h-10 rounded-full px-3.5 text-[13px] font-semibold ${show === v ? "bg-[var(--haip-fg)] text-[var(--haip-card)]" : "bg-[var(--haip-status-neutral-bg)] text-[var(--haip-fg-muted)]"}`}>{l}</button>
      ))}
    </div>
  );

  let linesBody;
  if (statement.isPending) linesBody = <div className="flex flex-col gap-2" aria-busy="true">{[0, 1, 2, 3].map(i => <Skeleton key={i} className="h-12" />)}</div>;
  else if (statement.isError) linesBody = <EmptyState title="The statement didn't load" action={<button type="button" className="haip-btn-secondary min-h-11 px-4" onClick={() => statement.refetch()}>Try again</button>} />;
  else if (!lines.length) {
    linesBody = st?.counts.all
      ? <EmptyState title={show === "to_check" ? "Every line is checked" : "Nothing here"} hint={show === "to_check" ? "Reconcile the month below." : undefined} />
      : <EmptyState title={`No statement for ${monthLong}`} hint="Download it from net banking as CSV or Excel and import it."
          action={canEdit ? <button type="button" className="haip-btn-primary min-h-11 px-4" onClick={() => onSheet("import")}>Import statement</button> : undefined} />;
  } else {
    linesBody = (
      <ul className="divide-y divide-[var(--haip-border)]">
        {lines.map(l => <LineRow key={l.id} line={l} on={l.id === picked} onPick={() => setPicked(l.id)} />)}
      </ul>
    );
  }

  const linesCard = (
    <Card className="flex flex-col gap-3 px-4 py-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-[family-name:var(--font-display)] text-[19px] font-semibold text-[var(--haip-fg)]">
          {show === "to_check" ? "Statement lines to check" : show === "matched" ? "Matched lines" : "Lines left out"}
        </h2>
        {canEdit && show === "to_check" && (
          <div className="flex gap-2">
            <button type="button" className="haip-btn-secondary min-h-10 px-3 text-[13px]" disabled={runRules.isPending} onClick={() => runRules.mutate()}>Check again</button>
            {accounts.data?.razorpay_connected && <button type="button" className="haip-btn-secondary min-h-10 px-3 text-[13px]" disabled={fetchRzp.isPending} onClick={() => fetchRzp.mutate()}>Fetch from Razorpay</button>}
          </div>
        )}
      </div>
      {showChips}
      {linesBody}
    </Card>
  );

  return (
    <div className="flex flex-col gap-4">
      {chips}
      {stats ?? <Skeleton className="h-28" />}
      {phone || !lines.length ? linesCard : (
        <div className="grid items-start gap-3 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
          {linesCard}
          <div className="lg:sticky lg:top-4">{sel ? <LinePanel lineId={sel.id} canEdit={canEdit} onChanged={refresh} onRule={c => setRule({ rule: null, contains: c })} /> : null}</div>
        </div>
      )}
      <div className="grid items-start gap-3 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
        <RulesCard rules={rules.data?.rules ?? []} canEdit={canEdit} onEdit={r => setRule({ rule: r })} />
        {st && <ReconcileCard st={st} canEdit={canEdit} name={accountLabel(current)} onDone={refresh} />}
      </div>
      {phone && (
        <BottomSheet open={!!sel} onOpenChange={o => { if (!o) setPicked(null); }} title={sel ? `${shortDate(sel.date)} · ${signed(sel.amount)}` : "Line"}>
          {sel && <LinePanel lineId={sel.id} canEdit={canEdit} onChanged={refresh} onRule={c => setRule({ rule: null, contains: c })} bare />}
        </BottomSheet>
      )}
      {sheets}
      <p className="text-[12.5px] text-[var(--haip-fg-subtle)]">
        Statements come in as files (CSV or Excel from net banking). Razorpay&apos;s real fees and payouts are read from Razorpay each morning.
      </p>
    </div>
  );
}

function LineRow({ line, on, onPick }: { line: BankLine; on: boolean; onPick: () => void }) {
  const h = lineHint(line);
  return (
    <li>
      <button type="button" onClick={onPick} aria-current={on}
        className={`flex min-h-16 w-full items-start gap-3 rounded-lg px-2 py-2.5 text-left ${on ? "bg-[var(--haip-primary-tint)]" : "hover:bg-[var(--hover-bg)]"}`}>
        <span className="w-14 shrink-0 pt-0.5 text-[13px] text-[var(--haip-fg-subtle)]">{shortDate(line.date)}</span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[14.5px] font-medium text-[var(--haip-fg)]">{line.description || line.reference || "—"}</span>
          <span className={`block truncate text-[12.5px] ${h.tone === "warning" ? "text-[var(--haip-accent-ink)]" : h.tone === "success" ? "text-[var(--haip-status-success-fg)]" : "text-[var(--primary)]"}`}>
            {h.text}{line.locked ? " · reconciled" : ""}
          </span>
        </span>
        <span className={`shrink-0 text-[14.5px] font-semibold tabular-nums ${line.amount > 0 ? "text-[var(--haip-status-success-fg)]" : "text-[var(--haip-fg)]"}`}>{signed(line.amount)}</span>
      </button>
    </li>
  );
}

function RulesCard({ rules, canEdit, onEdit }: { rules: Rule[]; canEdit: boolean; onEdit: (r: Rule | null) => void }) {
  const steps = [
    ["Exact match", "Same amount as one HAIP guest payment, deposit, payout or vendor payment, within 5 days"],
    ["Razorpay payout", "The payout's amount and date (or its UTR); fees and GST are read from Razorpay"],
    ["Open bills", "Money out of the same amount as a bill still owed: pays it"],
  ];
  return (
    <Card className="flex flex-col gap-1 px-4 py-4">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="font-[family-name:var(--font-display)] text-[19px] font-semibold text-[var(--haip-fg)]">Matching, tried in this order</h2>
        {canEdit && <button type="button" className="haip-btn-secondary min-h-10 px-3 text-[13px]" onClick={() => onEdit(null)}>Add rule</button>}
      </div>
      {steps.map(([t, d], i) => (
        <div key={t} className="flex gap-3 border-t border-[var(--haip-border)] py-2 text-[13.5px]">
          <span className="w-5 font-semibold text-[var(--primary)]">{i + 1}</span>
          <span><b className="text-[var(--haip-fg)]">{t}</b><span className="block text-[var(--haip-fg-subtle)]">{d}</span></span>
        </div>
      ))}
      <div className="flex gap-3 border-t border-[var(--haip-border)] py-2 text-[13.5px]">
        <span className="w-5 font-semibold text-[var(--primary)]">4</span>
        <span className="min-w-0 flex-1">
          <b className="text-[var(--haip-fg)]">Your rules</b>
          {rules.length ? (
            <ul className="mt-1 flex flex-col gap-1">
              {rules.map(r => (
                <li key={r.id}>
                  <button type="button" disabled={!canEdit} onClick={() => onEdit(r)} className="min-h-10 text-left text-[var(--haip-fg-muted)] hover:text-[var(--haip-fg)]">
                    “{r.contains}” → {r.account ?? "account"}{r.direction !== "any" ? ` (${r.direction === "in" ? "money in" : "money out"})` : ""}
                    {r.auto && <StatusPill tone="brand" className="ml-2">Matches by itself</StatusPill>}
                  </button>
                </li>
              ))}
            </ul>
          ) : <span className="block text-[var(--haip-fg-subtle)]">None yet. Make one from any line: “BESCOM” → Electricity.</span>}
        </span>
      </div>
    </Card>
  );
}

function ReconcileCard({ st, canEdit, name, onDone }: { st: Statement; canEdit: boolean; name: string; onDone: () => void }) {
  const { toast } = useToast();
  const r = st.reconcile;
  const [closing, setClosing] = useState("");
  const save = useMutation({
    mutationFn: () => api.post(`/accounts/bank/accounts/${st.account.id}/reconcile`, {
      period_end: r!.period_end, closing: closing ? Number(closing) : null,
    }),
    onSuccess: () => { toast({ title: "Reconciled. Those lines are locked.", variant: "success" }); onDone(); },
    onError: e => toast({ title: errorMessage(e, "Couldn't reconcile."), variant: "error" }),
  });
  const last = st.history.find(h => h.status === "done");
  const undo = useMutation({
    mutationFn: () => api.post(`/accounts/bank/accounts/${st.account.id}/reconcile/${last!.id}/undo`),
    onSuccess: () => { toast({ title: "Reconciliation undone", variant: "success" }); onDone(); },
    onError: e => toast({ title: errorMessage(e, "Couldn't undo it."), variant: "error" }),
  });
  const row = "flex items-baseline justify-between gap-3 text-[14px]";
  return (
    <Card className="flex flex-col gap-1.5 px-4 py-4">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="font-[family-name:var(--font-display)] text-[19px] font-semibold text-[var(--haip-fg)]">Reconcile {monthName(st.from.slice(0, 7), "long", false)}</h2>
        <span className="text-[13px] text-[var(--haip-fg-subtle)]">{name}</span>
      </div>
      {!r ? <p className="text-[14px] text-[var(--haip-fg-subtle)]">Import this month&apos;s statement first.</p> : (
        <>
          <div className={row}><span className="text-[var(--haip-fg-muted)]">Opening balance (statement)</span><span className="tabular-nums">{money(st.opening)}</span></div>
          <div className={row}><span className="text-[var(--haip-fg-muted)]">Money in (statement)</span><span className="tabular-nums">{money(st.money_in)}</span></div>
          <div className={row}><span className="text-[var(--haip-fg-muted)]">Money out (statement)</span><span className="tabular-nums">{money(st.money_out)}</span></div>
          <div className={`${row} border-t border-[var(--haip-border)] pt-2 font-semibold`}><span>Closing balance on {shortDate(r.period_end)}</span><span className="tabular-nums">{money(r.statement_closing)}</span></div>
          <div className={row}><span className="text-[var(--haip-fg-muted)]">In HAIP&apos;s books that day</span><span className="tabular-nums">{money(r.books)}</span></div>
          <div className={`${row} font-semibold ${r.difference ? "text-[var(--haip-accent-ink)]" : "text-[var(--haip-status-success-fg)]"}`}>
            <span>Difference</span><span className="tabular-nums">{r.difference == null ? "—" : money(r.difference)}</span>
          </div>
          {r.printed_closing == null && canEdit && (
            <label className="mt-1 flex flex-col gap-1.5 text-[14px] font-semibold">Statement closing balance (₹)
              <input className="min-h-12 rounded-xl border border-[var(--haip-border)] bg-[var(--haip-card)] px-3 text-[16px]" inputMode="decimal" value={closing} onChange={e => setClosing(e.target.value.replace(/[^\d.-]/g, ""))} />
            </label>
          )}
          {r.problems.map(p => <p key={p} className="text-[13px] text-[var(--haip-fg-subtle)]">{p}</p>)}
          <p className="text-[12.5px] text-[var(--haip-fg-subtle)]">When the difference is zero, saving locks these lines. A wrong match can be undone until then.</p>
          {canEdit && (
            <div className="mt-1 flex flex-wrap gap-2">
              <button type="button" className="haip-btn-primary min-h-11 px-5" disabled={!r.can_save && !(r.printed_closing == null && closing) || save.isPending} onClick={() => save.mutate()}>
                {save.isPending ? "Saving…" : `Mark reconciled to ${shortDate(r.period_end)}`}
              </button>
              {last && <button type="button" className="haip-btn-secondary min-h-11 px-4" disabled={undo.isPending} onClick={() => { if (window.confirm(`Undo the reconciliation to ${longDate(last.period_end)}? Its lines can be changed again.`)) undo.mutate(); }}>Undo {shortDate(last.period_end)}</button>}
            </div>
          )}
          {last && <p className="text-[12.5px] text-[var(--haip-fg-subtle)]">Last reconciled to {longDate(last.period_end)}.</p>}
        </>
      )}
    </Card>
  );
}
