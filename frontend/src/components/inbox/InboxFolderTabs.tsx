"use client";
// Inbox folders (mockup claude.ai/artifact/QWAms1yEpabvrc65PMGSZZ). Desktop: one sliding strip of chips under the search,
// each with its colour dot, its count and, for Needs you, how many are late. Phone: the folder is the first section of the
// filter sheet (InboxFolderPicker), opened from one line under the search ("Needs you 7 ▾  4 late", FolderLine).
// Personal WhatsApp shows a phone mark, never the WhatsApp logo, so it never reads as the business number.
import type { KeyboardEvent, ReactNode } from "react";
import { cn } from "@/lib/utils";
import { Check, ChevronDown, Smartphone } from "@/lib/icons";
import { FOLDERS, type FolderCounts, type InboxFolder } from "@/components/inbox/folders";

export const FOLDER_NAMES: Record<InboxFolder, string> = {
  needs_you: "Needs you", ai_handling: "AI handling", my_whatsapp: "Personal WhatsApp", done: "Done", other: "Other", all: "All", calls: "Calls",
};
const NAMES = FOLDER_NAMES;

/** The dot each folder wears (Personal WhatsApp has its phone mark instead; All has none). */
const DOT: Partial<Record<InboxFolder, string>> = {
  needs_you: "bg-[var(--haip-accent-ink)]",
  ai_handling: "bg-primary",
  done: "bg-[var(--haip-status-success-fg)]",
  other: "bg-[var(--haip-fg-subtle)]",
  calls: "bg-[var(--haip-accent-ink)]",
};

export function folderCount(f: InboxFolder, counts?: FolderCounts): number | undefined {
  return f === "needs_you" ? counts?.needs_you : f === "ai_handling" ? counts?.ai_handling : f === "other" ? counts?.other
    : f === "calls" ? counts?.to_call_back : undefined;
}

function Mark({ f, size = 14 }: { f: InboxFolder; size?: number }) {
  if (f === "my_whatsapp") return <Smartphone size={size} aria-hidden />;
  const dot = DOT[f];
  return dot ? <span aria-hidden className={cn("size-[7px] shrink-0 rounded-full", dot)} /> : null;
}

/** Phone: the folder choice, first section of the filter sheet. */
export function InboxFolderPicker({ value, onChange, counts }: { value: InboxFolder; onChange: (f: InboxFolder) => void; counts?: FolderCounts }) {
  return (
    <div role="radiogroup" aria-label="Folder" className="grid gap-1">
      <p className="mb-1 text-[12px] font-bold uppercase tracking-[0.05em] text-[var(--haip-fg-subtle)]">Folder</p>
      {FOLDERS.map(f => {
        const on = f === value;
        const n = folderCount(f, counts);
        return (
          <button key={f} type="button" role="radio" aria-checked={on} aria-label={n ? `${NAMES[f]}, ${n}` : NAMES[f]} onClick={() => onChange(f)}
            className={cn("flex min-h-12 w-full cursor-pointer items-center gap-3 rounded-[10px] px-2.5 text-left text-[15px] text-[var(--haip-fg)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary",
              on ? "bg-[var(--haip-status-info-bg)] font-semibold" : "hover:bg-muted")}>
            <span aria-hidden className="flex w-4 justify-center"><Mark f={f} size={16} /></span>
            <span aria-hidden className="min-w-0 flex-1 truncate">{NAMES[f]}</span>
            <span aria-hidden className="flex shrink-0 items-center gap-2 text-[13.5px] font-semibold tabular-nums text-[var(--haip-fg-subtle)]">
              {n ? n : ""}{on && <Check size={16} className="text-[var(--haip-status-info-fg)]" />}
            </span>
          </button>
        );
      })}
    </div>
  );
}

