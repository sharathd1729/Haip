"use client";
// Today's module blocks (spec 5.3): one compact card per module the person works on, each two rows (what it is and its
// period on top, up to three numbers with their labels below) and the whole header opens the page behind it. Every number is
// the server's: the bookings list, Ops today, the Instagram automations overview and the WhatsApp analytics. A number the
// person may not see is left out, never shown as 0; a block that fails says so and offers Try again.
import type { ComponentType, ReactNode } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import api from "@/lib/api";
import { cn } from "@/lib/utils";
import { AlertTriangle, ArrowRight, AtSign, CalendarCheck, Send, Truck } from "@/lib/icons";
import { Skeleton } from "@/components/ui/skeleton";
import { lakh } from "@/components/dashboard/command/owner";
import { PERIOD_PRESETS, type PeriodValue } from "@/components/dashboard/PeriodBar";
import { todayIST, type AgendaList } from "@/lib/bookingAgenda";
import type { OpsToday } from "@/lib/ops";
import { stayDay } from "./blocks";

type FactTone = "plain" | "lead" | "book" | "call" | "danger";
const FACT_TONE: Record<FactTone, string> = {
  plain: "text-[var(--haip-fg)]",
  lead: "text-[var(--haip-dom-lead-ink)]",
  book: "text-[var(--haip-dom-book-ink)]",
  call: "text-[var(--haip-dom-call-ink)]",
  danger: "text-[var(--haip-status-danger-fg)]",
};
// The header chip wears the module's domain colour (leads green, bookings and money coral), neutral otherwise.
const CHIP: Record<"lead" | "book" | "plain", string> = {
  lead: "bg-[var(--haip-dom-lead-bg)] text-[var(--haip-dom-lead-ink)]",
  book: "bg-[var(--haip-dom-book-bg)] text-[var(--haip-dom-book-ink)]",
  plain: "bg-[var(--haip-surface)] text-[var(--haip-fg-2)]",
};

export interface Fact { label: string; value: ReactNode; tone?: FactTone }

function ModuleCard({ icon: Icon, chip = "plain", title, caption, href, facts, note, loading, error, onRetry }: {
  icon: ComponentType<{ size?: number; className?: string }>; chip?: keyof typeof CHIP; title: string; caption: string; href: string;
  facts: Fact[]; note?: { text: string; tone?: "danger" | "plain" } | null; loading: boolean; error: string | null; onRetry: () => void;
}) {
  const warning = !loading && !error && note?.tone === "danger" ? note.text : null;
  return (
    <section aria-label={`${title}, ${caption}`} className="haip-card @container flex min-w-0 flex-col gap-1 px-3.5 py-2">
      <Link href={href} className="group -mx-1 flex min-h-8 items-center gap-2 rounded-lg px-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50">
        <span aria-hidden className={cn("flex size-7 shrink-0 items-center justify-center rounded-[9px]", CHIP[chip])}><Icon size={15} /></span>
        <h2 className={cn("min-w-0 truncate text-[14px] font-bold text-[var(--haip-fg)]", warning && "group-data-[compact]/mods:shrink-0")}>{title}</h2>
        {/* On a crowded phone (data-compact on the grid) a warning takes the caption's place instead of its own line. */}
        <span className={cn("ml-auto shrink-0 text-[12px] font-semibold tabular-nums text-[var(--haip-fg-subtle)]", warning && "group-data-[compact]/mods:hidden")}>{caption}</span>
        {warning && (
          <span className="ml-auto hidden min-w-0 items-center gap-1 text-[12px] font-semibold text-[var(--haip-status-danger-fg)] group-data-[compact]/mods:flex">
            <AlertTriangle size={12} className="shrink-0" aria-hidden /><span className="truncate">{warning}</span>
          </span>
        )}
        <ArrowRight size={14} aria-hidden className="shrink-0 text-primary transition-transform duration-150 group-hover:translate-x-0.5" />
      </Link>
      {loading ? (
        <Skeleton className="h-[38px] rounded-lg" aria-label={`Loading ${title.toLowerCase()}`} />
      ) : error ? (
        <p role="alert" className="flex min-h-[38px] items-center gap-1.5 text-[13px] text-[var(--haip-fg-2)]">
          <span className="min-w-0 flex-1">{error}</span>
          <button type="button" onClick={onRetry} className="min-h-11 shrink-0 cursor-pointer px-1 font-semibold text-primary underline">Try again</button>
        </p>
      ) : (
        <>
          <dl className={cn("grid gap-2", facts.length >= 3 ? "grid-cols-3" : "grid-cols-2")}>
            {facts.map(f => (
              <div key={f.label} className="min-w-0">
                <dt className="truncate text-[11.5px] font-semibold text-[var(--haip-fg-subtle)]">{f.label}</dt>
                <dd className={cn("whitespace-nowrap font-[family-name:var(--font-display)] text-[clamp(16px,6cqi,21px)] font-bold leading-tight tabular-nums", FACT_TONE[f.tone ?? "plain"])}>{f.value}</dd>
              </div>
            ))}
          </dl>
          {note && (
            <p className={cn("flex min-w-0 items-center gap-1.5 text-[12.5px]", note.tone === "danger" ? "font-semibold text-[var(--haip-status-danger-fg)]" : "text-[var(--haip-fg-2)]", "group-data-[compact]/mods:hidden")}>
              {note.tone === "danger" && <AlertTriangle size={13} className="shrink-0" aria-hidden />}
              <span className="truncate">{note.text}</span>
            </p>
          )}
        </>
      )}
    </section>
  );
}

