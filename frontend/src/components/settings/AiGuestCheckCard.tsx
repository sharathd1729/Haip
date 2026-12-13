"use client";
// Settings > Lead rules: the AI guest check (services/contact_kind.py; owner 13 Dec 2026). The AI already reads every recorded
// call and every lead's chats; it also says who the person is. On = vendors, colleagues, personal calls, collaboration requests
// and wrong numbers are taken off the leads (their contact type), with the AI's reason. A person puts anyone back with
// "This is a guest" here or the contact type on the lead page; the AI never overrides that. Off = the AI only suggests.
// Backend: GET/PUT /ai-guest-check/settings (owner/manager, audited); putting back = PUT /leads/{id}/contact-type.
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import api from "@/lib/api";
import { Loader2 } from "@/lib/icons";
import { useToast } from "@/components/ui/toast";
import { Card, CardBody, CardHeader } from "@/components/ui/kit";

interface Kept { guest_id: string; inquiry_id: string | null; name: string | null; kind: string | null; label: string; reason: string | null; at: string }
interface Cfg { enabled: boolean; recent: Kept[] }

const KEY = ["ai-guest-check-settings"];

function when(iso: string) {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" });
}

export function AiGuestCheckCard() {
  const qc = useQueryClient();
  const { toast } = useToast();
  const q = useQuery<Cfg>({ queryKey: KEY, queryFn: () => api.get("/ai-guest-check/settings").then(r => r.data) });
  const toggle = useMutation({
    mutationFn: (enabled: boolean) => api.put("/ai-guest-check/settings", { enabled }).then(r => r.data as Cfg),
    onSuccess: d => { qc.setQueryData(KEY, d); toast({ variant: "success", title: d.enabled ? "Turned on · logged" : "Turned off · logged" }); },
    onError: () => toast({ variant: "error", title: "Not saved", description: "Try again." }),
  });
  const putBack = useMutation({
    mutationFn: (inquiryId: string) => api.put(`/leads/${inquiryId}/contact-type`, { contact_type: "guest" }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: KEY }); toast({ variant: "success", title: "Back on the leads" }); },
    onError: () => toast({ variant: "error", title: "Couldn't change it", description: "Try again." }),
  });
  const cfg = q.data;
  return (
    <Card>
      <CardHeader title="Keep non-guests off the leads"
        description="HAIP's AI already reads every recorded call and every lead's chats. It also works out who the person is: a guest, or a vendor, colleague, personal call, collaboration request or wrong number." />
      <CardBody className="grid gap-3">
        {q.isPending ? (
          <p className="flex items-center gap-2 text-sm text-[var(--haip-fg-muted)]"><Loader2 size={14} className="animate-spin" aria-hidden /> Loading…</p>
        ) : q.isError || !cfg ? (
          <p className="text-sm text-[var(--haip-fg-muted)]">Couldn&apos;t load this. <button type="button" className="font-semibold text-primary" onClick={() => q.refetch()}>Try again</button></p>
        ) : (
          <>
            <label className="flex min-h-11 items-start gap-2.5 text-[14px] text-[var(--haip-fg)]">
              <input type="checkbox" className="mt-0.5 size-5 shrink-0 accent-[var(--primary)]" checked={cfg.enabled}
                disabled={toggle.isPending} onChange={e => toggle.mutate(e.target.checked)} />
              <span>
                <span className="block font-semibold">Take non-guests off the leads automatically</span>
                <span className="block text-[12.5px] text-[var(--haip-fg-subtle)]">
                  Only when their own words clearly show it. Never someone with a booking, and never someone your team marked as a guest.
                  Off: HAIP only suggests it on the lead page.
                </span>
              </span>
            </label>
            <div className="border-t border-[var(--haip-border)] pt-3">
              <p className="text-[13px] font-semibold text-[var(--haip-fg-2)]">Taken off in the last 30 days</p>
              {cfg.recent.length === 0 ? (
                <p className="mt-1 text-[13px] text-[var(--haip-fg-subtle)]">Nobody yet.</p>
              ) : (
                <ul className="mt-1 divide-y divide-[var(--haip-border)]">
                  {cfg.recent.map(r => (
                    <li key={r.guest_id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
                      <span className="min-w-0 flex-1 basis-56">
                        <span className="block truncate text-[14px] font-semibold text-[var(--haip-fg)]">
                          {r.inquiry_id ? <Link href={`/dashboard/leads/${r.inquiry_id}`} className="hover:underline">{r.name || "Unnamed"}</Link> : (r.name || "Unnamed")}
                          <span className="ml-2 font-normal text-[var(--haip-fg-subtle)]">{r.label} · {when(r.at)}</span>
                        </span>
                        {r.reason && <span className="block text-[12.5px] text-[var(--haip-fg-muted)]">{r.reason}</span>}
                      </span>
                      {r.inquiry_id && (
                        <button type="button" disabled={putBack.isPending} onClick={() => putBack.mutate(r.inquiry_id!)}
                          className="min-h-11 rounded-lg border border-[var(--haip-border-strong)] px-3 text-[13px] font-semibold text-[var(--haip-fg-2)] disabled:opacity-60 sm:min-h-8">
                          This is a guest
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </>
        )}
      </CardBody>
    </Card>
  );
}
