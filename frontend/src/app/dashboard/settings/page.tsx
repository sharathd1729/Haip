"use client";
import { useState, useEffect } from "react";
import { useQuery, useQueryClient, useMutation } from "@tanstack/react-query";
import { useSearchParams } from "next/navigation";
import { Building2, Shield, QrCode, Loader2, CheckCircle, AlertCircle, Bell, BellOff, BellRing, Bot, KeyRound, Lock, BookOpen, MessageCircle } from "@/lib/icons";
import { PageHeader, LoadFailed, failedText } from "@/components/ui/page";
import { useToast } from "@/components/ui/toast";
import { cn } from "@/lib/utils";
import api from "@/lib/api";
import { getPushStatus, subscribeToPush, isIOSStandaloneRequired, type PushStatus } from "@/components/PWARegister";
import { SalesAgentSettingsCard } from "@/components/settings/SalesAgentSettingsCard";
import { AgentConsultSettingsCard } from "@/components/settings/AgentConsultSettingsCard";
import { AgentPolicyCard } from "@/components/settings/AgentPolicyCard";
import { SalesPlaybookCard } from "@/components/settings/SalesPlaybookCard";
import { AiScorecardCard } from "@/components/settings/AiScorecardCard";
import { SecurityStatusCards } from "@/components/settings/SecurityStatusCards";
import { BusinessTypeCard } from "@/components/settings/BusinessTypeCard";

type Tab = "workspace" | "ai" | "notifications" | "security";

const TABS: { id: Tab; label: string; icon: React.ReactNode; desc: string }[] = [
  { id: "workspace",     label: "Workspace",      icon: <Building2 size={15} />, desc: "Brand, language, timezone" },
  { id: "ai",            label: "AI Concierge",   icon: <Bot size={15} />,       desc: "Automation modes & thresholds" },
  { id: "notifications", label: "Notifications",  icon: <Bell size={15} />,      desc: "Alerts & digest emails" },
  { id: "security",      label: "Security",       icon: <Shield size={15} />,    desc: "MFA, sessions, DPDP" },
];

export default function SettingsPage() {
  // Which section shows comes from ?tab= (the Settings hub panel and phone menu link to each one; nav.ts SETTINGS_GROUPS).
  const want = useSearchParams()?.get("tab");
  const tab: Tab = TABS.some(t => t.id === want) ? (want as Tab) : "workspace";

  return (
    <div className="h-full overflow-y-auto p-6">
        <div className="max-w-2xl">
          {tab === "workspace"     && <WorkspaceSettings />}
          {tab === "ai"            && <AISettings />}
          {tab === "notifications" && <NotificationSettings />}
          {tab === "security"      && <SecuritySettings />}
        </div>
    </div>
  );
}

