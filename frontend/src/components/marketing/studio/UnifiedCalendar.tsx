"use client";
// Unified Cross-Channel Calendar (GET /marketing/studio/calendar/all):
// Displays Instagram posts/reels, Facebook posts, Google Business Profile posts, WhatsApp campaigns,
// and Creator barter stays together with channel filters, quick approval actions, and the IG Automation Health Strip.
import Link from "next/link";
import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useSession } from "next-auth/react";
import api from "@/lib/api";
import { useCan } from "@/lib/access";
import { useToast } from "@/components/ui/toast";
import { Skeleton } from "@/components/ui/skeleton";
import { Card, CardBody, CardHeader, EmptyState, ErrorState, StatusPill, type Tone } from "@/components/ui/kit";
import { ContentDrawer } from "./ContentDrawer";
import { IgHealthStrip } from "./IgHealthStrip";
import { STUDIO, btn, btnPrimary, day, studioError } from "./types";

type ChannelKey = "all" | "instagram" | "facebook" | "google" | "whatsapp" | "creator";

export interface CalendarEvent {
  id: string;
  source_id: string;
  channel: string;
  kind: string;
  title: string;
  date: string;
  end_date?: string | null;
  at?: string | null;
  status: string;
  subtitle: string;
  item_id: string | null;
  version_id: string | null;
  created_by: string | null;
  permalink?: string | null;
  link?: string | null;
}

const CHANNELS: { key: ChannelKey; label: string }[] = [
  { key: "all", label: "All channels" },
  { key: "instagram", label: "Instagram" },
  { key: "facebook", label: "Facebook" },
  { key: "google", label: "GBP" },
  { key: "whatsapp", label: "WhatsApp" },
  { key: "creator", label: "Creator stays" },
];

const CHANNEL_LABEL: Record<string, string> = {
  instagram: "Instagram",
  facebook: "Facebook",
  google: "GBP",
  whatsapp: "WhatsApp",
  creator: "Creator stay",
};

const STATUS_TONE: Record<string, Tone> = {
  published: "success",
  delivered: "success",
  approved: "success",
  booked: "success",
  scheduled: "info",
  publishing: "info",
  in_review: "warning",
  requested: "warning",
  failed: "danger",
  rejected: "danger",
  draft: "neutral",
};

