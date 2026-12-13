"use client";
// Send an approved WhatsApp template (look = the Inbox mockup's "Send a template", claude.ai/artifact/QWAms1yEpabvrc65PMGSZZ,
// 13 Dec 2026): approved templates as cards, the picked one opens to its full text, its blanks and a preview of what the guest
// gets; footer Cancel + Send template. A centred dialog from tablet width up, a bottom sheet on phones. Same endpoints as before:
// POST /conversations/{id}/send-template, or POST /guests/{id}/whatsapp/start for Start on WhatsApp.
import { Fragment, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Dialog } from "@base-ui/react/dialog";
import { X, Send, Loader2 } from "@/lib/icons";
import api from "@/lib/api";
import { cn } from "@/lib/utils";
import { useIsPhone } from "@/lib/useIsPhone";
import { BottomSheet } from "@/components/ui/kit";
import { Pill, pbtn, sbtn, sicon } from "./inboxUi";

interface TemplateComponent {
  type: string;
  text?: string;
}

interface Template {
  id: string;
  name: string;
  language: string;
  status: string;
  components: TemplateComponent[];
}

function countPlaceholders(text: string): number {
  const matches = text.match(/\{\{\d+\}\}/g);
  if (!matches) return 0;
  return new Set(matches).size;
}

/** "haip_missed_call_v1" -> "Haip missed call v1": the Meta name, readable. */
function readable(name: string): string {
  const s = name.replace(/_/g, " ").trim();
  return s ? s[0].toUpperCase() + s.slice(1) : name;
}

const bodyOf = (t: Template) => t.components.find(c => c.type === "BODY")?.text ?? "";

/** ``startFor`` = Start on WhatsApp: the template goes to the guest's number on the official WhatsApp number, reusing or
 * opening their WhatsApp chat (POST /guests/{id}/whatsapp/start); ``onSent`` then gets that chat's id. */