/* ── Workspace ─────────────────────────────────────────────────────────────── */
function WorkspaceSettings() {
  const queryClient = useQueryClient();
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    name: "",
    brand_name: "",
    slug: "",
    timezone: "Asia/Kolkata",
    language: "en",
    date_format: "DD/MM/YYYY",
  });

  // Load real tenant data on mount. Was previously a useState(() => {...})
  // lazy-initializer callback abused to run a fetch once -- that pattern
  // has no place in React's data model (initializers are for computing
  // state synchronously, not side effects) and bypassed react-query's
  // cache entirely, unlike every other data read in this app.
  const { toast } = useToast();
  const tenantQ = useQuery({
    queryKey: ["tenants", "me"],
    queryFn: () => api.get("/tenants/me").then(r => r.data),
    staleTime: 60_000,
  });
  const tenant = tenantQ.data;

  useEffect(() => {
    if (!tenant) return;
    setForm(f => ({
      ...f,
      name: tenant.name || "",
      brand_name: tenant.brand_config?.brand_name || tenant.name || "",
      slug: tenant.slug || "",
      timezone: tenant.timezone || "Asia/Kolkata",
      language: tenant.brand_config?.language || "en",
    }));
  }, [tenant]);

  // The form saves every field: never show it before the real values have loaded, or Save would blank the name.
  if (!tenant) return (
    <div className="space-y-6">
      <SectionHeader title="Workspace" sub="Your organisation's brand and regional settings" />
      <Card>{tenantQ.isError
        ? <LoadFailed what="your workspace details" error={tenantQ.error} onRetry={() => tenantQ.refetch()} />
        : <div aria-busy="true" className="h-64 animate-pulse rounded-xl bg-[var(--haip-status-neutral-bg)]" />}</Card>
    </div>
  );

  return (
    <div className="space-y-6">
      <SectionHeader title="Workspace" sub="Your organisation's brand and regional settings" />

      <Card>
        <div className="space-y-4">
          <Field label="Business name" value={form.name} onChange={v => setForm(f => ({...f, name: v}))} />
          <Field
            label="Brand display name"
            value={form.brand_name}
            onChange={v => setForm(f => ({...f, brand_name: v}))}
            hint="Used in AI Concierge greetings and email signatures"
          />
          <div>
            <label className="block text-sm font-medium text-[var(--haip-fg-2)] mb-1">Workspace URL</label>
            <div className="flex items-center border border-[var(--haip-border)] rounded-lg overflow-hidden bg-[var(--haip-surface)]">
              <span className="px-3 py-2 text-[var(--haip-fg-subtle)] text-sm border-r border-[var(--haip-border)]">genhaip.com/</span>
              <span className="px-3 py-2 text-[var(--haip-fg-2)] text-sm font-medium flex-1">{form.slug}</span>
              <span className="px-3 text-xs text-[var(--haip-fg-subtle)]">Contact support to change</span>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-[var(--haip-fg-2)] mb-1">Timezone</label>
              <select
                value={form.timezone}
                onChange={e => setForm(f => ({...f, timezone: e.target.value}))}
                className="w-full px-3 py-2 border border-[var(--haip-border)] rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary/30 bg-white"
              >
                <option value="Asia/Kolkata">Asia/Kolkata (IST, UTC+5:30)</option>
                <option value="Asia/Dubai">Asia/Dubai (GST, UTC+4)</option>
                <option value="Asia/Singapore">Asia/Singapore (SGT, UTC+8)</option>
                <option value="Europe/London">Europe/London (GMT/BST)</option>
                <option value="America/New_York">America/New_York (EST/EDT)</option>
              </select>
            </div>
            <div>
              <label className="block text-sm font-medium text-[var(--haip-fg-2)] mb-1">Language</label>
              <select
                value={form.language}
                onChange={e => setForm(f => ({...f, language: e.target.value}))}
                className="w-full px-3 py-2 border border-[var(--haip-border)] rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary/30 bg-white"
              >
                <option value="en">English</option>
                <option value="hi">Hindi</option>
                <option value="ta">Tamil</option>
                <option value="ar">Arabic</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-sm font-medium text-[var(--haip-fg-2)] mb-1">Date format</label>
            <select
              value={form.date_format}
              onChange={e => setForm(f => ({...f, date_format: e.target.value}))}
              className="w-full px-3 py-2 border border-[var(--haip-border)] rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary/30 bg-white"
            >
              <option value="DD/MM/YYYY">DD/MM/YYYY</option>
              <option value="MM/DD/YYYY">MM/DD/YYYY</option>
              <option value="YYYY-MM-DD">YYYY-MM-DD</option>
            </select>
          </div>

          {/* The fixed business-hours list and the "Growth" plan line were made-up values with no editor or API behind
              them, so they are gone; billing (the real plan) has its own page. */}
          <div className="flex items-center justify-between gap-3">
            <span className="text-sm font-medium text-[var(--haip-fg-2)]">Plan and billing</span>
            <a href="/dashboard/billing" className="inline-flex min-h-11 items-center text-sm font-semibold text-primary hover:underline">Open billing</a>
          </div>
        </div>
        <SaveButton
          saved={saved}
          loading={saving}
          onClick={async () => {
            setSaving(true);
            try {
              await api.patch("/tenants/me", {
                name: form.name,
                timezone: form.timezone,    // B10: top-level tenant field
                brand_config: {
                  brand_name: form.brand_name,
                  language: form.language,
                },
              });
              queryClient.invalidateQueries({ queryKey: ["tenants", "me"] });
              setSaved(true);
              setTimeout(() => setSaved(false), 3000);
            } catch (e) {
              toast({ variant: "error", title: "Workspace not saved", description: failedText(e, "Try again in a moment.") });
            }
            setSaving(false);
          }}
        />
      </Card>

      <BusinessTypeCard current={tenant?.business_type} />
    </div>
  );
}

/* ── Emergency stop + escalation keywords ──────────────────────────────────── */
interface AISafety {
  ai_kill_switch: boolean;
  ai_kill_switch_at?: string | null;
  ai_kill_switch_by?: string | null;
  ai_kill_switch_reason?: string | null;
  ai_escalation_keywords: string[];
  default_escalation_categories: Record<string, string[]>;
  ai_max_sends_per_conversation_hour: number;
  ai_max_consecutive_replies: number;
  ai_max_sends_per_tenant_hour: number;
}

