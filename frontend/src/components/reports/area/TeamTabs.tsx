"use client";
// Reports > Calls & team and AI Concierge (GET /reports/area/calls | concierge). Calls wear blue (owner, 28 Nov 2026).
// The scorecard is every agent's row for managers; anyone else sees only their own row and where they rank.
import Link from "next/link";
import { Award, BookOpen, Clock, Inbox, MessageSquare, PauseCircle, Phone, PhoneCall, PhoneIncoming, PhoneMissed, Star, Timer, Users } from "@/lib/icons";
import { LeadsActivityPanel } from "@/components/reports/LeadsActivityPanel";
import { TargetsPanel } from "@/components/reports/TargetsPanel";
import { BarList, ExportButton, Section, TabState, TileGrid, periodLabel, type Metric, type Period } from "./shared";
import { useArea } from "./useArea";

const prevOf = (p: Period) => periodLabel(p.previous.from, p.previous.to);

type Num = number | null;
interface AgentRow {
  agent_id: string | null; name: string; href: string;
  leads: number; bookings: Num; calls_answered: number; calls_missed: number; messages_sent: number;
  followups_completed: number; avg_call_score: Num;
  previous: Partial<Record<"leads" | "bookings" | "calls_answered" | "calls_missed" | "messages_sent" | "followups_completed" | "avg_call_score", Num>>;
}
interface CallsData {
  period: Period; scope: string; metrics: Metric[]; export: string;
  scorecard: { rows: AgentRow[]; rank_by: "bookings" | "leads"; scope: "workspace" | "own"; rank?: number | null; of?: number };
  coaching: { call_id: string; at: string | null; score: number; agent: string; guest: string; href: string }[] | null;
}

const COLS: { k: keyof AgentRow["previous"]; label: string; qa?: boolean }[] = [
  { k: "leads", label: "Leads" }, { k: "bookings", label: "Bookings" }, { k: "calls_answered", label: "Answered" },
  { k: "calls_missed", label: "Missed" }, { k: "messages_sent", label: "Messages" }, { k: "followups_completed", label: "Follow-ups done" },
  { k: "avg_call_score", label: "QA", qa: true },
];

/** "12" with last period's figure under it, so the comparison sits next to the number. */
function Cell({ v, prev }: { v: Num | undefined; prev: Num | undefined }) {
  return (
    <span className="flex flex-col items-end leading-tight">
      <span className="font-semibold tabular-nums text-[var(--haip-fg)]">{v == null ? "-" : v.toLocaleString("en-IN")}</span>
      <span className="text-[11px] tabular-nums text-[var(--haip-fg-subtle)]">{prev == null ? "" : `was ${prev.toLocaleString("en-IN")}`}</span>
    </span>
  );
}