export function TemplatePickerModal({
  conversationId, startFor, guestName, onClose, onSent,
}: {
  conversationId?: string;
  startFor?: { guestId: string; inquiryId?: string | null };
  /** For the line under the title ("until Aditya writes again"); "the guest" when not given. */
  guestName?: string | null;
  onClose: () => void;
  onSent: (conversationId?: string) => void;
}) {
  const qc = useQueryClient();
  const phone = useIsPhone();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [variables, setVariables] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);

  const { data: templates = [], isLoading, isError, refetch } = useQuery<Template[]>({
    queryKey: ["wa-templates"],
    queryFn: () => api.get("/messaging/templates").then(r => r.data),
    staleTime: 30_000,
  });

  const approved = templates.filter(t => t.status === "approved");
  const selected = approved.find(t => t.id === selectedId) ?? null;
  const first = guestName?.trim().split(/\s+/)[0] || "the guest";

  function selectTemplate(t: Template) {
    if (t.id === selectedId) return;
    setSelectedId(t.id);
    setVariables(Array.from({ length: countPlaceholders(bodyOf(t)) }, () => ""));
    setError(null);
  }

  function preview(): string {
    let text = selected ? bodyOf(selected) : "";
    variables.forEach((v, i) => { text = text.split(`{{${i + 1}}}`).join(v || `{{${i + 1}}}`); });
    return text;
  }

  const sendMutation = useMutation({
    mutationFn: () => startFor
      ? api.post(`/guests/${startFor.guestId}/whatsapp/start`,
        { template_id: selectedId, variables, inquiry_id: startFor.inquiryId ?? null },
        { headers: { "Idempotency-Key": crypto.randomUUID() } }).then(r => r.data?.conversation_id as string | undefined)
      : api.post(`/conversations/${conversationId}/send-template`, { template_id: selectedId, variables }).then(() => conversationId),
    onSuccess: (convId) => {
      qc.invalidateQueries({ queryKey: ["conversation", convId] });
      qc.invalidateQueries({ queryKey: ["conversations"] });
      onSent(convId);
      onClose();
    },
    onError: (e: unknown) => {
      const d = (e as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail;
      setError(typeof d === "string" ? d : d && typeof d === "object" && "message" in d ? String((d as { message: unknown }).message) : "Couldn’t send the template. Try again.");
    },
  });

  const title = startFor ? "Start on WhatsApp" : "Send a template";
  const note = startFor
    ? `This goes from your business WhatsApp number to ${first}’s phone. A new chat can only start with an approved template.`
    : `WhatsApp allows only approved templates until ${first} writes again.`;
  const canSend = !!selected && !sendMutation.isPending && !variables.some(v => !v.trim());

  const list = (
    <div className="grid gap-2">
      {isLoading ? (
        <div role="status" aria-label="Loading templates" className="grid gap-2">
          {[0, 1, 2].map(i => <div key={i} className="h-[74px] animate-pulse rounded-xl bg-muted motion-reduce:animate-none" />)}
        </div>
      ) : isError ? (
        <p role="alert" className="py-4 text-[14px] text-[var(--haip-fg-2)]">
          Couldn’t load your templates.{" "}
          <button type="button" onClick={() => refetch()} className="cursor-pointer font-semibold text-primary underline underline-offset-2">Try again</button>
        </p>
      ) : approved.length === 0 ? (
        <p className="py-4 text-[14px] leading-[1.45] text-[var(--haip-fg-2)]">
          No approved templates yet. Write one in{" "}
          <a href="/dashboard/messaging/templates" className="font-semibold text-primary underline underline-offset-2">WhatsApp templates</a>{" "}
          and submit it to Meta; it shows here once Meta approves it.
        </p>
      ) : approved.map(t => {
        const on = t.id === selectedId;
        const blanks = on ? variables : [];
        return (
          <Fragment key={t.id}>
            <button type="button" aria-pressed={on} onClick={() => selectTemplate(t)}
              className={cn("w-full cursor-pointer rounded-xl border-[1.5px] px-3 py-2.5 text-left text-[var(--haip-fg)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary",
                on ? "border-primary bg-[var(--haip-status-info-bg)]" : "border-[var(--haip-border)] bg-card hover:bg-muted")}>
              <span className="flex items-center gap-2">
                <span className="min-w-0 flex-1 truncate text-[14px] font-semibold max-md:text-[15px]">{readable(t.name)}</span>
                <Pill tone="ok">Approved</Pill>
              </span>
              <span className={cn("mt-1 block whitespace-pre-line break-words text-[13px] leading-[1.45] text-[var(--haip-fg-2)] max-md:text-[14px]", !on && "line-clamp-2")}>
                {bodyOf(t) || "This template has no text body."}
              </span>
            </button>
            {on && blanks.length > 0 && (
              <div className="grid gap-2.5 rounded-xl bg-[var(--haip-app-bg)] p-3">
                <p className="text-[12.5px] font-semibold text-[var(--haip-fg-2)]">Fill in the blanks</p>
                {blanks.map((v, i) => (
                  <label key={i} className="grid gap-1 text-[12.5px] font-semibold text-[var(--haip-fg-2)]">
                    Blank {i + 1} <span className="sr-only">({`{{${i + 1}}}`})</span>
                    <input value={v} onChange={e => setVariables(prev => prev.map((p, idx) => idx === i ? e.target.value : p))}
                      placeholder={`What goes in {{${i + 1}}}`}
                      className="h-11 w-full rounded-[10px] border border-[var(--haip-border)] bg-card px-3 text-[16px] font-normal text-[var(--haip-fg)] focus-visible:outline-2 focus-visible:outline-primary md:h-9 md:text-[14px]" />
                  </label>
                ))}
                <div>
                  <p className="text-[12.5px] font-semibold text-[var(--haip-fg-2)]">{first === "the guest" ? "The guest gets" : `${first} gets`}</p>
                  <p className="mt-1 whitespace-pre-wrap break-words rounded-[4px_14px_14px_14px] bg-[var(--haip-status-success-bg)] px-3 py-2 text-[14px] leading-[1.45] text-[var(--haip-fg)]">
                    {preview()}
                  </p>
                </div>
              </div>
            )}
          </Fragment>
        );
      })}
      {error && <p role="alert" className="text-[13.5px] text-[var(--haip-accent-ink)]">{error}</p>}
    </div>
  );

  const sendLabel = sendMutation.isPending ? <Loader2 size={15} className="animate-spin" aria-hidden /> : <Send size={15} aria-hidden />;

  if (phone) {
    const big = "h-[46px] rounded-xl text-[15px]";
    return (
      <BottomSheet open onOpenChange={o => { if (!o) onClose(); }} title={title} description={note}
        footer={
          <div className="flex gap-2">
            <button type="button" onClick={onClose} className={cn(sbtn, big, "flex-1")}>Cancel</button>
            <button type="button" onClick={() => sendMutation.mutate()} disabled={!canSend} className={cn(pbtn, big, "flex-[2]")}>
              {sendLabel} Send template
            </button>
          </div>
        }>
        {list}
      </BottomSheet>
    );
  }

  return (
    <Dialog.Root open onOpenChange={o => { if (!o) onClose(); }}>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-[70] bg-[color-mix(in_srgb,var(--haip-fg)_32%,transparent)] transition-opacity duration-200 data-[ending-style]:opacity-0 data-[starting-style]:opacity-0" />
        <Dialog.Popup
          className="fixed left-1/2 top-1/2 z-[70] flex max-h-[calc(100dvh-48px)] w-[min(calc(100vw-48px),460px)] -translate-x-1/2 -translate-y-1/2 flex-col rounded-2xl bg-card shadow-[var(--haip-shadow-lg)] outline-none transition-[opacity,transform] duration-200 data-[ending-style]:scale-[0.98] data-[ending-style]:opacity-0 data-[starting-style]:scale-[0.98] data-[starting-style]:opacity-0">
          <div className="shrink-0 px-[18px] pt-[18px]">
            <div className="flex items-center gap-2">
              <Dialog.Title className="flex-1 font-display text-[20px] font-semibold text-[var(--haip-fg)]">{title}</Dialog.Title>
              <Dialog.Close aria-label="Close" className={cn(sicon, "size-[38px]")}><X size={17} aria-hidden /></Dialog.Close>
            </div>
            <Dialog.Description className="mt-1.5 text-[13.5px] leading-[1.45] text-[var(--haip-fg-subtle)]">{note}</Dialog.Description>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-[18px] pb-1 pt-3">{list}</div>
          <div className="flex shrink-0 justify-end gap-2 px-[18px] pb-[18px] pt-3.5">
            <button type="button" onClick={onClose} className={cn(sbtn, "h-10")}>Cancel</button>
            <button type="button" onClick={() => sendMutation.mutate()} disabled={!canSend} className={cn(pbtn, "h-10")}>
              {sendLabel} Send template
            </button>
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