function KillSwitchCard() {
  const queryClient = useQueryClient();
  const [kwInput, setKwInput] = useState("");
  const [kwDraft, setKwDraft] = useState<string[] | null>(null);
  const [kwSaved, setKwSaved] = useState(false);

  const { toast } = useToast();
  const safetyQ = useQuery<AISafety>({
    queryKey: ["ai-safety"],
    queryFn: () => api.get("/tenants/me/ai-safety").then(r => r.data),
    retry: 1,
  });
  const safety = safetyQ.data;

  const toggleKill = useMutation({
    mutationFn: (enabled: boolean) =>
      api.post("/tenants/me/ai-kill-switch", { enabled }).then(r => r.data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["ai-safety"] });
      queryClient.invalidateQueries({ queryKey: ["settings-ai"] });
    },
    // A stop that did not go through must never look like it did: said here and on the card itself.
    onError: (e, enabled) => toast({ variant: "error", title: enabled ? "The AI was NOT stopped" : "The AI was not resumed",
      description: failedText(e, "HAIP didn't confirm the change. Try again; if it keeps failing, tell your HAIP contact.") }),
  });

  const saveKeywords = useMutation({
    mutationFn: (keywords: string[]) =>
      api.put("/tenants/me/ai-escalation-keywords", { keywords }).then(r => r.data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["ai-safety"] });
      setKwSaved(true);
      setTimeout(() => setKwSaved(false), 2500);
    },
    onError: e => toast({ variant: "error", title: "Keywords not saved", description: failedText(e, "Try again in a moment.") }),
  });

  const stopped = !!safety?.ai_kill_switch;
  // While the state is unknown (loading or failed) the card never claims "running"; stopping stays possible, since
  // stopping is always safe, but resuming is only offered once HAIP has said the AI is stopped.
  const known = !!safety;
  const keywords = kwDraft ?? safety?.ai_escalation_keywords ?? [];
  const defaultCount = Object.values(safety?.default_escalation_categories ?? {})
    .reduce((n, arr) => n + arr.length, 0);

  const addKeyword = () => {
    const v = kwInput.trim().toLowerCase();
    if (v.length < 3 || keywords.includes(v)) { setKwInput(""); return; }
    setKwDraft([...keywords, v]);
    setKwInput("");
  };

  return (
    <>
      {/* Emergency stop */}
      <div className={cn(
        "rounded-xl border-2 p-5 transition-colors",
        stopped ? "border-[var(--haip-status-danger-border)] bg-[var(--haip-status-danger-bg)]" : "border-[var(--haip-border)] bg-white",
      )}>
        <div className="flex items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <AlertCircle size={16} className={stopped ? "text-[var(--haip-status-danger-fg)]" : "text-[var(--haip-fg-subtle)]"} />
              <p className="text-sm font-semibold text-[var(--haip-fg)]">
                {stopped ? "AI is stopped" : "Emergency stop"}
              </p>
            </div>
            <p className="text-xs text-[var(--haip-fg-subtle)] mt-1 max-w-md">
              {stopped
                ? "The AI is not sending anything to guests. It still writes drafts for your team to review and send."
                : "Immediately stops the AI sending messages to guests on every channel. Drafts keep appearing for your team, so nothing is lost."}
            </p>
            {safetyQ.isError && (
              <p role="alert" className="text-[12.5px] font-semibold text-[var(--haip-status-danger-fg)] mt-1.5">
                Couldn&apos;t check whether the AI is stopped right now. You can still stop it.{" "}
                <button type="button" onClick={() => safetyQ.refetch()} className="underline">Check again</button>
              </p>
            )}
            {toggleKill.isError && (
              <p role="alert" className="text-[12.5px] font-semibold text-[var(--haip-status-danger-fg)] mt-1.5">
                {toggleKill.variables ? "The stop did not go through. The AI may still be sending. Press Stop AI now again." : "The AI was not resumed. Try again."}
              </p>
            )}
            {stopped && safety?.ai_kill_switch_at && (
              <p className="text-[11px] text-[var(--haip-status-danger-fg)] mt-1.5">
                Stopped {new Date(safety.ai_kill_switch_at).toLocaleString()}
              </p>
            )}
          </div>
          <button
            onClick={() => {
              if (stopped) { toggleKill.mutate(false); return; }
              if (confirm("Stop the AI from sending any messages to guests?\n\nDrafts will still be created for your team to review.")) {
                toggleKill.mutate(true);
              }
            }}
            disabled={toggleKill.isPending}
            className={cn(
              "min-h-11 px-4 py-2 rounded-xl text-sm font-semibold transition-colors flex-shrink-0 disabled:opacity-50",
              stopped
                ? "bg-white border border-[var(--haip-status-danger-border)] text-[var(--haip-status-danger-fg)] hover:bg-[var(--haip-status-danger-bg)]"
                : "bg-[var(--haip-status-danger-fg)] text-white hover:bg-[var(--haip-status-danger-fg)]",
            )}
          >
            {toggleKill.isPending ? (stopped ? "Resuming…" : "Stopping…") : stopped ? "Resume AI" : "Stop AI now"}
          </button>
        </div>
      </div>

      {/* The keyword list and the limits are saved whole: never offer them before the real values have loaded, or a
          save would wipe the keywords and write made-up limits. */}
      {!known ? (
        safetyQ.isError
          ? <Card><LoadFailed what="the AI safety settings" error={safetyQ.error} onRetry={() => safetyQ.refetch()} /></Card>
          : <Card><div aria-busy="true" className="h-40 animate-pulse rounded-xl bg-[var(--haip-status-neutral-bg)]" /></Card>
      ) : <>
      {/* Escalation keywords */}
      <Card title="Always send to a human">
        <p className="text-xs text-[var(--haip-fg-subtle)] mb-3">
          If a guest&apos;s message mentions any of these, the AI will never reply on its own — it holds the
          draft for your team and sends an alert. {defaultCount} common triggers (refunds, legal, cancellations,
          safety, asking for a manager) are built in and always active.
        </p>

        <div className="flex gap-2 mb-3">
          <input
            value={kwInput}
            onChange={e => setKwInput(e.target.value)}
            onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); addKeyword(); } }}
            placeholder="Add your own, e.g. generator"
            className="flex-1 px-3 py-2 border border-[var(--haip-border)] rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary/30"
          />
          <button
            onClick={addKeyword}
            className="px-3 py-2 bg-[var(--haip-status-neutral-bg)] text-[var(--haip-fg-2)] rounded-lg text-xs font-semibold hover:bg-[var(--haip-border)] transition-colors"
          >
            Add
          </button>
        </div>

        {keywords.length > 0 ? (
          <div className="flex flex-wrap gap-1.5 mb-3">
            {keywords.map(k => (
              <span key={k} className="inline-flex items-center gap-1 px-2 py-1 bg-[var(--haip-status-warning-bg)] border border-[var(--haip-status-warning-border)] rounded-lg text-[11px] text-[var(--haip-status-warning-fg)]">
                {k}
                <button
                  onClick={() => setKwDraft(keywords.filter(x => x !== k))}
                  className="text-[var(--haip-status-warning-fg)] hover:text-[var(--haip-status-warning-fg)]"
                  title="Remove"
                >
                  ×
                </button>
              </span>
            ))}
          </div>
        ) : (
          <p className="text-xs text-[var(--haip-fg-subtle)] mb-3">No extra keywords — the built-in list is still active.</p>
        )}

        <SaveButton
          saved={kwSaved}
          loading={saveKeywords.isPending}
          onClick={() => saveKeywords.mutate(keywords)}
        />
      </Card>

      <RateLimitCard safety={safety} />
      </>}
    </>
  );
}

