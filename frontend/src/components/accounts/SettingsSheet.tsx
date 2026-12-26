"use client";
// The owner's accounting choices (GET/PUT /accounts/settings, owner + manager, audited): which month a booking counts in,
// input GST credit, estimated channel commission per channel, the payment gateway fee, and the overhead share per booking.
// Nothing here is hard-coded for a business: every workspace picks its own.
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import api from "@/lib/api";
import { errorMessage } from "@/lib/bookings";
import { Drawer } from "@/components/ui/kit";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/components/ui/toast";
import { cn } from "@/lib/utils";
import { BASIS_OPTIONS, channelName, type AccountsSettings, type Basis, type SettingsOut } from "@/lib/accounts";

const input = "min-h-11 w-24 rounded-xl border border-[var(--haip-border)] bg-[var(--haip-card)] px-3 text-right text-[16px] text-[var(--haip-fg)]";
const head = "text-[13px] font-semibold uppercase tracking-[0.06em] text-[var(--haip-fg-subtle)]";
const hint = "text-[13px] text-[var(--haip-fg-subtle)]";

function Switch({ checked, onChange, disabled, label }: { checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; label: string }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} onClick={() => onChange(!checked)}
      className={cn("relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors disabled:opacity-60",
        checked ? "bg-[var(--primary)]" : "bg-[var(--haip-border-strong)]")}>
      <span className={cn("inline-block size-5 rounded-full bg-[var(--haip-card)] shadow transition-transform", checked ? "translate-x-6" : "translate-x-1")} />
    </button>
  );
}

function Editor({ out, canEdit, onSaved }: { out: SettingsOut; canEdit: boolean; onSaved: () => void }) {
  const { toast } = useToast();
  const [s, setS] = useState<AccountsSettings>(out.settings);
  const [fees, setFees] = useState<Record<string, string>>(() => Object.fromEntries(out.channels.map(c => [c, out.settings.channel_fees[c] ?? ""])));
  const [err, setErr] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: () => api.put("/accounts/settings", {
      ...s, gateway_fee_percent: s.gateway_fee_percent === "" ? null : s.gateway_fee_percent,
      channel_fees: Object.fromEntries(Object.entries(fees).filter(([, v]) => v !== "" && Number(v) > 0)),
    }),
    onSuccess: () => { toast({ title: "Accounting choices saved", variant: "success" }); onSaved(); },
    onError: e => setErr(errorMessage(e, "Couldn't save. Check the percentages (commission up to 50%, gateway up to 10%).")),
  });
  const used = new Set(out.channels_in_bookings);
  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-col gap-2">
        <h3 className={head}>Which month a booking counts in</h3>
        <div role="radiogroup" aria-label="Which month a booking counts in" className="flex flex-col gap-2">
          {BASIS_OPTIONS.map(o => (
            <label key={o.value} className={cn("flex min-h-12 cursor-pointer gap-3 rounded-xl border px-3 py-2.5",
              s.basis === o.value ? "border-[var(--primary)] bg-[var(--haip-primary-tint)]" : "border-[var(--haip-border)]")}>
              <input type="radio" name="basis" className="mt-1 size-4 accent-[var(--primary)]" disabled={!canEdit}
                checked={s.basis === o.value} onChange={() => setS({ ...s, basis: o.value as Basis })} />
              <span><span className="block font-semibold text-[var(--haip-fg)]">{o.label}</span><span className={hint}>{o.hint}</span></span>
            </label>
          ))}
        </div>
      </section>

      <section className="flex flex-col gap-3">
        <h3 className={head}>GST and overheads</h3>
        <div className="flex items-start justify-between gap-3">
          <span><span className="block font-semibold">I claim input GST credit</span>
            <span className={hint}>Bills count without the GST typed on them. Ask your accountant.</span></span>
          <Switch label="I claim input GST credit" checked={s.claims_itc} disabled={!canEdit} onChange={v => setS({ ...s, claims_itc: v })} />
        </div>
        <div className="flex items-start justify-between gap-3">
          <span><span className="block font-semibold">Show each booking&apos;s share of overheads</span>
            <span className={hint}>Shares the month&apos;s rent, salaries and ads across bookings by revenue, to see what a booking really earned.</span></span>
          <Switch label="Show each booking's share of overheads" checked={s.overhead_share} disabled={!canEdit} onChange={v => setS({ ...s, overhead_share: v })} />
        </div>
      </section>

      <section className="flex flex-col gap-2">
        <h3 className={head}>Estimated fees</h3>
        <p className={hint}>Estimates until you add that channel&apos;s payout on the Bank tab; then its real commission is used. Leave empty for none.</p>
        <label className="flex min-h-12 items-center justify-between gap-3">
          <span className="font-semibold">Payment gateway fee <span className={hint}>(on online payments)</span></span>
          <span className="flex items-center gap-1.5">
            <input className={input} inputMode="decimal" disabled={!canEdit} value={s.gateway_fee_percent ?? ""} placeholder="0"
              onChange={e => setS({ ...s, gateway_fee_percent: e.target.value.replace(/[^\d.]/g, "") })} />%
          </span>
        </label>
        <ul className="flex flex-col divide-y divide-[var(--haip-border)] rounded-xl border border-[var(--haip-border)]">
          {out.channels.map(c => (
            <li key={c} className="flex min-h-12 items-center justify-between gap-3 px-3">
              <span className="min-w-0">
                <span className="block font-medium">{channelName(c)}</span>
                <span className={hint}>{used.has(c) ? `${out.bookings_per_channel[c] ?? 0} bookings` : "No bookings yet"}</span>
              </span>
              <span className="flex items-center gap-1.5">
                <input className={input} inputMode="decimal" aria-label={`${channelName(c)} commission`} disabled={!canEdit} placeholder="0"
                  value={fees[c] ?? ""} onChange={e => setFees({ ...fees, [c]: e.target.value.replace(/[^\d.]/g, "") })} />%
              </span>
            </li>
          ))}
        </ul>
      </section>

      {err && <p role="alert" className="text-[13.5px] text-[var(--haip-status-danger-fg)]">{err}</p>}
      {canEdit ? (
        <button type="button" className="haip-btn-primary min-h-12" disabled={save.isPending} onClick={() => { setErr(null); save.mutate(); }}>
          {save.isPending ? "Saving…" : "Save choices"}
        </button>
      ) : (
        <p className={hint}>Only an owner or manager can change these.</p>
      )}
    </div>
  );
}

export function SettingsSheet({ open, canEdit, onOpenChange, onSaved }: {
  open: boolean; canEdit: boolean; onOpenChange: (o: boolean) => void; onSaved: () => void;
}) {
  const { data, isPending, isError, refetch } = useQuery<SettingsOut>({
    queryKey: ["accounts-settings"], enabled: open, staleTime: 0,
    queryFn: () => api.get("/accounts/settings").then(r => r.data),
  });
  return (
    <Drawer open={open} onOpenChange={onOpenChange} title="Accounting choices" description="How this workspace counts its profit">
      {isPending ? <div className="flex flex-col gap-3"><Skeleton className="h-40" /><Skeleton className="h-24" /></div>
        : isError || !data ? (
          <div className="flex flex-col items-start gap-3">
            <p className={hint}>The choices didn&apos;t load.</p>
            <button type="button" className="haip-btn-secondary min-h-11 px-4" onClick={() => refetch()}>Try again</button>
          </div>
        ) : <Editor key={JSON.stringify(data.settings)} out={data} canEdit={canEdit} onSaved={() => { onSaved(); onOpenChange(false); }} />}
    </Drawer>
  );
}