/** Phone: the one line under the search saying what is shown ("Needs you 14 ▾"); tapping it opens the sheet at Folder. */
export function FolderLine({ folder, count, late, onOpen, children }: {
  folder: InboxFolder; count?: number; late?: number; onOpen: () => void; children?: ReactNode;
}) {
  return (
    <div className="flex min-h-11 items-center gap-2 px-4">
      <button type="button" onClick={onOpen} aria-haspopup="dialog" aria-label={`Folder: ${NAMES[folder]}${count != null ? `, ${count}` : ""}. Change`}
        className="-ml-1 flex h-11 min-w-0 cursor-pointer items-center gap-1.5 rounded-lg px-1 text-[15px] font-bold text-[var(--haip-fg)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
        <span aria-hidden className="flex min-w-0 items-center gap-1.5">
          <Mark f={folder} />
          <span className="truncate">{NAMES[folder]}</span>
          {count != null && <span className="font-semibold tabular-nums text-[var(--haip-fg-subtle)]">{count}</span>}
          <ChevronDown size={15} className="shrink-0 text-[var(--haip-fg-subtle)]" />
        </span>
      </button>
      {late ? <span className="inline-flex h-[22px] shrink-0 items-center rounded-full bg-[var(--haip-accent-light)] px-2 text-[12px] font-bold text-[var(--haip-accent-ink)]">{late} late</span> : null}
      <span className="flex-1" />
      {children}
    </div>
  );
}

/** Desktop: the sliding strip of folder chips. Arrow keys move between folders. */
export function InboxFolderTabs({ value, onChange, counts, late, className }: {
  value: InboxFolder; onChange: (f: InboxFolder) => void; counts?: FolderCounts;
  /** Late chats in Needs you, only when really known. */
  late?: number;
  className?: string;
}) {
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const i = FOLDERS.indexOf(value);
    const go = (n: number) => { onChange(FOLDERS[(n + FOLDERS.length) % FOLDERS.length]); e.preventDefault(); };
    if (e.key === "ArrowRight") go(i + 1);
    else if (e.key === "ArrowLeft") go(i - 1);
    else if (e.key === "Home") go(0);
    else if (e.key === "End") go(FOLDERS.length - 1);
  };
  return (
    <div role="tablist" aria-label="Inbox folders" onKeyDown={onKey}
      className={cn("flex shrink-0 gap-1.5 overflow-x-auto px-4 pb-2.5 pr-10 pt-3 [scrollbar-width:none] [mask-image:linear-gradient(to_right,black_calc(100%-36px),transparent)] [&::-webkit-scrollbar]:hidden", className)}>
      {FOLDERS.map(f => {
        const on = f === value;
        const n = folderCount(f, counts);
        const lateHere = f === "needs_you" && late ? late : 0;
        const name = [NAMES[f], n ? String(n) : "", lateHere ? `${lateHere} late` : ""].filter(Boolean).join(", ");
        return (
          <button key={f} type="button" role="tab" aria-selected={on} tabIndex={on ? 0 : -1} onClick={() => onChange(f)} aria-label={name}
            className={cn(
              "flex h-[34px] shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-full border px-3 text-[13.5px] transition-[filter] hover:brightness-[0.96] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary pointer-coarse:h-11",
              on ? "border-primary bg-primary font-bold text-primary-foreground" : "border-[var(--haip-border)] bg-card font-semibold text-[var(--haip-fg)]",
            )}>
            <span aria-hidden className="flex items-center gap-1.5">
              {on && f !== "my_whatsapp" && DOT[f] ? <span className="size-[7px] rounded-full bg-primary-foreground/80" /> : <Mark f={f} />}
              <span>{NAMES[f]}</span>
              {n ? <span className={cn("font-semibold tabular-nums", on ? "text-primary-foreground" : "text-[var(--haip-fg-subtle)]")}>{n}</span> : null}
              {lateHere ? <span className="inline-flex h-5 items-center rounded-full bg-[var(--haip-accent-light)] px-[7px] text-[12px] font-bold text-[var(--haip-accent-ink)]">{lateHere} late</span> : null}
            </span>
          </button>
        );
      })}
    </div>
  );
}
