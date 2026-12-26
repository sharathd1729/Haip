"use client";
import { useState } from "react";
import { Card, CardBody, CardHeader, RowTag } from "@/components/ui/kit";
import { Check, ChevronDown, ChevronRight, Copy } from "@/lib/icons";
import type { EchoStyleDna } from "@/lib/echo";

function CollapsibleList({
  title,
  items,
  defaultOpen = false,
  renderChip = false,
}: {
  title: string;
  items: unknown[];
  defaultOpen?: boolean;
  renderChip?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  if (!items.length) return null;
  return (
    <div className="border-t border-[var(--haip-border)] py-2.5 first:border-t-0">
      <button
        type="button"
        onClick={() => setOpen(v => !v)}
        aria-expanded={open}
        className="flex min-h-9 w-full items-center justify-between gap-2 text-left text-[13.5px] font-semibold text-[var(--haip-fg)]"
      >
        <span className="inline-flex items-center gap-1.5">
          {open ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
          {title}
        </span>
        <span className="num rounded-full bg-[var(--haip-status-neutral-bg)] px-2 py-px text-[11px] font-bold text-[var(--haip-status-neutral-fg)]">
          {items.length}
        </span>
      </button>
      {open && (
        renderChip ? (
          <div className="mt-2 flex flex-wrap gap-1.5 pl-5">
            {items.map((item, i) => (
              <RowTag key={i} tone="brand">{String(item)}</RowTag>
            ))}
          </div>
        ) : (
          <ul className="mt-2 space-y-1.5 pl-5 text-[13px] leading-snug text-[var(--haip-fg-2)]">
            {items.map((item, i) => {
              if (item && typeof item === "object") {
                const obj = item as { objection?: string; rebuttal?: string; closing_nudge?: string };
                return (
                  <li key={i} className="rounded-lg border border-[var(--haip-border)] bg-[var(--haip-surface)] p-2.5">
                    {obj.objection && <div className="font-semibold text-[var(--haip-fg)]">{obj.objection}</div>}
                    {obj.rebuttal && <div className="mt-1">{obj.rebuttal}</div>}
                    {obj.closing_nudge && <div className="mt-1 text-[12px] text-[var(--haip-fg-subtle)]">Next: {obj.closing_nudge}</div>}
                  </li>
                );
              }
              return <li key={i} className="list-disc">{String(item)}</li>;
            })}
          </ul>
        )
      )}
    </div>
  );
}

export function StyleDnaViewer({ dna }: { dna: EchoStyleDna }) {
  const [raw, setRaw] = useState(false);
  const [copied, setCopied] = useState(false);
  const hasContent = Object.keys(dna || {}).length > 0;
  const jsonText = JSON.stringify(dna ?? {}, null, 2);

  const copyJson = async () => {
    try {
      await navigator.clipboard.writeText(jsonText);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // clipboard unavailable
    }
  };

  return (
    <Card>
      <CardHeader
        tone="plain"
        title="Style DNA"
        description="Read-only voice profile extracted from your calls"
        actions={
          hasContent && (
            <button
              type="button"
              onClick={() => setRaw(v => !v)}
              className="min-h-9 rounded-lg border border-[var(--haip-border)] bg-[var(--haip-card)] px-2.5 text-[12.5px] font-semibold text-[var(--haip-fg-2)] hover:border-[var(--haip-border-strong)]"
            >
              {raw ? "Structured" : "Raw JSON"}
            </button>
          )
        }
      />
      <CardBody className="pt-1">
        {!hasContent ? (
          <p className="text-[13px] text-[var(--haip-fg-subtle)]">
            No Style DNA yet. Upload call recordings and rebuild your twin to extract persona, Hinglish phrasing, and objection playbooks.
          </p>
        ) : raw ? (
          <div className="space-y-2">
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => void copyJson()}
                className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-[var(--haip-border)] bg-[var(--haip-surface)] px-2.5 text-[12px] font-semibold text-[var(--haip-fg-2)]"
              >
                {copied ? <Check size={13} className="text-primary" /> : <Copy size={13} />}
                {copied ? "Copied" : "Copy JSON"}
              </button>
            </div>
            <pre className="max-h-[460px] overflow-auto rounded-xl border border-[var(--haip-border)] bg-[var(--haip-surface)] p-3 font-mono text-[11.5px] leading-relaxed text-[var(--haip-fg-2)]">
              {jsonText}
            </pre>
          </div>
        ) : (
          <div>
            {dna.persona_summary && (
              <p className="pb-3 text-[13.5px] leading-relaxed text-[var(--haip-fg-2)]">{dna.persona_summary}</p>
            )}
            <CollapsibleList title="Tone markers" items={dna.tone_markers ?? []} defaultOpen renderChip />
            <CollapsibleList title="Opening patterns" items={dna.opening_patterns ?? []} />
            <CollapsibleList title="Hinglish phrases" items={dna.hinglish_codemix_phrases ?? []} renderChip />
            <CollapsibleList title="Discovery questions" items={dna.discovery_questions ?? []} />
            <CollapsibleList title="Objection playbooks" items={dna.objection_playbooks ?? []} />
            <CollapsibleList title="Forbidden habits" items={dna.forbidden_habits ?? []} />
          </div>
        )}
      </CardBody>
    </Card>
  );
}
