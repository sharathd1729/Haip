"use client";
import { useState, useRef, useEffect, useCallback, useMemo, Suspense } from "react";
import { useSearchParams } from "next/navigation";
import dynamic from "next/dynamic";
import { useQuery, useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useSession } from "next-auth/react";
import { Inbox as InboxIcon, Phone } from "@/lib/icons";
import { BottomSheet } from "@/components/ui/kit/BottomSheet";
import { cn } from "@/lib/utils";
import api from "@/lib/api";
import { NO_FILTERS, folderFromParams, folderParams, type InboxFilters, type InboxFolder } from "@/components/inbox/folders";
import type { CallsView } from "@/components/inbox/InboxCallsList";
import type { CallItem } from "@/components/calls/CallListParts";
import { CallDetailPanel } from "@/components/calls/CallDetailPanel";
import { AiHandlingBar } from "@/components/inbox/thread/AiHandlingBar";

import { PhoneDeclineCallout } from "@/components/inbox/PhoneDeclineCallout";

import { GuestPanel } from "@/components/inbox/GuestPanel";
import { PinnedInquiryBanner } from "@/components/inbox/PinnedInquiryBanner";

import type { RecommendedAction } from "@/components/ai/AIRecommendationCard";

import { useInboxStore } from "@/store/inbox";
import { useAutoGrow } from "@/hooks/useAutoGrow";
import { ThreadHeader } from "@/components/inbox/thread/ThreadHeader";
import { ThreadSearch } from "@/components/inbox/thread/ThreadSearch";
import { ThreadBody } from "@/components/inbox/thread/ThreadBody";
import { SalesActionCard } from "@/components/sales/SalesActionCard";
import { ConsultBanner } from "@/components/consults/ConsultsPanel";
import { ComposerNotices, WindowCard } from "@/components/inbox/thread/ComposerNotices";
import { Composer } from "@/components/inbox/thread/Composer";
import { InboxListPane } from "@/components/inbox/thread/InboxListPane";
import { type Message, type ConversationDetail, type TimelineItem, type TimelineCallItem, getWindowSecondsLeft } from "@/components/inbox/thread/types";
import { useToast } from "@/components/ui/toast";
import type { Attachment } from "@/components/inbox/thread/attachment";
import { usePresence } from "@/hooks/usePresence";
import { useCapabilities } from "@/lib/access";
// B5: only needed once the user opens the template picker (WhatsApp window
// re-open flow) -- keep it out of this route's initial chunk.
const TemplatePickerModal = dynamic(
  () => import("@/components/inbox/TemplatePickerModal").then(m => m.TemplatePickerModal),
  { ssr: false }
);



// ─── Page ─────────────────────────────────────────────────────────────────────

