"use client";
// Person page additions (Leads restructure, spec 3.3): the contact type a person sets (and HAIP's suggestion to confirm or
// dismiss), a stage bar from the workspace's own pipeline, the stage suggestion as a one-tap Apply (Lost goes through the
// reason sheet instead), and the person's other open enquiries.
import Link from "next/link";
import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import api from "@/lib/api";
import { cn } from "@/lib/utils";
import { ChevronRight, Flag } from "@/lib/icons";
import { useToast } from "@/components/ui/toast";
import { Card, CardBody } from "@/components/ui/kit";
import type { RecommendedAction } from "@/components/ai/AIRecommendationCard";
import { istDate } from "./format";
import type { LeadDetail, PipelineStage, RunAction } from "./types";

export const CONTACT_TYPES: { value: string; label: string }[] = [
  { value: "guest", label: "Guest" },
  { value: "travel_agent", label: "Travel agent" },
  { value: "partner_collab", label: "Partner / collab" },
  { value: "vendor", label: "Vendor" },
  { value: "other", label: "Other" },
];
const typeLabel = (v?: string | null) => CONTACT_TYPES.find(t => t.value === v)?.label ?? "Guest";

function useContactType(inquiryId: string) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const done = () => {
    qc.invalidateQueries({ queryKey: ["lead", inquiryId] });
    qc.invalidateQueries({ queryKey: ["leads"] });
  };
  const fail = () => toast({ variant: "error", title: "Not saved", description: "Check your connection and try again." });
  const set = useMutation({
    mutationFn: (contact_type: string) => api.put(`/leads/${inquiryId}/contact-type`, { contact_type }),
    onSuccess: (_d, t) => {
      done();
      toast({ title: `Marked as ${typeLabel(t)}`,
        description: t === "guest" || t === "travel_agent" ? undefined : "This person no longer counts in leads, My day or sales numbers." });
    },
    onError: fail,
  });
  const dismiss = useMutation({
    mutationFn: (contact_type: string) => api.post(`/leads/${inquiryId}/contact-type/dismiss`, { contact_type }),
    onSuccess: done, onError: fail,
  });
  return { set, dismiss };
}