/** What went wrong, in words that fit the cause. 403 here means the endpoint still checks a role name the person lacks. */
export function blockProblem(error: unknown, what: string): string {
  const status = (error as { response?: { status?: number } } | null)?.response?.status;
  if (status === 403) return `Your access doesn't include ${what} yet. Ask the owner.`;
  if (status === 401) return "You've been signed out. Sign in again.";
  return `Couldn't load ${what}.`;
}

const periodName = (p: PeriodValue) => PERIOD_PRESETS.find(x => x.value === p)?.label ?? "";

// ── Stays today (bookings) ──────────────────────────────────────────────────────────────────────────────────

export function useStaysToday(enabled: boolean) {
  const today = todayIST();
  return useQuery<AgendaList>({
    queryKey: ["bookings", "today-stays", today],
    queryFn: () => api.get("/bookings", { params: { date_from: today, date_to: today, sort: "check_in_asc", per_page: 100, page: 1 } }).then(r => r.data),
    enabled,
    staleTime: 60_000,
  });
}

export function StaysCard({ many, Many, money }: { many: string; Many: string; money: boolean }) {
  const q = useStaysToday(true);
  const d = stayDay(q.data?.data ?? [], todayIST());
  const facts: Fact[] = [
    { label: "Arriving", value: d.arriving, tone: "book" },
    { label: "Leaving", value: d.leaving, tone: "book" },
    money ? { label: "To collect", value: lakh(d.due), tone: d.due > 0 ? "danger" : "plain" } : { label: "Staying", value: d.staying, tone: "book" },
  ];
  return (
    <ModuleCard icon={CalendarCheck} chip="book" title={`${Many} today`} caption="Today" href="/dashboard/bookings"
      facts={facts} loading={q.isPending} error={q.isError ? blockProblem(q.error, `today's ${many}`) : null} onRetry={() => q.refetch()}
      note={money && d.dueCount > 0 ? { text: `${d.dueCount} with money still owed`, tone: "plain" } : null} />
  );
}

// ── Operations ──────────────────────────────────────────────────────────────────────────────────────────────

