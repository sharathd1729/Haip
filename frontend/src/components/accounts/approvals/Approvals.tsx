"use client";
// Accounts › Approvals (plan Phase 3, as Zoho sets them): what waits for a person's OK (bills, bill payments, manual
// journals, refunds, deposit deductions), and the owner's settings per document type (one approver, a chain, or rules by
// amount). Backend: /accounts/approvals*, services/approvals.py. A pending document is not counted until approved.
import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import api from "@/lib/api";
import { errorMessage } from "@/lib/bookings";
import { Drawer, EmptyState, StatusPill } from "@/components/ui/kit";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/components/ui/toast";
import { shortDate } from "@/lib/accounts";
import { APPROVER_ROLES, money, type Approval } from "@/lib/payables";

const input = "min-h-12 w-full rounded-xl border border-[var(--haip-border)] bg-[var(--haip-card)] px-3 text-[16px] text-[var(--haip-fg)]";
const chip = (on: boolean) =>
  `min-h-10 rounded-full px-3.5 text-[14px] font-medium ${on ? "bg-[var(--primary)] text-primary-foreground" : "border border-[var(--haip-border)] bg-[var(--haip-card)] text-[var(--haip-fg)] hover:bg-[var(--hover-bg)]"}`;

type Show = "pending" | "mine" | "decided";
interface Rule { min_amount: number | null; max_amount: number | null; then: "auto" | "one" | "chain"; approvers: string[] }
interface TypeCfg { on: boolean; mode: "one" | "chain" | "rules"; approvers: string[]; rules: Rule[]; allow_self: boolean }
type Settings = Record<string, TypeCfg>;
interface SettingsOut { settings: Settings; labels: Record<string, string>; team: { id: string; name: string; role: string }[] }

export function useApprovalsCount() {
  return useQuery<{ approvals: Approval[]; for_me: number }>({
    queryKey: ["accounts-approvals", "pending"], staleTime: 30_000,
    queryFn: () => api.get("/accounts/approvals", { params: { status: "pending" } }).then(r => r.data),
  });
}

function invalidate(qc: ReturnType<typeof useQueryClient>) {
  for (const k of ["accounts-approvals", "accounts-bills", "accounts-bills-summary", "accounts-bill", "ledger-status", "accounts-pnl"]) {
    qc.invalidateQueries({ queryKey: [k] });
  }
}

/** One document's approval: who still has to decide, and Approve / Not approved / Take back. */
export function ApprovalBox({ a, onChanged }: { a: Approval; onChanged?: () => void }) {
  const { toast } = useToast();
  const qc = useQueryClient();
  const [why, setWhy] = useState<string | null>(null);
  const act = useMutation({
    mutationFn: (how: "approve" | "reject" | "recall") =>
      api.post(`/accounts/approvals/${a.id}/${how}`, how === "reject" ? { reason: why } : undefined),
    onSuccess: (_d, how) => {
      toast({ title: how === "approve" ? "Approved" : how === "reject" ? "Sent back" : "Taken back", variant: "success" });
      setWhy(null); invalidate(qc); onChanged?.();
    },
    onError: e => toast({ title: errorMessage(e, "Couldn't do that."), variant: "error" }),
  });
  const step = a.steps[a.step];
  return (
    <div className="flex flex-col gap-2 rounded-xl border border-[var(--haip-border)] p-3">
      <div className="flex flex-wrap items-center gap-2 text-[14px]">
        <StatusPill tone={a.status === "pending" ? "highlight" : a.status === "approved" ? "success" : a.status === "rejected" ? "danger" : "neutral"}>
          {a.status === "pending" ? "Waiting approval" : a.status === "approved" ? "Approved" : a.status === "rejected" ? "Not approved" : "Taken back"}
        </StatusPill>
        <span className="text-[var(--haip-fg-muted)]">{a.submitted_by ? `Sent by ${a.submitted_by}` : "Sent by HAIP"}{a.created_at ? ` · ${shortDate(a.created_at)}` : ""}</span>
      </div>
      {a.status === "pending" && step && (
        <p className="text-[13.5px] text-[var(--haip-fg)]">
          {a.steps.length > 1 ? `Step ${a.step + 1} of ${a.steps.length}: ` : ""}{step.who.join(" or ")} to approve.
        </p>
      )}
      {a.reason && <p className="text-[13.5px] text-[var(--haip-fg)]">Reason: {a.reason}</p>}
      {a.status === "pending" && (
        <>
          {why !== null && (
            <input className={input} placeholder="Why it is not approved" value={why} maxLength={300} onChange={e => setWhy(e.target.value)} autoFocus />
          )}
          <div className="flex flex-wrap gap-2">
            {a.can_decide && why === null && (
              <button type="button" className="haip-btn-primary min-h-11 px-5" disabled={act.isPending} onClick={() => act.mutate("approve")}>Approve</button>
            )}
            {a.can_decide && (
              <button type="button" className="haip-btn-secondary min-h-11 px-4" disabled={act.isPending || (why !== null && !why.trim())}
                onClick={() => (why === null ? setWhy("") : act.mutate("reject"))}>{why === null ? "Not approved…" : "Send back"}</button>
            )}
            {a.mine && why === null && (
              <button type="button" className="haip-btn-secondary min-h-11 px-4" disabled={act.isPending} onClick={() => act.mutate("recall")}>Take back</button>
            )}
          </div>
        </>
      )}
    </div>
  );
}