function InboxPageInner() {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const { data: session, status: sessionStatus } = useSession();
  const currentUserId = (session?.user as { id?: string } | undefined)?.id ?? null;
  // Which reply / rewrite controls to show. The server enforces the same rule (conversations.send) on every send and
  // rewrite route, so this only avoids offering buttons that would be refused. While the session loads, don't flash a
  // "view only" notice at people who can reply.
  const caps = useCapabilities();
  const canSend = sessionStatus === "loading" || caps === null || caps.has("conversations.send");
  const {
    conversations,
    activeConversationId,
    setConversations,
    setActiveConversation,
    markRead,
    setAiDraft,
  } = useInboxStore();

  // Deep link from outside the inbox (Worklist's "Open" button, a lead
  // card, a search result) -- e.g. /dashboard/inbox?conversation=<id>.
  // Confirmed live: this page never read the param at all, so "Open"
  // always landed on the inbox's default view instead of the actual
  // thread. Applied once per id (not on every render) so a manual
  // selection afterward isn't clobbered back to the link target if the
  // param is still sitting in the URL.
  const searchParams = useSearchParams();
  const deepLinkConversationId = searchParams.get("conversation");
  const appliedDeepLinkRef = useRef<string | null>(null);
  useEffect(() => {
    if (deepLinkConversationId && appliedDeepLinkRef.current !== deepLinkConversationId) {
      appliedDeepLinkRef.current = deepLinkConversationId;
      setActiveConversation(deepLinkConversationId);
      setMobileView("thread");
    }
  }, [deepLinkConversationId, setActiveConversation]);

  // Mobile: single-panel navigation ("list" | "thread")
  const [mobileView, setMobileView] = useState<"list" | "thread">("list");
  // A phone chat takes the whole screen: the app's bars step aside while a thread is open (globals.css, data-phone-chat).
  useEffect(() => {
    if (mobileView !== "thread") return;
    document.documentElement.setAttribute("data-phone-chat", "");
    return () => document.documentElement.removeAttribute("data-phone-chat");
  }, [mobileView]);
  // Guest 360 panel is desktop-only (hidden md:flex on GuestPanel) -- on
  // mobile it opens as a sheet from the thread header instead.
  const [showGuestSheet, setShowGuestSheet] = useState(false);
  // Guest details beside the chat (wide inbox, can be hidden) or as a drawer over it (inbox 1080px or narrower).
  const [guestPanelOpen, setGuestPanelOpen] = useState(true);
  const [guestDrawerOpen, setGuestDrawerOpen] = useState(false);
  useEffect(() => {
    if (!guestDrawerOpen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setGuestDrawerOpen(false); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [guestDrawerOpen]);
  const [replyButtons, setReplyButtons] = useState<string[]>([]);  // WhatsApp reply buttons on the next message

  // Folders (Dec 2026): Needs you (default) / AI handling / My WhatsApp / Done / Calls, decided server-side
  // (inbox_service.state_parts), plus the filter sheet's owner / channel / stage / heat. ?folder= or ?ch=ai opens one.
  const [folder, setFolderState] = useState<InboxFolder>(() => folderFromParams(searchParams) ?? "needs_you");
  const [filters, setFilters] = useState<InboxFilters>(NO_FILTERS);
  const [callsView, setCallsView] = useState<CallsView>("not_yet");
  const [activeCall, setActiveCall] = useState<CallItem | null>(null);
  const setFolder = (f: InboxFolder) => {
    setFolderState(f);
    if (f === "my_whatsapp" && filters.channel) setFilters({ ...filters, channel: "" });   // that folder is one channel already
  };
  const [labelFilter, setLabelFilter] = useState("");
  const [replyText, setReplyText] = useState("");
  const [aiTyping, setAiTyping] = useState(false);
  const [editingDraftId, setEditingDraftId] = useState<string | null>(null);
  const [editText, setEditText] = useState("");
  const [emptyPulse, setEmptyPulse] = useState(false);
  const [showSavedReplies, setShowSavedReplies] = useState(false);
  const [savedReplyQuery, setSavedReplyQuery] = useState("");
  // W24: internal note mode
  const [internalNoteOn, setIsInternalNote] = useState(false);
  // W5: reply-to
  const [replyToMsg, setReplyToMsg] = useState<Message | null>(null);
  // W14: snooze picker
  const [showSnooze, setShowSnooze] = useState(false);
  // W7: AI tone
  const [aiTone, setAiTone] = useState<"warm" | "formal" | "brief" | "persuasive">("warm");
  const [rejectedDrafts, setRejectedDrafts] = useState<string[]>([]);
  // W17: search
  const [showSearch, setShowSearch] = useState(false);
  const [searchQ, setSearchQ] = useState("");
  // W4: scheduled send
  const [showSchedule, setShowSchedule] = useState(false);
  const [showTemplatePicker, setShowTemplatePicker] = useState(false);
  const [scheduledFor, setScheduledFor] = useState<string | null>(null);
  // W25: @mention
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);
  // D9: 24h service window countdown tick
  const [windowTick, setWindowTick] = useState(0);
  const bottomRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useAutoGrow(textareaRef, replyText, 6);

  // WhatsApp file from the composer's paperclip (ComposerAttach); cleared when the thread changes.
  const [attachment, setAttachment] = useState<Attachment | null>(null);
  useEffect(() => setAttachment(null), [activeConversationId]);
  const isEmpty = replyText.trim().length === 0 && !attachment;

  // D9: tick every 60s to refresh the countdown display
  useEffect(() => {
    const id = setInterval(() => setWindowTick(t => t + 1), 60_000);
    return () => clearInterval(id);
  }, []);

  // CONVERSATION_PAGE_SIZE keeps each request bounded -- the list used to
  // fetch with no limit at all (server default 50, uncapped growth as the
  // conversation table grows), with no way to reach anything past the first
  // page. Cursor is `last_message_at` of the oldest conversation loaded so
  // far, matching how the list is already sorted server-side.
  const CONVERSATION_PAGE_SIZE = 50;

  // Always-unfiltered feed: source of truth for useInboxStore (Sidebar's unread badge etc. read the global store, not
  // whatever folder is rendered here). The list itself shows the folder feed below.
  const { data: allConversationPages } = useInfiniteQuery({
    queryKey: ["conversations"],
    queryFn: ({ pageParam }: { pageParam?: string }) =>
      api.get("/conversations", { params: { limit: CONVERSATION_PAGE_SIZE, ...(pageParam ? { before: pageParam } : {}) } })
        .then(r => r.data as any[]),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage) =>
      lastPage.length === CONVERSATION_PAGE_SIZE
        ? lastPage[lastPage.length - 1]?.last_message_at
        : undefined,
    staleTime: 30_000,
  });

  // The folder's own feed, filtered server-side (folder, owner, channel, stage, heat, label), so it covers the whole inbox
  // and not just the loaded page. Keyed under ["conversations"] so every existing invalidation refreshes it too.
  const {
    data: filteredConversationPages,
    isLoading: listLoading,
    isError: listError,
    refetch: refetchList,
    fetchNextPage: fetchNextConversationPage,
    hasNextPage: hasMoreConversations,
    isFetchingNextPage: isLoadingMoreConversations,
  } = useInfiniteQuery({
    queryKey: ["conversations", "folder", folder, filters, labelFilter],
    queryFn: ({ pageParam }: { pageParam?: string }) =>
      api.get("/conversations", {
        params: {
          limit: CONVERSATION_PAGE_SIZE,
          ...folderParams(folder, filters),
          ...(labelFilter ? { label: labelFilter } : {}),
          ...(pageParam ? { before: pageParam } : {}),
        },
      }).then(r => r.data as any[]),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage) =>
      lastPage.length === CONVERSATION_PAGE_SIZE
        ? lastPage[lastPage.length - 1]?.last_message_at
        : undefined,
    enabled: folder !== "calls",
    staleTime: 30_000,
  });

  const { data: viewCounts } = useQuery<{ needs_you?: number; ai_handling?: number; needs_approval?: number }>({
    queryKey: ["conversations", "counts"],
    queryFn: () => api.get("/conversations/counts").then(r => r.data),
    staleTime: 30_000,
    refetchInterval: 60_000,
  });
  // Calls tab badge: missed or "call me back" calls not yet called back, last 7 days (GET /calls/inbox-counts).
  const { data: callCounts } = useQuery<{ to_call_back: number; needs_wrap_up: number }>({
    queryKey: ["calls", "inbox-counts"],
    queryFn: () => api.get("/calls/inbox-counts").then(r => r.data),
    staleTime: 30_000,
    refetchInterval: 60_000,
  });
  const folderCounts = useMemo(() => ({ ...viewCounts, ...callCounts }), [viewCounts, callCounts]);

  // HOTFIX (production incident): .flat() on every render produced a new
  // array reference each time even when the underlying pages hadn't
  // changed, so the effect below never saw a stable dependency -- it fired
  // every render, called setConversations, which re-rendered this
  // component, which called .flat() again... "Maximum update depth
  // exceeded" (React error #185), infinite loop, whole Inbox page down in
  // prod. useMemo keyed on the pages (react-query's own stable reference,
  // unchanged unless the query result actually changed) fixes it.
  const allConversationData = useMemo(
    () => allConversationPages?.pages.flat(),
    [allConversationPages]
  );
  const filteredConversationData = useMemo(
    () => filteredConversationPages?.pages.flat(),
    [filteredConversationPages]
  );
  const displayConversations = filteredConversationData;

  // onSuccess was removed in TanStack Query v5 — use useEffect to sync store.
  // Always synced from the unfiltered feed, never the channel-scoped one, so
  // switching to a channel tab doesn't clobber the global store other UI
  // (Sidebar's unread badge) reads from.
  useEffect(() => {
    if (allConversationData) setConversations(allConversationData);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allConversationData]);

  const { data: detail, isLoading: detailLoading } = useQuery<ConversationDetail>({
    queryKey: ["conversation", activeConversationId],
    queryFn: () => api.get(`/conversations/${activeConversationId}`).then(r => r.data),
    enabled: !!activeConversationId,
    staleTime: 30_000,
  });

  // HAIP Inbox full-parity pass, ticket 5: same lead-detail query
  // GuestPanel/ProfileCompletenessWidget/PinnedInquiryBanner already fetch
  // (identical queryKey, dedupes) -- just need profile_completeness_pct
  // here for the thread-header pill.
  const { data: threadLeadDetail } = useQuery<{ profile_completeness_pct?: number }>({
    queryKey: ["lead-detail", detail?.inquiry_id],
    queryFn: () => api.get(`/leads/${detail?.inquiry_id}`).then(r => r.data),
    enabled: !!detail?.inquiry_id,
    staleTime: 30_000,
  });

  // HAIP Inbox prototype-wiring plan, ticket 2: call side of the merged
  // timeline -- messages keep coming from `detail`/`olderMessages` above
  // (already paginated), only the call items are pulled from here and
  // interleaved by timestamp below.
  const { data: timeline } = useQuery<{ items: TimelineItem[] }>({
    queryKey: ["conversation-timeline", activeConversationId],
    queryFn: () => api.get(`/conversations/${activeConversationId}/timeline`).then(r => r.data),
    enabled: !!activeConversationId,
    staleTime: 30_000,
  });
  const callItems = (timeline?.items ?? []).filter(
    (i): i is TimelineCallItem => i.type === "call"
  );

  // HAIP Inbox prototype-wiring plan, ticket 3: real translate/tone-fix of
  // a pending draft, scoped to its own message id.
  const [rewritingMessageId, setRewritingMessageId] = useState<string | null>(null);
  const rewriteDraft = useMutation({
    mutationFn: ({ messageId, tone, targetLanguage }: { messageId: string; tone?: string; targetLanguage?: string }) =>
      api.post(`/conversations/${activeConversationId}/messages/${messageId}/rewrite`, {
        tone, target_language: targetLanguage,
      }),
    onMutate: ({ messageId }) => setRewritingMessageId(messageId),
    onSettled: () => setRewritingMessageId(null),
    onSuccess: () => {
      // Draft rewrite is async (Celery) -- refetch after a short delay
      // rather than immediately, same pattern as AI draft generation.
      setTimeout(() => queryClient.invalidateQueries({ queryKey: ["conversation", activeConversationId] }), 1500);
    },
    onError: (err: any) => {
      const msg = err?.response?.data?.detail ?? "Rewrite failed";
      toast({ variant: "error", title: "Could not rewrite draft", description: msg });
    },
  });

  // HAIP Inbox full-parity pass, ticket 5: Translate/Tone-Fix on the
  // composer's free-typed text (not an existing stored draft the way
  // rewriteDraft above handles) -- kicks off composer_rewrite.delay, then
  // polls the short-lived job-result endpoint since there's no Message row
  // to refetch a conversation for.
  const [isComposerRewriting, setIsComposerRewriting] = useState(false);
  const [showComposerTonePicker, setShowComposerTonePicker] = useState(false);
  const [showComposerLangPicker, setShowComposerLangPicker] = useState(false);
  const composerRewrite = useMutation({
    mutationFn: async ({ tone, targetLanguage }: { tone?: string; targetLanguage?: string }) => {
      const { data } = await api.post(`/conversations/${activeConversationId}/composer/rewrite`, {
        text: replyText, tone, target_language: targetLanguage,
      });
      const jobId = data.job_id as string;
      for (let attempt = 0; attempt < 15; attempt++) {
        await new Promise(r => setTimeout(r, 700));
        const status = await api.get(`/conversations/${activeConversationId}/composer/rewrite/${jobId}`).then(r => r.data);
        if (status.status === "done") return status.rewritten_text as string;
        if (status.status === "failed") throw new Error("Rewrite failed");
      }
      throw new Error("Rewrite timed out");
    },
    onMutate: () => setIsComposerRewriting(true),
    onSettled: () => setIsComposerRewriting(false),
    onSuccess: (rewrittenText) => setReplyText(rewrittenText),
    onError: () => {
      toast({ variant: "error", title: "Could not rewrite message", description: "Please try again." });
    },
  });

  // "Load older messages" — get_conversation_detail's initial payload only
  // carries the most recent 50 (see backend B3 fix); older history is
  // reached via a separate cursor endpoint, not by widening that payload.
  // Kept as plain state rather than useInfiniteQuery since the first page
  // (conversation detail) and subsequent pages (GET /messages) come from
  // two different endpoints with different response shapes.
  const [olderMessages, setOlderMessages] = useState<Message[]>([]);
  const [hasMoreOlderMessages, setHasMoreOlderMessages] = useState(false);
  const [loadingOlderMessages, setLoadingOlderMessages] = useState(false);

  // Reset older-message state whenever the active conversation changes.
  useEffect(() => {
    setOlderMessages([]);
    setHasMoreOlderMessages(!!detail?.messages_capped);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeConversationId, detail?.messages_capped]);

  const loadOlderMessages = useCallback(async () => {
    if (!activeConversationId || loadingOlderMessages) return;
    const oldest = (olderMessages[0] ?? detail?.messages[0])?.timestamp;
    if (!oldest) return;
    setLoadingOlderMessages(true);
    try {
      const res = await api.get(`/conversations/${activeConversationId}/messages`, {
        params: { before: oldest, limit: 50 },
      });
      setOlderMessages(prev => [...res.data.messages, ...prev]);
      setHasMoreOlderMessages(res.data.has_more);
    } finally {
      setLoadingOlderMessages(false);
    }
  }, [activeConversationId, loadingOlderMessages, olderMessages, detail?.messages]);

  // Mark as read when conversation detail loads
  useEffect(() => {
    if (detail && activeConversationId) markRead(activeConversationId);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detail?.id, activeConversationId]);

  // D9: derived service window state — only meaningful for WhatsApp
  // windowTick dependency ensures re-render every 60s to refresh countdown
  const isWhatsApp = detail?.channel === "whatsapp";
  // The 24h service window is a WhatsApp Cloud API concept -- the personal
  // bridge (whatsmeow) has no such window and doesn't send through HAIP at
  // all yet (Phase 1 read-only), so showing a countdown here is meaningless.
  const isOfficialWhatsApp = isWhatsApp && detail?.source !== "personal_bridge";
  // Read-only thread (personal WhatsApp mirror, Meta lead form, a channel with no sender): HAIP can't reply there, so the
  // composer only takes internal notes and no draft box shows (backend: ai_mode_service.can_send).
  const readOnly = detail?.can_send === false;
  const isInternalNote = internalNoteOn || readOnly;
  // The AI is replying to this guest on its own: read-only here until someone takes it over (AiHandlingBar).
  const aiHandling = detail?.inbox_state === "ai" && !readOnly;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const windowSecsLeft = isWhatsApp ? getWindowSecondsLeft(detail?.last_inbound_at) : Infinity;
  const windowOpen = windowSecsLeft > 0 || !isWhatsApp;
  // Instagram has a 24h window too: a free-form DM after it fails at Meta, so offer WhatsApp instead of a doomed send.
  const igWindowClosed = detail?.channel === "instagram" && getWindowSecondsLeft(detail?.last_inbound_at) <= 0;
  // Block free-form send when window is closed (not internal note)
  const windowBlocked = ((isWhatsApp && !windowOpen) || igWindowClosed) && !isInternalNote;
  const [startWa, setStartWa] = useState(false);
  const canStartWa = canSend && detail?.channel === "instagram" && !!detail?.guest_phone && !!detail?.guest_id;
  const openStartWa = useCallback(() => setStartWa(true), []);
  const handleFailureAction = useCallback((step: "template" | "whatsapp") => {
    if (step === "template") setShowTemplatePicker(true); else setStartWa(true);
  }, []);
  void windowTick; // consumed by re-render cycle to refresh countdown

  // HAIP Inbox UI-fidelity pass, ticket 1/5: a channel="voice" conversation
  // (call_ingest.py's fallback for a guest whose only touchpoint is a
  // phone call) has no chat send path -- no WhatsApp/Instagram dispatcher
  // exists for it. Show a clear disabled state instead of a composer that
  // would silently fail to send.
  const isVoiceOnly = detail?.channel === "voice" || detail?.channel === "facebook";   // a lead form has no chat to send into either

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [detail?.messages]);

  // SSE is owned exclusively by DashboardSSEBridge (mounted once in the dashboard
  // layout) -- it already invalidates ["conversations"]/["conversation", id] and
  // calls setAiDraft for message_received/ai_draft_ready. A second useInboxStream
  // connection here opened a duplicate EventSource per inbox page mount, which
  // under reconnect churn exhausted the browser's connection pool
  // (net::ERR_INSUFFICIENT_RESOURCES) and starved every other request, including
  // the send-message call itself.

  const sendMutation = useMutation({
    mutationFn: ({ text, is_internal, replied_to_message_id, scheduled_for, buttons, file }: { text: string; is_internal?: boolean; replied_to_message_id?: string; scheduled_for?: string | null; buttons?: string[]; file?: Attachment | null }) =>
      api.post(`/conversations/${activeConversationId}/messages`, {
        body: text,
        ...(file ? { media_url: file.key, media_filename: file.filename } : {}),
        direction: "outbound",
        is_internal: is_internal ?? false,
        replied_to_message_id: replied_to_message_id ?? null,
        scheduled_for: scheduled_for ?? null,
        ...(buttons && buttons.length ? { interactive: { kind: "buttons", buttons } } : {}),
      }),
    // Optimistic insert — show the message immediately instead of waiting on
    // the full send round trip (Meta API call + DB write can take several
    // seconds). Reconciled with the real row once the query is invalidated.
    onMutate: async ({ text, is_internal, replied_to_message_id, file }) => {
      const key = ["conversation", activeConversationId];
      await queryClient.cancelQueries({ queryKey: key });
      const previous = queryClient.getQueryData<ConversationDetail>(key);
      const optimisticMessage: Message = {
        id: `optimistic-${Date.now()}`,
        text,
        direction: "outbound",
        status: "queued",
        timestamp: new Date().toISOString(),
        is_internal: is_internal ?? false,
        replied_to_message_id: replied_to_message_id ?? undefined,
        ...(file ? { media_url: file.preview_url, media_type: file.kind } : {}),
      };
      queryClient.setQueryData<ConversationDetail>(key, (old) =>
        old ? { ...old, messages: [...old.messages, optimisticMessage] } : old
      );
      setReplyText("");
      setIsInternalNote(false);
      setReplyToMsg(null);
      setScheduledFor(null);
      setShowSchedule(false);
      setAttachment(null);
      return { previous, key };
    },
    onSuccess: (_data, _vars, context) => {
      queryClient.invalidateQueries({ queryKey: context?.key ?? ["conversation", activeConversationId] });
    },
    onError: (err: any, vars, context) => {
      if (context?.previous) queryClient.setQueryData(context.key, context.previous);
      if (vars.file) { setAttachment(vars.file); setReplyText(vars.text); }  // keep the file and caption to try again
      const detail = err?.response?.data?.detail;
      toast({ variant: "error", title: "Send failed", ...(typeof detail === "string" ? { description: detail } : {}) });
    },
  });

  const retryMutation = useMutation({
    mutationFn: ({ conversationId, messageId }: { conversationId: string; messageId: string }) =>
      api.post(`/conversations/${conversationId}/messages/${messageId}/retry`, {}),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["conversation", activeConversationId] });
      toast({ variant: "success", title: "Message re-queued" });
    },
    onError: () => toast({ variant: "error", title: "Retry failed" }),
  });

  // Mcube-disconnect + outbound-calling pass: agent clicks a guest's number,
  // Vobiz (or whichever IVR is active) rings the agent's registered mobile
  // first, then bridges to the guest -- no audio in the browser.
  const clickToCallMutation = useMutation({
    mutationFn: (guest_number: string) => api.post("/calls/click-to-call", { guest_number }),
    onSuccess: () => toast({ variant: "success", title: "Calling…", description: "Your phone will ring shortly." }),
    onError: (e: unknown) => {
      const msg = (e as { response?: { data?: { detail?: string } } })?.response?.data?.detail;
      toast({ variant: "error", title: "Could not start call", description: typeof msg === "string" ? msg : "Please try again." });
    },
  });

  // Header actions (Inbox redesign): pause/resume AI for this guest, change
  // owner, resolve. All go through PATCH /conversations/{id}.
  const patchConversation = (body: Record<string, unknown>) =>
    api.patch(`/conversations/${activeConversationId}`, body).then(r => r.data);
  const refreshConversation = () => {
    queryClient.invalidateQueries({ queryKey: ["conversation", activeConversationId] });
    queryClient.invalidateQueries({ queryKey: ["conversations"] });
  };
  const patchError = (title: string) => (e: unknown) => {
    const msg = (e as { response?: { data?: { detail?: string } } })?.response?.data?.detail;
    toast({ variant: "error", title, description: typeof msg === "string" ? msg : "Please try again." });
  };
  const aiToggleMutation = useMutation({
    mutationFn: (ai_enabled: boolean) => patchConversation({ ai_enabled }),
    onSuccess: (_, on) => {
      refreshConversation();
      toast({ variant: "success", title: on ? "AI replies resumed" : "AI paused for this guest" });
    },
    onError: patchError("Couldn't change AI replies"),
  });
  // Take over a chat the AI is answering: AI off for this guest and the chat is yours (it moves to Needs you).
  const takeOverMutation = useMutation({
    mutationFn: () => patchConversation({ ai_enabled: false, ...(currentUserId ? { assigned_to: currentUserId } : {}) }),
    onSuccess: () => {
      refreshConversation();
      toast({ variant: "success", title: "You have this chat now", description: "The AI stays off for this guest until you turn it back on." });
    },
    onError: patchError("Couldn't take over this chat"),
  });
  const assignMutation = useMutation({
    mutationFn: (assigned_to: string | null) => patchConversation({ assigned_to }),
    onSuccess: () => { refreshConversation(); toast({ variant: "success", title: "Owner updated" }); },
    onError: patchError("Couldn't change owner"),
  });
  const resolveMutation = useMutation({
    mutationFn: () => patchConversation({ is_open: false }),
    onSuccess: () => { refreshConversation(); toast({ variant: "success", title: "Marked resolved" }); },
    onError: patchError("Couldn't resolve"),
  });

  // W14: snooze
  const snoozeMutation = useMutation({
    mutationFn: (snooze_until: string | null) =>
      api.post(`/conversations/${activeConversationId}/snooze`, { snooze_until }),
    onSuccess: (_, snooze_until) => {
      queryClient.invalidateQueries({ queryKey: ["conversations"] });
      setShowSnooze(false);
      toast({ variant: "success", title: snooze_until ? "Conversation snoozed" : "Snooze cleared" });
    },
  });

  // W17: search
  const { data: searchResults = [], isLoading: searchLoading } = useQuery({
    queryKey: ["search", searchQ],
    queryFn: () => api.get(`/conversations/search?q=${encodeURIComponent(searchQ)}`).then(r => r.data),
    enabled: showSearch && searchQ.trim().length >= 2,
    staleTime: 10_000,
  });

  const draftMutation = useMutation({
    mutationFn: () =>
      api.post(`/conversations/${activeConversationId}/messages/ai-draft`, { tone: aiTone }),
    onMutate: () => setAiTyping(true),
    onSettled: () => setAiTyping(false),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["conversation", activeConversationId] }),
    onError: () => toast({ variant: "error", title: "AI draft failed" }),
  });

  const approveMutation = useMutation({
    mutationFn: (msgId: string) =>
      api.post(`/conversations/${activeConversationId}/messages/${msgId}/approve`, {}),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["conversation", activeConversationId] });
      if (activeConversationId) setAiDraft(activeConversationId, false);
      toast({ variant: "success", title: "Draft approved & sent" });
    },
    onError: (e: unknown) => {
      // 409 = someone else already approved/rejected it, or it changed after it was opened: show the current state, not a failure.
      const status = (e as { response?: { status?: number } })?.response?.status;
      queryClient.invalidateQueries({ queryKey: ["conversation", activeConversationId] });
      if (status === 409) toast({ variant: "error", title: "This draft was already handled or has changed", description: "The conversation has been refreshed." });
      else if (status === 403) toast({ variant: "error", title: "You don't have permission to send messages" });
      else toast({ variant: "error", title: "Approval failed" });
    },
  });

  // W1: pulse animation on empty send attempt
  const triggerEmptyPulse = useCallback(() => {
    setEmptyPulse(true);
    setTimeout(() => setEmptyPulse(false), 800);
  }, []);

  // Stable message action handlers — useCallback prevents MessageBubble React.memo invalidation
  const handleApprove = useCallback((id: string) => approveMutation.mutate(id), [approveMutation]);
  const handleRetry = useCallback((id: string) => {
    if (!activeConversationId) return;
    retryMutation.mutate({ conversationId: activeConversationId, messageId: id });
  }, [retryMutation, activeConversationId]);
  const handleReject = useCallback((id: string) => {
    if (!activeConversationId || !detail) return;
    const draftMsg = detail.messages.find(m => m.id === id);
    if (draftMsg) setRejectedDrafts(p => [...p.slice(-2), draftMsg.text]);
    api.post(`/conversations/${activeConversationId}/messages/${id}/reject`, {})
      .catch((e: unknown) => {
        const status = (e as { response?: { status?: number } })?.response?.status;
        if (status === 403) toast({ variant: "error", title: "You don't have permission to reject drafts" });
        else if (status === 409) toast({ variant: "error", title: "This draft was already handled" });
      })
      .finally(() => queryClient.invalidateQueries({ queryKey: ["conversation", activeConversationId] }));
  }, [activeConversationId, detail, queryClient, toast]);

  const handleSend = (overrideScheduled?: string | null) => {
    if (isEmpty) { triggerEmptyPulse(); return; }
    if (!activeConversationId) return;
    // D9: block free-form send when service window is closed (except internal notes)
    if (windowBlocked) return;
    const file = isInternalNote ? null : attachment;
    if (file?.kind === "audio" && replyText.trim()) {
      toast({ variant: "error", title: "Audio goes without a caption", description: "Send the text first, then the audio." });
      return;
    }
    const buttonsOk = !file || file.kind === "image" || file.kind === "document";
    const buttons = isWhatsApp && !isInternalNote && buttonsOk ? replyButtons.map(b => b.trim()).filter(Boolean) : [];
    sendMutation.mutate({
      file,
      text: replyText.trim(),
      is_internal: isInternalNote,
      replied_to_message_id: replyToMsg?.id,
      scheduled_for: overrideScheduled !== undefined ? overrideScheduled : scheduledFor,
      buttons,
    });
    setReplyButtons([]);
  };

  // W4: quick schedule options

  // W3: "/" in composer opens saved-reply menu; /note triggers internal mode (W24)
  const handleTextChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const val = e.target.value;
    setReplyText(val);

    // W24: /note command
    if (val === "/note" || val === "/note ") {
      setIsInternalNote(true);
      setReplyText("");
      setShowSavedReplies(false);
      return;
    }

    if (val === "/" || (val.startsWith("/") && !isInternalNote)) {
      setShowSavedReplies(true);
      setSavedReplyQuery(val.slice(1));
    } else {
      setShowSavedReplies(false);
    }

    // W25: @mention detection — find last "@word" in the text
    const atMatch = val.match(/@(\w*)$/);
    if (atMatch) {
      setMentionQuery(atMatch[1]);
    } else {
      setMentionQuery(null);
    }
  };

  const exitInternalNote = () => {
    setIsInternalNote(false);
    setReplyText("");
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    // Esc: exit internal note mode (W24) or clear reply-to (W5)
    if (e.key === "Escape") {
      if (mentionQuery !== null) { setMentionQuery(null); return; }
      if (isInternalNote) { exitInternalNote(); return; }
      if (replyToMsg) { setReplyToMsg(null); return; }
    }
    // Cmd+Enter / Ctrl+Enter also sends (X2)
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); handleSend(); return; }
    // Plain Enter sends; Shift+Enter inserts newline (W2)
    if (e.key === "Enter" && !e.shiftKey) {
      if (showSavedReplies) return; // let SavedReplyMenu handle Enter
      if (mentionQuery !== null) return; // let mention menu handle Enter
      e.preventDefault();
      handleSend();
    }
  };

  // W25: insert mention
  const insertMention = (user: any) => {
    // Replace trailing @... with @name
    setReplyText(prev => prev.replace(/@\w*$/, `@${user.name.split(" ")[0]} `));
    setMentionQuery(null);
    textareaRef.current?.focus();
  };

  // W15: saved views
  const { data: savedViews = [] } = useQuery({
    queryKey: ["saved-views", "inbox"],
    queryFn: () => api.get("/saved-views?scope=inbox").then(r => r.data),
  });
  const [activeView, setActiveView] = useState<string | null>(null);

  // W18: presence — heartbeat + poll
  const { onlineUsers } = usePresence(true);

  // W25: @mention — fetch team members. /users is owner/manager-only and
  // 403s for every other role, which silently emptied @mention for anyone
  // else -- /users/lite is name-only but open to any authenticated role.
  const { data: teamMembers = [] } = useQuery({
    queryKey: ["users-lite"],
    queryFn: () => api.get("/users/lite").then(r => r.data),
    staleTime: 60_000,
  } as any);

  const mentionMatches = mentionQuery !== null
    ? (teamMembers as any[]).filter((u: any) =>
        u.name?.toLowerCase().includes(mentionQuery.toLowerCase()) ||
        u.email?.toLowerCase().includes(mentionQuery.toLowerCase())
      ).slice(0, 5)
    : [];

  // Three-pane inbox: white panes over the shell's grey canvas, per the
  // prototype's .inbox (grey) / .inbox-pane (white) split.
  return (
    // @container/ibx: the list width, the header's button words and the guest panel (beside the chat, or a drawer at 1080px
    // and below) follow the inbox's own width, not the window's.
    <div className="haip-inbox-v2 @container/ibx relative flex h-full overflow-hidden bg-[var(--haip-app-bg)]">
      {/* Left: conversation list — full-width on mobile when mobileView==="list", sidebar on md+ */}
      <InboxListPane
        mobileView={mobileView} setMobileView={setMobileView} onlineUsers={onlineUsers}
        savedViews={savedViews as any[]} setActiveView={setActiveView} activeView={activeView}
        displayConversations={displayConversations}
        listLoading={listLoading} listError={listError} onRetry={() => refetchList()}
        activeConversationId={activeConversationId} setActiveConversation={setActiveConversation}
        folder={folder} setFolder={setFolder} filters={filters} setFilters={setFilters} folderCounts={folderCounts}
        callsView={callsView} setCallsView={setCallsView} activeCallId={activeCall?.id ?? null} onSelectCall={setActiveCall}
        hasMoreConversations={hasMoreConversations} fetchNextConversationPage={() => fetchNextConversationPage()}
        isLoadingMoreConversations={isLoadingMoreConversations} clickToCallMutation={clickToCallMutation}
        labelFilter={labelFilter} setLabelFilter={setLabelFilter}
      />

      {/* Center: message thread — full-width on mobile when mobileView==="thread" */}
      <div className={cn(
        "@container/th relative min-w-0 flex-col overflow-hidden bg-[var(--haip-app-bg)]",
        // full-screen on a phone: the composer keeps clear of the home indicator (the bottom bar is hidden in a chat)
        mobileView === "thread" ? "flex flex-1 pb-[env(safe-area-inset-bottom)] md:pb-0" : "hidden",
        "md:flex md:flex-1",
      )}>
        {folder === "calls" ? (
          activeCall ? (
            <CallDetailPanel key={activeCall.id} callId={activeCall.id} channels={activeCall.guest_channels}
              onClose={() => { setActiveCall(null); setMobileView("list"); }} className="flex-1 min-h-0" />
          ) : (
            <PickEmpty icon={<Phone size={24} />} title="Pick a call" text="Its recording, HAIP’s summary and the wrap-up open here." />
          )
        ) : !activeConversationId ? (
          <PickEmpty icon={<InboxIcon size={24} />} title="Pick a chat" text="The chat opens here, with the guest’s details beside it." />
        ) : (
          <>
            <ThreadHeader
              detail={detail} setMobileView={setMobileView} isOfficialWhatsApp={isOfficialWhatsApp} windowOpen={windowOpen}
              aiToggleMutation={aiToggleMutation} assignMutation={assignMutation} teamMembers={teamMembers as any[]}
              currentUserId={currentUserId} clickToCallMutation={clickToCallMutation} resolveMutation={resolveMutation}
              setShowGuestSheet={setShowGuestSheet} setShowSearch={setShowSearch} showSnooze={showSnooze}
              setShowSnooze={setShowSnooze} snoozeMutation={snoozeMutation}
              onStartWhatsApp={canStartWa ? openStartWa : undefined}
              guestPanelOpen={guestPanelOpen} onToggleGuestPanel={() => setGuestPanelOpen(v => !v)}
              onOpenGuestDrawer={() => setGuestDrawerOpen(true)}
            />


            {/* Phone-decline alert plan: sits above the AI draft strip, same
                position as the approved mockup. */}
            {detail?.phone_decline_task && (
              <PhoneDeclineCallout conversationId={detail.id} task={detail.phone_decline_task} />
            )}

            {/* HAIP Inbox UI-fidelity pass, ticket 5: pinned-inquiry banner
                (dates/guests/budget + lead score) above the thread. */}
            <PinnedInquiryBanner inquiryId={detail?.inquiry_id ?? null} onOpen={() => setShowGuestSheet(true)} />

            {/* HAIP's question to the team, then a quote the AI sales agent prepared (Send quote sends it with its payment link).
                Both share one strip above the messages (one height cap, it scrolls; hidden while both are empty). */}
            <div className="max-h-[42vh] shrink-0 space-y-2 overflow-y-auto overscroll-contain border-b border-[var(--haip-border)] bg-[var(--haip-app-bg)] px-4 pb-2.5 pt-3.5 empty:hidden max-md:px-3">
              <ConsultBanner conversationId={detail?.id ?? null} />
              <SalesActionCard conversationId={detail?.id ?? null} className="space-y-2" />
            </div>

            <ThreadSearch
              showSearch={showSearch} searchQ={searchQ} setSearchQ={setSearchQ} setShowSearch={setShowSearch}
              searchLoading={searchLoading} searchResults={searchResults as any[]} setActiveConversation={setActiveConversation}
            />

            <ThreadBody
              detail={detail} detailLoading={detailLoading} olderMessages={olderMessages}
              hasMoreOlderMessages={hasMoreOlderMessages} loadOlderMessages={loadOlderMessages}
              loadingOlderMessages={loadingOlderMessages} callItems={callItems}
              handleApprove={handleApprove} handleReject={handleReject} handleRetry={handleRetry}
              handleFailureAction={handleFailureAction}
              setEditingDraftId={setEditingDraftId} setEditText={setEditText} setReplyToMsg={setReplyToMsg}
              textareaRef={textareaRef} rewriteDraft={rewriteDraft} rewritingMessageId={rewritingMessageId}
              aiTyping={aiTyping} bottomRef={bottomRef} canSend={canSend && !readOnly}
              editingDraftId={readOnly ? null : editingDraftId} editText={editText}
            />

            {!readOnly && (
              <ComposerNotices
                isVoiceOnly={isVoiceOnly} windowBlocked={windowBlocked}
                setShowTemplatePicker={setShowTemplatePicker} setIsInternalNote={setIsInternalNote}
                channel={detail?.channel} onStartWhatsApp={canStartWa ? openStartWa : undefined} guestName={detail?.guest_name}
              />
            )}
            {!canSend ? (
              <WindowCard tone="muted" title="View only" text="You can read this chat but not reply or add notes." />
            ) : aiHandling ? (
              <AiHandlingBar onTakeOver={() => takeOverMutation.mutate()} pending={takeOverMutation.isPending} guestName={detail?.guest_name} />
            ) : (
            <Composer
              isVoiceOnly={isVoiceOnly} windowBlocked={windowBlocked} isInternalNote={isInternalNote}
              exitInternalNote={exitInternalNote} replyToMsg={replyToMsg} setReplyToMsg={setReplyToMsg}
              scheduledFor={scheduledFor} setScheduledFor={setScheduledFor} replyText={replyText} setReplyText={setReplyText}
              isEmpty={isEmpty} emptyPulse={emptyPulse} isComposerRewriting={isComposerRewriting}
              showComposerTonePicker={showComposerTonePicker} setShowComposerTonePicker={setShowComposerTonePicker}
              showComposerLangPicker={showComposerLangPicker} setShowComposerLangPicker={setShowComposerLangPicker}
              composerRewrite={composerRewrite} showSavedReplies={showSavedReplies} setShowSavedReplies={setShowSavedReplies}
              savedReplyQuery={savedReplyQuery} detail={detail} textareaRef={textareaRef} mentionQuery={mentionQuery}
              mentionMatches={mentionMatches} insertMention={insertMention} onlineUsers={onlineUsers}
              showSchedule={showSchedule} setShowSchedule={setShowSchedule} handleTextChange={handleTextChange}
              handleKeyDown={handleKeyDown} handleSend={handleSend} sendMutation={sendMutation}
              notesOnly={readOnly}
              attachment={attachment} setAttachment={setAttachment} canAttach={canSend && isOfficialWhatsApp && !readOnly}
              setIsInternalNote={setIsInternalNote}
              info={readOnly ? <><b className="font-semibold text-[var(--haip-fg)]">Read only: HAIP can&apos;t reply here.</b> {readOnlyReason(detail?.source)}</> : null}
              replyButtons={replyButtons} setReplyButtons={setReplyButtons}
              canButtons={isWhatsApp && !readOnly && !windowBlocked && attachment?.kind !== "video" && attachment?.kind !== "audio"}
              canSell={isWhatsApp && !readOnly && !windowBlocked}
            />
            )}
          </>
        )}
      </div>

      {/* Right: guest details. Wide inbox = beside the chat (the header button hides it); 1080px or narrower = a drawer over
          the chat with a scrim; phones = a bottom sheet from the chat header. */}
      {detail && folder !== "calls" && guestPanelOpen && (
        <GuestPanel detail={detail} canSend={canSend} className="hidden w-[300px] shrink-0 border-l border-[var(--haip-border)] md:flex md:@max-[1080px]/ibx:hidden" />
      )}
      {detail && folder !== "calls" && guestDrawerOpen && (
        <>
          <button type="button" aria-label="Close guest details" onClick={() => setGuestDrawerOpen(false)}
            className="absolute inset-0 z-[25] hidden cursor-default bg-[color-mix(in_srgb,var(--haip-fg)_28%,transparent)] md:@max-[1080px]/ibx:block" />
          <GuestPanel detail={detail} canSend={canSend} onClose={() => setGuestDrawerOpen(false)}
            className="absolute inset-y-0 right-0 z-30 hidden w-[340px] max-w-[90%] shadow-[var(--haip-shadow-lg)] md:@max-[1080px]/ibx:flex" />
        </>
      )}
      <BottomSheet open={showGuestSheet} onOpenChange={setShowGuestSheet} title="Guest details" className="haip-inbox-v2">
        {detail && <GuestPanel detail={detail} canSend={canSend} className="-mx-4" />}
      </BottomSheet>

      {showTemplatePicker && activeConversationId && (
        <TemplatePickerModal
          conversationId={activeConversationId}
          guestName={detail?.guest_name}
          onClose={() => setShowTemplatePicker(false)}
          onSent={() => toast({ variant: "success", title: "Template sent", description: "The template message is on its way." })}
        />
      )}

      {startWa && detail?.guest_id && (
        <TemplatePickerModal
          startFor={{ guestId: detail.guest_id, inquiryId: detail.inquiry_id }}
          guestName={detail.guest_name}
          onClose={() => setStartWa(false)}
          onSent={(convId) => {
            toast({ variant: "success", title: "Sent on WhatsApp", description: "The template is on its way. Delivery shows on the message." });
            if (convId) setActiveConversation(convId);
          }}
        />
      )}
    </div>
  );
}

