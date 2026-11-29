"use client";
import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Plus, Pencil, Trash2, Globe, User, X, MessageSquare } from "@/lib/icons";
import api from "@/lib/api";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/components/ui/toast";
import { LoadFailed, failedText } from "@/components/ui/page";

interface SavedReply {
  id: string;
  title: string;
  body: string;
  language: string;
  usage_count: number;
  user_id?: string;
  created_by: string;
}

const SEED_REPLIES = [
  { title: "Welcome back", body: "Welcome back, {{guest.name}}! How can we help you today?" },
  { title: "Sending rate quote", body: "Hi {{guest.name}}, here's the rate for {{property.name}}: ₹{{rate}} per night for {{check_in}} – {{check_out}}." },
  { title: "Check-in tomorrow", body: "Hi {{guest.name}}, just a reminder — your check-in at {{property.name}} is tomorrow. Looking forward to welcoming you!" },
  { title: "Following up", body: "Hi {{guest.name}}, following up on your inquiry. Would you like to proceed with a booking for {{check_in}}?" },
  { title: "Available! Confirm dates?", body: "Great news, {{property.name}} is available for your dates! Would you like to confirm {{check_in}} – {{check_out}}?" },
  { title: "Apology — checking", body: "I'm so sorry for the inconvenience, {{guest.name}}. Let me check on this right away and get back to you shortly." },
];

