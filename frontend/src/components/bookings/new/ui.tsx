"use client";
// Pieces shared by the new-booking sections: the numbered section card (number -> tick or "!"), the problem / warning notes and
// the radio-style option row. Colours come from tokens only; 44px touch targets on phones.
import type { ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import api from "@/lib/api";
import type { PipelineStage } from "@/components/leads/lead-page/types";
import { Check, ChevronDown, Pencil } from "@/lib/icons";
import { cn } from "@/lib/utils";
import type { SectionMark } from "./helpers";

function Mark({ id, n, mark, open }: { id: string; n: number; mark: SectionMark; open: boolean }) {
  return (
    <span data-testid={`mark-${id}`} data-mark={mark} aria-label={mark === "ok" ? "Done" : mark === "bad" ? "Needs fixing" : `Step ${n}`}
      className={cn("grid size-6 shrink-0 place-items-center rounded-full text-[12px] font-extrabold",
        mark === "ok" && "bg-[var(--haip-status-success-bg)] text-[var(--haip-status-success-fg)]",
        mark === "bad" && "bg-[var(--haip-status-danger-bg)] text-[var(--haip-status-danger-fg)]",
        mark === "todo" && (open ? "bg-primary text-primary-foreground" : "bg-[var(--haip-status-warning-bg)] text-[var(--haip-status-warning-fg)]"))}>
      {mark === "ok" ? <Check size={14} aria-hidden /> : mark === "bad" ? "!" : n}
    </span>
  );
}

/** The steps as one card: a step that is not open folds to a single line (its mark, its name, what it holds), so the open
 *  step gets the screen (owner, 28 Nov 2026: one glance, minimum scroll). Tap a folded line to open it. */
export function StepList({ children }: { children: ReactNode }) {
  return <div className="haip-card divide-y divide-[var(--haip-border)] overflow-hidden">{children}</div>;
}

export function StepRow({ id, n, title, mark, summary, open, onOpen, children }: {
  id: string; n: number; title: string; mark: SectionMark; summary?: ReactNode; open: boolean; onOpen: () => void; children: ReactNode;
}) {
  if (!open) {
    return (
      <button type="button" id={id} onClick={onOpen} aria-expanded={false} aria-label={`${title}: open this step`}
        className="flex min-h-11 w-full scroll-mt-4 cursor-pointer items-center gap-2.5 px-3 py-1.5 text-left active:bg-[var(--haip-surface)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary/50">
        <Mark id={id} n={n} mark={mark} open={false} />
        <span className="shrink-0 text-[14px] font-bold text-[var(--haip-fg)]">{title}</span>
        <span className={cn("min-w-0 flex-1 truncate text-right text-[13px]", mark === "ok" ? "text-[var(--haip-fg-subtle)]" : "font-semibold text-[var(--haip-status-warning-fg)]")}>{summary}</span>
        {mark === "ok" ? <Pencil size={14} aria-hidden className="shrink-0 text-[var(--haip-fg-subtle)]" /> : <ChevronDown size={16} aria-hidden className="shrink-0 text-[var(--haip-fg-subtle)]" />}
      </button>
    );
  }
  return (
    <section id={id} aria-label={title} className="scroll-mt-4 space-y-3 px-3 pb-3 pt-2">
      <div className="flex min-h-9 items-center gap-2.5">
        <Mark id={id} n={n} mark={mark} open />
        <h2 className="min-w-0 flex-1 font-[family-name:var(--font-display)] text-[17px] font-semibold tracking-[-0.01em] text-[var(--haip-fg)]">{title}</h2>
      </div>
      {children}
    </section>
  );
}

const NOTE = {
  bad: "bg-[var(--haip-status-danger-bg)] text-[var(--haip-status-danger-fg)]",
  warn: "bg-[var(--haip-status-warning-bg)] text-[var(--haip-status-warning-fg)]",
  ok: "bg-[var(--haip-status-success-bg)] text-[var(--haip-status-success-fg)]",
  info: "bg-[var(--haip-status-info-bg)] text-[var(--haip-status-info-fg)]",
} as const;

export function Note({ tone, children, actions }: { tone: keyof typeof NOTE; children: ReactNode; actions?: ReactNode }) {
  return (
    <div role={tone === "bad" ? "alert" : tone === "warn" ? "status" : undefined} className={cn("grid gap-2 rounded-xl px-3 py-2.5 text-[14px]", NOTE[tone])}>
      <div className="min-w-0">{children}</div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

/** One note for a list of messages: a sentence for one, a bullet list for several. */
export function Messages({ tone, items }: { tone: "bad" | "warn"; items: { message: string }[] }) {
  if (!items.length) return null;
  return (
    <Note tone={tone}>
      {items.length === 1 ? <span>{items[0].message}</span>
        : <ul className="grid list-disc gap-0.5 pl-4">{items.map(i => <li key={i.message}>{i.message}</li>)}</ul>}
    </Note>
  );
}

export function Opt({ on, onClick, title, sub, right, disabled, testId }: {
  on: boolean; onClick?: () => void; title: ReactNode; sub?: ReactNode; right?: ReactNode; disabled?: boolean; testId?: string;
}) {
  return (
    <button type="button" role="radio" aria-checked={on} onClick={onClick} disabled={disabled} data-testid={testId}
      className={cn("flex min-h-[52px] w-full items-center justify-between gap-2.5 rounded-xl border px-3 py-2 text-left text-[14.5px]",
        on ? "border-primary bg-[var(--haip-primary-tint)] shadow-[inset_0_0_0_1px_var(--primary)]" : "border-[var(--haip-border)] bg-[var(--haip-card)]",
        disabled && "opacity-60")}>
      <span aria-hidden className={cn("grid size-5 shrink-0 place-items-center rounded-full border-2", on ? "border-primary" : "border-[var(--haip-border-strong)]")}>
        {on && <span className="size-2.5 rounded-full bg-primary" />}
      </span>
      <span className="grid min-w-0 flex-1 gap-px">
        <b className="font-semibold">{title}</b>
        {sub && <span className="text-[12.5px] text-[var(--haip-fg-subtle)]">{sub}</span>}
      </span>
      {right}
    </button>
  );
}

export const HINT = "text-[13px] text-[var(--haip-fg-subtle)]";

/** The name of the client's own "won" stage (pipeline_stages, never a fixed word); null until the stages have loaded. */
export function useWonLabel(): string | null {
  const { data } = useQuery<PipelineStage[]>({ queryKey: ["pipeline-stages"], queryFn: () => api.get("/pipeline-stages").then(r => r.data), staleTime: 5 * 60_000 });
  return (Array.isArray(data) ? data.find(s => s.is_closed_won)?.label : null) ?? null;
}