function Scorecard({ s, qa, prev }: { s: CallsData["scorecard"]; qa: boolean; prev: string }) {
  const cols = COLS.filter(c => (qa || !c.qa) && (c.k !== "bookings" || s.rows.some(r => r.bookings != null)));
  if (!s.rows.length) return <p className="py-6 text-center text-[13px] text-[var(--haip-fg-subtle)]">No activity by anyone in this period.</p>;
  return (
    <>
      {s.scope === "own" && s.rank != null && (
        <p className="mb-2 flex items-center gap-1.5 text-[13.5px] font-semibold text-[var(--haip-dom-call-ink)]">
          <Award size={15} aria-hidden />You are {s.rank} of {s.of} by {s.rank_by}
        </p>
      )}
      {/* Phone: one card per agent. Wider: a table. */}
      <ul className="flex flex-col gap-2 md:hidden">
        {s.rows.map(r => (
          <li key={r.agent_id ?? "none"}>
            <Link href={r.href} className="block rounded-[14px] border border-[var(--haip-dom-call-bd)] bg-[var(--haip-dom-call-bg)] px-3 py-2.5 active:scale-[0.98]">
              <span className="block truncate text-[14px] font-bold text-[var(--haip-fg)]">{r.name}</span>
              <span className="mt-1.5 grid grid-cols-3 gap-x-3 gap-y-1.5 text-[12px] text-[var(--haip-fg-subtle)]">
                {cols.map(c => (
                  <span key={c.k} className="flex flex-col">
                    {c.label}<Cell v={r[c.k] as Num} prev={r.previous[c.k]} />
                  </span>
                ))}
              </span>
            </Link>
          </li>
        ))}
      </ul>
      <div className="hidden overflow-x-auto md:block">
        <table className="w-full text-[13px]">
          <caption className="sr-only">Activity by person, with {prev} underneath each number</caption>
          <thead>
            <tr className="border-b border-[var(--haip-border)] text-left text-[12px] text-[var(--haip-fg-subtle)]">
              <th scope="col" className="py-2 pr-3 font-semibold">Person</th>
              {cols.map(c => <th key={c.k} scope="col" className="px-2 py-2 text-right font-semibold">{c.label}</th>)}
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--haip-border)]">
            {s.rows.map(r => (
              <tr key={r.agent_id ?? "none"} className="[@media(hover:hover)]:hover:bg-[var(--haip-surface)]">
                <th scope="row" className="py-2 pr-3 text-left font-semibold">
                  <Link href={r.href} className="text-[var(--haip-fg)] underline-offset-2 [@media(hover:hover)]:hover:underline">{r.name}</Link>
                </th>
                {cols.map(c => <td key={c.k} className="px-2 py-2"><Cell v={r[c.k] as Num} prev={r.previous[c.k]} /></td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

export function CallsTeamTab({ preset, qa, targets }: { preset: string; qa: boolean; targets: boolean }) {
  const q = useArea<CallsData>("calls", preset);
  const d = q.data;
  return (
    <div className="space-y-3">
      <TabState q={q}>
        {d && (
          <>
            <Section title="Calls" description={`${periodLabel(d.period.from, d.period.to)}${d.scope === "own" ? ", your calls" : ""}`}
              actions={<ExportButton report={d.export} period={d.period} />}>
              <TileGrid metrics={d.metrics} tone="call" prev={prevOf(d.period)} icons={{
                "calls.total": Phone, "calls.answer_rate": PhoneIncoming, "calls.missed": PhoneMissed, "calls.recovered_24h": PhoneCall,
                "calls.talk_time": Clock, "calls.avg_length": Timer, "calls.qa_score": Star, default: Phone }} />
            </Section>
            <Section title={d.scorecard.scope === "own" ? "Your scorecard" : "Team scorecard"}
              description={`${periodLabel(d.period.from, d.period.to)}, with ${prevOf(d.period)} underneath`}
              actions={<ExportButton report="team" period={d.period} />}>
              <Scorecard s={d.scorecard} qa={qa} prev={prevOf(d.period)} />
            </Section>
            {d.coaching && (
              <Section title="Calls to listen to together" description="Lowest QA scores of the period, below 60, worst first"
                actions={<ExportButton report="qa_scores" period={d.period} />}>
                {d.coaching.length ? (
                  <ul className="divide-y divide-[var(--haip-border)]">
                    {d.coaching.map(c => (
                      <li key={c.call_id}>
                        <Link href={c.href} className="flex min-h-11 items-center justify-between gap-3 py-2 text-[13.5px] [@media(hover:hover)]:hover:bg-[var(--haip-surface)]">
                          <span className="min-w-0 truncate"><span className="font-semibold text-[var(--haip-fg)]">{c.guest}</span>
                            <span className="text-[var(--haip-fg-subtle)]"> · {c.agent}{c.at ? ` · ${periodLabel(c.at.slice(0, 10), c.at.slice(0, 10))}` : ""}</span></span>
                          <span className="shrink-0 font-bold tabular-nums text-[var(--haip-status-danger-fg)]">{c.score}</span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                ) : <p className="py-6 text-center text-[13px] text-[var(--haip-fg-subtle)]">No call scored below 60 in this period.</p>}
              </Section>
            )}
          </>
        )}
      </TabState>
      {/* Absorbed pages (spec 3.6): targets (money, revenue.read) and the day-by-day activity comparison. */}
      {targets && <Section title="Targets" description="Set a monthly number and track it day by day"><TargetsPanel embedded /></Section>}
      <Section title="Lead activity" description="What each person did, compared with the period before"><LeadsActivityPanel embedded /></Section>
    </div>
  );
}

interface ConciergeData {
  period: Period; metrics: Metric[];
  held_back_reasons: { reason: string; count: number }[];
  knowledge: { id: string; question: string; count: number }[];
  waiting_review: number; expired: number; truncated: boolean; not_available: string[];
}

export function ConciergeTab({ preset }: { preset: string }) {
  const q = useArea<ConciergeData>("concierge", preset);
  const d = q.data;
  return (
    <TabState q={q}>
      {d && (
        <div className="space-y-3">
          <Section title="AI replies" description={`Counted per chat, ${periodLabel(d.period.from, d.period.to)}`}
            actions={<Link href="/dashboard/inbox?ch=ai" className="inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-primary md:min-h-9"><Inbox size={14} aria-hidden />AI chats</Link>}>
            <TileGrid metrics={d.metrics} tone={m => (m.key === "ai.handed_to_person" ? "call" : "lead")} prev={prevOf(d.period)} icons={{
              "ai.involved": MessageSquare, "ai.answered_alone": MessageSquare, "ai.handed_to_person": Users, "ai.unanswered": Clock,
              "ai.held_back": PauseCircle, "ai.kb_entries_used": BookOpen, default: MessageSquare }} />
            <p className="mt-2 text-[12px] text-[var(--haip-fg-subtle)]">
              {d.waiting_review > 0 ? `${d.waiting_review} drafts still wait for a person. ` : ""}
              {d.expired > 0 ? `${d.expired} drafts expired unsent. ` : ""}
              {d.truncated ? "Only the first 20,000 drafts were counted." : ""}
            </p>
          </Section>
          <div className="grid gap-3 lg:grid-cols-2">
            <Section title="Why replies were held back" description="Reasons the AI gave for not sending a draft itself">
              <BarList tone="lead" label="Held-back reasons" empty="The AI held nothing back in this period."
                rows={d.held_back_reasons.map(r => ({ key: r.reason, label: r.reason, value: r.count, href: "/dashboard/inbox?ch=ai", tip: `${r.reason}: ${r.count} drafts` }))} />
            </Section>
            <Section title="Knowledge the AI used most" description="Entries given to the AI for its drafts, since 4 Nov 2026">
              <BarList tone="lead" label="Knowledge entries used" empty="No knowledge entry was used in this period."
                rows={d.knowledge.map(k => ({ key: k.id, label: k.question, value: k.count, href: "/dashboard/settings/knowledge", tip: `${k.question}: used in ${k.count} drafts` }))} />
            </Section>
          </div>
          <Section title="Not measured yet" description="HAIP doesn't record these, so they aren't shown as numbers">
            <ul className="list-disc space-y-1 pl-5 text-[13px] text-[var(--haip-fg-2)]">
              {d.not_available.map(t => <li key={t}>{t}</li>)}
            </ul>
          </Section>
        </div>
      )}
    </TabState>
  );
}