export function ApprovalsSheet({ open, isOwner, onOpenChange }: { open: boolean; isOwner: boolean; onOpenChange: (o: boolean) => void }) {
  const [show, setShow] = useState<Show>("pending");
  const [settings, setSettings] = useState(false);
  useEffect(() => { if (!open) setSettings(false); }, [open]);
  const list = useQuery<{ approvals: Approval[]; for_me: number }>({
    queryKey: ["accounts-approvals", show], enabled: open && !settings, staleTime: 15_000,
    queryFn: () => api.get("/accounts/approvals", { params: { status: show } }).then(r => r.data),
  });
  return (
    <Drawer open={open} onOpenChange={onOpenChange} title={settings ? "Who approves what" : "Approvals"}
      description={settings ? "Each type is off until you switch it on. A document waiting for approval is not counted." : "Bills, payments, journals, refunds and deposit deductions waiting for an OK."}
      footer={isOwner ? (
        <button type="button" className="haip-btn-secondary min-h-12 w-full" onClick={() => setSettings(s => !s)}>{settings ? "Back to approvals" : "Approval settings"}</button>
      ) : undefined}>
      {settings ? <ApprovalSettingsForm onSaved={() => setSettings(false)} /> : (
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap gap-2">
            {([["pending", "Waiting"], ["mine", "Sent by me"], ["decided", "Decided"]] as [Show, string][]).map(([v, l]) => (
              <button key={v} type="button" aria-pressed={show === v} className={chip(show === v)} onClick={() => setShow(v)}>{l}</button>
            ))}
          </div>
          {list.isPending ? <Skeleton className="h-40" /> : list.isError ? (
            <EmptyState title="Approvals didn't load" action={<button type="button" className="haip-btn-secondary min-h-11 px-4" onClick={() => list.refetch()}>Try again</button>} />
          ) : !list.data?.approvals.length ? (
            <EmptyState title={show === "pending" ? "Nothing waiting" : "Nothing here"} hint={show === "pending" ? "When approvals are on, documents waiting for an OK show here." : undefined} />
          ) : (
            <ul className="flex flex-col gap-3">
              {list.data.approvals.map(a => (
                <li key={a.id} className="flex flex-col gap-2">
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="min-w-0">
                      <span className="block text-[12.5px] text-[var(--haip-fg-subtle)]">{a.doc_label}</span>
                      <span className="block truncate text-[15px] font-semibold text-[var(--haip-fg)]">{a.summary}</span>
                    </span>
                    <span className="shrink-0 font-semibold tabular-nums">{money(a.amount)}</span>
                  </div>
                  <ApprovalBox a={a} />
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </Drawer>
  );
}

function Approvers({ value, team, onChange }: { value: string[]; team: SettingsOut["team"]; onChange: (v: string[]) => void }) {
  const opts = [...APPROVER_ROLES, ...team.map(t => ({ value: `user:${t.id}`, label: t.name }))];
  return (
    <div className="flex flex-wrap gap-2">
      {opts.map(o => {
        const on = value.includes(o.value);
        return (
          <button key={o.value} type="button" aria-pressed={on} className={chip(on)}
            onClick={() => onChange(on ? value.filter(x => x !== o.value) : [...value, o.value].slice(0, 5))}>{o.label}</button>
        );
      })}
    </div>
  );
}

function ApprovalSettingsForm({ onSaved }: { onSaved: () => void }) {
  const { toast } = useToast();
  const q = useQuery<SettingsOut>({ queryKey: ["accounts-approval-settings"], queryFn: () => api.get("/accounts/approvals/settings").then(r => r.data) });
  const [s, setS] = useState<Settings | null>(null);
  useEffect(() => { if (q.data && !s) setS(q.data.settings); }, [q.data, s]);
  const save = useMutation({
    mutationFn: () => api.put("/accounts/approvals/settings", s),
    onSuccess: () => { toast({ title: "Approval settings saved", variant: "success" }); q.refetch(); onSaved(); },
    onError: e => toast({ title: errorMessage(e, "Couldn't save."), variant: "error" }),
  });
  if (!q.data || !s) return q.isError ? <EmptyState title="Settings didn't load" /> : <Skeleton className="h-60" />;
  const set = (k: string, p: Partial<TypeCfg>) => setS(prev => (prev ? { ...prev, [k]: { ...prev[k], ...p } } : prev));
  return (
    <div className="flex flex-col gap-5">
      {Object.entries(q.data.labels).map(([k, label]) => {
        const c = s[k];
        return (
          <section key={k} className="flex flex-col gap-3 border-t border-[var(--haip-border)] pt-4 first:border-0 first:pt-0">
            <label className="flex min-h-11 items-center gap-3 text-[15px] font-semibold text-[var(--haip-fg)]">
              <input type="checkbox" className="size-5 accent-[var(--primary)]" checked={c.on} onChange={e => set(k, { on: e.target.checked })} />{label} need approval
            </label>
            {c.on && (
              <>
                <select aria-label={`${label}: how`} className={input} value={c.mode} onChange={e => set(k, { mode: e.target.value as TypeCfg["mode"] })}>
                  <option value="one">Any one of these approves</option>
                  <option value="chain">Each of these, in this order</option>
                  <option value="rules">By amount</option>
                </select>
                {c.mode !== "rules" ? (
                  <Approvers value={c.approvers} team={q.data.team} onChange={v => set(k, { approvers: v })} />
                ) : (
                  <div className="flex flex-col gap-3">
                    {c.rules.map((r, i) => (
                      <div key={i} className="flex flex-col gap-2 rounded-xl border border-[var(--haip-border)] p-3">
                        <div className="grid grid-cols-2 gap-2">
                          <input aria-label="From ₹" placeholder="From ₹" className={input} inputMode="decimal" value={r.min_amount ?? ""}
                            onChange={e => set(k, { rules: c.rules.map((x, j) => (j === i ? { ...x, min_amount: e.target.value ? Number(e.target.value.replace(/[^\d.]/g, "")) : null } : x)) })} />
                          <input aria-label="Up to ₹" placeholder="Up to ₹" className={input} inputMode="decimal" value={r.max_amount ?? ""}
                            onChange={e => set(k, { rules: c.rules.map((x, j) => (j === i ? { ...x, max_amount: e.target.value ? Number(e.target.value.replace(/[^\d.]/g, "")) : null } : x)) })} />
                        </div>
                        <select aria-label="Then" className={input} value={r.then}
                          onChange={e => set(k, { rules: c.rules.map((x, j) => (j === i ? { ...x, then: e.target.value as Rule["then"] } : x)) })}>
                          <option value="auto">Approves itself</option>
                          <option value="one">Any one of these approves</option>
                          <option value="chain">Each of these, in order</option>
                        </select>
                        {r.then !== "auto" && (
                          <Approvers value={r.approvers} team={q.data.team}
                            onChange={v => set(k, { rules: c.rules.map((x, j) => (j === i ? { ...x, approvers: v } : x)) })} />
                        )}
                        <button type="button" className="self-start text-[13px] text-[var(--haip-status-danger-fg)]"
                          onClick={() => set(k, { rules: c.rules.filter((_x, j) => j !== i) })}>Remove rule</button>
                      </div>
                    ))}
                    {c.rules.length < 10 && (
                      <button type="button" className="haip-btn-secondary min-h-11 self-start px-4"
                        onClick={() => set(k, { rules: [...c.rules, { min_amount: null, max_amount: null, then: "one", approvers: ["role:owner"] }] })}>Add rule</button>
                    )}
                    <p className="text-[12.5px] text-[var(--haip-fg-subtle)]">The first rule that fits the amount decides. No rule fits = an owner approves.</p>
                  </div>
                )}
                <label className="flex min-h-11 items-center gap-3 text-[14px] text-[var(--haip-fg)]">
                  <input type="checkbox" className="size-5 accent-[var(--primary)]" checked={c.allow_self} onChange={e => set(k, { allow_self: e.target.checked })} />
                  Someone may approve what they sent themselves
                </label>
              </>
            )}
          </section>
        );
      })}
      <button type="button" className="haip-btn-primary min-h-12" disabled={save.isPending} onClick={() => save.mutate()}>{save.isPending ? "Saving…" : "Save approval settings"}</button>
    </div>
  );
}
