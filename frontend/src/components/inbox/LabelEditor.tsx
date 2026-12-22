"use client";
// Chat labels on one conversation (PATCH /conversations/{id} {labels}); up to 10, 24 characters each.
import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Plus, X } from "@/lib/icons";
import api from "@/lib/api";

export function LabelEditor({ conversationId, labels }: { conversationId: string; labels: string[] }) {
  const qc = useQueryClient();
  const [draft, setDraft] = useState("");
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState("");
  const save = useMutation({
    mutationFn: (next: string[]) => api.patch(`/conversations/${conversationId}`, { labels: next }),
    onSuccess: () => { setError(""); qc.invalidateQueries({ queryKey: ["conversations"] }); qc.invalidateQueries({ queryKey: ["conversation", conversationId] }); },
    onError: (e: { response?: { data?: { detail?: string } } }) => setError(e?.response?.data?.detail || "Couldn't save the label."),
  });
  const add = () => {
    const v = draft.trim();
    setDraft(""); setAdding(false);
    if (v && !labels.some(l => l.toLowerCase() === v.toLowerCase())) save.mutate([...labels, v]);
  };
  // Guest panel › This chat (mockup): sand chips with a remove cross, then a dashed "+ Label".
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {labels.map(l => (
        <span key={l} className="inline-flex h-[30px] items-center gap-0.5 rounded-full bg-muted pl-2.5 pr-0.5 text-[12.5px] font-semibold text-[var(--haip-fg-2)]">
          {l}
          <button type="button" aria-label={`Remove label ${l}`} onClick={() => save.mutate(labels.filter(x => x !== l))}
            className="flex size-[26px] cursor-pointer items-center justify-center rounded-full text-[var(--haip-fg-subtle)] hover:bg-card focus-visible:outline-2 focus-visible:outline-primary pointer-coarse:size-11"><X size={12} aria-hidden /></button>
        </span>
      ))}
      {adding ? (
        <input autoFocus value={draft} maxLength={24} placeholder="VIP, Wedding…" aria-label="New label"
          onChange={e => setDraft(e.target.value)} onBlur={add}
          onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); add(); } if (e.key === "Escape") { setDraft(""); setAdding(false); } }}
          className="h-[30px] w-32 rounded-full border border-[var(--haip-border)] bg-card px-3 text-[16px] text-[var(--haip-fg)] outline-none focus-visible:outline-2 focus-visible:outline-primary md:text-[12.5px] pointer-coarse:h-11" />
      ) : labels.length < 10 && (
        <button type="button" onClick={() => setAdding(true)}
          className="inline-flex h-[30px] cursor-pointer items-center gap-1 rounded-full border border-dashed border-[var(--haip-border)] px-2.5 text-[12.5px] font-semibold text-[var(--haip-status-info-fg)] focus-visible:outline-2 focus-visible:outline-primary pointer-coarse:h-11">
          <Plus size={13} aria-hidden /> Label
        </button>
      )}
      {error && <span role="alert" className="text-[12px] text-[var(--haip-accent-ink)]">{error}</span>}
    </div>
  );
}

/** A personal-WhatsApp group the team posts enquiries in: the "Enquiries" chat label is what tells HAIP to read it. */
export function EnquiryGroupSwitch({ conversationId, labels }: { conversationId: string; labels: string[] }) {
  const qc = useQueryClient();
  const on = labels.some(l => l.toLowerCase() === "enquiries");
  const save = useMutation({
    mutationFn: (next: string[]) => api.patch(`/conversations/${conversationId}`, { labels: next }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["conversations"] }); qc.invalidateQueries({ queryKey: ["conversation", conversationId] }); },
  });
  return (
    <label className="flex min-h-11 cursor-pointer items-start gap-2.5 py-1 text-[13px] text-[var(--haip-fg-2)]">
      <input type="checkbox" className="mt-0.5 size-4 accent-[var(--primary)]" checked={on} disabled={save.isPending}
        onChange={() => save.mutate(on ? labels.filter(l => l.toLowerCase() !== "enquiries") : [...labels, "Enquiries"])} />
      <span>
        <span className="block font-semibold">Make leads from enquiries posted here</span>
        A post with a guest&apos;s number becomes a lead for that number.
        {save.isError && <span className="block text-[var(--haip-accent-ink)]">Couldn&apos;t save. Try again.</span>}
      </span>
    </label>
  );
}
