"use client";
// Parts of the lead page as approved on the design canvas (Dec 2026, "lead page" artboards): the stage track with the time
// spent in each stage, the "Do this now" card, and the plain section card every block of the page sits in. UI only: the
// step comes from lib/leadNextStep.ts, stage moves go through the existing stage sheet (run("stage")).
import Link from "next/link";
import { cn } from "@/lib/utils";
import type { NextStep } from "@/lib/leadNextStep";
import { StepButton, stepButtons, type LeadPerms } from "./LeadDetailsPanel";
import { StageSuggestion, isTriage } from "./PersonBits";
import type { FeedItem, LeadDetail, PipelineStage, RunAction } from "./types";
export { LeadSection } from "./PanelSection";

const HOUR = 3_600_000;
export function spanText(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return "";
  if (ms < HOUR) return `${Math.max(1, Math.round(ms / 60_000))} min`;
  if (ms < 24 * HOUR) return `${Math.round(ms / HOUR)} h`;
  const d = Math.round(ms / (24 * HOUR));
  return `${d} day${d === 1 ? "" : "s"}`;
}

/** Time spent in each stage (by label), from the feed's stage changes; the current stage runs until now. Pure. */
export function stageTimes(items: FeedItem[], currentLabel: string | undefined, startedAt: string | null | undefined, now: number) {
  const moves = items.filter(i => i.kind === "stage" && i.at).sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const spent: Record<string, number> = {};
  const add = (label: string | null | undefined, from: number, to: number) => {
    if (!label || !Number.isFinite(from) || !Number.isFinite(to) || to < from) return;
    spent[label] = (spent[label] ?? 0) + (to - from);
  };
  let label = moves[0]?.from_label ?? currentLabel;
  let since = startedAt ? Date.parse(startedAt) : moves[0] ? Date.parse(moves[0].at) : NaN;
  for (const m of moves) { add(label, since, Date.parse(m.at)); label = m.to_label ?? label; since = Date.parse(m.at); }
  add(label, since, now);
  const inCurrent = Number.isFinite(since) ? now - since : NaN;
  return { spent, inCurrent };
}

/** Every board stage as one segment with its name and the time spent there; the current one is bold. */
export function StageTrack({ stages, lead, items, compact, now = Date.now() }: {
  stages: PipelineStage[]; lead: LeadDetail; items: FeedItem[]; compact?: boolean; now?: number;
}) {
  const board = [...stages].filter(s => !isTriage(s)).sort((a, b) => a.order - b.order);
  const at = board.findIndex(s => s.key === lead.stage_key);
  if (board.length < 2) return null;
  const current = stages.find(s => s.key === lead.stage_key);
  const { spent } = stageTimes(items, current?.label, lead.created_at, now);
  const lost = at >= 0 && board[at].is_closed_lost;
  return (
    <ol aria-label="Stage" className="flex gap-1">
      {board.map((s, i) => {
        const time = spanText(spent[s.label] ?? NaN);
        return (
          <li key={s.key} title={time ? `${s.label}: ${time}` : s.label} aria-current={i === at ? "step" : undefined} className="flex min-w-0 flex-1 flex-col gap-1.5">
            <span className={cn("h-1.5 rounded-full", at >= 0 && i <= at ? (lost ? "bg-[var(--haip-status-danger-fg)]" : "bg-primary") : "bg-[var(--haip-border)]")} />
            {(!compact || i === at) && (
              <span className={cn("truncate text-[12px]", i === at ? "font-bold text-[var(--haip-fg)]" : "text-[var(--haip-fg-subtle)]")}>
                {s.label}{time ? ` · ${time}` : ""}
              </span>
            )}
          </li>
        );
      })}
    </ol>
  );
}

/** "In Active for 3 days": how long the lead has sat in its stage. */
export function inStageFor(lead: LeadDetail, items: FeedItem[], stageLabel: string, now = Date.now()): string {
  const { inCurrent } = stageTimes(items, stageLabel, lead.created_at, now);
  const t = spanText(inCurrent);
  return t ? `In ${stageLabel || "no stage"} for ${t}` : `In ${stageLabel || "no stage"}`;
}

/** The ONE next step, big: what to do, why, its buttons, and the autopilot's stage suggestion under it. */
export function DoThisNow({ step, perms, run, lead, stages, compact }: {
  step: NextStep | null; perms: LeadPerms; run: RunAction; lead: LeadDetail; stages: PipelineStage[]; compact?: boolean;
}) {
  const buttons = step ? stepButtons(step, perms).slice(0, 2) : [];
  const urgent = step?.tone === "urgent";
  return (
    <section aria-label="Do this now" data-testid="next-step-bar"
      className={cn("flex flex-wrap items-center gap-x-[18px] gap-y-3 rounded-2xl px-4 py-4 sm:px-[18px]",
        urgent ? "bg-[var(--haip-accent-light)]" : "bg-[var(--haip-primary-tint)]")}>
      <div className="flex min-w-0 flex-[1_1_320px] flex-col gap-1">
        <span className={cn("text-[12px] font-bold uppercase tracking-[0.06em]", urgent ? "text-[var(--haip-accent-ink)]" : "text-primary")}>Do this now</span>
        <h2 className={cn("font-[family-name:var(--font-display)] font-semibold leading-tight tracking-[-0.01em] text-[var(--haip-fg)]", compact ? "text-[17px]" : "text-[20px]")}>
          {step ? step.title : "Working it out…"}
        </h2>
        {step?.why && <p className="text-[14px] leading-normal text-[var(--haip-fg-2)]">{step.why}</p>}
      </div>
      {(buttons.length > 0 || perms.canQuote) && (
        <div className="flex flex-wrap gap-2">
          {buttons.map((a, i) => <StepButton key={a} action={a} primary={i === 0} run={run} />)}
          {perms.canQuote && (
            <Link href={`/dashboard/itineraries?inquiryId=${encodeURIComponent(lead.inquiry_id)}&guestName=${encodeURIComponent(lead.display_name || "")}`}
              className="inline-flex min-h-11 items-center justify-center whitespace-nowrap rounded-xl border border-[var(--haip-border-strong)] bg-[var(--haip-card)] px-3.5 text-[14px] font-semibold text-[var(--haip-fg-2)] hover:bg-[var(--hover-bg)]">
              Create Quotation
            </Link>
          )}
        </div>
      )}
      <div className="flex-[1_1_100%] empty:hidden"><StageSuggestion lead={lead} stages={stages} run={run} canEdit={perms.canEdit} /></div>
    </section>
  );
}
