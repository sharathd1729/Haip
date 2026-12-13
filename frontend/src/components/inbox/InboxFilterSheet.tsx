"use client";
// Phone Inbox filters in one bottom sheet (phone rule, 28 Nov 2026; look = the Inbox mockup's Filters sheet,
// claude.ai/artifact/QWAms1yEpabvrc65PMGSZZ, 13 Dec 2026): the folder first, then inside Needs you "Only drafts waiting for
// you", whose chats, channel, lead stage, heat, chat label and saved views as 44px pill chips; footer Clear + Show N chats.
// Same filter shape as the desktop panel (InboxFilterPanel). Stages come from the workspace's own pipeline, never a fixed list.
import type { ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import api from "@/lib/api";
import { BookmarkIcon, Check, SlidersHorizontal } from "@/lib/icons";
import { cn } from "@/lib/utils";
import { BottomSheet } from "@/components/ui/kit";
import { usePipelineStages } from "@/hooks/usePipelineStages";
import { NO_FILTERS, activeFilterCount, type Heat, type InboxFilters, type InboxFolder } from "@/components/inbox/folders";
import { SwitchTrack, eyebrow, mitem, pbtn, sbtn } from "@/components/inbox/inboxUi";

/** Channels a chat can be on. Personal WhatsApp is its own folder, so it is not offered here. */
const CHANNELS = [
  { value: "", label: "All" }, { value: "whatsapp", label: "WhatsApp" }, { value: "instagram", label: "Instagram" },
  { value: "voice", label: "Calls" }, { value: "facebook", label: "Facebook" }, { value: "webchat", label: "Web" }, { value: "email", label: "Email" },
];
const HEAT: { value: Heat; label: string }[] = [
  { value: "", label: "Any" }, { value: "hot", label: "Hot" }, { value: "warm", label: "Warm" }, { value: "cold", label: "Cold" },
];

function Group({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div role="radiogroup" aria-label={label}>
      <p className={cn(eyebrow, "mb-2 text-[12.5px]")}>{label}{hint && <span className="font-semibold normal-case tracking-normal"> · {hint}</span>}</p>
      <div className="flex flex-wrap gap-2">{children}</div>
    </div>
  );
}

function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" role="radio" aria-checked={on} onClick={onClick}
      className={cn("h-11 max-w-full shrink-0 cursor-pointer truncate rounded-full border px-3.5 text-[14px] font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary",
        on ? "border-primary bg-primary text-primary-foreground" : "border-[var(--haip-border)] bg-card text-[var(--haip-fg)] active:bg-muted")}>
      {children}
    </button>
  );
}