function RateLimitCard({ safety }: { safety: AISafety }) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [draft, setDraft] = useState<Record<string, number> | null>(null);
  const [saved, setSaved] = useState(false);

  const save = useMutation({
    mutationFn: (payload: Record<string, number>) =>
      api.patch("/tenants/me/ai-rate-limits", payload).then(r => r.data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["ai-safety"] });
      setSaved(true);
      setTimeout(() => setSaved(false), 2500);
      setDraft(null);
    },
    onError: e => toast({ variant: "error", title: "Limits not saved", description: failedText(e, "Try again in a moment.") }),
  });

  const FIELDS = [
    {
      key: "ai_max_consecutive_replies",
      label: "Replies in a row without the guest answering",
      hint: "A real conversation goes back and forth. Several AI messages stacked with no reply usually means something is looping.",
      fallback: 3,
    },
    {
      key: "ai_max_sends_per_conversation_hour",
      label: "Messages per guest, per hour",
      hint: "Caps how much the AI can send to one person in an hour.",
      fallback: 6,
    },
    {
      key: "ai_max_sends_per_tenant_hour",
      label: "Messages across all guests, per hour",
      hint: "Catches a problem affecting many conversations at once, which no single chat would reveal.",
      fallback: 60,
    },
  ];

  const valueFor = (k: string, fallback: number) =>
    draft?.[k] ?? (safety as unknown as Record<string, number>)[k] ?? fallback;

  return (
    <Card title="Limits on automatic sending">
      <p className="text-xs text-[var(--haip-fg-subtle)] mb-4">
        If the AI hits one of these, it stops sending automatically and leaves the reply for your team instead —
        the guest still gets an answer, just from a person. You&apos;ll get an alert when it happens.
      </p>
      <div className="space-y-4">
        {FIELDS.map(f => (
          <div key={f.key}>
            <label className="block text-sm font-medium text-[var(--haip-fg-2)] mb-1">{f.label}</label>
            <input
              type="number"
              min={1}
              max={1000}
              value={valueFor(f.key, f.fallback)}
              onChange={e => setDraft({ ...(draft ?? {}), [f.key]: Number(e.target.value) })}
              className="w-28 px-3 py-2 border border-[var(--haip-border)] rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary/30"
            />
            <p className="text-[11px] text-[var(--haip-fg-subtle)] mt-1 max-w-lg">{f.hint}</p>
          </div>
        ))}
      </div>
      <div className="mt-4">
        <SaveButton
          saved={saved}
          loading={save.isPending}
          onClick={() => save.mutate(draft ?? {})}
        />
      </div>
    </Card>
  );
}

