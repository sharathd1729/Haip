"use client";
// Inbox filters in one bottom sheet (phone rule, 28 Nov 2026): whose chats, channel, lead stage, heat, and inside Needs you
// "Waiting for approval" (AI drafts held for a person). Stages come from the workspace's own pipeline, never a fixed list.
import type { ReactNode } from "react";
import { Check, SlidersHorizontal } from "@/lib/icons";
import { cn } from "@/lib/utils";
import { BottomSheet } from "@/components/ui/kit";
import { ChannelIcon } from "@/components/inbox/ChannelIcon";
import { usePipelineStages } from "@/hooks/usePipelineStages";
import { NO_FILTERS, activeFilterCount, type Heat, type InboxFilters, type InboxFolder } from "@/components/inbox/folders";

const pickCls = (on: boolean) => cn(
  "flex min-h-11 w-full cursor-pointer items-center justify-between gap-2 rounded-xl border px-3 text-left text-[14.5px] font-semibold text-[var(--haip-fg)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50",
  on ? "border-primary bg-[var(--haip-primary-tint)]" : "border-[var(--haip-border)] bg-[var(--haip-card)]");

/** Channels a chat can be on. Personal WhatsApp is its own folder, so it is not offered here. */
const CHANNELS = [
  { value: "", label: "All channels" }, { value: "whatsapp", label: "WhatsApp" }, { value: "instagram", label: "Instagram" },
  { value: "voice", label: "Call" }, { value: "facebook", label: "Facebook" }, { value: "webchat", label: "Web" }, { value: "email", label: "Email" },
];
const HEAT: { value: Heat; label: string; hint: string }[] = [
  { value: "", label: "Any", hint: "" }, { value: "hot", label: "Hot", hint: "wrote in the last 2 days" },
  { value: "warm", label: "Warm", hint: "last 7 days" }, { value: "cold", label: "Cold", hint: "older" },
];

function Group({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div role="radiogroup" aria-label={label} className="mt-4 grid gap-1.5 first:mt-0">
      <p className="mb-0.5 text-[12.5px] font-bold text-[var(--haip-fg-2)]">{label}</p>
      {children}
    </div>
  );
}

function Pick({ on, onClick, children }: { on: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" role="radio" aria-checked={on} onClick={onClick} className={pickCls(on)}>
      <span className="flex min-w-0 items-center gap-2">{children}</span>
      {on && <Check size={16} className="shrink-0 text-primary" aria-hidden />}
    </button>
  );
}

export function InboxFilterSheet({ open, onOpenChange, folder, value, onChange, shownCount, approvalCount, folderPicker, extra }: {
  open: boolean; onOpenChange: (o: boolean) => void; folder: InboxFolder;
  value: InboxFilters; onChange: (f: InboxFilters) => void;
  /** How many chats the current choice shows, when known (undefined while more pages could still load). */
  shownCount?: number;
  approvalCount?: number;
  /** Phone only: the folder choice, shown first (desktop has tabs instead). */
  folderPicker?: ReactNode;
  /** Phone only: other list filters that would otherwise be a row on screen (chat labels). */
  extra?: ReactNode;
}) {
  const stagesQ = usePipelineStages();
  const set = (patch: Partial<InboxFilters>) => onChange({ ...value, ...patch });
  const nOn = activeFilterCount(value, folder);
  const stages = stagesQ.data ?? [];
  const calls = folder === "calls";

  return (
    <BottomSheet open={open} onOpenChange={onOpenChange} title={calls ? "Inbox" : "Filter chats"}
      footer={<div className="flex gap-2">
        {!calls && nOn > 0 && <button type="button" onClick={() => onChange(NO_FILTERS)} className="haip-btn-secondary min-h-11 cursor-pointer px-4">Clear</button>}
        <button type="button" onClick={() => onOpenChange(false)} className="haip-btn-primary min-h-11 flex-1 cursor-pointer">
          {calls ? "Show calls" : shownCount == null ? "Show results" : `Show ${shownCount} ${shownCount === 1 ? "result" : "results"}`}
        </button>
      </div>}>
      {folderPicker}
      {!calls && <>
      {folder === "needs_you" && (
        <label className="mt-4 flex min-h-11 first:mt-0 cursor-pointer items-center justify-between gap-3 rounded-xl border border-[var(--haip-border)] bg-[var(--haip-card)] px-3">
          <span className="grid">
            <span className="text-[14.5px] font-semibold text-[var(--haip-fg)]">Only drafts waiting for approval</span>
            <span className="text-[12.5px] text-[var(--haip-fg-subtle)]">Replies the AI wrote and held for a person{approvalCount ? ` · ${approvalCount}` : ""}</span>
          </span>
          <input type="checkbox" checked={value.needsApproval} onChange={e => set({ needsApproval: e.target.checked })}
            className="size-5 shrink-0 cursor-pointer accent-[var(--primary)]" />
        </label>
      )}
      <Group label="Whose chats">
        {([["", "Everyone's"], ["mine", "Mine"], ["unassigned", "Nobody's yet"]] as const).map(([v, l]) => (
          <Pick key={v} on={value.owner === v} onClick={() => set({ owner: v })}>{l}</Pick>
        ))}
      </Group>
      {folder !== "my_whatsapp" && (
        <Group label="Channel">
          {CHANNELS.map(c => (
            <Pick key={c.value} on={value.channel === c.value} onClick={() => set({ channel: c.value })}>
              {c.value && <ChannelIcon channel={c.value} />}<span className="truncate">{c.label}</span>
            </Pick>
          ))}
        </Group>
      )}
      <Group label="Lead stage">
        <Pick on={!value.stageId} onClick={() => set({ stageId: "" })}>Any stage</Pick>
        {stagesQ.isLoading && <p className="text-[13px] text-[var(--haip-fg-subtle)]">Loading your stages…</p>}
        {stagesQ.isError && <p className="text-[13px] text-[var(--haip-status-danger-fg)]">Couldn&apos;t load your stages. Close and open filters to try again.</p>}
        {stages.map(s => <Pick key={s.id} on={value.stageId === s.id} onClick={() => set({ stageId: s.id })}><span className="truncate">{s.label}</span></Pick>)}
      </Group>
      <Group label="Heat (guest's last message)">
        {HEAT.map(h => (
          <Pick key={h.value} on={value.heat === h.value} onClick={() => set({ heat: h.value })}>
            <span>{h.label}</span>{h.hint && <span className="truncate text-[12.5px] font-normal text-[var(--haip-fg-subtle)]">{h.hint}</span>}
          </Pick>
        ))}
      </Group>
      {extra && <div className="mt-4">{extra}</div>}
      </>}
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