export default function SavedRepliesPage() {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [form, setForm] = useState<{ id?: string; title: string; body: string; language: string } | null>(null);

  const repliesQ = useQuery<SavedReply[]>({
    queryKey: ["saved-replies"],
    queryFn: () => api.get("/saved-replies").then(r => r.data),
  });
  const { data: replies = [], isLoading } = repliesQ;
  // "Seed defaults" only when the list is really empty: after a failed load it would add duplicates.
  const reallyEmpty = repliesQ.isSuccess && replies.length === 0;

  const saveMutation = useMutation({
    mutationFn: (data: { id?: string; title: string; body: string; language: string }) =>
      data.id
        ? api.patch(`/saved-replies/${data.id}`, { title: data.title, body: data.body, language: data.language })
        : api.post("/saved-replies", { title: data.title, body: data.body, language: data.language }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["saved-replies"] });
      setForm(null);
      toast({ variant: "success", title: "Saved reply saved" });
    },
    onError: e => toast({ variant: "error", title: "Reply not saved", description: failedText(e, "Try again in a moment.") }),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => api.delete(`/saved-replies/${id}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["saved-replies"] });
      toast({ variant: "success", title: "Deleted" });
    },
    onError: e => toast({ variant: "error", title: "Not deleted", description: failedText(e, "Try again in a moment.") }),
  });

  const seedMutation = useMutation({
    mutationFn: () =>
      Promise.all(SEED_REPLIES.map(r => api.post("/saved-replies", { ...r, language: "en" }))),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["saved-replies"] });
      toast({ variant: "success", title: `Seeded ${SEED_REPLIES.length} replies` });
    },
    onError: e => {
      queryClient.invalidateQueries({ queryKey: ["saved-replies"] });       // some may have been added: show what is there
      toast({ variant: "error", title: "Not all default replies were added", description: failedText(e, "Check the list, then try again.") });
    },
  });

  return (
    <div className="max-w-2xl mx-auto p-6 space-y-6">
      <div className="flex items-center gap-3">
        <div className="w-9 h-9 rounded-xl bg-[var(--haip-primary-tint)] flex items-center justify-center">
          <MessageSquare size={18} className="text-primary" />
        </div>
        <div>
          <h1 className="haip-page-title">Saved replies</h1>
          <p className="text-xs text-[var(--haip-fg-subtle)]">Canned responses · trigger with / in composer</p>
        </div>
        <div className="ml-auto flex items-center gap-2">
          {reallyEmpty && (
            <button
              onClick={() => seedMutation.mutate()}
              disabled={seedMutation.isPending}
              className="text-xs text-[var(--haip-fg-subtle)] border border-[var(--haip-border)] hover:bg-[var(--haip-surface)] px-3 py-1.5 rounded-lg transition-colors"
            >
              Seed defaults
            </button>
          )}
          <button
            onClick={() => setForm({ title: "", body: "", language: "en" })}
            className="flex items-center gap-1.5 text-xs bg-primary text-white px-3 py-1.5 rounded-lg font-medium hover:bg-primary transition-colors"
          >
            <Plus size={13} /> New reply
          </button>
        </div>
      </div>

      {isLoading ? (
        <div className="space-y-3">
          {Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-16 rounded-xl" />)}
        </div>
      ) : repliesQ.isError ? (
        <LoadFailed what="your saved replies" error={repliesQ.error} onRetry={() => repliesQ.refetch()} />
      ) : replies.length === 0 ? (
        <div className="text-center py-16 text-[var(--haip-fg-subtle)] text-sm">
          No saved replies yet. Click "New reply" or "Seed defaults".
        </div>
      ) : (
        <div className="space-y-2">
          {replies.map(r => (
            <div key={r.id} className="flex items-start gap-3 bg-white border border-[var(--haip-border)] rounded-xl p-4 hover:border-[var(--haip-border)] transition-colors">
              {r.user_id
                ? <User size={14} className="text-[var(--haip-fg-subtle)] mt-0.5 flex-shrink-0" />
                : <Globe size={14} className="text-primary mt-0.5 flex-shrink-0" />}
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 mb-1">
                  <p className="text-sm font-semibold text-[var(--haip-fg)]">{r.title}</p>
                  {r.language && r.language !== "en" && (
                    <Badge variant="ghost" className="text-[11.5px] capitalize">{r.language}</Badge>
                  )}
                  <span className="text-[11.5px] text-[var(--haip-fg-subtle)] ml-auto">{r.usage_count} uses</span>
                </div>
                <p className="text-xs text-[var(--haip-fg-subtle)] truncate">{r.body}</p>
              </div>
              <div className="flex items-center gap-1 flex-shrink-0">
                <button aria-label={`Edit ${r.title}`}
                  onClick={() => setForm({ id: r.id, title: r.title, body: r.body, language: r.language })}
                  className="size-11 rounded-lg flex items-center justify-center text-[var(--haip-fg-subtle)] hover:text-[var(--haip-fg-2)] hover:bg-[var(--haip-status-neutral-bg)] transition-colors"
                >
                  <Pencil size={13} />
                </button>
                <button aria-label={`Delete ${r.title}`} disabled={deleteMutation.isPending}
                  onClick={() => { if (confirm(`Delete the saved reply "${r.title}"? This cannot be undone.`)) deleteMutation.mutate(r.id); }}
                  className="size-11 rounded-lg flex items-center justify-center text-[var(--haip-fg-subtle)] hover:text-[var(--haip-status-danger-fg)] hover:bg-[var(--haip-status-danger-bg)] transition-colors"
                >
                  <Trash2 size={13} />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Form modal */}
      {form && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md p-6">
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-bold text-[var(--haip-fg)]">{form.id ? "Edit" : "New"} saved reply</h3>
              <button onClick={() => setForm(null)}><X size={16} className="text-[var(--haip-fg-subtle)]" /></button>
            </div>
            <div className="space-y-3 mb-5">
              <div>
                <label className="block text-xs font-semibold text-[var(--haip-fg-subtle)] mb-1">Title</label>
                <input
                  value={form.title}
                  onChange={e => setForm(f => f ? { ...f, title: e.target.value } : f)}
                  placeholder="e.g. Welcome back"
                  className="w-full text-sm border border-[var(--haip-border)] rounded-xl px-3 py-2 focus:outline-none focus:ring-2 focus:ring-primary"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[var(--haip-fg-subtle)] mb-1">Body</label>
                <textarea
                  value={form.body}
                  onChange={e => setForm(f => f ? { ...f, body: e.target.value } : f)}
                  rows={4}
                  placeholder="Use {{guest.name}}, {{property.name}}, {{check_in}}, {{check_out}}"
                  className="w-full text-sm border border-[var(--haip-border)] rounded-xl px-3 py-2 focus:outline-none focus:ring-2 focus:ring-primary resize-none"
                />
                <p className="text-[11px] text-[var(--haip-fg-subtle)] mt-1">
                  Merge fields: {"{{guest.name}} {{property.name}} {{check_in}} {{check_out}} {{owner.name}}"}
                </p>
              </div>
            </div>
            <div className="flex gap-2">
              <button onClick={() => setForm(null)} className="flex-1 py-2.5 border border-[var(--haip-border)] rounded-xl text-sm text-[var(--haip-fg-muted)] hover:bg-[var(--haip-surface)]">Cancel</button>
              <button
                onClick={() => { if (form) saveMutation.mutate(form); }}
                disabled={!form.title.trim() || !form.body.trim() || saveMutation.isPending}
                className="flex-1 py-2.5 bg-primary hover:bg-primary disabled:opacity-40 text-white font-semibold rounded-xl text-sm"
              >
                {form.id ? "Update" : "Create"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
