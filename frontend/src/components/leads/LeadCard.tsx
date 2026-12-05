"use client";
import { useRouter } from "next/navigation";
import { ValidityBadge, type LeadValidity } from "@/components/leads/ValidityBadge";
import { useState } from "react";
import { useSession } from "next-auth/react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Clock, AlertCircle, ChevronDown, MessageSquare, Loader2, Calendar, Bot } from "@/lib/icons";
import type { AutopilotMoveBadge } from "@/lib/actionable";
import { UserCheck } from "lucide-react";
import { cn, timeAgo } from "@/lib/utils";
import { ChannelIcon } from "@/components/inbox/ChannelIcon";
import { usePipelineStages, type PipelineStageRow } from "@/hooks/usePipelineStages";
import { LostSheet } from "@/components/leads/lead-page/LeadSheets";
import { SoldSheet } from "@/components/leads/lead-page/SoldSheet";
import { HEAT_CARD, HEAT_LABEL, leadHeat } from "@/components/leads/phone/leadRow";
import { useToast } from "@/components/ui/toast";
import { askReason, reasonNeeded, stageErrorText } from "@/lib/stageMove";
import api from "@/lib/api";
import { SendQuoteButton } from "@/components/quotes/SendQuoteButton";
import { ContactProgressTag } from "@/components/leads/leadViews";

// ─── Types ────────────────────────────────────────────────────────────────────

export interface LeadCard {
  inquiry_id: string;
  guest_id: string;
  display_name: string;
  profile_completeness_pct: number;
  identity_signals: string[];
  source?: string;
  primary_channel?: string;
  inquiry_stage: string;
  stage_key: string | null;
  sla_breached?: boolean;
  occasion?: string;
  // inquiries.tags: AI tags from the lead summary (backend services/lead_tags.py) plus any a person added
  tags?: string[];
  group_type?: string;
  check_in?: string;
  check_out?: string;
  adults?: number | null;
  children?: number | null;
  budget_estimate?: number;
  budget_currency?: string;
  budget_range_label?: string;
  quoted_amount?: number;
  /** Rate calculator: the lead's newest quote (backend lead_quote_view.card_out). */
  latest_quote?: { quote_id: string; amount: number; status: string; shared_via: string | null; how: string;
    valid_until: string | null; valid_until_text: string | null; label: string | null } | null;
  property_interest?: string[];
  ai_summary?: string;
  ai_next_action?: string;
  // Structured LLM analysis (intent, sentiment, objection, next_action...).
  ai_analysis?: { intent?: string; [key: string]: unknown } | null;
  assigned_agent_name?: string;
  assigned_agent_id?: string;
  assigned_agent_avatar_url?: string | null;
  last_touch_at?: string;
  /** When the guest last wrote; null = no message from them yet. Drives the card's heat (leadRow.leadHeat). */
  last_inbound_at?: string | null;
  created_at?: string;
  // Computed on read from messages (see LeadCardSchema): "waiting" = guest's
  // latest message unanswered, seconds = wait so far; "responded" = gap
  // between inbound and reply; null = no messages yet.
  response_time_seconds?: number | null;
  response_time_status?: "waiting" | "responded" | null;
  // M5+ WS3: most recent pending AI draft for this lead, if any.
  pending_draft?: { message_id: string; conversation_id: string; preview: string } | null;
  // Auto-send soft-escalation plan: the AI's last reply already went out
  // (not a pending_draft), but it judged the outcome needs a human's
  // personal follow-up -- e.g. a complex custom quote or a frustrated guest.
  needs_agent_followup?: boolean;
  needs_agent_followup_reason?: string | null;
  // Lead autopilot: the current stage was set automatically (backend lead_autopilot_view.batch_moves).
  autopilot_move?: AutopilotMoveBadge | null;
  // CRM reporting (22 Oct 2026): guest | b2b | partner, and where the lead came from (derived: paid ad / organic / unknown).
  lead_type?: string | null;
  came_from?: "paid" | "organic" | "unknown" | null;
  validation?: { status: "valid" | "invalid" | null } | null;
  validity?: LeadValidity | null;
  /** The person's contact type (guest | travel_agent | partner_collab | vendor | other), set by staff; default guest. */
  contact_type?: string;
  /** System-set: new | tried | in_touch | unreachable (backend contact_progress). */
  contact_progress?: string | null;
}

