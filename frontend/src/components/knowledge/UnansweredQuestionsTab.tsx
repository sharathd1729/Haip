"use client";
// Knowledge Base Auto-Learning queue: review real unanswered guest questions across
// WhatsApp, Instagram DM, Echo Voice & Guest App and promote them to approved KB entries in 1 click.
import { useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, ExternalLink, Loader2, MessageSquare, X } from "@/lib/icons";
import api from "@/lib/api";
import { useToast } from "@/components/ui/toast";

export interface UnansweredQuestionItem {
  id: string;
  property_id?: string | null;
  channel: "whatsapp" | "instagram" | "echo_voice" | "guest_app" | "webchat";
  guest_question: string;
  occurrence_count: number;
  sample_inquiry_id?: string | null;
  sample_thread_id?: string | null;
  suggested_answer?: string | null;
  status: "pending" | "approved" | "dismissed";
  approved_kb_entry_id?: string | null;
  updated_at?: string | null;
}

const CHANNEL_LABEL: Record<string, string> = {
  whatsapp: "WhatsApp",
  instagram: "IG DM",
  echo_voice: "Echo",
  guest_app: "Guest App",
  webchat: "Webchat",
};

const CATEGORIES = ["faq", "pricing", "amenities", "addons", "location", "routes", "policy", "availability", "other"];

