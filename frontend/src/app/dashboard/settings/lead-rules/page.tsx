"use client";
// Settings > Lead rules (owner / manager). What makes a lead VALID is the client's choice (KPI D-28, D-46, owner 13 Dec 2026):
// a phone number is always needed (that is what makes someone a lead); a name, a check-in date and the location are ticked
// here. Every report's "valid" / "qualified" count follows this rule; a person's review on a lead always wins. Until the
// client saves, HAIP's defaults apply (a phone + a check-in date). Backend: GET/PUT /lead-validity/settings (audited).
import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import api from "@/lib/api";
import { Loader2 } from "@/lib/icons";
import { useToast } from "@/components/ui/toast";
import { Card, CardBody, CardHeader, EmptyState, PageHeader } from "@/components/ui/kit";
import { DailyLeadEmailCard } from "@/components/settings/DailyLeadEmailCard";
import { CallLeadsCard } from "@/components/settings/CallLeadsCard";
import { AiGuestCheckCard } from "@/components/settings/AiGuestCheckCard";

interface Rule {
  enabled: boolean; chosen: boolean; require_name: boolean; require_phone: boolean; require_check_in: boolean; require_location: boolean;
  allowed_locations: string[]; location_field: "guest_location" | "pickup" | "guest_city";
  location_fields: { value: string; label: string }[];
}

const CHECKS: { key: keyof Rule; label: string; hint: string }[] = [
  { key: "require_check_in", label: "Needs a check-in or travel date", hint: "Off: a lead without a date can still be valid; it shows “No check-in date yet”." },
  { key: "require_name", label: "Needs a name", hint: "Not “Unknown” and not a phone number." },
  { key: "require_location", label: "Location must be known", hint: "Only with allowed locations below. Off: an unknown location is a note; a different city is still not valid." },
];

const input = "min-h-11 w-full rounded-lg border border-[var(--haip-border)] bg-[var(--haip-card)] px-3 text-[16px] text-[var(--haip-fg)] sm:text-sm";

export default function LeadRulesPage() {
  const qc = useQueryClient();
  const { toast } = useToast();
  const q = useQuery<Rule>({ queryKey: ["lead-validity-settings"], queryFn: () => api.get("/lead-validity/settings").then(r => r.data) });
  const [rule, setRule] = useState<Rule | null>(null);
  const [places, setPlaces] = useState("");
  useEffect(() => { if (q.data) { setRule(q.data); setPlaces(q.data.allowed_locations.join(", ")); } }, [q.data]);
  const save = useMutation({
    mutationFn: () => api.put("/lead-validity/settings", {
      require_name: rule!.require_name,
      require_check_in: rule!.require_check_in, require_location: rule!.require_location, location_field: rule!.location_field,
      allowed_locations: places.split(",").map(x => x.trim()).filter(Boolean),
    }).then(r => r.data as Rule),
    onSuccess: d => { qc.setQueryData(["lead-validity-settings"], d); qc.invalidateQueries({ queryKey: ["leads"] }); toast({ variant: "success", title: "Saved · logged" }); },
    onError: () => toast({ variant: "error", title: "Not saved", description: "Try again." }),
  });

  return (
    <div className="grid gap-4">
      <PageHeader title="Lead rules" subtitle="What counts as a valid lead, and the daily lead report email." />
      <Card>
        <CardHeader title="What makes a lead valid" description="Every report that counts valid or qualified leads uses these rules. A person's review on a lead always wins." />
        <CardBody className="grid gap-3">
          {q.isPending ? (
            <p className="flex items-center gap-2 text-sm text-[var(--haip-fg-muted)]"><Loader2 size={14} className="animate-spin" aria-hidden /> Loading…</p>
          ) : q.isError || !rule ? (
            <EmptyState title="Couldn't load the rule" hint="Check your connection and try again."
              action={<button type="button" onClick={() => q.refetch()} className="min-h-11 rounded-xl bg-primary px-4 text-[14px] font-semibold text-primary-foreground">Try again</button>} />
          ) : (
            <>
              {!rule.chosen && (
                <p className="rounded-xl bg-[var(--haip-status-info-bg)] px-3 py-2 text-[13px] text-[var(--haip-status-info-fg)]">
                  You haven&apos;t chosen yet, so HAIP&apos;s defaults are in use: a phone number and a check-in date. Change them and save to use your own.
                </p>
              )}
              <div className="flex min-h-11 items-start gap-2.5 text-[14px] text-[var(--haip-fg)]">
                <input type="checkbox" className="mt-0.5 size-5 shrink-0 accent-[var(--primary)]" checked disabled readOnly
                  aria-labelledby="phone-needed" aria-describedby="phone-always" />
                <span><span id="phone-needed" className="block font-semibold">Has a phone number</span>
                  <span id="phone-always" className="block text-[12.5px] text-[var(--haip-fg-subtle)]">Always needed: a phone number is what makes someone a lead.</span></span>
              </div>
              {CHECKS.map(c => (
                <label key={c.key} className="flex min-h-11 items-start gap-2.5 border-t border-[var(--haip-border)] pt-3 text-[14px] text-[var(--haip-fg)]">
                  <input type="checkbox" className="mt-0.5 size-5 shrink-0 accent-[var(--primary)]" checked={!!rule[c.key]}
                    onChange={e => setRule({ ...rule, [c.key]: e.target.checked })} />
                  <span><span className="block font-semibold">{c.label}</span><span className="block text-[12.5px] text-[var(--haip-fg-subtle)]">{c.hint}</span></span>
                </label>
              ))}
              <label className="grid gap-1 border-t border-[var(--haip-border)] pt-3">
                <span className="text-[13px] font-semibold text-[var(--haip-fg-2)]">Allowed locations (comma separated; empty = any)</span>
                <input className={input} value={places} onChange={e => setPlaces(e.target.value)} placeholder="Bengaluru, Bangalore" />
              </label>
              <label className="grid gap-1">
                <span className="text-[13px] font-semibold text-[var(--haip-fg-2)]">Where the guest's location is read from</span>
                <select className={input} value={rule.location_field}
                  onChange={e => setRule({ ...rule, location_field: e.target.value as Rule["location_field"] })}>
                  {rule.location_fields.map(f => <option key={f.value} value={f.value}>{f.label}</option>)}
                </select>
              </label>
              <button type="button" disabled={save.isPending} onClick={() => save.mutate()}
                className="inline-flex min-h-11 items-center justify-center justify-self-start gap-1.5 rounded-xl bg-primary px-4 text-[14px] font-semibold text-primary-foreground disabled:opacity-60">
                {save.isPending && <Loader2 size={14} className="animate-spin" aria-hidden />} Save rule
              </button>
            </>
          )}
        </CardBody>
      </Card>
      <CallLeadsCard />
      <AiGuestCheckCard />
      <DailyLeadEmailCard />
    </div>
  );
}
