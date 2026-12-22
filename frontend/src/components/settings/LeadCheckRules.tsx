"use client";
// The lead check's rules (backend lead_check.py + contact_kind.put_settings; owner 22 Dec 2026): the switch, what counts as a
// lead on each line (the client's choice) and running the check over leads already counted. Used by Settings > Lead rules
// (AiGuestCheckCard) and by "Change rules" on Reports > Lead check. PUT /ai-guest-check/settings, POST /lead-check/recheck.
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import api from "@/lib/api";
import { Loader2 } from "@/lib/icons";
import { useToast } from "@/components/ui/toast";

export type Place = "staff_phones" | "office_line" | "personal_whatsapp" | "official_whatsapp";
export interface Kept { guest_id: string; inquiry_id: string | null; name: string | null; kind: string | null; label: string; reason: string | null; at: string }
export interface GuestCheckCfg { enabled: boolean; places: Record<Place, string>; recent: Kept[] }
export const GUEST_CHECK_KEY = ["ai-guest-check-settings"];

export const useGuestCheck = () =>
  useQuery<GuestCheckCfg>({ queryKey: GUEST_CHECK_KEY, queryFn: () => api.get("/ai-guest-check/settings").then(r => r.data) });

const PLACES: { key: Place; label: string; options: [string, string][] }[] = [
  { key: "staff_phones", label: "Calls on staff phones", options: [["read", "After HAIP reads the call"], ["talk", "When someone talks"]] },
  { key: "office_line", label: "Calls on the office line", options: [["talk", "When someone talks"], ["read", "After HAIP reads the call"]] },
  { key: "personal_whatsapp", label: "Personal WhatsApp", options: [["read", "After HAIP reads the chat"], ["at_once", "As soon as they write"]] },
  { key: "official_whatsapp", label: "Official WhatsApp", options: [["asks", "When they ask something"], ["at_once", "As soon as they write"]] },
];

interface Recheck { checked: number; stay: number; kept?: number; missed: number; unclear: number; applied: boolean }

const thisMonth = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }).slice(0, 7);
const monthName = (ym: string) => new Date(`${ym}-01T00:00:00Z`).toLocaleDateString("en-IN", { month: "long", timeZone: "UTC" });
const btn = "min-h-11 rounded-xl border border-[var(--haip-border-strong)] px-4 text-[14px] font-semibold text-[var(--haip-fg)] disabled:opacity-60 [@media(hover:hover)]:hover:bg-[var(--haip-surface)]";

export function LeadCheckRules({ cfg, month }: { cfg: GuestCheckCfg; month?: string }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const since = month ?? thisMonth();
  const [preview, setPreview] = useState<Recheck | null>(null);
  const refresh = () => { for (const k of [["lead-check"], ["leads"], ["work-queue"], ["report-lead-source"], ["reports-area"], ["business-overview"]]) qc.invalidateQueries({ queryKey: k }); };
  const save = useMutation({
    mutationFn: (body: { enabled: boolean; places?: Partial<Record<Place, string>> }) => api.put("/ai-guest-check/settings", body).then(r => r.data as GuestCheckCfg),
    onSuccess: d => { qc.setQueryData(GUEST_CHECK_KEY, d); setPreview(null); refresh(); toast({ variant: "success", title: "Saved" }); },
    onError: () => toast({ variant: "error", title: "Not saved", description: "Try again." }),
  });
  const recheck = useMutation({
    mutationFn: (apply: boolean) => api.post("/lead-check/recheck", { month: since, apply }).then(r => r.data as Recheck),
    onSuccess: d => { setPreview(d); if (d.applied) refresh(); },
    onError: () => toast({ variant: "error", title: "Couldn't check them", description: "Try again." }),
  });
  const off = preview ? preview.missed + preview.unclear : 0;
  return (
    <div className="grid gap-4">
      <label className="flex min-h-11 items-start gap-2.5 text-[14px] text-[var(--haip-fg)]">
        <input type="checkbox" className="mt-0.5 size-5 shrink-0 accent-[var(--primary)]" checked={cfg.enabled}
          disabled={save.isPending} onChange={e => save.mutate({ enabled: e.target.checked })} />
        <span>
          <span className="block font-semibold">Check every new number before it counts as a lead</span>
          <span className="block text-[12.5px] text-[var(--haip-fg-subtle)]">
            HAIP takes off suppliers, colleagues and personal calls, and never someone with a booking or someone your team marked as a guest.
            If you turn this off, everybody it was holding counts as a lead again.
          </span>
        </span>
      </label>
      {cfg.enabled && (
        <>
          <fieldset className="grid gap-2 border-t border-[var(--haip-border)] pt-3" disabled={save.isPending}>
            <legend className="sr-only">When a new number counts as a lead</legend>
            <p aria-hidden className="text-[13px] font-semibold text-[var(--haip-fg-2)]">When a new number counts as a lead</p>
            {PLACES.map(p => (
              <label key={p.key} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[14px] text-[var(--haip-fg-2)]">
                {p.label}
                <select value={cfg.places[p.key]} onChange={e => save.mutate({ enabled: true, places: { [p.key]: e.target.value } })}
                  className="h-11 min-w-0 rounded-xl border border-[var(--haip-border)] bg-[var(--haip-card)] px-3 text-[16px] text-[var(--haip-fg)] sm:text-[14px]">
                  {p.options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </select>
              </label>
            ))}
            <p className="text-[12.5px] text-[var(--haip-fg-subtle)]">A missed call never counts until someone talks. Ads, forms and the website always count at once.</p>
          </fieldset>
          <div className="grid gap-2 border-t border-[var(--haip-border)] pt-3">
            <p className="text-[13px] font-semibold text-[var(--haip-fg-2)]">Leads you already have</p>
            {!preview ? (
              <>
                <p className="text-[13px] text-[var(--haip-fg-muted)]">New numbers are checked from now on. Leads counted since 1 {monthName(since)} can be checked too. You see the result before anything changes.</p>
                <button type="button" className={`${btn} justify-self-start`} disabled={recheck.isPending} onClick={() => recheck.mutate(false)}>
                  {recheck.isPending ? "Checking…" : `Check leads since 1 ${monthName(since)}`}
                </button>
              </>
            ) : preview.applied ? (
              <p role="status" className="text-[13.5px] text-[var(--haip-fg)]">Done. {preview.stay.toLocaleString("en-IN")} leads stayed and {off.toLocaleString("en-IN")} came off the count.</p>
            ) : (
              <>
                <p role="status" className="text-[13.5px] text-[var(--haip-fg)]">
                  Of {preview.checked.toLocaleString("en-IN")} leads, {preview.stay.toLocaleString("en-IN")} stay.{" "}
                  {off ? `${preview.missed.toLocaleString("en-IN")} were missed calls nobody talked on and ${preview.unclear.toLocaleString("en-IN")} are not clear yet.` : "Nothing would change."}
                  {!!preview.kept && ` ${preview.kept.toLocaleString("en-IN")} of those staying HAIP could not judge, so it left them.`}
                </p>
                {off > 0 && (
                  <div className="flex flex-wrap items-center gap-2">
                    <button type="button" disabled={recheck.isPending} onClick={() => recheck.mutate(true)}
                      className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-primary px-4 text-[14px] font-semibold text-primary-foreground disabled:opacity-60">
                      {recheck.isPending && <Loader2 size={14} className="animate-spin" aria-hidden />}Take {off.toLocaleString("en-IN")} off the count
                    </button>
                    <button type="button" className={btn} onClick={() => setPreview(null)}>Leave them</button>
                  </div>
                )}
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
}
