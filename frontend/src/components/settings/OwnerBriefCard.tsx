"use client";
// Settings > Notifications: the daily brief (8 AM morning brief, 7 PM evening check) for owners and managers. Each person picks
// on/off, which of the two, and email / WhatsApp / both. WhatsApp needs an approved Meta template; until then the card says so
// and the brief keeps going by email. Backend: GET/PUT /notifications/owner-brief, POST .../template (settings.manage).
import { useEffect, useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import api from "@/lib/api";
import { cn } from "@/lib/utils";
import { AlertCircle, CheckCircle, Loader2, Mail } from "@/lib/icons";
import { ChannelIcon } from "@/components/inbox/ChannelIcon";
import { Card, CardBody, CardHeader } from "@/components/ui/kit";
import { useToast } from "@/components/ui/toast";

type Channel = "email" | "whatsapp" | "both";
interface Prefs {
  eligible: boolean; enabled: boolean; morning: boolean; evening: boolean; channel: Channel; has_email: boolean;
  whatsapp: { state: "ready" | "template_needed" | "phone_needed" | "not_connected"; reason: string | null; template: string;
    template_status: string | null; last: { at: string; status: string; reason: string | null } | null };
  can_add_template: boolean;
}

const KEY = ["owner-brief-prefs"];

function ChannelChoice({ value, onChange, disabled }: { value: Channel; onChange: (c: Channel) => void; disabled: boolean }) {
  const wa = <ChannelIcon channel="whatsapp" showBg={false} />;
  const opts: { v: Channel; body: React.ReactNode; name: string }[] = [
    { v: "email", name: "Email", body: <><Mail size={15} aria-hidden />Email</> },
    { v: "whatsapp", name: "WhatsApp", body: wa },
    { v: "both", name: "Email and WhatsApp", body: <><Mail size={15} aria-hidden />+{wa}</> },
  ];
  return (
    <div role="radiogroup" aria-label="Send it by" className="flex w-fit gap-1 rounded-full bg-[var(--haip-tabs-track)] p-1">
      {opts.map(o => (
        <button key={o.v} type="button" role="radio" aria-checked={value === o.v} aria-label={o.name} title={o.name} disabled={disabled}
          onClick={() => onChange(o.v)}
          className={cn("flex min-h-11 items-center gap-1.5 rounded-full px-4 text-[13.5px] font-semibold transition-transform active:scale-[0.97] disabled:opacity-50 md:min-h-9",
            value === o.v ? "bg-[var(--haip-tab-active-bg)] text-[var(--haip-tab-active-fg)] shadow-[var(--haip-shadow-sm)]" : "text-[var(--haip-tab-fg)]")}>
          {o.body}
        </button>
      ))}
    </div>
  );
}

export function OwnerBriefCard() {
  const qc = useQueryClient();
  const { toast } = useToast();
  const q = useQuery<Prefs>({ queryKey: KEY, queryFn: () => api.get("/notifications/owner-brief").then(r => r.data) });
  const [p, setP] = useState<Prefs | null>(null);
  useEffect(() => { if (q.data) setP(q.data); }, [q.data]);
  const save = useMutation({
    mutationFn: () => api.put("/notifications/owner-brief", { enabled: p!.enabled, morning: p!.morning, evening: p!.evening, channel: p!.channel }).then(r => r.data as Prefs),
    // The Notifications page saves notification_prefs whole, so it must reload them or it would write the old brief keys back.
    onSuccess: d => { qc.setQueryData(KEY, d); qc.invalidateQueries({ queryKey: ["users", "me"] }); toast({ variant: "success", title: "Saved" }); },
    onError: (e: unknown) => toast({ variant: "error", title: "Not saved",
      description: (e as { response?: { data?: { detail?: string } } })?.response?.data?.detail ?? "Check your connection and try again." }),
  });
  const addTemplate = useMutation({
    mutationFn: () => api.post("/notifications/owner-brief/template").then(r => r.data),
    onSuccess: () => { qc.invalidateQueries({ queryKey: KEY }); toast({ variant: "success", title: "Template added as a draft", description: "Submit it to Meta from WhatsApp templates." }); },
    onError: () => toast({ variant: "error", title: "Couldn't add the template", description: "Try again." }),
  });

  if (q.data && !q.data.eligible) return null;
  const wa = p?.whatsapp;
  const usesWa = p != null && p.channel !== "email";

  return (
    <Card>
      <CardHeader title="Daily brief" description="About six lines on leads, calls, bookings, ads, money and today's stays, each against the same day last week." />
      <CardBody className="grid gap-3">
        {q.isPending ? (
          <p className="flex items-center gap-2 text-sm text-[var(--haip-fg-subtle)]"><Loader2 size={14} className="animate-spin" aria-hidden />Loading your brief settings</p>
        ) : q.isError || !p ? (
          <p className="text-sm text-[var(--haip-fg-subtle)]">Couldn&apos;t load your brief settings. <button type="button" className="min-h-11 font-semibold text-primary" onClick={() => q.refetch()}>Try again</button></p>
        ) : (
          <>
            <label className="flex min-h-11 items-center gap-2.5 text-[14.5px] font-semibold text-[var(--haip-fg)]">
              <input type="checkbox" className="size-5 accent-[var(--primary)]" checked={p.enabled} onChange={e => setP({ ...p, enabled: e.target.checked })} />
              Send me the daily brief
            </label>
            <fieldset disabled={!p.enabled} className="grid gap-3 disabled:opacity-50">
              <legend className="sr-only">When and how</legend>
              <div className="flex flex-wrap gap-x-5">
                <label className="flex min-h-11 items-center gap-2 text-[14px] text-[var(--haip-fg)]">
                  <input type="checkbox" className="size-5 accent-[var(--primary)]" checked={p.morning} onChange={e => setP({ ...p, morning: e.target.checked })} />
                  8 AM, yesterday
                </label>
                <label className="flex min-h-11 items-center gap-2 text-[14px] text-[var(--haip-fg)]">
                  <input type="checkbox" className="size-5 accent-[var(--primary)]" checked={p.evening} onChange={e => setP({ ...p, evening: e.target.checked })} />
                  7 PM, today so far
                </label>
              </div>
              <ChannelChoice value={p.channel} onChange={c => setP({ ...p, channel: c })} disabled={!p.enabled} />
            </fieldset>
            {usesWa && wa && (
              wa.state === "ready" ? (
                <p className="flex items-center gap-1.5 text-[13px] text-[var(--haip-status-success-fg)]"><CheckCircle size={14} aria-hidden />Goes to the phone number on your profile.</p>
              ) : (
                <div role="status" className="flex items-start gap-2 rounded-xl border border-[var(--haip-status-warning-border)] bg-[var(--haip-status-warning-bg)] px-3 py-2 text-[13px] text-[var(--haip-fg)]">
                  <AlertCircle size={15} className="mt-0.5 shrink-0 text-[var(--haip-status-warning-fg)]" aria-hidden />
                  <div className="grid gap-1.5">
                    <p>{wa.reason}</p>
                    {wa.state === "template_needed" && (wa.template_status == null && p.can_add_template ? (
                      <button type="button" disabled={addTemplate.isPending} onClick={() => addTemplate.mutate()}
                        className="inline-flex min-h-11 items-center gap-1.5 justify-self-start rounded-xl bg-primary px-3 text-[13px] font-semibold text-primary-foreground disabled:opacity-60 md:min-h-9">
                        {addTemplate.isPending && <Loader2 size={13} className="animate-spin" aria-hidden />}Add the template
                      </button>
                    ) : wa.template_status ? (
                      <p className="text-[12.5px] text-[var(--haip-fg-subtle)]">Template {wa.template} is {wa.template_status.replace("_", " ")}.{" "}
                        <Link href="/dashboard/messaging/templates" className="font-semibold text-primary">Open WhatsApp templates</Link></p>
                    ) : (
                      <p className="text-[12.5px] text-[var(--haip-fg-subtle)]">Ask the owner to add template {wa.template}.</p>
                    ))}
                    {wa.state === "phone_needed" && <Link href="/dashboard/profile" className="justify-self-start font-semibold text-primary">Open your profile</Link>}
                  </div>
                </div>
              )
            )}
            {usesWa && wa?.last && wa.last.status !== "sent" && (
              <p className="text-[12.5px] text-[var(--haip-fg-subtle)]">Last WhatsApp attempt didn&apos;t go: {wa.last.reason ?? wa.last.status}.</p>
            )}
            <button type="button" disabled={save.isPending} onClick={() => save.mutate()}
              className="inline-flex min-h-11 items-center justify-center justify-self-start gap-1.5 rounded-xl bg-primary px-4 text-[14px] font-semibold text-primary-foreground transition-transform active:scale-[0.97] disabled:opacity-60">
              {save.isPending && <Loader2 size={14} className="animate-spin" aria-hidden />}Save
            </button>
          </>
        )}
      </CardBody>
    </Card>
  );
}