/* ── AI Concierge ──────────────────────────────────────────────────────────── */
function AISettings() {
  return (
    <div className="space-y-6">
      <SectionHeader title="AI Concierge" sub="Safety, scorecard, sales agent and policies" />

      {/* Reply modes live in ONE place now: Settings > AI (PATCH /settings/ai, audited). */}
      <Card title="Reply modes moved to Settings › AI">
        <p className="text-sm text-[var(--haip-fg-muted)]">
          WhatsApp and Instagram reply modes (Off, Draft for staff, Reply automatically), their confidence, and every other AI
          switch with its 30-day cost are on one screen.
        </p>
        <a href="/dashboard/settings/ai" className="mt-3 inline-flex min-h-[44px] items-center text-sm font-semibold text-primary underline">
          Open Settings › AI
        </a>
      </Card>

      <KillSwitchCard />

      <AiScorecardCard />

      <div id="sales-agent" className="scroll-mt-4"><SalesAgentSettingsCard /></div>

      <AgentConsultSettingsCard />

      <div id="agent-policy" className="scroll-mt-4"><AgentPolicyCard /></div>

      <SalesPlaybookCard />
    </div>
  );
}

/* ── Notifications ─────────────────────────────────────────────────────────── */

// Default prefs used before the API responds
const DEFAULT_PREFS = {
  new_inquiry_email: true,
  new_inquiry_push: true,
  low_qa_score_email: true,
  low_qa_score_push: false,
  call_summary_email: false,
  call_summary_push: true,
  daily_digest_email: false,   // A7: explicit opt-in — default false
  morning_brief_email: true,   // owners/managers: the daily brief email (owner_brief_service), on unless switched off
  weekly_report_email: true,
  system_alerts_email: true,
};

type NotifPrefs = typeof DEFAULT_PREFS;