export const LEAD_TYPE_LABEL: Record<string, string> = { guest: "Guest", b2b: "B2B / trade", partner: "Partner" };
export const CAME_FROM_LABEL: Record<string, string> = { paid: "Paid ad", organic: "Organic", unknown: "Unknown" };

function formatCardDate(iso?: string): string | null {
  if (!iso) return null;
  return new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short" });
}

// ─── Response time badge ─────────────────────────────────────────────────────

export function formatDuration(seconds: number): string {
  if (seconds < 60) return `${seconds}s`;
  const m = Math.floor(seconds / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return m % 60 ? `${h}h ${m % 60}m` : `${h}h`;
  const d = Math.floor(h / 24);
  return h % 24 ? `${d}d ${h % 24}h` : `${d}d`;
}

export function ResponseTimeBadge({ seconds, status }: { seconds?: number | null; status?: string | null }) {
  if (seconds == null || !status) return null;
  const waiting = status === "waiting";
  // Waiting escalates: subtle under 15m, amber under 1h, red beyond.
  const tone = !waiting
    ? { bg: "color-mix(in srgb, var(--haip-green) 12%, transparent)", fg: "var(--haip-green)" }
    : seconds < 15 * 60
    ? { bg: "var(--muted)", fg: "var(--haip-fg-muted)" }
    : seconds < 60 * 60
    ? { bg: "color-mix(in srgb, var(--haip-amber) 15%, transparent)", fg: "var(--haip-amber)" }
    : { bg: "rgba(244,63,94,0.12)", fg: "#e11d48" };
  return (
    <span
      className="rounded-full px-1.5 py-0.5 text-[11px] sm:text-[11.5px] font-semibold whitespace-nowrap"
      style={{ background: tone.bg, color: tone.fg }}
      title={waiting ? "Guest is waiting for a reply" : "Time to first reply"}
    >
      {waiting ? `waiting ${formatDuration(seconds)}` : `replied in ${formatDuration(seconds)}`}
    </span>
  );
}

/** "auto" pill: the lead autopilot set this stage. The lead page explains why and offers Undo. */
export function AutopilotBadge({ move }: { move?: AutopilotMoveBadge | null }) {
  if (!move) return null;
  return (
    <span
      className="inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-[var(--haip-primary-tint)] px-1.5 py-0.5 text-[11px] font-semibold text-primary sm:text-[11.5px]"
      title={`Moved to ${move.to_stage_label ?? "this stage"} by autopilot: ${move.reason}`}
    >
      <Bot size={9} />
      auto
    </span>
  );
}

export function NeedsFollowupBadge({ reason }: { reason?: string | null }) {
  if (!reason) return null;
  return (
    <span
      className="inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[11px] sm:text-[11.5px] font-semibold whitespace-nowrap"
      style={{ background: "color-mix(in srgb, var(--haip-amber) 15%, transparent)", color: "var(--haip-amber)" }}
      title={`AI replied automatically -- needs your follow-up: ${reason}`}
    >
      <UserCheck size={9} />
      needs you
    </span>
  );
}

// ─── Completeness bar ─────────────────────────────────────────────────────────

function CompletenessBar({ pct }: { pct: number }) {
  return (
    <div className="h-1 w-full rounded-full" style={{ background: "var(--muted)" }}>
      <div
        className="h-1 rounded-full transition-all duration-300"
        style={{
          width: `${Math.min(100, pct)}%`,
          background: pct >= 80
            ? "var(--haip-green)"
            : pct >= 50
            ? "var(--haip-amber)"
            : "var(--haip-fg-subtle)",
        }}
      />
    </div>
  );
}

// ─── Agent avatar ─────────────────────────────────────────────────────────────

function AgentAvatar({ name, photoUrl }: { name: string; photoUrl?: string | null }) {
  const initials = name.split(" ").map(w => w[0]).join("").slice(0, 2).toUpperCase();
  const [imgFailed, setImgFailed] = useState(false);

  if (photoUrl && !imgFailed) {
    return (
      <img
        src={photoUrl}
        alt={name}
        title={name}
        onError={() => setImgFailed(true)}
        className="w-5 h-5 rounded-full object-cover flex-shrink-0"
      />
    );
  }

  return (
    <span
      className="w-5 h-5 rounded-full inline-flex items-center justify-center text-[9px] font-bold flex-shrink-0"
      style={{
        background: "color-mix(in srgb, var(--primary) 15%, transparent)",
        color: "var(--primary)",
      }}
      title={name}
    >
      {initials}
    </span>
  );
}

// ─── Pill ─────────────────────────────────────────────────────────────────────

function Pill({ label }: { label: string }) {
  return (
    <span
      className="rounded-full px-2 py-0.5 text-[11px] sm:text-[11.5px] font-medium capitalize"
      style={{
        background: "var(--muted)",
        color: "var(--haip-fg-muted)",
      }}
    >
      {label.replace(/_/g, " ")}
    </span>
  );
}

// ─── Lead Card ────────────────────────────────────────────────────────────────

// ─── Stage select ──────────────────────────────────────────────────────────

function StageSelect({ lead }: { lead: LeadCard }) {
  const { data: stages = [] } = usePipelineStages();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [saving, setSaving] = useState(false);
  const [closing, setClosing] = useState<{ kind: "won" | "lost"; stage: PipelineStageRow } | null>(null);

  const current = stages.find(s => s.key === lead.stage_key);

  async function handleChange(newStageId: string) {
    if (!newStageId || newStageId === current?.id) return;
    const target = stages.find(s => s.id === newStageId);
    // Closing a lead asks first (the server refuses a bare stage change with 422): Sold wants its booking, Lost its reason.
    if (target?.is_closed_won) { setClosing({ kind: "won", stage: target }); return; }
    if (target?.is_closed_lost) { setClosing({ kind: "lost", stage: target }); return; }
    const need = target ? reasonNeeded(current, target) : null;
    const reason = need && target ? askReason(need, target.label) : null;
    if (need && !reason) return;                       // a reopen / move back needs a reason; cancelled = nothing changes
    setSaving(true);
    try {
      await api.patch(`/inquiries/${lead.inquiry_id}`, { stage_id: newStageId, ...(reason ? { reason } : {}) });
      await queryClient.invalidateQueries({ queryKey: ["leads"] });
      toast({ title: "Stage updated", variant: "success" });
    } catch (e: unknown) {
      toast({
        title: "Couldn't update stage",
        description: stageErrorText(e, "Backward moves may require a reason and manager approval."),
        variant: "error",
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="relative flex-shrink-0" onClick={e => e.stopPropagation()}>
      <select
        value={current?.id ?? ""}
        disabled={saving}
        onChange={e => handleChange(e.target.value)}
        aria-label="Stage"
        className="max-w-[10.5rem] cursor-pointer appearance-none truncate rounded-full border border-[var(--haip-btn-secondary-border)] bg-[var(--haip-card)] py-1 pl-3 pr-7 text-xs font-medium text-[var(--accent-foreground)] disabled:opacity-50 max-sm:min-h-11"
      >
        {!current && <option value="" disabled>Stage…</option>}
        {stages.map(s => (
          <option key={s.id} value={s.id}>{s.label}</option>
        ))}
      </select>
      <ChevronDown size={12} className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-[var(--haip-fg-subtle)]" />
      {/* mounted only while open: a board holds dozens of cards */}
      {closing?.kind === "won" && <SoldSheet open onClose={() => setClosing(null)} inquiryId={lead.inquiry_id} name={lead.display_name} stage={closing.stage} />}
      {closing?.kind === "lost" && <LostSheet open onClose={() => setClosing(null)} inquiryId={lead.inquiry_id} name={lead.display_name} lostStage={closing.stage} />}
    </div>
  );
}

// ─── Assign to me ────────────────────────────────────────────────────────────
// Real gap, reported live: Inquiry.assigned_to has been settable at manual-
// lead-creation time all along, but nothing anywhere let an agent claim an
// already-existing, unassigned lead for themselves. Same PATCH /inquiries
// endpoint StageSelect above already uses -- assigned_to is a plain field
// on InquiryUpdateRequest, no new backend work needed. Self-assign only
// here (claim an unassigned card); reassigning one already owned by someone
// else is a bigger judgment call left to the lead detail page's fuller
// owner/manager-only picker (Guest 360 panel).
function AssignToMeButton({ lead }: { lead: LeadCard }) {
  const { data: session } = useSession();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [saving, setSaving] = useState(false);
  const userId = session?.user?.id;

  async function handleAssign(e: React.MouseEvent) {
    e.stopPropagation();
    if (!userId || saving) return;
    setSaving(true);
    try {
      await api.patch(`/inquiries/${lead.inquiry_id}`, { assigned_to: userId });
      await queryClient.invalidateQueries({ queryKey: ["leads"] });
      toast({ title: "Lead assigned to you", variant: "success" });
    } catch (e: unknown) {
      const msg = (e as { response?: { data?: { detail?: string } } })?.response?.data?.detail;
      toast({ title: "Couldn't assign lead", description: typeof msg === "string" ? msg : "Please try again.", variant: "error" });
    } finally {
      setSaving(false);
    }
  }

  if (!userId) return null;
  return (
    <button
      onClick={handleAssign}
      disabled={saving}
      className="text-xs sm:text-[11.5px] font-medium rounded-full px-3 sm:px-2 min-h-11 sm:min-h-0 py-0.5 disabled:opacity-50"
      style={{ background: "var(--muted)", color: "var(--primary)" }}
    >
      Assign to me
    </button>
  );
}

// M5+ WS3: reuses the existing approve-and-queue endpoint
// (conversations.py::approve_ai_draft) rather than a new one — same one
// the call detail page's recommended-action button uses.
// AI Autonomy Plan Phase 2, 2.3: "one action contract, everywhere" -- this
// used to post straight to /conversations/{id}/messages/{id}/approve, a
// third copy of the same "approve + send a pending AI draft" logic (the
// other two: conversations.py's own endpoint, and automation_engine.py's
// send_whatsapp_draft handler used by AIRecommendationCard). Redirected to
// the shared one-click action endpoint so all three surfaces share one
// dispatch path and one audit trail; the compact card UI is unchanged.
export function useApproveAndSendDraft(inquiryId: string) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  return useMutation({
    mutationFn: ({ conversationId, messageId }: { conversationId: string; messageId: string }) =>
      api.post("/automations/actions/execute", {
        action_type: "send_whatsapp_draft",
        entity_refs: { inquiry_id: inquiryId },
        action_config: { message_id: messageId, conversation_id: conversationId },
        source: "leads360_card",
      }),
    onSuccess: () => {
      toast({ variant: "success", title: "Draft sent", description: "The WhatsApp reply is on its way." });
      queryClient.invalidateQueries({ queryKey: ["leads"] });
    },
    onError: (e: unknown) => {
      const msg = (e as { response?: { data?: { detail?: string } } })?.response?.data?.detail;
      toast({ title: "Send failed", description: typeof msg === "string" ? msg : "Please try again.", variant: "error" });
    },
  });
}

export function LeadCard({ lead }: { lead: LeadCard }) {
  const router = useRouter();
  const src = lead.source ?? lead.primary_channel ?? "";
  const hasPhone = lead.identity_signals?.includes("phone");
  const approveAndSend = useApproveAndSendDraft(lead.inquiry_id);

  const budget = lead.quoted_amount ?? lead.budget_estimate;
  const budgetLabel = lead.budget_range_label
    ?? (budget ? `₹${Number(budget).toLocaleString("en-IN")}` : null);

  const property = lead.property_interest?.[0] ?? null;
  const checkInLabel = formatCardDate(lead.check_in);
  const checkOutLabel = formatCardDate(lead.check_out);

  // Coral means "needs attention": a card past its reply target gets a coral border (no fill: a board where many leads
  // are late must stay readable). A guest who is only
  // waiting is already marked by the reply-time badge, so the card itself stays calm.
  const late = !!lead.sla_breached;
  // Heat (owner, 28 Nov 2026): the card's soft tint says how recently the guest reached us; the word sits beside the name.
  const { data: stages = [] } = usePipelineStages();
  const heat = leadHeat(lead, stages.find(s => s.key === lead.stage_key));

  return (
    <div
      className={cn("haip-card cursor-pointer space-y-2.5 p-3 transition-shadow duration-150",
        heat && HEAT_CARD[heat], late && "!border-[var(--haip-accent)]")}
      onClick={() => router.push(`/dashboard/leads/${lead.inquiry_id}`)}
    >
      {/* Row 1: Guest name + source icon */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 flex-1 min-w-0">
          <span className="truncate text-[14px] font-semibold" style={{ color: "var(--haip-fg)" }}>
            {lead.display_name}
          </span>
          {!hasPhone && (
            <AlertCircle size={10} style={{ color: "var(--haip-fg-subtle)", flexShrink: 0 }} />
          )}
        </div>
        {heat && <span className="shrink-0 text-[11.5px] font-bold text-[var(--haip-fg-2)]">{HEAT_LABEL[heat]}</span>}
        {/* WhatsApp, Instagram and Call show their icon only (ChannelIcon decides); other sources keep their word */}
        <ChannelIcon channel={src} showLabel className="flex-shrink-0" />
      </div>

      {/* Row 1b: stage dropdown on its own line so it never squeezes the name, sharing it with "last touch" and the
          reply-time badge (they used to take a row of their own further down, making every card one line taller). */}
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
        <StageSelect lead={lead} />
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          <span className="flex items-center gap-1 whitespace-nowrap text-[11.5px]" style={{ color: "var(--haip-fg-subtle)" }}>
            <Clock size={11} />
            {lead.last_touch_at ? timeAgo(lead.last_touch_at) : "—"}
          </span>
          <ContactProgressTag progress={lead.contact_progress} />
          <AutopilotBadge move={lead.autopilot_move} />
          <ValidityBadge validity={lead.validity} />
          {lead.lead_type && lead.lead_type !== "guest" && (
            <span className="whitespace-nowrap rounded-full bg-[var(--haip-surface)] px-1.5 py-0.5 text-[11.5px] font-semibold text-[var(--haip-fg-2)]">{LEAD_TYPE_LABEL[lead.lead_type] ?? lead.lead_type}</span>
          )}
          <NeedsFollowupBadge reason={lead.needs_agent_followup_reason} />
          <ResponseTimeBadge seconds={lead.response_time_seconds} status={lead.response_time_status} />
        </div>
      </div>

      {/* Row 2: Occasion + group type pills, then AI tags (at most 3 shown) */}
      {(lead.occasion || lead.group_type || (lead.tags?.length ?? 0) > 0) && (
        <div className="flex items-center gap-1 flex-wrap">
          {lead.occasion && <Pill label={lead.occasion} />}
          {lead.group_type && lead.group_type !== lead.occasion && (
            <Pill label={lead.group_type} />
          )}
          {(lead.tags ?? [])
            .filter(t => t.toLowerCase() !== lead.occasion?.toLowerCase() && t.toLowerCase() !== lead.group_type?.toLowerCase())
            .slice(0, 3)
            .map(t => <Pill key={t} label={t} />)}
        </div>
      )}

      {/* Row 3: Property name + budget */}
      {(property || budgetLabel) && (
        <p className="text-xs truncate" style={{ color: "var(--haip-fg-subtle)" }}>
          {property ?? ""}
          {property && budgetLabel ? " · " : ""}
          {budgetLabel ?? ""}
        </p>
      )}

      {/* Row 3b: Check-in / check-out dates, only when at least one is set */}
      {(checkInLabel || checkOutLabel) && (
        <p className="text-xs flex items-center gap-1" style={{ color: "var(--haip-fg-subtle)" }}>
          <Calendar size={10} className="flex-shrink-0" />
          {checkInLabel ?? "?"}
          {checkInLabel && checkOutLabel ? " – " : ""}
          {checkOutLabel ?? ""}
        </p>
      )}

      {/* Row 3c: the latest quote -- amount, how it reached the guest, until when it holds */}
      {lead.latest_quote && (
        <p className="text-xs truncate tabular-nums" style={{ color: "var(--haip-fg-2)" }}>
          Quote ₹{Number(lead.latest_quote.amount).toLocaleString("en-IN")} · {lead.latest_quote.how}
          {lead.latest_quote.valid_until_text && lead.latest_quote.status !== "accepted" ? ` · valid till ${lead.latest_quote.valid_until_text}` : ""}
        </p>
      )}

      {/* Row 4: Completeness bar */}
      <CompletenessBar pct={lead.profile_completeness_pct} />

      {/* Row 6: Assigned agent — AI summary intentionally removed from this
          card (kept on the lead detail page); the card now stays scoped to
          source/name/dates/budget the agent needs at a glance. */}
      <div className="flex items-center justify-between gap-1.5 pt-0.5" style={{ borderTop: "1px solid var(--haip-border)" }}>
        {lead.assigned_agent_name ? (
          <>
            <AgentAvatar name={lead.assigned_agent_name} photoUrl={lead.assigned_agent_avatar_url} />
            <span className="flex-1 truncate text-xs" style={{ color: "var(--haip-fg-subtle)" }}>
              {lead.assigned_agent_name}
            </span>
          </>
        ) : (
          <>
            <span className="text-xs font-semibold text-[var(--haip-accent-ink)]">Unassigned</span>
            <AssignToMeButton lead={lead} />
          </>
        )}
        <SendQuoteButton variant="link" label="Quote" className="min-h-11 text-xs sm:min-h-0 sm:text-[11px]"
          args={{ inquiryId: lead.inquiry_id, from: "leads", name: lead.display_name }} />
      </div>

      {/* Row 7: pending AI draft — one-click send */}
      {lead.pending_draft && (
        <div
          className="lx-draft-card flex items-center justify-between gap-2 px-2 py-1.5"
          onClick={e => e.stopPropagation()}
        >
          <p className="text-xs sm:text-[11.5px] truncate flex-1" style={{ color: "var(--haip-fg-2)" }} title={lead.pending_draft.preview}>
            {lead.pending_draft.preview}
          </p>
          <button
            type="button"
            onClick={() => approveAndSend.mutate({
              conversationId: lead.pending_draft!.conversation_id,
              messageId: lead.pending_draft!.message_id,
            })}
            disabled={approveAndSend.isPending}
            className="lx-draft-send-btn inline-flex items-center gap-1 px-3 sm:px-2 min-h-11 sm:min-h-0 py-1 text-xs sm:text-[11.5px] font-semibold flex-shrink-0 transition-colors disabled:opacity-60"
          >
            {approveAndSend.isPending ? <Loader2 size={10} className="animate-spin" /> : <MessageSquare size={10} />}
            Send
          </button>
        </div>
      )}
    </div>
  );
}
