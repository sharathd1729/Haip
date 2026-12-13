"use client";
// Desktop filters: a panel inside the chat list (mockup), chips per group. Same filter shape and endpoints as the phone sheet
// (InboxFilterSheet): whose chats, channel, lead stage, heat, chat label, and inside Needs you "Only drafts waiting for you".
// Saved views are the workspace's existing ones (GET /saved-views?scope=inbox); this panel never creates one.
import { useEffect, useRef, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import api from "@/lib/api";
import { cn } from "@/lib/utils";
import { BookmarkIcon, Check, X } from "@/lib/icons";
import { usePipelineStages } from "@/hooks/usePipelineStages";
import { NO_FILTERS, activeFilterCount, type Heat, type InboxFilters, type InboxFolder } from "./folders";
import { SwitchTrack, eyebrow, mitem, pbtn, sbtn, sicon } from "./inboxUi";

const CHANNELS = [
  { value: "", label: "All" }, { value: "whatsapp", label: "WhatsApp" }, { value: "instagram", label: "Instagram" },
  { value: "voice", label: "Calls" }, { value: "facebook", label: "Facebook" }, { value: "webchat", label: "Web" }, { value: "email", label: "Email" },
];
const HEAT: { value: Heat; label: string }[] = [
  { value: "", label: "Any" }, { value: "hot", label: "Hot" }, { value: "warm", label: "Warm" }, { value: "cold", label: "Cold" },
];

function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" aria-pressed={on} onClick={onClick}
      className={cn("h-8 shrink-0 cursor-pointer rounded-full border px-[11px] text-[13px] font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary pointer-coarse:h-11",
        on ? "border-primary bg-primary text-primary-foreground" : "border-[var(--haip-border)] bg-card text-[var(--haip-fg)] hover:bg-muted")}>
      {children}
    </button>
  );
}

function Group({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div role="group" aria-label={label}>
      <p className={cn(eyebrow, "mb-1.5 text-[12px]")}>{label}</p>
      <div className="flex flex-wrap gap-1.5">{children}</div>
    </div>
  );
}

export function InboxFilterPanel({ open, onClose, folder, value, onChange, shownCount, approvalCount, label, onLabel, savedViews, activeView, onView }: {
  open: boolean; onClose: () => void; folder: InboxFolder;
  value: InboxFilters; onChange: (f: InboxFilters) => void;
  shownCount?: number; approvalCount?: number;
  label: string; onLabel: (v: string) => void;
  savedViews: { id: string; name: string }[]; activeView: string | null; onView: (id: string) => void;
}) {
  const stagesQ = usePipelineStages();
  const labelsQ = useQuery<{ label: string; count: number }[]>({
    queryKey: ["conversations", "labels"],
    queryFn: () => api.get("/conversations/labels").then(r => r.data),
    staleTime: 60_000,
    enabled: open,
  });
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    box.current?.querySelector<HTMLElement>("button")?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);
  if (!open) return null;

  const set = (patch: Partial<InboxFilters>) => onChange({ ...value, ...patch });
  const nOn = activeFilterCount(value, folder) + (label ? 1 : 0);
  const stages = stagesQ.data ?? [];
  const labels = labelsQ.data ?? [];

  return (
    <div ref={box} role="dialog" aria-label="Filters"
      className="absolute inset-x-2.5 bottom-2.5 top-[58px] z-40 flex flex-col rounded-[14px] border border-[var(--haip-border)] bg-card shadow-[var(--haip-shadow-lg)]">
      <div className="flex shrink-0 items-center pb-1.5 pl-4 pr-2 pt-2.5">
        <p className="flex-1 text-[15px] font-bold text-[var(--haip-fg)]">Filters</p>
        <button type="button" aria-label="Close filters" onClick={onClose} className={cn(sicon, "size-9")}><X size={16} aria-hidden /></button>
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-3.5 overflow-y-auto px-4 pb-3 pt-1 [scrollbar-width:thin]">
        {folder === "needs_you" && (
          <button type="button" role="switch" aria-checked={value.needsApproval} onClick={() => set({ needsApproval: !value.needsApproval })}
            className="flex min-h-11 cursor-pointer items-center gap-2.5 rounded-[10px] border border-[var(--haip-border)] bg-[var(--haip-app-bg)] px-3 py-2 text-left text-[13.5px] font-semibold text-[var(--haip-fg)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
            <span className="flex-1">Only drafts waiting for you{approvalCount ? <span className="font-normal text-[var(--haip-fg-subtle)]"> · {approvalCount}</span> : null}</span>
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
          {stagesQ.isLoading && <span className="self-center text-[13px] text-[var(--haip-fg-subtle)]">Loading your stages…</span>}
          {stagesQ.isError && <span role="alert" className="self-center text-[13px] text-[var(--haip-status-danger-fg)]">Couldn’t load your stages.</span>}
        </Group>
        <Group label="Heat">
          {HEAT.map(h => <Chip key={h.value} on={value.heat === h.value} onClick={() => set({ heat: h.value })}>{h.label}</Chip>)}
        </Group>
        {(labels.length > 0 || label) && (
          <Group label="Labels">
            <Chip on={!label} onClick={() => onLabel("")}>Any</Chip>
            {labels.map(l => <Chip key={l.label} on={label === l.label} onClick={() => onLabel(label === l.label ? "" : l.label)}>{l.label} · {l.count}</Chip>)}
          </Group>
        )}
        {savedViews.length > 0 && (
          <div>
            <p className={cn(eyebrow, "mb-1.5 text-[12px]")}>Saved views</p>
            <div className="grid gap-1.5">
              {savedViews.map(v => (
                <button key={v.id} type="button" aria-pressed={activeView === v.id} onClick={() => onView(v.id)}
                  className={cn(mitem, "border border-[var(--haip-border)]", activeView === v.id && "border-primary bg-[var(--haip-status-info-bg)]")}>
                  <BookmarkIcon size={15} aria-hidden /><span className="flex-1 truncate">{v.name}</span>
                  {activeView === v.id && <Check size={15} aria-hidden className="text-[var(--haip-status-info-fg)]" />}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
      <div className="flex shrink-0 gap-2 border-t border-[var(--haip-border)] px-4 pb-3.5 pt-2.5">
        <button type="button" disabled={!nOn} onClick={() => { onChange(NO_FILTERS); onLabel(""); }} className={cn(sbtn, "h-10")}>Clear</button>
        <button type="button" onClick={onClose} className={cn(pbtn, "h-10 flex-1")}>
          {shownCount == null ? "Show chats" : `Show ${shownCount} ${shownCount === 1 ? "chat" : "chats"}`}
        </button>
      </div>
    </div>
  );
}
