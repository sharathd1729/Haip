"use client";
// Inbox folders. Desktop: one segmented control above the list. Phone: the folder is the first section of the filter sheet
// (InboxFolderPicker), opened from one thin line under the search header (FolderLine).
// A channel is its icon: My WhatsApp and Calls show their marks, with the full name for screen readers. Counts sit in the corner.
import type { KeyboardEvent, ReactNode } from "react";
import { cn } from "@/lib/utils";
import { Check, ChevronDown } from "@/lib/icons";
import { CallIcon, WhatsAppIcon } from "@/components/inbox/ChannelIcon";
import { FOLDERS, type FolderCounts, type InboxFolder } from "@/components/inbox/folders";

export const FOLDER_NAMES: Record<InboxFolder, string> = {
  needs_you: "Needs you", ai_handling: "AI handling", my_whatsapp: "My WhatsApp", done: "Done", other: "Other", all: "All", calls: "Calls",
};
const NAMES = FOLDER_NAMES;
// Visible words beside a channel mark: the mark already says WhatsApp / call, so the word does not repeat it.
const BESIDE_MARK: Partial<Record<InboxFolder, string>> = { my_whatsapp: "Personal number", calls: "Phone log" };

function mark(f: InboxFolder, size = 16): ReactNode {
  if (f === "my_whatsapp") return <WhatsAppIcon size={size + 1} />;
  if (f === "calls") return <CallIcon size={size} />;
  return null;
}

function countOf(f: InboxFolder, counts?: FolderCounts): number | undefined {
  return f === "needs_you" ? counts?.needs_you : f === "ai_handling" ? counts?.ai_handling : f === "other" ? counts?.other
    : f === "calls" ? counts?.to_call_back : undefined;
}

/** Phone: the folder choice, first section of the filter sheet. */
export function InboxFolderPicker({ value, onChange, counts }: { value: InboxFolder; onChange: (f: InboxFolder) => void; counts?: FolderCounts }) {
  return (
    <div role="radiogroup" aria-label="Folder" className="grid gap-1.5">
      <p className="mb-0.5 text-[12.5px] font-bold text-[var(--haip-fg-2)]">Folder</p>
      {FOLDERS.map(f => {
        const on = f === value;
        const n = countOf(f, counts);
        return (
          <button key={f} type="button" role="radio" aria-checked={on} aria-label={n ? `${NAMES[f]}, ${n}` : NAMES[f]} onClick={() => onChange(f)}
            className={cn("flex min-h-11 w-full cursor-pointer items-center justify-between gap-2 rounded-xl border px-3 text-left text-[14.5px] font-semibold text-[var(--haip-fg)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50",
              on ? "border-primary bg-[var(--haip-primary-tint)]" : "border-[var(--haip-border)] bg-[var(--haip-card)]")}>
            <span aria-hidden className="flex min-w-0 items-center gap-2">{mark(f)}<span className="truncate">{BESIDE_MARK[f] ?? NAMES[f]}</span></span>
            <span aria-hidden className="flex shrink-0 items-center gap-2 text-[13px] tabular-nums text-[var(--haip-fg-subtle)]">
              {n ? n : ""}{on && <Check size={16} className="text-primary" />}
            </span>
          </button>
        );
      })}
    </div>
  );
}

/** Phone: the one thin line under the header saying what is shown ("Needs you · 14"); tapping it opens the sheet at Folder. */
export function FolderLine({ folder, count, onOpen, children }: { folder: InboxFolder; count?: number; onOpen: () => void; children?: ReactNode }) {
  return (
    <div className="flex h-8 items-center gap-2 px-4 text-[13px]">
      <button type="button" onClick={onOpen} aria-haspopup="dialog" aria-label={`Folder: ${NAMES[folder]}${count != null ? `, ${count}` : ""}. Change`}
        className="-my-1.5 flex h-11 min-w-0 cursor-pointer items-center gap-1.5 rounded-lg font-semibold text-[var(--haip-fg-2)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50">
        <span aria-hidden className="flex min-w-0 items-center gap-1.5">
          {mark(folder, 14)}<span className="truncate">{BESIDE_MARK[folder] ?? NAMES[folder]}</span>
          {count != null && <span className="tabular-nums text-[var(--haip-fg-subtle)]">· {count}</span>}
          <ChevronDown size={14} className="shrink-0 text-[var(--haip-fg-subtle)]" />
        </span>
      </button>
      {children}
    </div>
  );
}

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
    other: { n: counts?.other, cls: "bg-[var(--haip-status-neutral-bg)] text-[var(--haip-status-neutral-fg)]" },   // parked chats: grey, not a call to act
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