// useSearchParams (for the ?conversation= deep link, see InboxPageInner)
// requires a Suspense boundary around any Client Component that calls it,
// or a static production build fails with "Missing Suspense boundary with
// useSearchParams".
/** Why a thread is read-only, in words (Conversation.source; see ai_mode_service.READ_ONLY_SOURCES). */
/** The middle of the inbox before a chat or call is picked (mockup: green circle, Fraunces title, one line). */
function PickEmpty({ icon, title, text }: { icon: React.ReactNode; title: string; text: string }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-2.5 p-6 text-center">
      <span aria-hidden className="flex size-14 items-center justify-center rounded-full bg-[var(--haip-status-info-bg)] text-[var(--haip-status-info-fg)]">{icon}</span>
      <p className="font-display text-[21px] font-semibold text-[var(--haip-fg)]">{title}</p>
      <p className="max-w-[320px] text-[14px] leading-normal text-[var(--haip-fg-subtle)]">{text}</p>
    </div>
  );
}

function readOnlyReason(source?: string | null): string {
  if (source === "personal_bridge") return "This chat is on a staff member's personal WhatsApp; reply from that phone. Internal notes still work.";
  if (source === "lead_form") return "This is a Meta lead form, not a chat; call or WhatsApp the guest instead.";
  return "HAIP has no way to send on this channel.";
}

export default function InboxPage() {
  return (
    <Suspense fallback={<div className="h-full" style={{ background: "var(--haip-bg, transparent)" }} />}>
      <InboxPageInner />
    </Suspense>
  );
}