export function UnansweredQuestionsTab() {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [statusFilter, setStatusFilter] = useState<"pending" | "approved" | "dismissed">("pending");
  const [draftAnswers, setDraftAnswers] = useState<Record<string, string>>({});
  const [draftCategories, setDraftCategories] = useState<Record<string, string>>({});

  const { data, isLoading } = useQuery<{ items: UnansweredQuestionItem[]; pending_count: number }>({
    queryKey: ["kb-unanswered", statusFilter],
    queryFn: () => api.get(`/kb/unanswered?status=${statusFilter}`).then((r) => r.data),
  });

  const approveMut = useMutation({
    mutationFn: ({ item, answer, category }: { item: UnansweredQuestionItem; answer: string; category: string }) =>
      api.post(`/kb/unanswered/${item.id}/approve`, {
        title: item.guest_question,
        answer,
        category,
        property_id: item.property_id || null,
      }),
    onSuccess: () => {
      toast({ title: "Added to Knowledge Base", description: "Echo, WhatsApp & Guest App will use this answer." });
      void qc.invalidateQueries({ queryKey: ["kb-unanswered"] });
      void qc.invalidateQueries({ queryKey: ["kb-unanswered-count"] });
      void qc.invalidateQueries({ queryKey: ["knowledge-stats"] });
    },
    onError: () => {
      toast({ title: "Could not approve question", variant: "error" });
    },
  });

  const dismissMut = useMutation({
    mutationFn: (id: string) => api.post(`/kb/unanswered/${id}/dismiss`),
    onSuccess: () => {
      toast({ title: "Question dismissed" });
      void qc.invalidateQueries({ queryKey: ["kb-unanswered"] });
      void qc.invalidateQueries({ queryKey: ["kb-unanswered-count"] });
    },
  });

  const items = data?.items ?? [];

  return (
    <div className="mx-auto max-w-4xl space-y-5 p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-[family-name:var(--font-display)] text-xl font-semibold text-[#1A1A18]">
            Unanswered Guest Questions
          </h2>
          <p className="text-xs text-[#6B6458]">
            Captured automatically from WhatsApp, IG DM, Echo Voice &amp; Guest App fallbacks. Approve once to teach every channel.
          </p>
        </div>
        <div className="inline-flex rounded-xl border border-[#DCD4C5] bg-white p-1 text-xs font-medium">
          {(["pending", "approved", "dismissed"] as const).map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`rounded-lg px-3 py-1.5 capitalize transition ${
                statusFilter === st ? "bg-[#145441] !text-white" : "text-[#5A544A] hover:bg-[#F7F3EC]"
              }`}
            >
              {st}
              {st === "pending" && (data?.pending_count ?? 0) > 0 ? ` (${data!.pending_count})` : ""}
            </button>
          ))}
        </div>
      </div>

      {isLoading ? (
        <div className="flex h-36 items-center justify-center rounded-2xl border border-[#E2DACB] bg-white text-xs text-[#6B6458]">
          <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Loading queue…
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[#CFC5B2] bg-[#FAF8F4] p-10 text-center text-sm text-[#6B6458]">
          <MessageSquare className="mx-auto mb-2 h-5 w-5 opacity-60" />
          No {statusFilter} questions right now.
        </div>
      ) : (
        <div className="space-y-4">
          {items.map((item) => {
            const answerVal = draftAnswers[item.id] ?? item.suggested_answer ?? "";
            const catVal = draftCategories[item.id] ?? "faq";
            const sourceHref = item.sample_thread_id
              ? `/dashboard/inbox?conversation=${encodeURIComponent(item.sample_thread_id)}`
              : item.sample_inquiry_id
              ? `/dashboard/leads/${encodeURIComponent(item.sample_inquiry_id)}`
              : null;

            return (
              <div key={item.id} className="rounded-2xl border border-[#E2DACB] bg-white p-4 shadow-sm sm:p-5">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-full bg-[#145441]/10 px-2.5 py-0.5 text-[11px] font-semibold text-[#145441]">
                      {CHANNEL_LABEL[item.channel] || item.channel}
                    </span>
                    <span className="rounded-full bg-[#F7F3EC] px-2.5 py-0.5 text-[11px] font-semibold text-[#5A544A] tabular-nums">
                      Asked {item.occurrence_count}×
                    </span>
                    {item.suggested_answer && statusFilter === "pending" && (
                      <span className="rounded-full bg-[#E8876B]/15 px-2.5 py-0.5 text-[10px] font-semibold text-[#B4523A]">
                        Agent reply pre-filled
                      </span>
                    )}
                  </div>
                  {sourceHref && (
                    <Link href={sourceHref} className="inline-flex items-center gap-1 text-xs font-medium text-[#145441] hover:underline">
                      View thread <ExternalLink className="h-3 w-3" />
                    </Link>
                  )}
                </div>

                <p className="mt-2.5 text-sm font-semibold text-[#1A1A18]">{item.guest_question}</p>

                {statusFilter === "pending" ? (
                  <div className="mt-3 space-y-2.5">
                    <textarea
                      rows={2}
                      value={answerVal}
                      onChange={(e) => setDraftAnswers((prev) => ({ ...prev, [item.id]: e.target.value }))}
                      placeholder="Write the verified answer guests should receive across WhatsApp, Echo & Guest App…"
                      className="w-full rounded-xl border border-[#DCD4C5] bg-[#FAF8F4] px-3 py-2 text-xs text-[#1A1A18] outline-none focus:border-[#145441]"
                    />
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <select
                        value={catVal}
                        onChange={(e) => setDraftCategories((prev) => ({ ...prev, [item.id]: e.target.value }))}
                        className="h-9 rounded-lg border border-[#DCD4C5] bg-white px-2.5 text-xs capitalize"
                      >
                        {CATEGORIES.map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={dismissMut.isPending}
                          onClick={() => dismissMut.mutate(item.id)}
                          className="inline-flex h-9 items-center gap-1 rounded-lg border border-[#DCD4C5] bg-white px-3 text-xs font-medium text-[#5A544A] hover:bg-[#F7F3EC]"
                        >
                          <X className="h-3.5 w-3.5" /> Dismiss
                        </button>
                        <button
                          type="button"
                          disabled={approveMut.isPending || answerVal.trim().length < 2}
                          onClick={() => approveMut.mutate({ item, answer: answerVal.trim(), category: catVal })}
                          className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#145441] px-4 text-xs font-semibold !text-white transition hover:bg-[#0f4032] disabled:opacity-50"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5 text-white" />
                          Approve &amp; Add to KB
                        </button>
                      </div>
                    </div>
                  </div>
                ) : (
                  item.suggested_answer && (
                    <p className="mt-2 rounded-lg bg-[#FAF8F4] px-3 py-2 text-xs text-[#5A544A]">{item.suggested_answer}</p>
                  )
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