// Confirmed live: the preference toggles below only control whether a push
// GETS SENT once a real browser subscription exists -- they say nothing
// about whether this device has ever actually subscribed. Production had
// zero real subscriptions for an entire tenant despite users believing
// notifications were "enabled," because the only subscribe attempt was a
// silent, automatic one on page load (see PWARegister.tsx) with no user
// gesture and no visible feedback on failure. This card makes the real
// device-level state visible and gives a real button that -- because it's
// a genuine click -- actually gets the OS permission prompt to show on
// Safari/iOS and modern Chrome, unlike the automatic attempt.
function PushSubscriptionCard() {
  const [status, setStatus] = useState<PushStatus | "checking">("checking");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = () => { getPushStatus().then(setStatus); };
  useEffect(() => { refresh(); }, []);

  async function enable() {
    setBusy(true);
    setError(null);
    try {
      const reg = await navigator.serviceWorker.ready;
      const result = await subscribeToPush(reg);
      if (!result.ok) {
        setError(
          result.reason === "denied"
            ? "Notifications are blocked for this site. Enable them in your browser's site settings, then try again."
            : result.reason === "server-unconfigured"
            ? "Push isn't configured on this server yet."
            : "Couldn't turn on notifications. Please try again."
        );
      }
    } catch {
      setError("Couldn't turn on notifications. Please try again.");
    } finally {
      setBusy(false);
      refresh();
    }
  }

  const iosBlocked = status === "ios-needs-install" || (status !== "checking" && status !== "subscribed" && isIOSStandaloneRequired());

  return (
    <Card title="Push notifications on this device">
      <div className="flex items-start gap-3">
        <div className={cn(
          "w-9 h-9 rounded-lg flex items-center justify-center flex-shrink-0",
          status === "subscribed" ? "bg-[var(--haip-status-success-bg)] text-[var(--haip-status-success-fg)]" : "bg-[var(--haip-surface)] text-[var(--haip-fg-subtle)]"
        )}>
          {status === "subscribed" ? <BellRing size={16} /> : <BellOff size={16} />}
        </div>
        <div className="flex-1 min-w-0">
          {status === "checking" && <p className="text-sm text-[var(--haip-fg-subtle)]">Checking…</p>}

          {status === "subscribed" && (
            <p className="text-sm text-[var(--haip-fg-2)]">Enabled — you&apos;ll get calls and new messages as notifications here.</p>
          )}

          {status === "unsupported" && (
            <p className="text-sm text-[var(--haip-fg-subtle)]">This browser doesn&apos;t support push notifications.</p>
          )}

          {iosBlocked && (
            <div>
              <p className="text-sm text-[var(--haip-fg-2)]">Add HAIP to your Home Screen first.</p>
              <p className="text-xs text-[var(--haip-fg-subtle)] mt-0.5">iOS only allows notifications for installed apps: open this page in Safari, tap Share, then &quot;Add to Home Screen,&quot; and open HAIP from there.</p>
            </div>
          )}

          {status === "denied" && !iosBlocked && (
            <div>
              <p className="text-sm text-[var(--haip-fg-2)]">Blocked in your browser.</p>
              <p className="text-xs text-[var(--haip-fg-subtle)] mt-0.5">Open this site&apos;s settings in your browser (usually the lock icon in the address bar) and allow notifications, then refresh this page.</p>
            </div>
          )}

          {status === "not-subscribed" && !iosBlocked && (
            <div className="flex items-center justify-between gap-3">
              <p className="text-sm text-[var(--haip-fg-2)]">Not enabled on this device yet.</p>
              <button
                onClick={enable}
                disabled={busy}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold text-white bg-[var(--haip-brand-panel)] hover:bg-[var(--haip-brand-panel)] disabled:opacity-60 flex-shrink-0"
              >
                {busy ? <Loader2 size={12} className="animate-spin" /> : <Bell size={12} />}
                Enable notifications
              </button>
            </div>
          )}

          {error && <p className="text-xs text-[var(--haip-status-danger-fg)] mt-1.5">{error}</p>}
        </div>
      </div>
    </Card>
  );
}