export function UnifiedCalendar() {
  const qc = useQueryClient();
  const { toast } = useToast();
  const { data: session } = useSession();
  const can = useCan();
  const canApprove = can("marketing.approve");
  const me = session?.user?.id;
  const role = session?.user?.role;

  const [channel, setChannel] = useState<ChannelKey>("all");
  const [view, setView] = useState<"agenda" | "month">("agenda");
  const [openId, setOpenId] = useState<string | null>(null);

  const q = useQuery<{ from_date: string; to_date: string; events: CalendarEvent[] }>({
    queryKey: ["studio-calendar-all"],
    queryFn: () => api.get(`${STUDIO}/calendar/all`).then(r => r.data),
  });

  const approve = useMutation({
    mutationFn: (ev: CalendarEvent) =>
      api.post(`${STUDIO}/content/${ev.item_id}/approve`, { version_id: ev.version_id }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["studio-calendar-all"] });
      qc.invalidateQueries({ queryKey: ["studio-approvals"] });
      qc.invalidateQueries({ queryKey: ["studio-content"] });
      toast({ variant: "success", title: "Approved", description: "Ready to schedule from the drawer." });
    },
    onError: e => toast({ variant: "error", title: "Could not approve", description: studioError(e, "Try again.") }),
  });

  const allEvents = q.data?.events ?? [];
  const filtered = useMemo(
    () => (channel === "all" ? allEvents : allEvents.filter(e => e.channel === channel)),
    [allEvents, channel],
  );

  const counts = useMemo(() => {
    const map: Record<string, number> = { all: allEvents.length };
    for (const e of allEvents) map[e.channel] = (map[e.channel] ?? 0) + 1;
    return map;
  }, [allEvents]);

  const byDate = useMemo(() => {
    const groups = new Map<string, CalendarEvent[]>();
    for (const ev of filtered) {
      const list = groups.get(ev.date) ?? [];
      list.push(ev);
      groups.set(ev.date, list);
    }
    return Array.from(groups.entries()).sort(([a], [b]) => (a < b ? -1 : 1));
  }, [filtered]);

  return (
    <div className="space-y-4">
      <IgHealthStrip />

      <Card>
        <CardHeader
          title="Cross-channel calendar"
          description="Instagram, Facebook, Google Business Profile, WhatsApp campaigns, and creator stays in one schedule."
          actions={
            <div className="flex gap-1 rounded-full border border-[var(--haip-border)] bg-[var(--haip-surface)] p-0.5">
              {(["agenda", "month"] as const).map(v => (
                <button
                  key={v}
                  type="button"
                  onClick={() => setView(v)}
                  className={`min-h-11 rounded-full px-3 text-xs font-semibold capitalize sm:min-h-8 ${
                    view === v ? "bg-[var(--haip-card)] text-[var(--haip-fg)] shadow-sm" : "text-[var(--haip-fg-muted)]"
                  }`}
                >
                  {v}
                </button>
              ))}
            </div>
          }
        />
        <CardBody className="space-y-4">
          <div className="flex flex-wrap gap-2" role="group" aria-label="Filter calendar by channel">
            {CHANNELS.map(c => {
              const active = channel === c.key;
              return (
                <button
                  key={c.key}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setChannel(c.key)}
                  className={`inline-flex min-h-11 items-center gap-1.5 rounded-full border px-3 text-xs font-semibold transition sm:min-h-9 ${
                    active
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-[var(--haip-border)] bg-[var(--haip-card)] text-[var(--haip-fg-2)] hover:bg-[var(--haip-surface)]"
                  }`}
                >
                  <span>{c.label}</span>
                  <span className={`tabular-nums ${active ? "opacity-85" : "text-[var(--haip-fg-subtle)]"}`}>
                    {counts[c.key] ?? 0}
                  </span>
                </button>
              );
            })}
          </div>

          {q.isLoading ? (
            <Skeleton className="h-44 w-full" />
          ) : q.isError ? (
            <ErrorState
              inline
              title="Couldn't load the calendar"
              detail={studioError(q.error, "Try again.")}
              onRetry={() => q.refetch()}
              retrying={q.isFetching}
            />
          ) : !filtered.length ? (
            <EmptyState
              title="Nothing scheduled for this filter"
              hint="Posts, WhatsApp campaigns, and creator stays appear here automatically once created or scheduled."
            />
          ) : view === "month" ? (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {byDate.map(([d, items]) => (
                <div key={d} className="rounded-xl border border-[var(--haip-border)] bg-[var(--haip-card)] p-3">
                  <p className="mb-2 text-xs font-bold uppercase tracking-wide text-[var(--haip-fg-2)]">{day(d)}</p>
                  <ul className="space-y-2">
                    {items.map(ev => (
                      <li key={ev.id} className="rounded-lg bg-[var(--haip-surface)] p-2 text-xs">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <StatusPill tone="brand">{CHANNEL_LABEL[ev.channel] ?? ev.channel}</StatusPill>
                          <StatusPill tone={STATUS_TONE[ev.status] ?? "neutral"}>{ev.status.replace(/_/g, " ")}</StatusPill>
                        </div>
                        <p className="mt-1 font-semibold text-[var(--haip-fg)]">{ev.title}</p>
                        <div className="mt-1.5 flex flex-wrap gap-1.5">
                          {ev.item_id && (
                            <button type="button" className="font-semibold text-primary underline-offset-2 hover:underline" onClick={() => setOpenId(ev.item_id)}>
                              Open
                            </button>
                          )}
                          {ev.link && (
                            <Link href={ev.link} className="font-semibold text-primary underline-offset-2 hover:underline">
                              Manage
                            </Link>
                          )}
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          ) : (
            <ol className="divide-y divide-[var(--haip-border)] rounded-xl border border-[var(--haip-border)]">
              {filtered.map(ev => {
                const ownVersion = ev.created_by === me && role !== "owner";
                const canQuickApprove = ev.status === "in_review" && !!ev.item_id && !!ev.version_id && canApprove && !ownVersion;
                return (
                  <li key={ev.id} className="flex flex-col gap-3 p-3.5 sm:flex-row sm:items-center sm:justify-between">
                    <div className="flex min-w-0 flex-col gap-1 sm:flex-row sm:items-center sm:gap-4">
                      <span className="w-28 shrink-0 text-sm font-semibold text-[var(--haip-fg)]">{day(ev.date)}</span>
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <StatusPill tone="brand">{CHANNEL_LABEL[ev.channel] ?? ev.channel}</StatusPill>
                          <StatusPill tone={STATUS_TONE[ev.status] ?? "neutral"}>{ev.status.replace(/_/g, " ")}</StatusPill>
                          <span className="text-sm font-semibold text-[var(--haip-fg)]">{ev.title}</span>
                        </div>
                        <p className="text-xs text-[var(--haip-fg-subtle)]">{ev.subtitle}</p>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 sm:shrink-0">
                      {canQuickApprove && (
                        <button
                          type="button"
                          className={btnPrimary}
                          disabled={approve.isPending}
                          onClick={() => approve.mutate(ev)}
                        >
                          Approve
                        </button>
                      )}
                      {ev.item_id && (
                        <button type="button" className={btn} onClick={() => setOpenId(ev.item_id)}>
                          Review
                        </button>
                      )}
                      {ev.link && (
                        <Link href={ev.link} className={btn}>
                          Open
                        </Link>
                      )}
                    </div>
                  </li>
                );
              })}
            </ol>
          )}
        </CardBody>
      </Card>

      <ContentDrawer id={openId} onClose={() => setOpenId(null)} />
    </div>
  );
}
