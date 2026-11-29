"use client";
import { useEffect, useRef, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Plus, Pencil, Trash2, X, History, AlertCircle, Loader2, RefreshCw, CheckCircle2, BookOpen, Upload, Globe } from "@/lib/icons";
import api from "@/lib/api";
import { cn, timeAgo } from "@/lib/utils";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/components/ui/toast";
import { failedText } from "@/components/ui/page";
import { BottomSheet, Tabs } from "@/components/ui/kit";
import { KnowledgeTestBox } from "@/components/knowledge/KnowledgeTestBox";
import { StructuredDataTab } from "@/components/knowledge/StructuredDataTab";
import { KnowledgeHistoryDrawer } from "@/components/knowledge/KnowledgeHistoryDrawer";
import { KnowledgeFreshnessPanel } from "@/components/knowledge/KnowledgeFreshnessPanel";
import { KnowledgeHealthCard } from "@/components/knowledge/KnowledgeHealthCard";
import { SocialApprovalQueue } from "@/components/knowledge/SocialApprovalQueue";
import { FlagBadges, SourceBadge } from "@/components/knowledge/SourceBadge";

interface KnowledgeEntry {
  id: string;
  category: string;
  question?: string | null;
  content: string;
  source: string;
  source_url?: string | null;
  alt_phrasings?: string[] | null;
  priority: number;
  is_active: boolean;
  review_status: string;
  embedding_status: string;
  embedding_error?: string | null;
  embedding_attempts?: number;
  embedded_at?: string | null;
  stale_since?: string | null;
  source_published_at?: string | null;
  content_flags?: string[] | null;
  property_id?: string | null;
  updated_at: string;
}

interface KnowledgeStats {
  total: number;
  active: number;
  pending_review: number;
  embedding_pending: number;
  embedding_failed: number;
  retrievable: number;
  stale?: number;
  last_indexed_at?: string | null;
  last_error?: string | null;
  search_available?: boolean;
}

interface PropertyLite {
  id: string;
  name: string;
}

const CATEGORIES = [
  { key: "faq", label: "FAQ", hint: "Common guest questions and their answers" },
  { key: "pricing", label: "Pricing", hint: "Rates, packages, seasonal pricing notes" },
  { key: "amenities", label: "Amenities", hint: "What's included. WiFi, AC, kitchen, bedding" },
  { key: "addons", label: "Add-ons", hint: "Extras guests can book. BBQ, bonfire, chef" },
  { key: "location", label: "Location", hint: "Where you are, landmarks, how to find you" },
  { key: "routes", label: "Routes", hint: "Distances and travel times to destinations" },
  { key: "policy", label: "Policies", hint: "Cancellation, check-in times, house rules" },
  { key: "availability", label: "Availability", hint: "Seasonal closures, minimum stays" },
  { key: "other", label: "Other", hint: "Anything else the AI should know" },
];

const CATEGORY_LABEL: Record<string, string> = Object.fromEntries(
  CATEGORIES.map((c) => [c.key, c.label]),
);

type FormState = {
  id?: string;
  category: string;
  question: string;
  content: string;
  priority: number;
  property_id: string;   // "" = applies to every property
};

const EMPTY_FORM: FormState = { category: "faq", question: "", content: "", priority: 0, property_id: "" };