export function OpsCard({ files }: { files: string }) {
  const q = useQuery<OpsToday>({
    queryKey: ["ops-today"],   // same key as the Ops today page, so both agree
    queryFn: () => api.get("/ops/files/today").then(r => r.data),
    staleTime: 15_000,
    refetchInterval: 60_000,
  });
  const needs = q.data?.needs ?? [];
  const red = needs.filter(n => n.level === "red").length;
  const top = needs.find(n => n.level === "red") ?? needs[0];
  return (
    <ModuleCard icon={Truck} title="Operations" caption="Today and tomorrow" href="/dashboard/ops"
      facts={[
        { label: "Need you", value: needs.length, tone: needs.length ? "danger" : "plain" },
        { label: "Right now", value: red, tone: red ? "danger" : "plain" },
        { label: files, value: q.data?.day.length ?? 0 },
      ]}
      note={q.data ? (top ? { text: `${top.unit}: ${top.title}`, tone: top.level === "red" ? "danger" : "plain" } : { text: "All on track. Nothing needs you." }) : null}
      loading={q.isPending} error={q.isError ? blockProblem(q.error, "operations") : null} onRetry={() => q.refetch()} />
  );
}

// ── Instagram automations ───────────────────────────────────────────────────────────────────────────────────

interface IgOverview {
  kpis: { comments_answered: number; dms_sent: number; leads: number };
  alerts: { kind: string; count: number }[];
}

export function InstagramCard({ period }: { period: PeriodValue }) {
  const q = useQuery<IgOverview>({
    queryKey: ["ig-automation-overview", period],
    queryFn: () => api.get("/instagram/automations/overview", { params: { period } }).then(r => r.data),
    staleTime: 60_000,
  });
  const k = q.data?.kpis;
  const failed = q.data?.alerts.find(a => a.kind === "sends_failed")?.count ?? 0;
  return (
    <ModuleCard icon={AtSign} chip="lead" title="Instagram automations" caption={periodName(period)} href="/dashboard/instagram-automations"
      facts={[
        { label: "Answered", value: k?.comments_answered ?? 0 },
        { label: "DMs sent", value: k?.dms_sent ?? 0 },
        { label: "New leads", value: k?.leads ?? 0, tone: "lead" },
      ]}
      note={failed > 0 ? { text: `${failed} DM${failed === 1 ? "" : "s"} failed to send`, tone: "danger" } : null}
      loading={q.isPending} error={q.isError ? blockProblem(q.error, "Instagram automations") : null} onRetry={() => q.refetch()} />
  );
}

// ── WhatsApp campaigns ──────────────────────────────────────────────────────────────────────────────────────

interface WaAnalytics {
  totals: { sent: number; read_rate: number | null; failed: number };
  running: unknown[];
  health: { templates: Record<string, number> };
}

export function CampaignsCard() {
  // The analytics endpoint counts whole days back from today; 7 days is its shortest honest window for "how it went".
  const q = useQuery<WaAnalytics>({
    queryKey: ["messaging-analytics", 7],
    queryFn: () => api.get("/messaging/analytics", { params: { days: 7 } }).then(r => r.data),
    staleTime: 5 * 60_000,
  });
  const t = q.data?.totals;
  const rejected = q.data?.health.templates.rejected ?? 0;
  const pending = q.data?.health.templates.pending ?? 0;
  const running = q.data?.running.length ?? 0;
  const note = !q.data ? null
    : rejected > 0 ? { text: `${rejected} template${rejected === 1 ? "" : "s"} rejected by Meta`, tone: "danger" as const }
    : pending > 0 ? { text: `${pending} template${pending === 1 ? "" : "s"} waiting for Meta approval` }
    : running > 0 ? { text: `${running} campaign${running === 1 ? "" : "s"} sending now` }
    : t && t.sent === 0 ? { text: "No campaign messages sent in the last 7 days." } : null;
  return (
    <ModuleCard icon={Send} title="WhatsApp campaigns" caption="Last 7 days" href="/dashboard/messaging/campaigns"
      facts={[
        { label: "Sent", value: t?.sent ?? 0 },
        { label: "Read", value: t?.read_rate == null ? "None" : `${Math.round(t.read_rate)}%` },
        { label: "Failed", value: t?.failed ?? 0, tone: t?.failed ? "danger" : "plain" },
      ]}
      note={note} loading={q.isPending} error={q.isError ? blockProblem(q.error, "WhatsApp campaigns") : null} onRetry={() => q.refetch()} />
  );
}
