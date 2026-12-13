"use client";
// The lead journey (GET /leads/{id}/journey, lead_journey_tracker.journey_out, refreshed on read). Its steps are the
// timeline's "Steps so far" and its received / team told / seen moments and workflow actions are timeline entries
// (LeadTimeline); the switch that pauses the lead workflows on this lead is in "Automatic help" (POST /leads/{id}/playbooks/pause).
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import api from "@/lib/api";
import { useToast } from "@/components/ui/toast";
import { Switch } from "@/components/workflows/Switch";
import type { JourneyStep } from "./types";

interface Automation { id: string; playbook_name: string; action: string; status: string; reason: string | null; at: string | null }
export interface Journey {
  inquiry_id: string; steps: JourneyStep[]; outcome: string; owner_name: string | null; auto_messages: number; auto_skipped: number;
  paused: boolean; automations: Automation[];
}

export function useJourney(inquiryId: string) {
  const q = useQuery<Journey>({
    queryKey: ["lead-journey", inquiryId], queryFn: () => api.get(`/leads/${inquiryId}/journey`).then(r => r.data),
    staleTime: 30_000, refetchOnWindowFocus: true,
  });
  return { ...q, journey: q.data && Array.isArray(q.data.steps) ? q.data : undefined };   // a malformed reply counts as none
}

/** Lead workflows on this lead: how many messages they sent, and a switch to pause them here. */
export function AutomationsSwitch({ inquiryId, canEdit }: { inquiryId: string; canEdit: boolean }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const { journey: j, isError } = useJourney(inquiryId);
  const pause = useMutation({
    mutationFn: (paused: boolean) => api.post(`/leads/${inquiryId}/playbooks/pause`, { paused }).then(r => r.data),
    onSuccess: (res: { paused: boolean }) => {
      qc.invalidateQueries({ queryKey: ["lead-journey", inquiryId] });
      toast({ variant: "success", title: res.paused ? "Automations paused on this lead" : "Automations back on for this lead" });
    },
    onError: () => toast({ variant: "error", title: "Couldn't change that", description: "Try again." }),
  });
  if (isError) return <p className="text-[13px] text-[var(--haip-fg-subtle)]">Couldn&apos;t load the workflows for this lead. Refresh to try again.</p>;
  if (!j) return null;
  return (
    <div className="flex min-h-11 items-center gap-3 text-[14px] text-[var(--haip-fg)]">
      <span className="grid min-w-0 flex-1">
        <strong className="font-semibold">Workflows {j.paused ? "paused" : "on"}</strong>
        <span className="text-[12px] text-[var(--haip-fg-subtle)]">{j.auto_messages} sent{j.auto_skipped ? `, ${j.auto_skipped} skipped` : ""} · each one is in the timeline</span>
      </span>
      {canEdit && <Switch on={!j.paused} label="Workflows on this lead" disabled={pause.isPending} onChange={v => pause.mutate(!v)} />}
    </div>
  );
}