// moreOpen lives in the page: on a phone its "+" sits in the tabs row (one top row).
function KnowledgeAndTrainingTab({ moreOpen, setMoreOpen }: { moreOpen: boolean; setMoreOpen: (open: boolean) => void }) {
  const queryClient = useQueryClient();
  const { toast } = useToast();

  const [form, setForm] = useState<FormState | null>(null);
  const [categoryFilter, setCategoryFilter] = useState<string>("");
  const [historyFor, setHistoryFor] = useState<string | null>(null);
  const [crawlOpen, setCrawlOpen] = useState(false);
  const [crawlUrls, setCrawlUrls] = useState("");
  const fileInputRef = useRef<HTMLInputElement>(null);

  const { data: stats } = useQuery<KnowledgeStats>({
    queryKey: ["knowledge-stats"],
    queryFn: () => api.get("/knowledge/stats").then((r) => r.data),
    retry: 1,
    // While anything is waiting to be indexed, keep checking: the owner should see it become usable, not guess.
    refetchInterval: (q) => ((q.state.data?.embedding_pending ?? 0) > 0 ? 5000 : false),
  });
  const indexing = (stats?.embedding_pending ?? 0) > 0;

  const { data, isLoading, isError, refetch } = useQuery<{ items: KnowledgeEntry[]; total: number }>({
    queryKey: ["knowledge", categoryFilter],
    queryFn: () =>
      api
        .get("/knowledge", { params: { include_inactive: true, ...(categoryFilter ? { category: categoryFilter } : {}) } })
        .then((r) => r.data),
    retry: 1,
    refetchInterval: indexing ? 5000 : false,
  });

  const { data: properties = [] } = useQuery<PropertyLite[]>({
    queryKey: ["properties-lite"],
    queryFn: () => api.get("/properties").then((r) => r.data),
    staleTime: 5 * 60_000,
  });
  const propertyName = (id?: string | null) => properties.find((p) => p.id === id)?.name ?? "one property";

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ["knowledge"] });
    queryClient.invalidateQueries({ queryKey: ["knowledge-stats"] });
    queryClient.invalidateQueries({ queryKey: ["knowledge-approvals"] });
    queryClient.invalidateQueries({ queryKey: ["knowledge-freshness"] });
  };

  const saveMutation = useMutation({
    mutationFn: (d: FormState) => {
      const payload = {
        category: d.category,
        question: d.question.trim() || null,
        content: d.content.trim(),
        priority: d.priority,
        // null on edit = "applies to every property"; the server reads an explicit null as clearing the scope.
        property_id: d.property_id || null,
      };
      return d.id ? api.patch(`/knowledge/${d.id}`, payload) : api.post("/knowledge", payload);
    },
    onSuccess: () => {
      invalidate();
      setForm(null);
      toast({
        variant: "success",
        title: "Saved",
        description: "The AI starts using the new wording once it has been indexed. Watch the status on the entry.",
      });
    },
    onError: (e: unknown) => {
      const err = e as { response?: { data?: { detail?: unknown } } };
      const detail = err?.response?.data?.detail;
      toast({
        variant: "error",
        title: "Couldn't save",
        description: typeof detail === "string" ? detail : "Check the fields and try again.",
      });
    },
  });

  const uploadMutation = useMutation({
    mutationFn: (file: File) => {
      const body = new FormData();
      body.append("file", file);
      return api.post("/knowledge/upload", body, {
        headers: { "Content-Type": "multipart/form-data" },
      }).then((r) => r.data as { entries_created: number; message: string });
    },
    onSuccess: (d) => {
      invalidate();
      toast({ variant: "success", title: "Uploaded", description: d.message });
    },
    onError: (e: unknown) => {
      const err = e as { response?: { data?: { detail?: unknown } } };
      const detail = err?.response?.data?.detail;
      toast({
        variant: "error",
        title: "Upload failed",
        description: typeof detail === "string" ? detail : "Try a PDF, Word doc, or plain text file under 15 MB.",
      });
    },
  });

  const crawlMutation = useMutation({
    mutationFn: (urls: string[]) =>
      api.post("/knowledge/crawl", { urls }).then((r) => r.data as { entries_created: number; message: string }),
    onSuccess: (d) => {
      invalidate();
      setCrawlOpen(false);
      setCrawlUrls("");
      toast({ variant: "success", title: "Added from website", description: d.message });
    },
    onError: (e: unknown) => {
      const err = e as { response?: { data?: { detail?: unknown } } };
      const detail = err?.response?.data?.detail;
      toast({
        variant: "error",
        title: "Couldn't fetch that page",
        description: typeof detail === "string" ? detail : "Check the URL and try again.",
      });
    },
  });

  // Every change says when it did not go through (they were silent before).
  const fail = (title: string) => (e: unknown) => toast({ variant: "error", title, description: failedText(e, "Try again in a moment.") });
  const deleteMutation = useMutation({
    mutationFn: (id: string) => api.delete(`/knowledge/${id}`),
    onSuccess: () => {
      invalidate();
      toast({ variant: "success", title: "Deleted" });
    },
    onError: fail("Not deleted"),
  });

  const toggleActive = useMutation({
    mutationFn: ({ id, is_active }: { id: string; is_active: boolean }) =>
      api.patch(`/knowledge/${id}`, { is_active }),
    onSuccess: invalidate,
    onError: fail("Not switched"),
  });

  const removePhrasing = useMutation({
    mutationFn: ({ id, phrasings }: { id: string; phrasings: string[] }) =>
      api.patch(`/knowledge/${id}`, { alt_phrasings: phrasings }),
    onSuccess: () => {
      invalidate();
      toast({ variant: "success", title: "Removed", description: "Re-indexing this entry." });
    },
    onError: fail("Phrasing not removed"),
  });

  const review = useMutation({
    mutationFn: ({ id, review_status }: { id: string; review_status: "approved" | "rejected" }) =>
      api.patch(`/knowledge/${id}`, { review_status }),
    onSuccess: (_d, v) => {
      invalidate();
      toast({
        variant: "success",
        title: v.review_status === "approved" ? "Approved" : "Rejected",
        description: v.review_status === "approved" ? "The AI can use it once indexing shows as done." : undefined,
      });
    },
    onError: () => toast({ variant: "error", title: "Couldn't update that entry" }),
  });

  const keepOutOfDate = useMutation({
    mutationFn: (id: string) => api.patch(`/knowledge/${id}`, { keep_out_of_date: true }),
    onSuccess: () => {
      invalidate();
      toast({ variant: "success", title: "Kept", description: "The AI can use this again." });
    },
    onError: fail("Not kept"),
  });

  const reindexAll = useMutation({
    mutationFn: () => api.post("/knowledge/reindex").then((r) => r.data as { queued: number }),
    onSuccess: (d) => {
      invalidate();
      toast({
        variant: "success",
        title: d.queued ? `Re-indexing ${d.queued} entr${d.queued === 1 ? "y" : "ies"}` : "Nothing to re-index",
      });
    },
    onError: () => toast({ variant: "error", title: "Couldn't start indexing", description: "Try again in a minute." }),
  });

  const reembed = useMutation({
    mutationFn: (id: string) => api.post(`/knowledge/${id}/reembed`),
    onSuccess: () => {
      invalidate();
      toast({ variant: "success", title: "Re-indexing…" });
    },
    onError: fail("Re-indexing not started"),
  });

  const entries = data?.items ?? [];

  return (
    <div className="h-full flex flex-col">
      {/* Header */}
      <div className="px-4 py-3 md:px-6 md:py-5 bg-white border-b border-[var(--haip-border)] flex-shrink-0">
        <div className="flex flex-wrap items-start justify-between gap-4 max-md:hidden">
          <div className="min-w-[16rem] flex-1">
            <h1 className="haip-page-title">AI Knowledge Base</h1>
            <p className="text-sm text-[var(--haip-fg-subtle)] mt-0.5 max-w-2xl">
              What your AI concierge knows about your properties. Live availability and rates come from your
              calendar and rate card. Everything else (amenities, add-ons, routes, policies) it learns here.
              Edits are used only after the entry shows as indexed.
            </p>
          </div>
          {/* Desktop actions. On a phone the page's "+" opens the sheet below instead. */}
          <div className="flex items-center gap-2 flex-shrink-0">
            <input
              ref={fileInputRef}
              type="file"
              accept=".pdf,.docx,.txt,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) uploadMutation.mutate(file);
                e.target.value = "";
              }}
            />
            <button
              onClick={() => fileInputRef.current?.click()}
              disabled={uploadMutation.isPending}
              title="Upload a PDF, Word doc, or text file -- added as pending entries for you to review"
              className="flex items-center gap-1.5 px-3.5 py-2 bg-white border border-[var(--haip-border)] text-[var(--haip-fg-2)] rounded-xl text-sm font-semibold hover:bg-[var(--haip-surface)] transition-colors disabled:opacity-50 max-md:hidden"
            >
              {uploadMutation.isPending ? <Loader2 size={15} className="animate-spin" /> : <Upload size={15} />}
              Upload document
            </button>
            <button
              onClick={() => setCrawlOpen(true)}
              title="Pull content from your website (e.g. your FAQ or amenities page) -- added as pending entries for you to review"
              className="flex items-center gap-1.5 px-3.5 py-2 bg-white border border-[var(--haip-border)] text-[var(--haip-fg-2)] rounded-xl text-sm font-semibold hover:bg-[var(--haip-surface)] transition-colors max-md:hidden"
            >
              <Globe size={15} /> Add from website
            </button>
            <button
              onClick={() => setForm({ ...EMPTY_FORM })}
              className="flex items-center gap-1.5 px-4 py-2 bg-primary text-primary-foreground rounded-xl text-sm font-semibold hover:bg-primary transition-colors"
            >
              <Plus size={15} /> Add knowledge
            </button>
          </div>
        </div>
        <BottomSheet open={moreOpen} onOpenChange={setMoreOpen} title="Add knowledge">
          <div className="grid gap-2">
            <button type="button" onClick={() => { setMoreOpen(false); setForm({ ...EMPTY_FORM }); }}
              className="inline-flex min-h-12 w-full items-center gap-2 rounded-xl bg-primary px-4 text-[15px] font-semibold text-primary-foreground">
              <Pencil size={17} aria-hidden /> Write an entry
            </button>
            <button type="button" disabled={uploadMutation.isPending} onClick={() => { setMoreOpen(false); fileInputRef.current?.click(); }}
              className="inline-flex min-h-12 w-full items-center gap-2 rounded-xl border border-[var(--haip-border)] px-4 text-[15px] font-semibold disabled:opacity-50">
              <Upload size={17} aria-hidden /> A document (PDF, Word or text)
            </button>
            <button type="button" onClick={() => { setMoreOpen(false); setCrawlOpen(true); }}
              className="inline-flex min-h-12 w-full items-center gap-2 rounded-xl border border-[var(--haip-border)] px-4 text-[15px] font-semibold">
              <Globe size={17} aria-hidden /> Your website
            </button>
            <p className="text-[13px] text-[var(--haip-fg-subtle)]">A document or your website is added as pending entries for you to review.</p>
          </div>
        </BottomSheet>

        {stats && (
          <div className="flex flex-wrap items-center gap-4 mt-4 text-xs max-md:mt-0">
            <span className="inline-flex items-center gap-1.5 text-primary font-medium">
              <CheckCircle2 size={13} /> {stats.retrievable} answers the AI can use
            </span>
            {stats.last_indexed_at && (
              <span className="text-[var(--haip-fg-subtle)]">last indexed {timeAgo(stats.last_indexed_at)}</span>
            )}
            {stats.embedding_pending > 0 && (
              <span className="inline-flex items-center gap-1.5 text-[var(--haip-fg-subtle)]">
                <Loader2 size={12} className="animate-spin" /> {stats.embedding_pending} indexing: not usable yet
              </span>
            )}
            {stats.embedding_failed > 0 && (
              <span className="inline-flex items-center gap-1.5 text-[var(--haip-status-danger-fg)]" title={stats.last_error ?? undefined}>
                <AlertCircle size={12} /> {stats.embedding_failed} failed to index. The AI cannot use{" "}
                {stats.embedding_failed === 1 ? "it" : "them"}
              </span>
            )}
            {!!stats.stale && (
              <span className="inline-flex items-center gap-1.5 text-[var(--haip-status-warning-fg)]">
                <AlertCircle size={12} /> {stats.stale} out of date. Not used
              </span>
            )}
            {(stats.embedding_failed > 0 || stats.embedding_pending > 0) && (
              <button
                onClick={() => reindexAll.mutate()}
                disabled={reindexAll.isPending}
                className="inline-flex items-center gap-1 text-primary font-semibold hover:underline disabled:opacity-50"
              >
                <RefreshCw size={11} className={reindexAll.isPending ? "animate-spin" : undefined} /> Retry indexing
              </button>
            )}
            {stats.pending_review > 0 && (
              <span className="inline-flex items-center gap-1.5 text-[var(--haip-status-warning-fg)]">
                <AlertCircle size={12} /> {stats.pending_review} awaiting review
              </span>
            )}
          </div>
        )}
        {stats && stats.search_available === false && (
          <p className="mt-3 text-xs text-[var(--haip-status-danger-fg)]">
            Knowledge search is not available on this deployment, so the AI is answering without your knowledge base.
          </p>
        )}
        {stats && stats.embedding_failed > 0 && stats.last_error && (
          <p className="mt-2 text-[11px] text-[var(--haip-status-danger-fg)] break-words">Last indexing error: {stats.last_error}</p>
        )}
      </div>

      <div className="flex-1 overflow-y-auto p-6">
        <div className="max-w-4xl space-y-5">
          <KnowledgeFreshnessPanel />
          <KnowledgeHealthCard />
          <SocialApprovalQueue />
          <KnowledgeTestBox properties={properties} />

          {/* Category filter */}
          <div className="flex flex-wrap gap-1.5">
            <button
              onClick={() => setCategoryFilter("")}
              className={cn(
                "px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors",
                !categoryFilter
                  ? "bg-[var(--haip-primary-tint)] border-[color-mix(in_srgb,var(--primary)_25%,transparent)] text-[var(--accent-foreground)]"
                  : "bg-white border-[var(--haip-border)] text-[var(--haip-fg-muted)] hover:border-[var(--haip-border-strong)]",
              )}
            >
              All
            </button>
            {CATEGORIES.map((c) => (
              <button
                key={c.key}
                onClick={() => setCategoryFilter(c.key)}
                className={cn(
                  "px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors",
                  categoryFilter === c.key
                    ? "bg-[var(--haip-primary-tint)] border-[color-mix(in_srgb,var(--primary)_25%,transparent)] text-[var(--accent-foreground)]"
                    : "bg-white border-[var(--haip-border)] text-[var(--haip-fg-muted)] hover:border-[var(--haip-border-strong)]",
                )}
              >
                {c.label}
              </button>
            ))}
          </div>

          {/* List */}
          {isLoading ? (
            <div className="space-y-2">
              {[1, 2, 3].map((i) => (
                <Skeleton key={i} className="h-20 rounded-2xl" />
              ))}
            </div>
          ) : isError ? (
            <div className="flex items-start gap-3 px-4 py-3.5 bg-[var(--haip-status-danger-bg)] border border-[var(--haip-status-danger-border)] rounded-xl text-sm text-[var(--haip-status-danger-fg)]">
              <AlertCircle size={16} className="flex-shrink-0 mt-0.5" />
              <div className="flex-1">
                <p className="font-medium">Couldn&apos;t load the knowledge base.</p>
              </div>
              <button
                onClick={() => refetch()}
                className="flex items-center gap-1.5 px-3 py-1.5 bg-white border border-[var(--haip-status-danger-border)] text-[var(--haip-status-danger-fg)] rounded-lg text-xs font-semibold hover:bg-[var(--haip-status-danger-bg)] transition-colors flex-shrink-0"
              >
                <RefreshCw size={12} /> Retry
              </button>
            </div>
          ) : entries.length === 0 ? (
            <div className="bg-white rounded-2xl border border-[var(--haip-border)] shadow-sm p-10 text-center">
              <div className="w-10 h-10 rounded-full bg-[var(--haip-primary-tint)] flex items-center justify-center mx-auto mb-3">
                <BookOpen size={18} className="text-primary" />
              </div>
              <p className="text-sm font-semibold text-[var(--haip-fg-2)]">Nothing here yet</p>
              <p className="text-xs text-[var(--haip-fg-subtle)] mt-1 max-w-sm mx-auto">
                Until you add something, the AI can only answer availability and pricing questions. Start with
                your most-asked questions. Pets, check-in time, what&apos;s included.
              </p>
              <button
                onClick={() => setForm({ ...EMPTY_FORM })}
                className="mt-4 inline-flex items-center gap-1.5 px-4 py-2 bg-primary text-white rounded-xl text-sm font-semibold hover:bg-primary transition-colors"
              >
                <Plus size={14} /> Add the first one
              </button>
            </div>
          ) : (
            <div className="space-y-2">
              {entries.map((e) => (
                <div
                  key={e.id}
                  className={cn(
                    "bg-white rounded-2xl border shadow-sm p-4 transition-all",
                    e.is_active ? "border-[var(--haip-border)]" : "border-[var(--haip-border)] opacity-60",
                  )}
                >
                  <div className="flex items-start gap-3">
                    <div className="flex-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2 mb-1">
                        <span className="text-[11.5px] font-semibold uppercase tracking-wider text-primary bg-[var(--haip-primary-tint)] px-1.5 py-0.5 rounded">
                          {CATEGORY_LABEL[e.category] ?? e.category}
                        </span>
                        <SourceBadge source={e.source} />
                        <FlagBadges flags={e.content_flags} />
                        {e.property_id && (
                          <span className="text-[11.5px] text-[var(--haip-status-info-fg)] bg-[var(--haip-status-info-bg)] px-1.5 py-0.5 rounded">
                            only {propertyName(e.property_id)}
                          </span>
                        )}
                        {e.review_status === "pending" && (
                          <span className="text-[11.5px] text-[var(--haip-status-warning-fg)] bg-[var(--haip-status-warning-bg)] px-1.5 py-0.5 rounded">
                            needs review. Not used yet
                          </span>
                        )}
                        {e.review_status === "rejected" && (
                          <span className="text-[11.5px] text-[var(--haip-fg-subtle)] bg-[var(--haip-status-neutral-bg)] px-1.5 py-0.5 rounded">rejected</span>
                        )}
                        {e.stale_since && (
                          <span className="text-[11.5px] text-[var(--haip-status-warning-fg)] bg-[var(--haip-status-warning-bg)] px-1.5 py-0.5 rounded">
                            no longer on the source. Not used
                          </span>
                        )}
                        {e.embedding_status === "pending" && (
                          <span className="inline-flex items-center gap-1 text-[11.5px] text-[var(--haip-fg-subtle)]">
                            <Loader2 size={9} className="animate-spin" /> indexing: not usable until done
                          </span>
                        )}
                        {e.embedding_status === "failed" && (
                          <span
                            className="text-[11.5px] text-[var(--haip-status-danger-fg)] bg-[var(--haip-status-danger-bg)] px-1.5 py-0.5 rounded"
                            title={e.embedding_error ?? undefined}
                          >
                            indexing failed. Not used
                          </span>
                        )}
                        {e.embedding_status === "done" && e.embedded_at && (
                          <span className="text-[11.5px] text-[var(--haip-fg-subtle)]">indexed {timeAgo(e.embedded_at)}</span>
                        )}
                        {!e.is_active && (
                          <span className="text-[11.5px] text-[var(--haip-fg-subtle)] bg-[var(--haip-status-neutral-bg)] px-1.5 py-0.5 rounded">off</span>
                        )}
                      </div>
                      {e.embedding_status === "failed" && e.embedding_error && (
                        <p className="text-[11px] text-[var(--haip-status-danger-fg)] mb-1 break-words">{e.embedding_error}</p>
                      )}
                      {e.question && <p className="text-sm font-semibold text-[var(--haip-fg)]">{e.question}</p>}
                      <p className="text-xs text-[var(--haip-fg-muted)] leading-relaxed mt-0.5 whitespace-pre-wrap">{e.content}</p>

                      {/* Generated automatically -- shown so the owner can
                          see what the AI will recognise, and remove any that
                          miss the point. */}
                      {!!e.alt_phrasings?.length && (
                        <div className="mt-2">
                          <p className="text-[11.5px] uppercase tracking-wider text-[var(--haip-fg-subtle)] mb-1">
                            Also recognises
                          </p>
                          <div className="flex flex-wrap gap-1">
                            {e.alt_phrasings.map(p => (
                              <span
                                key={p}
                                className="inline-flex items-center gap-1 px-1.5 py-0.5 bg-[var(--haip-surface)] border border-[var(--haip-border)] rounded text-[11.5px] text-[var(--haip-fg-muted)]"
                              >
                                {p}
                                <button
                                  onClick={() =>
                                    removePhrasing.mutate({
                                      id: e.id,
                                      phrasings: (e.alt_phrasings ?? []).filter(x => x !== p),
                                    })
                                  }
                                  className="text-[var(--haip-fg-subtle)]/70 hover:text-[var(--haip-status-danger-fg)]"
                                  title="Remove this phrasing"
                                >
                                  ×
                                </button>
                              </span>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>

                    <div className="flex items-center gap-1 flex-shrink-0">
                      {e.review_status === "pending" && (
                        <>
                          <button
                            onClick={() => review.mutate({ id: e.id, review_status: "approved" })}
                            disabled={review.isPending}
                            title="Let the AI use this"
                            className="px-2 py-1.5 text-primary hover:text-[var(--accent-foreground)] text-[11px] font-semibold whitespace-nowrap"
                          >
                            Approve
                          </button>
                          <button
                            onClick={() => review.mutate({ id: e.id, review_status: "rejected" })}
                            disabled={review.isPending}
                            title="Never use this"
                            className="px-2 py-1.5 text-[var(--haip-fg-subtle)] hover:text-[var(--haip-status-danger-fg)] text-[11px] font-medium whitespace-nowrap"
                          >
                            Reject
                          </button>
                        </>
                      )}
                      {e.stale_since && (
                        <button
                          onClick={() => keepOutOfDate.mutate(e.id)}
                          title="The source no longer has this, but it is still true. Let the AI use it"
                          className="px-2 py-1.5 text-primary hover:text-[var(--accent-foreground)] text-[11px] font-semibold whitespace-nowrap"
                        >
                          Keep
                        </button>
                      )}
                      {e.embedding_status === "failed" && (
                        <button
                          onClick={() => reembed.mutate(e.id)}
                          title="Retry indexing"
                          className="p-1.5 text-[var(--haip-fg-subtle)] hover:text-primary transition-colors"
                        >
                          <RefreshCw size={14} />
                        </button>
                      )}
                      {/* Label is the action, not the state -- a bare "Off"
                          next to an active entry reads as its status and
                          inverts the meaning for the user. */}
                      <button
                        onClick={() => toggleActive.mutate({ id: e.id, is_active: !e.is_active })}
                        title={e.is_active ? "Stop the AI using this" : "Let the AI use this"}
                        className="px-2 py-1.5 text-[var(--haip-fg-subtle)] hover:text-[var(--haip-fg)] transition-colors text-[11px] font-medium whitespace-nowrap"
                      >
                        {e.is_active ? "Turn off" : "Turn on"}
                      </button>
                      <button
                        onClick={() =>
                          setForm({
                            id: e.id,
                            category: e.category,
                            question: e.question ?? "",
                            content: e.content,
                            priority: e.priority,
                            property_id: e.property_id ?? "",
                          })
                        }
                        title="Edit"
                        className="p-1.5 text-[var(--haip-fg-subtle)] hover:text-primary transition-colors"
                      >
                        <Pencil size={14} />
                      </button>
                      <button
                        onClick={() => setHistoryFor(e.id)}
                        title="History: who changed this and what it said before"
                        aria-label="History"
                        className="p-1.5 text-[var(--haip-fg-subtle)] hover:text-primary transition-colors"
                      >
                        <History size={14} />
                      </button>
                      <button
                        onClick={() => {
                          if (confirm("Delete this entry? The AI will stop using it immediately.")) {
                            deleteMutation.mutate(e.id);
                          }
                        }}
                        title="Delete"
                        className="p-1.5 text-[var(--haip-fg-subtle)] hover:text-[var(--haip-status-danger-fg)] transition-colors"
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <KnowledgeHistoryDrawer entryId={historyFor} onClose={() => setHistoryFor(null)} />

      {/* Editor modal */}
      {form && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-lg max-h-[90vh] overflow-y-auto" style={{ maxHeight: "calc(100dvh - 2rem)" }}>
            <div className="px-5 py-4 border-b border-[var(--haip-border)] flex items-center justify-between sticky top-0 bg-white">
              <p className="text-sm font-semibold text-[var(--haip-fg)]">
                {form.id ? "Edit knowledge" : "Add knowledge"}
              </p>
              <button onClick={() => setForm(null)} className="text-[var(--haip-fg-subtle)] hover:text-[var(--haip-fg-muted)]">
                <X size={16} />
              </button>
            </div>

            <div className="p-5 space-y-4">
              <div>
                <label className="block text-xs font-medium text-[var(--haip-fg-muted)] mb-1.5">Category</label>
                <select
                  value={form.category}
                  onChange={(e) => setForm({ ...form, category: e.target.value })}
                  className="w-full px-3 py-2 border border-[var(--haip-border)] rounded-lg text-sm bg-white focus:outline-none focus:ring-2 focus:ring-primary/30"
                >
                  {CATEGORIES.map((c) => (
                    <option key={c.key} value={c.key}>
                      {c.label}
                    </option>
                  ))}
                </select>
                <p className="text-[11px] text-[var(--haip-fg-subtle)] mt-1">
                  {CATEGORIES.find((c) => c.key === form.category)?.hint}
                </p>
              </div>

              <div>
                <label className="block text-xs font-medium text-[var(--haip-fg-muted)] mb-1.5">
                  Guest question{" "}
                  {form.category === "faq" ? (
                    <span className="text-[var(--haip-status-danger-fg)]">*</span>
                  ) : (
                    <span className="text-[var(--haip-fg-subtle)] font-normal">(optional)</span>
                  )}
                </label>
                <input
                  value={form.question}
                  onChange={(e) => setForm({ ...form, question: e.target.value })}
                  placeholder="Do you allow pets?"
                  className="w-full px-3 py-2 border border-[var(--haip-border)] rounded-lg text-sm bg-white focus:outline-none focus:ring-2 focus:ring-primary/30"
                />
                <p className="text-[11px] text-[var(--haip-fg-subtle)] mt-1">
                  Write it the way a guest would ask. That&apos;s what the AI matches against.
                </p>
              </div>

              <div>
                <label className="block text-xs font-medium text-[var(--haip-fg-muted)] mb-1.5">
                  What the AI should know <span className="text-[var(--haip-status-danger-fg)]">*</span>
                </label>
                <textarea
                  value={form.content}
                  onChange={(e) => setForm({ ...form, content: e.target.value })}
                  rows={5}
                  placeholder="Pets are welcome at no extra charge…"
                  className="w-full px-3 py-2 border border-[var(--haip-border)] rounded-lg text-sm bg-white focus:outline-none focus:ring-2 focus:ring-primary/30 resize-y"
                />
                <p className="text-[11px] text-[var(--haip-fg-subtle)] mt-1">
                  Be specific and factual. The AI will paraphrase this in your brand voice. It won&apos;t quote
                  it word for word.
                </p>
              </div>

              {properties.length > 1 && (
                <div>
                  <label className="block text-xs font-medium text-[var(--haip-fg-muted)] mb-1.5">Applies to</label>
                  <select
                    value={form.property_id}
                    onChange={(e) => setForm({ ...form, property_id: e.target.value })}
                    className="w-full px-3 py-2 border border-[var(--haip-border)] rounded-lg text-sm bg-white focus:outline-none focus:ring-2 focus:ring-primary/30"
                  >
                    <option value="">Every property</option>
                    {properties.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} only
                      </option>
                    ))}
                  </select>
                  <p className="text-[11px] text-[var(--haip-fg-subtle)] mt-1">
                    A property-only entry is never offered to guests asking about another property.
                  </p>
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-[var(--haip-fg-muted)] mb-1.5">
                  Priority <span className="text-[var(--haip-fg-subtle)] font-normal">(0–100)</span>
                </label>
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={form.priority}
                  onChange={(e) => setForm({ ...form, priority: Number(e.target.value) })}
                  className="w-32 px-3 py-2 border border-[var(--haip-border)] rounded-lg text-sm bg-white focus:outline-none focus:ring-2 focus:ring-primary/30"
                />
                <p className="text-[11px] text-[var(--haip-fg-subtle)] mt-1">
                  Breaks ties when two entries match a question equally well. Leave at 0 unless something must win.
                </p>
              </div>
            </div>

            <div className="px-5 py-4 border-t border-[var(--haip-border)] flex items-center justify-end gap-2 sticky bottom-0 bg-white">
              <button
                onClick={() => setForm(null)}
                className="px-4 py-2 text-sm text-[var(--haip-fg-muted)] hover:text-[var(--haip-fg)] transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={() => saveMutation.mutate(form)}
                disabled={
                  saveMutation.isPending ||
                  !form.content.trim() ||
                  (form.category === "faq" && !form.question.trim())
                }
                className="flex items-center gap-1.5 px-5 py-2 bg-primary text-white rounded-xl text-sm font-semibold hover:bg-primary transition-colors disabled:opacity-50"
              >
                {saveMutation.isPending && <Loader2 size={13} className="animate-spin" />}
                Save
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Add from website modal */}
      {crawlOpen && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-lg max-h-[90vh] overflow-y-auto" style={{ maxHeight: "calc(100dvh - 2rem)" }}>
            <div className="px-5 py-4 border-b border-[var(--haip-border)] flex items-center justify-between sticky top-0 bg-white">
              <p className="text-sm font-semibold text-[var(--haip-fg)]">Add from website</p>
              <button onClick={() => setCrawlOpen(false)} className="text-[var(--haip-fg-subtle)] hover:text-[var(--haip-fg-muted)]">
                <X size={16} />
              </button>
            </div>

            <div className="p-5 space-y-3">
              <label className="block text-xs font-medium text-[var(--haip-fg-muted)] mb-1.5">
                Page URLs <span className="text-[var(--haip-status-danger-fg)]">*</span>
              </label>
              <textarea
                value={crawlUrls}
                onChange={(e) => setCrawlUrls(e.target.value)}
                rows={5}
                placeholder={"https://yourproperty.com/faq\nhttps://yourproperty.com/amenities"}
                className="w-full px-3 py-2 border border-[var(--haip-border)] rounded-lg text-sm bg-white focus:outline-none focus:ring-2 focus:ring-primary/30 resize-y font-mono"
              />
              <p className="text-[11px] text-[var(--haip-fg-subtle)]">
                One URL per line, up to 5 pages at a time. Point it at specific pages that actually matter. Your
                FAQ, amenities, or policies page. Not your homepage. Content lands as pending entries for you to
                review before the AI can use it.
              </p>
            </div>

            <div className="px-5 py-4 border-t border-[var(--haip-border)] flex items-center justify-end gap-2 sticky bottom-0 bg-white">
              <button
                onClick={() => setCrawlOpen(false)}
                className="px-4 py-2 text-sm text-[var(--haip-fg-muted)] hover:text-[var(--haip-fg)] transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={() => {
                  const urls = crawlUrls.split("\n").map((u) => u.trim()).filter(Boolean).slice(0, 5);
                  if (urls.length) crawlMutation.mutate(urls);
                }}
                disabled={crawlMutation.isPending || !crawlUrls.trim()}
                className="flex items-center gap-1.5 px-5 py-2 bg-primary text-white rounded-xl text-sm font-semibold hover:bg-primary transition-colors disabled:opacity-50"
              >
                {crawlMutation.isPending && <Loader2 size={13} className="animate-spin" />}
                Fetch &amp; add
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

type Tab = "knowledge" | "structured";

export default function KnowledgePage() {
  const [tab, setTab] = useState<Tab>("knowledge");
  const [addOpen, setAddOpen] = useState(false);
  // ?tab=structured (the sales agent checklist's Fix links). Read after mount: the first render must match the server's.
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("tab") === "structured") setTab("structured");
  }, []);
  return (
    <div className="flex h-full flex-col">
      <div className="flex flex-shrink-0 items-center gap-2 border-b border-[var(--haip-border)] bg-[var(--haip-card)] px-4 pt-3 max-md:pb-3 sm:px-6">
        <Tabs
          label="Knowledge base sections" value={tab} onChange={(v) => setTab(v as Tab)} className="min-w-0 max-w-md flex-1"
          items={[
            { value: "knowledge", label: <><span className="md:hidden">Knowledge</span><span className="max-md:hidden">Knowledge & Training</span></> },
            { value: "structured", label: <><span className="md:hidden">Business data</span><span className="max-md:hidden">Structured Business Data</span></> },
          ]}
        />
        {tab === "knowledge" && (
          <button type="button" onClick={() => setAddOpen(true)} aria-label="Add knowledge"
            className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-primary text-primary-foreground md:hidden">
            <Plus size={20} aria-hidden />
          </button>
        )}
      </div>
      <div className="min-h-0 flex-1">
        {tab === "knowledge" ? <KnowledgeAndTrainingTab moreOpen={addOpen} setMoreOpen={setAddOpen} /> : <StructuredDataPane />}
      </div>
    </div>
  );
}

function StructuredDataPane() {
  const { data: properties = [] } = useQuery<PropertyLite[]>({
    queryKey: ["properties-lite"],
    queryFn: () => api.get("/properties").then((r) => r.data),
    staleTime: 5 * 60_000,
  });
  return (
    <div className="flex h-full flex-col overflow-y-auto">
      <StructuredDataTab />
      <div className="mx-auto w-full max-w-4xl px-4 pb-8 sm:px-6">
        <KnowledgeTestBox properties={properties} />
      </div>
    </div>
  );
}
