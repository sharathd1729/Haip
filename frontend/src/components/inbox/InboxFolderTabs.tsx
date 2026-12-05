"use client";
// One segmented control for the Inbox folders, phone and desktop alike (it must fit a 288px list column at 320px wide).
// A channel is its icon: My WhatsApp and Calls show only their marks, named for screen readers. Counts sit in the corner.
import type { KeyboardEvent, ReactNode } from "react";
import { cn } from "@/lib/utils";
import { CallIcon, WhatsAppIcon } from "@/components/inbox/ChannelIcon";
import { FOLDERS, type FolderCounts, type InboxFolder } from "@/components/inbox/folders";

const NAMES: Record<InboxFolder, string> = {
  needs_you: "Needs you", ai_handling: "AI handling", my_whatsapp: "My WhatsApp", done: "Done", calls: "Calls",
};

function face(f: InboxFolder): ReactNode {
  if (f === "my_whatsapp") return <WhatsAppIcon size={17} />;
  if (f === "calls") return <CallIcon size={16} />;
  // "AI handling" shortens to "AI" when the column is narrow (container query on the track)
  if (f === "ai_handling") return <><span className="@[24rem]:hidden">AI</span><span className="hidden @[24rem]:inline">AI handling</span></>;
  return NAMES[f];
}

export function InboxFolderTabs({ value, onChange, counts, className }: {
  value: InboxFolder; onChange: (f: InboxFolder) => void; counts?: FolderCounts; className?: string;
}) {
  const badge: Partial<Record<InboxFolder, { n?: number; cls: string }>> = {
    needs_you: { n: counts?.needs_you, cls: "bg-[var(--haip-accent)] text-[var(--haip-on-accent)]" },
    ai_handling: { n: counts?.ai_handling, cls: "bg-[var(--haip-status-neutral-bg)] text-[var(--haip-status-neutral-fg)]" },
    calls: { n: counts?.to_call_back, cls: "bg-[var(--haip-dom-call-bg)] text-[var(--haip-dom-call-ink)]" },
  };
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const i = FOLDERS.indexOf(value);
    const go = (n: number) => { onChange(FOLDERS[(n + FOLDERS.length) % FOLDERS.length]); e.preventDefault(); };
    if (e.key === "ArrowRight") go(i + 1);
    else if (e.key === "ArrowLeft") go(i - 1);
    else if (e.key === "Home") go(0);
    else if (e.key === "End") go(FOLDERS.length - 1);
  };
  return (
    <div className={cn("@container", className)}>
      <div role="tablist" aria-label="Inbox folders" onKeyDown={onKey} className="flex w-full gap-1 rounded-full bg-[var(--haip-tabs-track)] p-1">
        {FOLDERS.map(f => {
          const on = f === value;
          const b = badge[f];
          const n = b?.n ?? 0;
          const name = n > 0 ? `${NAMES[f]}, ${n}` : NAMES[f];
          return (
            <button key={f} type="button" role="tab" aria-selected={on} tabIndex={on ? 0 : -1} onClick={() => onChange(f)}
              aria-label={name} title={NAMES[f]}
              className={cn(
                "relative flex min-h-11 min-w-11 flex-1 cursor-pointer items-center justify-center whitespace-nowrap rounded-full px-2 text-[13px] font-semibold transition-[background-color,color,transform] duration-150 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50 md:min-h-9",
                f === "needs_you" && "flex-[1.6]",
                on ? "bg-[var(--haip-tab-active-bg)] text-[var(--haip-tab-active-fg)] shadow-[var(--haip-shadow-sm)]" : "text-[var(--haip-tab-fg)] [@media(hover:hover)]:hover:bg-[var(--hover-bg)]",
              )}>
              <span aria-hidden className="flex items-center">{face(f)}</span>
              {b && n > 0 && (
                <span aria-hidden className={cn("num absolute -right-0.5 -top-1 flex h-[17px] min-w-[17px] items-center justify-center rounded-full px-1 text-[10.5px] font-bold leading-none", b.cls)}>
                  {n > 99 ? "99+" : n}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}