/** Who this person is to the business. Only guests and travel agents count as leads. */
export function ContactTypeControl({ lead, canEdit }: { lead: LeadDetail; canEdit: boolean }) {
  const { set } = useContactType(lead.inquiry_id);
  const value = lead.contact_type || "guest";
  if (!canEdit) {
    return value === "guest" ? null
      : <span className="inline-flex min-h-9 items-center rounded-full bg-[var(--haip-status-neutral-bg)] px-3 text-[13px] font-semibold text-[var(--haip-status-neutral-fg)]">{typeLabel(value)}</span>;
  }
  return (
    <label className="relative inline-flex">
      <span className="sr-only">Contact type</span>
      <select value={value} disabled={set.isPending} onChange={e => set.mutate(e.target.value)}
        className="min-h-11 cursor-pointer appearance-none rounded-full border border-[var(--haip-border-strong)] bg-[var(--haip-card)] py-0 pl-3 pr-8 text-[16px] font-semibold text-[var(--haip-fg-2)] disabled:opacity-60 sm:min-h-9 sm:text-[13px]">
        {CONTACT_TYPES.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
      </select>
      <ChevronRight size={13} aria-hidden className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 rotate-90 text-[var(--haip-fg-subtle)]" />
    </label>
  );
}

/** HAIP's AI guest check took this person off the leads (Settings > Lead rules). Says why; one tap puts them back. */
export function ContactTypeAiNote({ lead, canEdit }: { lead: LeadDetail; canEdit: boolean }) {
  const n = lead.contact_type_ai;
  const { set } = useContactType(lead.inquiry_id);
  if (!n) return null;
  return (
    <div role="status" className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-xl border border-[var(--haip-border)] bg-[var(--haip-status-neutral-bg)] px-3 py-2 text-[13.5px] text-[var(--haip-status-neutral-fg)]">
      <p className="min-w-0 flex-1 basis-56"><span className="font-semibold">Off the leads: HAIP&apos;s AI read this as {n.label.toLowerCase()}.</span>{n.reason ? ` ${n.reason}` : ""}</p>
      {canEdit && (
        <button type="button" disabled={set.isPending} onClick={() => set.mutate("guest")}
          className="min-h-11 rounded-lg bg-[var(--haip-card)] px-3 font-semibold text-[var(--haip-fg)] disabled:opacity-60 sm:min-h-8">This is a guest</button>
      )}
    </div>
  );
}

/** HAIP's guess from signals it already has. Never applied until a person confirms it. */
export function ContactTypeSuggestion({ lead, canEdit }: { lead: LeadDetail; canEdit: boolean }) {
  const s = lead.contact_type_suggestion;
  const { set, dismiss } = useContactType(lead.inquiry_id);
  if (!s || !canEdit) return null;
  const busy = set.isPending || dismiss.isPending;
  return (
    <div role="status" className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-xl border border-[var(--haip-status-info-border,var(--haip-border))] bg-[var(--haip-status-info-bg)] px-3 py-2 text-[13.5px] text-[var(--haip-status-info-fg)]">
      <p className="min-w-0 flex-1 basis-56"><span className="font-semibold">Looks like a {s.label.toLowerCase()}.</span> {s.reason}</p>
      <span className="flex gap-1.5">
        <button type="button" disabled={busy} onClick={() => set.mutate(s.type)}
          className="min-h-11 rounded-lg bg-[var(--haip-card)] px-3 font-semibold text-[var(--haip-fg)] disabled:opacity-60 sm:min-h-8">Mark as {s.label}</button>
        <button type="button" disabled={busy} onClick={() => dismiss.mutate(s.type)}
          className="min-h-11 rounded-lg px-3 font-semibold disabled:opacity-60 sm:min-h-8">Dismiss</button>
      </span>
    </div>
  );
}

export const isTriage = (s: PipelineStage) => s.category === "invalid" || s.category === "marketing";

/** Where the lead sits in the workspace's own pipeline (board stages only). Tapping it opens the stage sheet. */
export function StageBar({ stages, stageKey, run, canEdit }: { stages: PipelineStage[]; stageKey?: string | null; run: RunAction; canEdit: boolean }) {
  const board = [...stages].filter(s => !isTriage(s)).sort((a, b) => a.order - b.order);
  const at = board.findIndex(s => s.key === stageKey);
  if (board.length < 2 || at < 0) return null;
  const lost = board[at].is_closed_lost;
  return (
    <button type="button" onClick={() => run("stage")} disabled={!canEdit}
      aria-label={`Stage ${at + 1} of ${board.length}: ${board[at].label}${canEdit ? ". Change stage" : ""}`}
      className="grid min-h-11 w-full cursor-pointer content-center gap-1 rounded-lg disabled:cursor-default">
      <span className="flex gap-1" aria-hidden>
        {board.map((s, i) => (
          <span key={s.key} title={s.label}
            className={cn("h-1.5 flex-1 rounded-full",
              i > at ? "bg-[var(--haip-border)]" : lost ? "bg-[var(--haip-status-danger-fg)]" : "bg-primary",
              i === at && "outline outline-2 outline-offset-1 outline-[var(--haip-primary-tint)]")} />
        ))}
      </span>
      <span className="flex justify-between text-[11.5px] text-[var(--haip-fg-subtle)]" aria-hidden>
        <span className="truncate">{board[0].label}</span>
        <span className="truncate">{board[board.length - 1].label}</span>
      </span>
    </button>
  );
}

type Suggested = RecommendedAction & { reason?: string };

/** The autopilot's stage suggestion, one tap to apply (the audited move_stage path). A Lost suggestion opens the reason sheet. */
export function StageSuggestion({ lead, stages, run, canEdit }: { lead: LeadDetail; stages: PipelineStage[]; run: RunAction; canEdit: boolean }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [gone, setGone] = useState(false);
  const a = (lead.recommended_actions ?? [])[0] as Suggested | undefined;
  const apply = useMutation({
    mutationFn: () => api.post("/automations/actions/execute", {
      action_type: a!.action_type, entity_refs: { inquiry_id: lead.inquiry_id }, action_config: a!.action_config ?? {}, source: "lead_detail",
    }),
    onSuccess: () => {
      setGone(true);
      toast({ title: a!.label.replace(/\s+—\s+/, ": "), description: "Stage changed." });
      qc.invalidateQueries({ queryKey: ["lead", lead.inquiry_id] });
      qc.invalidateQueries({ queryKey: ["lead-feed", lead.inquiry_id] });
      qc.invalidateQueries({ queryKey: ["leads"] });
    },
    onError: (err: unknown) => toast({ variant: "error", title: "Stage not changed",
      description: (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail ?? "Try again." }),
  });
  if (!a || a.action_type !== "move_stage" || gone || !canEdit) return null;
  const target = stages.find(s => s.id === (a.action_config as { new_stage_id?: string } | undefined)?.new_stage_id);
  const lost = !!target?.is_closed_lost;
  return (
    <div className="grid gap-2 rounded-xl border border-[var(--haip-border)] bg-[var(--haip-card)] px-3 py-2.5">
      <p className="text-[13.5px] text-[var(--haip-fg-2)]">
        <span className="font-semibold text-[var(--haip-fg)]">Suggested: {target ? (lost ? "mark Lost" : `move to ${target.label}`) : a.label.replace(/\s+—\s+/, ": ")}.</span>{" "}
        {a.reason}
      </p>
      <span className="flex flex-wrap gap-2">
        {lost ? (
          <button type="button" onClick={() => run("lost")}
            className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-[var(--haip-border-strong)] px-3.5 text-[14px] font-semibold text-[var(--haip-status-danger-fg)] sm:min-h-9">
            Mark lost (add a reason)
          </button>
        ) : (
          <button type="button" onClick={() => apply.mutate()} disabled={apply.isPending}
            className="inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-[var(--haip-primary-tint)] px-3.5 text-[14px] font-semibold text-primary disabled:opacity-60 sm:min-h-9">
            <Flag size={14} aria-hidden /> {apply.isPending ? "Applying…" : `Apply: ${target?.label ?? "move stage"}`}
          </button>
        )}
        <button type="button" onClick={() => setGone(true)} className="min-h-11 rounded-xl px-3 text-[14px] font-semibold text-[var(--haip-fg-muted)] sm:min-h-9">
          Not now
        </button>
      </span>
    </div>
  );
}

/** The same person's other open enquiries, each its own card on the Leads board. */
export function OtherEnquiries({ lead }: { lead: LeadDetail }) {
  const items = lead.other_open_enquiries ?? [];
  if (items.length === 0) return null;
  return (
    <Card>
      <CardBody className="grid gap-2 pt-4">
        <h3 className="text-[14px] font-semibold text-[var(--haip-fg)]">Other open enquiries <span className="tabular-nums text-[var(--haip-fg-subtle)]">{items.length}</span></h3>
        {items.map(e => (
          <Link key={e.inquiry_id} href={`/dashboard/leads/${e.inquiry_id}`}
            className="flex min-h-11 items-center justify-between gap-2 rounded-xl border border-[var(--haip-border)] px-3 py-2 text-[13.5px] hover:bg-[var(--hover-bg)]">
            <span className="grid min-w-0">
              <span className="truncate font-semibold text-[var(--haip-fg)]">{e.stage_label || "No stage"}</span>
              <span className="truncate text-[12.5px] text-[var(--haip-fg-subtle)]">
                {e.check_in ? `Check-in ${istDate(e.check_in)}` : "No dates yet"}{e.created_at ? ` · enquired ${istDate(e.created_at)}` : ""}
              </span>
            </span>
            <ChevronRight size={15} aria-hidden className="shrink-0 text-[var(--haip-fg-subtle)]" />
          </Link>
        ))}
      </CardBody>
    </Card>
  );
}