export function InboxFilterSheet({ open, onOpenChange, folder, value, onChange, shownCount, approvalCount, folderPicker, label = "", onLabel,
  savedViews = [], activeView = null, onView }: {
  open: boolean; onOpenChange: (o: boolean) => void; folder: InboxFolder;
  value: InboxFilters; onChange: (f: InboxFilters) => void;
  /** How many chats the current choice shows, when known (undefined while more pages could still load). */
  shownCount?: number;
  approvalCount?: number;
  /** The folder choice, shown first (desktop has tabs instead). */
  folderPicker?: ReactNode;
  /** Chat label filter (GET /conversations/labels for the choices). */
  label?: string; onLabel?: (v: string) => void;
  /** The workspace's saved inbox views (never created here). */
  savedViews?: { id: string; name: string }[]; activeView?: string | null; onView?: (id: string) => void;
}) {
  const stagesQ = usePipelineStages();
  const labelsQ = useQuery<{ label: string; count: number }[]>({
    queryKey: ["conversations", "labels"],
    queryFn: () => api.get("/conversations/labels").then(r => r.data),
    staleTime: 60_000,
    enabled: open && !!onLabel,
  });
  const set = (patch: Partial<InboxFilters>) => onChange({ ...value, ...patch });
  const nOn = activeFilterCount(value, folder) + (label ? 1 : 0);
  const stages = stagesQ.data ?? [];
  const labels = labelsQ.data ?? [];
  const calls = folder === "calls";
  const big = "h-[46px] text-[15px] rounded-xl";

  return (
    <BottomSheet open={open} onOpenChange={onOpenChange} title={calls ? "Inbox" : "Filters"}
      footer={calls ? (
        <button type="button" onClick={() => onOpenChange(false)} className={cn(pbtn, big, "w-full")}>Show calls</button>
      ) : (
        <div className="flex gap-2">
          <button type="button" disabled={!nOn} onClick={() => { onChange(NO_FILTERS); onLabel?.(""); }} className={cn(sbtn, big, "flex-1")}>Clear</button>
          <button type="button" onClick={() => onOpenChange(false)} className={cn(pbtn, big, "flex-[2]")}>
            {shownCount == null ? "Show chats" : `Show ${shownCount} ${shownCount === 1 ? "chat" : "chats"}`}
          </button>
        </div>
      )}>
      <div className="flex flex-col gap-4">
        {folderPicker}
        {!calls && <>
          {folder === "needs_you" && (
            <button type="button" role="switch" aria-checked={value.needsApproval} onClick={() => set({ needsApproval: !value.needsApproval })}
              className="flex min-h-12 cursor-pointer items-center gap-2.5 rounded-xl border border-[var(--haip-border)] bg-[var(--haip-app-bg)] px-3.5 py-2 text-left text-[15px] font-semibold text-[var(--haip-fg)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
              <span className="grid flex-1">
                <span>Only drafts waiting for you{approvalCount ? <span className="font-normal text-[var(--haip-fg-subtle)]"> · {approvalCount}</span> : null}</span>
                <span className="text-[12.5px] font-normal text-[var(--haip-fg-subtle)]">Replies HAIP wrote and held for a person</span>
              </span>
              <SwitchTrack on={value.needsApproval} />
            </button>
          )}
          <Group label="Whose chats">
            {([["", "Everyone"], ["mine", "Mine"], ["unassigned", "Nobody’s"]] as const).map(([v, l]) => (
              <Chip key={v} on={value.owner === v} onClick={() => set({ owner: v })}>{l}</Chip>
            ))}
          </Group>
          {folder !== "my_whatsapp" && (
            <Group label="Channel">
              {CHANNELS.map(c => <Chip key={c.value} on={value.channel === c.value} onClick={() => set({ channel: c.value })}>{c.label}</Chip>)}
            </Group>
          )}
          <Group label="Lead stage">
            <Chip on={!value.stageId} onClick={() => set({ stageId: "" })}>Any</Chip>
            {stages.map(s => <Chip key={s.id} on={value.stageId === s.id} onClick={() => set({ stageId: s.id })}>{s.label}</Chip>)}
            {stagesQ.isLoading && <span className="self-center text-[13.5px] text-[var(--haip-fg-subtle)]">Loading your stages…</span>}
            {stagesQ.isError && <span role="alert" className="self-center text-[13.5px] text-[var(--haip-status-danger-fg)]">Couldn’t load your stages. Close and open filters to try again.</span>}
          </Group>
          <Group label="Heat" hint="guest’s last message">
            {HEAT.map(h => <Chip key={h.value} on={value.heat === h.value} onClick={() => set({ heat: h.value })}>{h.label}</Chip>)}
          </Group>
          {onLabel && (labels.length > 0 || label) && (
            <Group label="Labels">
              <Chip on={!label} onClick={() => onLabel("")}>Any</Chip>
              {labels.map(l => <Chip key={l.label} on={label === l.label} onClick={() => onLabel(label === l.label ? "" : l.label)}>{l.label} · {l.count}</Chip>)}
            </Group>
          )}
          {onView && savedViews.length > 0 && (
            <div>
              <p className={cn(eyebrow, "mb-2 text-[12.5px]")}>Saved views</p>
              <div className="grid gap-2">
                {savedViews.map(v => (
                  <button key={v.id} type="button" aria-pressed={activeView === v.id} onClick={() => onView(v.id)}
                    className={cn(mitem, "min-h-12 border border-[var(--haip-border)] text-[15px]", activeView === v.id && "border-primary bg-[var(--haip-status-info-bg)]")}>
                    <BookmarkIcon size={16} aria-hidden /><span className="flex-1 truncate">{v.name}</span>
                    {activeView === v.id && <Check size={16} aria-hidden className="text-[var(--haip-status-info-fg)]" />}
                  </button>
                ))}
              </div>
            </div>
          )}
        </>}
      </div>
    </BottomSheet>
  );
}

/** The filter button beside the search: one icon, its badge counts what is on. */
export function FilterButton({ count, onClick }: { count: number; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} aria-label={count ? `Filters, ${count} on` : "Filters"}
      className="relative flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-[var(--haip-border)] bg-[var(--haip-card)] text-[var(--haip-fg-2)] active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50 md:size-10">
      <SlidersHorizontal size={18} aria-hidden />
      {count > 0 && <span aria-hidden className="absolute -right-1 -top-1 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-primary px-1 text-[11px] font-bold tabular-nums text-primary-foreground">{count}</span>}
    </button>
  );
}