function NotificationSettings() {
  const queryClient = useQueryClient();
  const [prefs, setPrefs] = useState<NotifPrefs>(DEFAULT_PREFS);
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // A7: load current prefs + digest_opt_in from backend on mount
  const { data: me } = useQuery({
    queryKey: ["users", "me"],
    queryFn: () => api.get("/users/me").then(r => r.data),
    staleTime: 60_000,
  });

  useEffect(() => {
    if (!me) return;
    setPrefs({
      ...DEFAULT_PREFS,
      ...(me.notification_prefs ?? {}),
      // digest_opt_in is a first-class DB column; mirror it into the prefs key
      daily_digest_email: me.digest_opt_in ?? DEFAULT_PREFS.daily_digest_email,
    });
  }, [me]);

  const toggle = (k: keyof NotifPrefs) => {
    setPrefs(p => ({ ...p, [k]: !p[k] }));
    setSaved(false);
    setError(null);
  };

  // A7: save prefs + digest_opt_in to backend
  async function handleSave() {
    setSaving(true);
    setError(null);
    try {
      const { daily_digest_email, ...rest } = prefs;
      await api.patch("/users/me", {
        notification_prefs: rest,
        digest_opt_in: daily_digest_email,  // persisted as dedicated column
      });
      queryClient.invalidateQueries({ queryKey: ["users", "me"] });
      setSaved(true);
    } catch {
      setError("Failed to save. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  const GROUPS: { label: string; items: { key: keyof NotifPrefs; label: string; channel: string }[] }[] = [
    {
      label: "Leads & Inquiries",
      items: [
        { key: "new_inquiry_email", label: "New inquiry received", channel: "Email" },
        { key: "new_inquiry_push",  label: "New inquiry received", channel: "Push" },
      ],
    },
    {
      label: "Calls & QA",
      items: [
        { key: "low_qa_score_email",  label: "QA score below threshold", channel: "Email" },
        { key: "low_qa_score_push",   label: "QA score below threshold", channel: "Push" },
        { key: "call_summary_email",  label: "Call wrap-up ready",        channel: "Email" },
        { key: "call_summary_push",   label: "Call wrap-up ready",        channel: "Push" },
      ],
    },
    {
      label: "Reports & Digests",
      items: [
        { key: "morning_brief_email",   label: "Daily brief: 8 AM morning brief + 7 PM evening check (owners & managers)", channel: "Email" },
        { key: "daily_digest_email",    label: "Daily KPI digest via WhatsApp (9 AM local)", channel: "WhatsApp" },
        { key: "weekly_report_email",   label: "Weekly performance report (Monday 9 AM)",    channel: "Email" },
        { key: "system_alerts_email",   label: "System alerts (integrations, errors)",        channel: "Email" },
      ],
    },
  ];

  return (
    <div className="space-y-6">
      <SectionHeader title="Notifications" sub="Choose when and how HAIP contacts you" />
      <PushSubscriptionCard />
      {GROUPS.map(g => (
        <Card key={g.label} title={g.label}>
          <div className="space-y-1">
            {g.items.map(item => (
              <div key={item.key} className="flex items-center justify-between py-2.5 border-b border-[var(--haip-border)] last:border-0">
                <div>
                  <p className="text-sm text-[var(--haip-fg)]">{item.label}</p>
                  <p className="text-xs text-[var(--haip-fg-subtle)]">{item.channel}</p>
                </div>
                <button
                  onClick={() => toggle(item.key)}
                  className={cn(
                    "relative inline-flex h-5 w-9 items-center rounded-full transition-colors flex-shrink-0",
                    prefs[item.key] ? "bg-primary" : "bg-[var(--haip-border)]"
                  )}
                >
                  <span className={cn(
                    "inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform",
                    prefs[item.key] ? "translate-x-4.5" : "translate-x-0.5"
                  )} />
                </button>
              </div>
            ))}
          </div>
        </Card>
      ))}
      {error && <p className="text-xs text-[var(--haip-status-danger-fg)]">{error}</p>}
      <SaveButton saved={saved} onClick={handleSave} loading={saving} />
    </div>
  );
}

/* ── Security ──────────────────────────────────────────────────────────────── */
function SecuritySettings() {
  return (
    <div className="space-y-6">
      <SectionHeader title="Security" sub="Authentication, MFA, session policy, and compliance" />
      <MFACard />

      <SecurityStatusCards />
    </div>
  );
}

/* ── MFA Card ───────────────────────────────────────────────────────────────── */
function MFACard() {
  type Stage = "idle" | "setup" | "verify" | "enabled";
  const [stage, setStage] = useState<Stage>("idle");
  const [qrUri, setQrUri] = useState("");
  const [secret, setSecret] = useState("");
  const [code, setCode] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function startSetup() {
    setLoading(true); setError("");
    try {
      const { data } = await api.post("/auth/mfa/setup");
      setQrUri(data.qr_data_uri); setSecret(data.secret); setStage("setup");
    } catch { setError("Could not generate MFA secret — is the backend running?"); }
    finally { setLoading(false); }
  }

  async function verifyCode() {
    if (code.length !== 6) return setError("Enter all 6 digits");
    setLoading(true); setError("");
    try {
      await api.post("/auth/mfa/verify", { code });
      setStage("enabled");
    } catch { setError("Invalid code — try again"); setCode(""); }
    finally { setLoading(false); }
  }

  if (stage === "enabled") {
    return (
      <Card title="Two-factor authentication">
        <div className="flex items-center gap-3 text-sm text-[var(--haip-status-success-fg)] bg-[var(--haip-status-success-bg)] rounded-xl p-4 border border-[var(--haip-status-success-border)]">
          <CheckCircle size={18} className="flex-shrink-0" />
          <div>
            <p className="font-semibold">MFA enabled</p>
            <p className="text-xs text-[var(--haip-status-success-fg)] mt-0.5">Your account is protected with TOTP authentication.</p>
          </div>
        </div>
      </Card>
    );
  }

  return (
    <Card title="Two-factor authentication">
      {stage === "idle" && (
        <div className="space-y-4">
          <p className="text-sm text-[var(--haip-fg-subtle)]">Add an extra layer of security. You'll be prompted for a 6-digit code from your authenticator app on each sign-in.</p>
          {error && <p className="text-xs text-[var(--haip-status-danger-fg)]">{error}</p>}
          <button onClick={startSetup} disabled={loading}
            className="flex items-center gap-2 px-4 py-2 bg-primary text-white text-sm font-semibold rounded-lg hover:bg-[var(--haip-primary-hover)] disabled:opacity-50 transition-colors">
            {loading ? <Loader2 size={14} className="animate-spin" /> : <QrCode size={14} />}
            Set up authenticator app
          </button>
        </div>
      )}
      {stage === "setup" && (
        <div className="space-y-5">
          <p className="text-sm text-[var(--haip-fg-muted)]">Scan with <strong>Google Authenticator</strong>, <strong>Authy</strong>, or any TOTP app.</p>
          {qrUri && <div className="flex justify-center"><img src={qrUri} alt="MFA QR code" className="w-44 h-44 rounded-xl border border-[var(--haip-border)]" /></div>}
          <div className="bg-[var(--haip-surface)] rounded-lg p-3">
            <p className="text-xs text-[var(--haip-fg-subtle)] mb-1">Manual entry key</p>
            <code className="text-xs font-mono text-[var(--haip-fg)] break-all select-all">{secret}</code>
          </div>
          <button onClick={() => setStage("verify")} className="w-full py-2 bg-primary hover:bg-primary text-white font-semibold rounded-lg text-sm">
            I&apos;ve scanned — continue
          </button>
        </div>
      )}
      {stage === "verify" && (
        <div className="space-y-4">
          <p className="text-sm text-[var(--haip-fg-muted)]">Enter the 6-digit code from your authenticator app.</p>
          <input type="text" inputMode="numeric" maxLength={6} value={code}
            onChange={e => { setCode(e.target.value.replace(/\D/g, "").slice(0, 6)); setError(""); }}
            placeholder="000000"
            className="w-full px-4 py-3 text-center text-2xl font-mono tracking-[0.5em] border border-[var(--haip-border)] rounded-xl focus:outline-none focus:ring-2 focus:ring-primary"
          />
          {error && <p className="text-xs text-[var(--haip-status-danger-fg)]">{error}</p>}
          <button onClick={verifyCode} disabled={loading || code.length < 6}
            className="w-full py-2.5 bg-primary text-white font-semibold rounded-xl text-sm disabled:opacity-50 flex items-center justify-center gap-2 hover:bg-[var(--haip-primary-hover)]">
            {loading && <Loader2 size={14} className="animate-spin" />}
            Verify & enable MFA
          </button>
        </div>
      )}
    </Card>
  );
}

/* ── Shared ─────────────────────────────────────────────────────────────────── */
// The section name is what changes between tabs, so it stays visible on phones (keepOnPhone).
function SectionHeader({ title, sub }: { title: string; sub: string }) {
  return <PageHeader keepOnPhone title={title} subtitle={sub} />;
}

function Card({ children, title }: { children: React.ReactNode; title?: string }) {
  return (
    <div className="bg-white rounded-xl border border-[var(--haip-border)] shadow-sm p-5">
      {title && <div className="text-sm font-semibold text-[var(--haip-fg)] mb-4">{title}</div>}
      {children}
    </div>
  );
}

function Field({ label, value, onChange, placeholder, type = "text", hint }: {
  label: string; value: string; onChange: (v: string) => void;
  placeholder?: string; type?: string; hint?: string;
}) {
  return (
    <div>
      <label className="block text-sm font-medium text-[var(--haip-fg-2)] mb-1">{label}</label>
      <input type={type} value={value} onChange={e => onChange(e.target.value)} placeholder={placeholder}
        className="w-full px-3 py-2 border border-[var(--haip-border)] rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary/30 bg-white" />
      {hint && <p className="text-xs text-[var(--haip-fg-subtle)] mt-1">{hint}</p>}
    </div>
  );
}

function SaveButton({ onClick, saved, loading = false, label = "Save changes" }: {
  onClick: () => void; saved: boolean; loading?: boolean; label?: string;
}) {
  return (
    <button onClick={onClick} disabled={loading} className={cn(
      "mt-5 px-5 py-2 text-sm font-semibold rounded-lg transition-colors flex items-center gap-2 disabled:opacity-60",
      saved ? "bg-[var(--haip-status-success-bg)] text-[var(--haip-status-success-fg)] border border-[var(--haip-status-success-border)]" : "bg-primary text-white hover:bg-primary"
    )}>
      {loading && <Loader2 size={13} className="animate-spin" />}
      {saved ? "✓ Saved" : label}
    </button>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between py-2 border-b border-[var(--haip-border)] last:border-0">
      <span className="text-sm text-[var(--haip-fg-subtle)]">{label}</span>
      <span className="text-sm font-medium text-[var(--haip-fg)]">{value}</span>
    </div>
  );
}
