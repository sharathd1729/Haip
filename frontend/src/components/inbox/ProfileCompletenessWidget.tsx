"use client";
import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Plus } from "@/lib/icons";
import { cn } from "@/lib/utils";
import { pbtn, secfull } from "./inboxUi";
import confetti from "canvas-confetti";
import api from "@/lib/api";
import { useToast } from "@/components/ui/toast";

/**
 * HAIP Inbox prototype-wiring plan, ticket 5. Replaces the prototype's
 * "Qualification Widget" -- that concept ("unqualified conversation
 * converts to a CRM lead once phone is collected") doesn't match how HAIP's
 * identity model actually works: every conversation already has an Inquiry
 * from first touch (CLAUDE.md -- phone is one signal among many, may never
 * exist). This shows real profile-completeness data instead, backed by the
 * existing GET /leads/{inquiry_id} (leads_service.get_profile_completeness
 * under the hood) and the existing POST /leads/{inquiry_id}/signals for
 * adding a phone number -- no new backend built for this widget.
 */

interface LeadDetail {
  inquiry_id: string;
  guest_id: string;
  display_name: string;
  profile_completeness_pct: number;
  identity_signals: string[];
  check_in?: string | null;
  check_out?: string | null;
  adults?: number | null;
  budget_estimate?: number | null;
  property_interest: string[];
}

interface ChecklistItem {
  key: string;
  label: string;
  done: boolean;
}

export function ProfileCompletenessWidget({ inquiryId }: { inquiryId: string | null }) {
  const { toast } = useToast();
  const qc = useQueryClient();
  const [showPhoneInput, setShowPhoneInput] = useState(false);
  const [phoneValue, setPhoneValue] = useState("");
  const [showSuccessBanner, setShowSuccessBanner] = useState(false);

  const { data: lead, isLoading } = useQuery<LeadDetail>({
    queryKey: ["lead-detail", inquiryId],
    queryFn: () => api.get(`/leads/${inquiryId}`).then(r => r.data),
    enabled: !!inquiryId,
    staleTime: 30_000,
  });

  const addPhone = useMutation({
    mutationFn: (phone: string) =>
      api.post(`/leads/${inquiryId}/signals`, { type: "phone", value: phone }),
    onSuccess: () => {
      // HAIP Inbox full-parity pass, ticket 4: real celebratory moment on a
      // real event (a phone signal was actually recorded) -- matches the
      // prototype's confetti pattern, not a fake "converted to CRM lead"
      // claim (every conversation already has an Inquiry from first touch).
      confetti({ particleCount: 80, spread: 65, origin: { y: 0.7 } });
      setShowSuccessBanner(true);
      setTimeout(() => setShowSuccessBanner(false), 4000);
      toast({ variant: "success", title: "Phone added", description: "Guest signal recorded." });
      qc.invalidateQueries({ queryKey: ["lead-detail", inquiryId] });
      setShowPhoneInput(false);
      setPhoneValue("");
    },
    onError: (e: unknown) => {
      const msg = (e as { response?: { data?: { detail?: string } } })?.response?.data?.detail;
      toast({ variant: "error", title: "Could not add phone", description: typeof msg === "string" ? msg : "Please try again." });
    },
  });

  if (!inquiryId) return null;
  if (isLoading || !lead) {
    return <div role="status" aria-label="Loading the profile" className="h-2 w-full animate-pulse rounded bg-muted" />;
  }

  const hasPhone = lead.identity_signals.includes("phone");
  const items: ChecklistItem[] = [
    { key: "name", label: "name", done: !!lead.display_name && lead.display_name !== "Unknown Guest" },
    { key: "phone", label: "phone number", done: hasPhone },
    { key: "dates", label: "dates", done: !!(lead.check_in && lead.check_out) },
    { key: "guests", label: "number of guests", done: lead.adults != null },
    { key: "budget", label: "budget", done: lead.budget_estimate != null },
    { key: "property", label: "which place", done: lead.property_interest.length > 0 },
  ];
  const missing = items.filter(i => !i.done).map(i => i.label);

  // Guest panel › Profile (mockup): a green bar, what is still missing in words, and "Add a phone number" when there is none.
  return (
    <div id="profile-completeness-widget">
      <div role="progressbar" aria-label="Profile complete" aria-valuemin={0} aria-valuemax={100} aria-valuenow={lead.profile_completeness_pct}
        className="h-2 overflow-hidden rounded bg-muted">
        <div className={cn("h-full bg-[var(--haip-status-success-fg)] transition-[width] duration-500", WIDTH[Math.round(lead.profile_completeness_pct / 10)] ?? "w-0")} />
      </div>
      <p className="mt-2 text-[12.5px] text-[var(--haip-fg-subtle)]">
        {missing.length ? `Missing: ${missing.join(", ")}.` : "Everything HAIP needs is here."}
      </p>
      {showSuccessBanner && <p role="status" className="mt-2 text-[12.5px] font-semibold text-[var(--haip-status-success-fg)]">Phone number added. The profile is updated.</p>}
      {!hasPhone && !showPhoneInput && (
        <button type="button" onClick={() => setShowPhoneInput(true)} className={cn(secfull, "mt-2.5")}><Plus size={15} aria-hidden /> Add a phone number</button>
      )}
      {!hasPhone && showPhoneInput && (
        <form onSubmit={e => { e.preventDefault(); if (phoneValue.trim()) addPhone.mutate(phoneValue.trim()); }} className="mt-2.5 flex gap-1.5">
          <input type="tel" value={phoneValue} onChange={e => setPhoneValue(e.target.value)} placeholder="+91 98765 43210" aria-label="Phone number" autoFocus
            className="h-[42px] min-w-0 flex-1 rounded-[10px] border border-[var(--haip-border)] bg-card px-2.5 text-[16px] text-[var(--haip-fg)] outline-none focus-visible:outline-2 focus-visible:outline-primary md:text-[13.5px]" />
          <button type="submit" disabled={addPhone.isPending} className={cn(pbtn, "h-[42px]")}>Add</button>
        </form>
      )}
    </div>
  );
}

/** The bar's width in tenths (no inline style). */
const WIDTH: Record<number, string> = { 0: "w-0", 1: "w-[10%]", 2: "w-[20%]", 3: "w-[30%]", 4: "w-[40%]", 5: "w-[50%]", 6: "w-[60%]", 7: "w-[70%]", 8: "w-[80%]", 9: "w-[90%]", 10: "w-full" };
