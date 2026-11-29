"use client";
import { useEffect, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Megaphone, Plus, Play, Pause, Clock, CheckCircle2, Users, TrendingUp, X, Loader2, AlertCircle, Calendar, Send, Eye, Trash2, Tag, Filter } from "@/lib/icons";
import { cn } from "@/lib/utils";
import api from "@/lib/api";
import { Skeleton } from "@/components/ui/skeleton";
import { VariableMapping, defaultMap, templateSections, unmappedVariables, type VariableMap } from "@/components/messaging/VariableMapping";
import { TRACK_MARKER, type Template as FullTemplate } from "@/components/messaging/templateModel";
import { CampaignReport } from "@/components/messaging/CampaignReport";
import { LeadAudiencePicker, type LeadFilter, type Preview } from "@/components/messaging/LeadAudiencePicker";

// ─── Types ─────────────────────────────────────────────────────────────────────

interface Campaign {
  id: string;
  name: string;
  template_id: string | null;
  status: "draft" | "scheduled" | "running" | "completed" | "paused";
  audience_filter: Record<string, any>;
  scheduled_at: string | null;
  link_url?: string | null;
  paused_reason?: string | null;
  sent_count: string;
  delivered_count: string;
  read_count: string;
  failed_count: string;
  created_at: string | null;
}

type Template = FullTemplate;

// ─── Helpers ──────────────────────────────────────────────────────────────────

const STATUS_CFG = {
  draft:     { label: "Draft",     cls: "bg-[var(--haip-surface)] text-[var(--haip-fg-muted)] border-[var(--haip-border)]",    icon: <Eye size={10} /> },
  scheduled: { label: "Scheduled", cls: "bg-[var(--haip-status-info-bg)] text-[var(--haip-status-info-fg)] border-[var(--haip-status-info-border)]",    icon: <Clock size={10} /> },
  running:   { label: "Running",   cls: "bg-[var(--haip-primary-tint)] text-primary border-[color-mix(in_srgb,var(--primary)_25%,transparent)]",    icon: <Play size={10} /> },
  completed: { label: "Completed", cls: "bg-[var(--haip-status-success-bg)] text-[var(--haip-status-success-fg)] border-[var(--haip-status-success-border)]", icon: <CheckCircle2 size={10} /> },
  paused:    { label: "Paused",    cls: "bg-[var(--haip-status-warning-bg)] text-[var(--haip-status-warning-fg)] border-[var(--haip-status-warning-border)]", icon: <Pause size={10} /> },
};

function rate(num: string, den: string): string {
  const n = parseInt(num) || 0;
  const d = parseInt(den) || 0;
  if (d === 0) return "—";
  return `${Math.round((n / d) * 100)}%`;
}

function Toast({ msg, type, onClose }: { msg: string; type: "success" | "error"; onClose: () => void }) {
  return (
    <div className={cn("fixed bottom-6 right-6 z-50 flex items-center gap-3 px-4 py-3 rounded-xl shadow-lg border text-sm font-medium max-w-sm",
      type === "success" ? "bg-[var(--haip-status-success-bg)] text-[var(--haip-status-success-fg)] border-[var(--haip-status-success-border)]" : "bg-[var(--haip-status-danger-bg)] text-[var(--haip-status-danger-fg)] border-[var(--haip-status-danger-border)]")}>
      {type === "success" ? <CheckCircle2 size={15} className="text-[var(--haip-status-success-fg)]" /> : <AlertCircle size={15} className="text-[var(--haip-status-danger-fg)]" />}
      <span className="flex-1">{msg}</span>
      <button onClick={onClose}><X size={13} className="opacity-60" /></button>
    </div>
  );
}

// ─── Audience Filter Builder ──────────────────────────────────────────────────

const SOURCES = ["web_widget", "import", "inbound", "manual"] as const;

function AudienceFilterBuilder({
  filter,
  onChange,
  allTags,
  subscriberCount,
}: {
  filter: { tags: string[]; source: string[] };
  onChange: (f: { tags: string[]; source: string[] }) => void;
  allTags: string[];
  subscriberCount: number | null;
}) {
  const [tagInput, setTagInput] = useState("");

  const toggleTag = (t: string) => {
    const next = filter.tags.includes(t)
      ? filter.tags.filter(x => x !== t)
      : [...filter.tags, t];
    onChange({ ...filter, tags: next });
  };

  const toggleSource = (s: string) => {
    const next = filter.source.includes(s)
      ? filter.source.filter(x => x !== s)
      : [...filter.source, s];
    onChange({ ...filter, source: next });
  };

  const addTag = () => {
    const t = tagInput.trim().toLowerCase();
    if (t && !filter.tags.includes(t)) onChange({ ...filter, tags: [...filter.tags, t] });
    setTagInput("");
  };

  const isEmpty = filter.tags.length === 0 && filter.source.length === 0;

  return (
    <div className="space-y-3">
      {/* Tag filter */}
      <div>
        <p className="text-xs font-semibold text-[var(--haip-fg-2)] mb-1.5 flex items-center gap-1">
          <Tag size={11} /> Filter by tags
        </p>
        {allTags.length > 0 && (
          <div className="flex flex-wrap gap-1.5 mb-2">
            {allTags.map(t => (
              <button key={t} onClick={() => toggleTag(t)}
                className={cn("text-[11px] px-2.5 py-1 rounded-full border font-medium transition-colors",
                  filter.tags.includes(t)
                    ? "bg-primary text-white border-primary"
                    : "bg-[var(--haip-surface)] text-[var(--haip-fg-muted)] border-[var(--haip-border)] hover:border-[color-mix(in_srgb,var(--primary)_25%,transparent)]")}>
                {t}
              </button>
            ))}
          </div>
        )}
        <div className="flex gap-2">
          <input value={tagInput} onChange={e => setTagInput(e.target.value)}
            onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); addTag(); } }}
            placeholder="Type a tag and press Enter…"
            className="flex-1 px-3 py-2 border border-[var(--haip-border)] rounded-xl text-xs focus:outline-none focus:ring-2 focus:ring-primary/30" />
          <button onClick={addTag}
            className="px-3 py-2 bg-[var(--haip-status-neutral-bg)] text-[var(--haip-fg-muted)] rounded-xl text-xs font-medium hover:bg-[var(--haip-border)] transition-colors">
            Add
          </button>
        </div>
      </div>

      {/* Source filter */}
      <div>
        <p className="text-xs font-semibold text-[var(--haip-fg-2)] mb-1.5 flex items-center gap-1">
          <Filter size={11} /> Filter by source
        </p>
        <div className="flex flex-wrap gap-1.5">
          {SOURCES.map(s => (
            <button key={s} onClick={() => toggleSource(s)}
              className={cn("text-[11px] px-2.5 py-1 rounded-full border font-medium transition-colors",
                filter.source.includes(s)
                  ? "bg-primary text-white border-primary"
                  : "bg-[var(--haip-surface)] text-[var(--haip-fg-muted)] border-[var(--haip-border)] hover:border-[var(--haip-status-info-border)]")}>
              {s.replace("_", " ")}
            </button>
          ))}
        </div>
      </div>

      {/* Estimated reach */}
      <div className={cn("rounded-xl px-3 py-2.5 flex items-center gap-2 text-xs",
        isEmpty ? "bg-[var(--haip-primary-tint)] border border-[color-mix(in_srgb,var(--primary)_25%,transparent)]" : "bg-[var(--haip-status-info-bg)] border border-[var(--haip-status-info-border)]")}>
        <Users size={13} className={isEmpty ? "text-primary" : "text-[var(--haip-status-info-fg)]"} />
        <span className={isEmpty ? "text-primary" : "text-[var(--haip-status-info-fg)]"}>
          {subscriberCount === null ? (
            <span className="flex items-center gap-1"><Loader2 size={11} className="animate-spin" /> Calculating…</span>
          ) : isEmpty ? (
            <><strong>{subscriberCount.toLocaleString()}</strong> opted-in subscribers will receive this</>
          ) : (
            <><strong>~{subscriberCount.toLocaleString()}</strong> subscribers match these filters</>
          )}
        </span>
      </div>
    </div>
  );
}

// ─── Create Campaign Modal ────────────────────────────────────────────────────

function CreateCampaignModal({ templates, onClose, onCreated, initialSegment }: {
  templates: Template[];
  onClose: () => void;
  onCreated: () => void;
  initialSegment?: string | null;   // a preset id from Leads > Segments (?segment=hot): starts the audience there
}) {
  const [form, setForm] = useState({ name: "", template_id: "", scheduled_at: "", link_url: "" });
  const [variableMap, setVariableMap] = useState<VariableMap>({});
  // The default audience is the CRM's own leads; the imported list is the alternative.
  const [audienceKind, setAudienceKind] = useState<"leads" | "list">("leads");
  const [leadFilter, setLeadFilter] = useState<LeadFilter>({ not_messaged_days: 14 });
  const [leadConsent, setLeadConsent] = useState(false);
  const [leadPreview, setLeadPreview] = useState<Preview | undefined>(undefined);
  const { data: audienceOpts } = useQuery<{ presets: { id: string; filter: LeadFilter }[] }>({
    queryKey: ["wa-audience-options"],
    queryFn: () => api.get("/messaging/campaigns/audience-options").then(r => r.data),
    staleTime: 60_000,
    enabled: !!initialSegment,
  });
  const [segmentApplied, setSegmentApplied] = useState(false);
  useEffect(() => {
    const preset = audienceOpts?.presets.find(p => p.id === initialSegment);
    if (preset && !segmentApplied) {
      setLeadFilter({ ...preset.filter, not_messaged_days: 14 });
      setSegmentApplied(true);
    }
  }, [audienceOpts, initialSegment, segmentApplied]);
  const [audienceFilter, setAudienceFilter] = useState<{ tags: string[]; source: string[] }>({ tags: [], source: [] });
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  // Tags in use and the audience size come from the server: the subscriber
  // list is paged, so counting it in the browser stops at 500.
  const { data: tagList = [] } = useQuery<{ tag: string; count: number }[]>({
    queryKey: ["wa-subscriber-tags"],
    queryFn: () => api.get("/messaging/subscribers/tags").then(r => r.data).catch(() => []),
    staleTime: 60_000,
  });
  const allTags = tagList.map(t => t.tag);

  const { data: audienceCount } = useQuery<number>({
    queryKey: ["wa-audience-count", audienceFilter],
    queryFn: () => api.post("/messaging/campaigns/audience-count", {
      audience_filter: {
        ...(audienceFilter.tags.length ? { tags: audienceFilter.tags } : {}),
        ...(audienceFilter.source.length ? { source: audienceFilter.source } : {}),
      },
    }).then(r => r.data.count),
    staleTime: 0,
  });

  const handleCreate = async () => {
    if (!form.name.trim()) { setError("Campaign name is required."); return; }
    if (!form.template_id) { setError("Please select a message template."); return; }
    if (audienceKind === "leads") {
      if (!leadConsent) { setError("Confirm these leads have contacted you and haven't asked you to stop."); return; }
      if (leadPreview && leadPreview.will_receive === 0) { setError("Nobody would receive this. Widen the audience first."); return; }
    }
    const missing = unmappedVariables(selectedTemplate, variableMap);
    if (missing.length > 0) { setError(`Say what to fill in for: ${missing.join(", ")}.`); return; }
    if (tracked && !/^https:\/\/\S+$/.test(form.link_url.trim())) { setError("Say where the tracked link button leads (a link starting with https://)."); return; }
    setError("");
    setSubmitting(true);
    try {
      const af: Record<string, any> = audienceKind === "leads"
        ? { type: "leads", ...leadFilter, consent_confirmed: leadConsent }
        : {};
      if (audienceKind === "list") {
        if (audienceFilter.tags.length > 0) af.tags = audienceFilter.tags;
        if (audienceFilter.source.length > 0) af.source = audienceFilter.source;
      }

      await api.post("/messaging/campaigns", {
        name: form.name,
        template_id: form.template_id,
        // datetime-local has no timezone: turn it into the exact moment the person meant.
        scheduled_at: form.scheduled_at ? new Date(form.scheduled_at).toISOString() : null,
        audience_filter: af,
        variable_map: variableMap,
        link_url: tracked ? form.link_url.trim() : null,
      });
      onCreated();
      onClose();
    } catch (err: any) {
      setError(err?.response?.data?.detail || "Failed to create campaign.");
    } finally {
      setSubmitting(false);
    }
  };

  const approvedTemplates = templates.filter(t => t.status === "approved");
  const selectedTemplate = approvedTemplates.find(t => t.id === form.template_id);
  // A template whose URL button is HAIP's tracking link: each guest gets their own code, taps are counted.
  const tracked = !!selectedTemplate?.components?.some(c => (c.type || "").toUpperCase() === "BUTTONS" &&
    (c.buttons || []).some(b => (b.type || "").toUpperCase() === "URL" && (b.url || "").includes(TRACK_MARKER)));
  const chooseTemplate = (id: string) => {
    setForm(f => ({ ...f, template_id: id }));
    setVariableMap(defaultMap(approvedTemplates.find(t => t.id === id)));
    setError("");
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm p-4">
      <div className={cn("bg-white rounded-2xl shadow-2xl w-full overflow-hidden max-h-[90vh] flex flex-col", audienceKind === "leads" ? "max-w-3xl" : (selectedTemplate && templateSections(selectedTemplate).length > 0 ? "max-w-2xl" : "max-w-lg"))} style={{ maxHeight: "calc(100dvh - 2rem)" }}>
        <div className="px-6 pt-6 pb-4 border-b border-[var(--haip-border)] flex items-center justify-between flex-shrink-0">
          <div>
            <h2 className="text-base font-bold text-[var(--haip-fg)]">New campaign</h2>
            <p className="text-xs text-[var(--haip-fg-subtle)] mt-0.5">Send a template to your opted-in subscribers.</p>
          </div>
          <button onClick={onClose}><X size={18} className="text-[var(--haip-fg-subtle)] hover:text-[var(--haip-fg-muted)]" /></button>
        </div>

        <div className="px-6 py-5 space-y-5 overflow-y-auto flex-1">
          {/* Name */}
          <div>
            <label className="text-xs font-semibold text-[var(--haip-fg-2)] block mb-1.5">Campaign name <span className="text-[var(--haip-status-danger-fg)]">*</span></label>
            <input value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))}
              placeholder="Diwali 2025 Offer"
              className="w-full px-3 py-2.5 border border-[var(--haip-border)] rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-primary/30" />
          </div>

          {/* Template */}
          <div>
            <label className="text-xs font-semibold text-[var(--haip-fg-2)] block mb-1.5">Message template <span className="text-[var(--haip-status-danger-fg)]">*</span></label>
            {approvedTemplates.length === 0 ? (
              <div className="p-3 bg-[var(--haip-status-warning-bg)] border border-[var(--haip-status-warning-border)] rounded-xl text-xs text-[var(--haip-status-warning-fg)]">
                No approved templates yet. <a href="/dashboard/messaging/templates" className="underline font-medium">Create and submit a template</a> first.
              </div>
            ) : (
              <select value={form.template_id} onChange={e => chooseTemplate(e.target.value)}
                className="w-full px-3 py-2.5 border border-[var(--haip-border)] rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-primary/30">
                <option value="">Select a template…</option>
                {approvedTemplates.map(t => (
                  <option key={t.id} value={t.id}>{t.name} ({t.category.toLowerCase()})</option>
                ))}
              </select>
            )}
          </div>

          {/* What each {{n}} becomes for every recipient */}
          {selectedTemplate && templateSections(selectedTemplate).length > 0 && (
            <div>
              <label className="text-xs font-semibold text-[var(--haip-fg-2)] block mb-2">What to fill in for each guest</label>
              <VariableMapping template={selectedTemplate} value={variableMap} onChange={setVariableMap} />
            </div>
          )}

          {/* Audience */}
          <div>
            <label className="text-xs font-semibold text-[var(--haip-fg-2)] block mb-2">Who should get it?</label>
            <div className="inline-flex rounded-xl bg-[var(--haip-status-neutral-bg)] p-0.5 mb-3" role="tablist" aria-label="Audience type">
              {([["leads", "CRM leads"], ["list", "Imported list"]] as const).map(([k, label]) => (
                <button key={k} type="button" role="tab" aria-selected={audienceKind === k} onClick={() => { setAudienceKind(k); setError(""); }}
                  className={cn("px-3.5 py-1.5 rounded-[10px] text-xs font-medium transition-colors",
                    audienceKind === k ? "bg-white text-[var(--haip-fg)] shadow-sm" : "text-[var(--haip-fg-subtle)] hover:text-[var(--haip-fg-2)]")}>
                  {label}
                </button>
              ))}
            </div>
            {audienceKind === "leads" ? (
              <LeadAudiencePicker filter={leadFilter} onChange={setLeadFilter} consent={leadConsent} onConsent={setLeadConsent} onPreview={setLeadPreview} />
            ) : (
              <div className="border border-[var(--haip-border)] rounded-xl p-4">
                <p className="text-[11px] text-[var(--haip-fg-subtle)] mb-3">People you imported from a file or added under Subscribers. Leave everything blank to send to all of them.</p>
                <AudienceFilterBuilder
                  filter={audienceFilter}
                  onChange={setAudienceFilter}
                  allTags={allTags}
                  subscriberCount={audienceCount ?? null}
                />
              </div>
            )}
          </div>

          {tracked && (
            <div>
              <label htmlFor="campaign-link" className="text-xs font-semibold text-[var(--haip-fg-2)] block mb-1.5">Where the button leads</label>
              <input id="campaign-link" type="url" inputMode="url" value={form.link_url} placeholder="https://yoursite.com/offer"
                onChange={e => setForm(f => ({ ...f, link_url: e.target.value }))}
                className="w-full px-3 py-2.5 border border-[var(--haip-border)] rounded-xl text-base sm:text-sm focus:outline-none focus:ring-2 focus:ring-primary/30" />
              <p className="text-[11.5px] text-[var(--haip-fg-subtle)] mt-1">This template has a tracked link: every guest gets their own link, so the report shows who tapped it.</p>
            </div>
          )}

          {/* Schedule */}
          <div>
            <label className="text-xs font-semibold text-[var(--haip-fg-2)] block mb-1.5">Schedule for later <span className="text-[var(--haip-fg-subtle)] font-normal">(optional)</span></label>
            <input type="datetime-local" value={form.scheduled_at} onChange={e => setForm(f => ({ ...f, scheduled_at: e.target.value }))}
              className="w-full px-3 py-2.5 border border-[var(--haip-border)] rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-primary/30" />
            <p className="text-[11.5px] text-[var(--haip-fg-subtle)] mt-1">Leave blank to save as a draft and launch it yourself. Times are in your local time.</p>
          </div>

          {error && (
            <div className="flex items-center gap-2 text-xs text-[var(--haip-status-danger-fg)] bg-[var(--haip-status-danger-bg)] rounded-xl px-3 py-2">
              <AlertCircle size={13} /> {error}
            </div>
          )}
        </div>

        <div className="px-6 pb-5 flex gap-3 flex-shrink-0 border-t border-[var(--haip-border)] pt-4">
          <button onClick={onClose} className="flex-1 py-2.5 border border-[var(--haip-border)] rounded-xl text-sm text-[var(--haip-fg-muted)] hover:bg-[var(--haip-surface)] transition-colors">Cancel</button>
          <button onClick={handleCreate} disabled={submitting}
            className="flex-1 py-2.5 bg-primary text-white rounded-xl text-sm font-semibold hover:bg-primary disabled:opacity-50 transition-colors flex items-center justify-center gap-2">
            {submitting ? <Loader2 size={14} className="animate-spin" /> : <Megaphone size={14} />}
            Create campaign
          </button>
        </div>
      </div>
    </div>
  );
}

// ─── Campaign Card ────────────────────────────────────────────────────────────

function CampaignCard({ campaign, onLaunch, onDelete, onReport, onUnschedule, onPause }: {
  campaign: Campaign;
  onLaunch: (id: string) => void;
  onPause: (id: string) => void;
  onDelete: (id: string) => void;
  onReport: (c: Campaign) => void;
  onUnschedule: (id: string) => void;
}) {
  const sc = STATUS_CFG[campaign.status] ?? STATUS_CFG.draft;
  const sent = parseInt(campaign.sent_count) || 0;
  const delivered = parseInt(campaign.delivered_count) || 0;
  const read = parseInt(campaign.read_count) || 0;

  return (
    <div className="haip-card p-5 hover:shadow-sm transition-shadow">
      <div className="flex items-start justify-between gap-3 mb-3">
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 mb-1">
            <h3 className="text-sm font-bold text-[var(--haip-fg)] truncate">{campaign.name}</h3>
            <span className={cn("inline-flex items-center gap-1 text-[11.5px] font-semibold px-2 py-0.5 rounded-full border flex-shrink-0", sc.cls)}>
              {sc.icon} {sc.label}
            </span>
          </div>
          {campaign.scheduled_at && (
            <div className="flex items-center gap-1.5 text-[11px] text-[var(--haip-fg-subtle)]">
              <Calendar size={10} />
              <span>{campaign.status === "scheduled" ? "Goes out" : "Scheduled for"} {new Date(campaign.scheduled_at).toLocaleString([], { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}</span>
            </div>
          )}
        </div>
        <div className="flex items-center gap-1.5 flex-shrink-0">
          {(sent > 0 || campaign.status === "running" || campaign.status === "completed" || campaign.status === "paused") && (
            <button onClick={() => onReport(campaign)}
              className="flex items-center gap-1.5 text-xs border border-[var(--haip-border)] text-[var(--haip-fg-2)] px-3 py-1.5 rounded-lg font-medium hover:bg-[var(--haip-surface)] transition-colors">
              <Eye size={11} /> Report
            </button>
          )}
          {campaign.status === "running" && (
            <button onClick={() => onPause(campaign.id)}
              className="flex items-center gap-1.5 text-xs border border-[var(--haip-border)] text-[var(--haip-fg-2)] px-3 py-1.5 rounded-lg font-medium hover:bg-[var(--haip-surface)] transition-colors">
              <Pause size={11} /> Pause
            </button>
          )}
          {campaign.status === "scheduled" && (
            <button onClick={() => onUnschedule(campaign.id)}
              className="text-xs border border-[var(--haip-border)] text-[var(--haip-fg-muted)] px-3 py-1.5 rounded-lg font-medium hover:bg-[var(--haip-surface)] transition-colors">
              Unschedule
            </button>
          )}
          {(campaign.status === "draft" || campaign.status === "paused" || campaign.status === "scheduled") && (
            <button onClick={() => onLaunch(campaign.id)}
              className="flex items-center gap-1.5 text-xs bg-primary text-white px-3 py-1.5 rounded-lg font-medium hover:bg-primary transition-colors">
              <Play size={11} /> {campaign.status === "paused" ? "Resume" : campaign.status === "scheduled" ? "Send now" : "Launch"}
            </button>
          )}
          <button onClick={() => { if (confirm("Delete this campaign?")) onDelete(campaign.id); }}
            className="text-[var(--haip-fg-subtle)] hover:text-[var(--haip-status-danger-fg)] transition-colors p-1.5 rounded-lg hover:bg-[var(--haip-status-danger-bg)]">
            <Trash2 size={14} />
          </button>
        </div>
      </div>

      {/* Stats */}
      {sent > 0 && (
        <div className="grid grid-cols-4 gap-3 pt-3 border-t border-[var(--haip-border)]">
          {[
            { label: "Sent", value: sent, icon: <Send size={12} className="text-[var(--haip-fg-subtle)]" /> },
            { label: "Delivered", value: delivered, sub: rate(campaign.delivered_count, campaign.sent_count), icon: <CheckCircle2 size={12} className="text-primary" /> },
            { label: "Read", value: read, sub: rate(campaign.read_count, campaign.sent_count), icon: <Eye size={12} className="text-primary" /> },
            { label: "Failed", value: parseInt(campaign.failed_count) || 0, icon: <AlertCircle size={12} className="text-[var(--haip-status-danger-fg)]" /> },
          ].map(stat => (
            <div key={stat.label} className="text-center">
              <div className="flex items-center justify-center gap-1 mb-0.5">{stat.icon}</div>
              <p className="text-base font-bold text-[var(--haip-fg)]">{stat.value.toLocaleString()}</p>
              {stat.sub && <p className="text-[11.5px] text-[var(--haip-fg-subtle)]">{stat.sub}</p>}
              <p className="text-[11.5px] text-[var(--haip-fg-subtle)]">{stat.label}</p>
            </div>
          ))}
        </div>
      )}
      {campaign.status === "paused" && (
        <p className="text-[11px] text-[var(--haip-status-warning-fg)] bg-[var(--haip-status-warning-bg)] rounded-lg px-3 py-2 mt-3">
          {campaign.paused_reason || "Paused after repeated failures. Usually the WhatsApp connection or the template. Open the report to see why, fix it, then Resume."} Guests already messaged won&apos;t be messaged again.
        </p>
      )}
      {campaign.status === "scheduled" && campaign.paused_reason && (
        <p className="text-[11px] text-[var(--haip-status-info-fg)] bg-[var(--haip-status-info-bg)] rounded-lg px-3 py-2 mt-3">{campaign.paused_reason}</p>
      )}
      {sent === 0 && campaign.status === "draft" && (
        <p className="text-[11px] text-[var(--haip-fg-subtle)] pt-2 border-t border-[var(--haip-border)]">
          Launch this campaign to start sending messages to your opted-in subscribers.
        </p>
      )}
    </div>
  );
}

// ─── Page ─────────────────────────────────────────────────────────────────────

export default function CampaignsPage() {
  const queryClient = useQueryClient();
  const [showCreate, setShowCreate] = useState(false);
  const [segment, setSegment] = useState<string | null>(null);
  useEffect(() => {
    const s = new URLSearchParams(window.location.search).get("segment");
    if (s) { setSegment(s); setShowCreate(true); }
  }, []);
  const [reportFor, setReportFor] = useState<Campaign | null>(null);
  const [toast, setToast] = useState<{ msg: string; type: "success" | "error" } | null>(null);

  const showToast = (msg: string, type: "success" | "error") => {
    setToast({ msg, type });
    setTimeout(() => setToast(null), 4000);
  };

  const { data: campaigns = [], isLoading, isError, refetch, isFetching } = useQuery<Campaign[]>({
    queryKey: ["wa-campaigns"],
    queryFn: () => api.get("/messaging/campaigns").then(r => r.data),
    staleTime: 30_000,
    // Counters and status move while a campaign is going out (and a scheduled
    // one starts on its own): keep the list fresh without a manual reload.
    refetchInterval: (q) => ((q.state.data ?? []).some(c => c.status === "running" || c.status === "scheduled") ? 10_000 : false),
  });

  const { data: templates = [] } = useQuery<Template[]>({
    queryKey: ["wa-templates"],
    queryFn: () => api.get("/messaging/templates").then(r => r.data).catch(() => []),
    staleTime: 60_000,
  });

  const launchMutation = useMutation({
    mutationFn: (id: string) => api.post(`/messaging/campaigns/${id}/launch`),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["wa-campaigns"] }); showToast("Campaign is going out.", "success"); },
    onError: (err) => showToast((err as { response?: { data?: { detail?: string } } })?.response?.data?.detail || "Launch failed.", "error"),
  });

  const pauseMutation = useMutation({
    mutationFn: (id: string) => api.post(`/messaging/campaigns/${id}/pause`),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["wa-campaigns"] }); showToast("Paused. It stops after the batch going out now.", "success"); },
    onError: (err) => showToast((err as { response?: { data?: { detail?: string } } })?.response?.data?.detail || "Couldn't pause.", "error"),
  });

  const unscheduleMutation = useMutation({
    mutationFn: (id: string) => api.patch(`/messaging/campaigns/${id}`, { scheduled_at: null }),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["wa-campaigns"] }); showToast("Taken off the schedule. It's a draft again.", "success"); },
    onError: () => showToast("Couldn't unschedule.", "error"),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => api.delete(`/messaging/campaigns/${id}`),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["wa-campaigns"] }); showToast("Campaign deleted.", "success"); },
    onError: () => showToast("Delete failed.", "error"),
  });

  const totalSent = campaigns.reduce((s, c) => s + (parseInt(c.sent_count) || 0), 0);
  const totalRead = campaigns.reduce((s, c) => s + (parseInt(c.read_count) || 0), 0);

  return (
    <div className="h-full flex flex-col">
      <div className="px-6 py-5 bg-white border-b border-[var(--haip-border)] flex-shrink-0">
        <div className="flex items-center justify-between mb-4">
          <div>
            <h1 className="haip-page-title">Campaigns</h1>
            <p className="text-sm text-[var(--haip-fg-subtle)] mt-0.5">Broadcast WhatsApp messages to opted-in guests using approved templates.</p>
          </div>
          <button onClick={() => setShowCreate(true)}
            className="flex items-center gap-2 bg-primary text-white px-4 py-2.5 rounded-xl text-sm font-semibold hover:bg-primary transition-colors shadow-sm shadow-[color-mix(in_srgb,var(--primary)_18%,transparent)]">
            <Plus size={15} /> New campaign
          </button>
        </div>

        {/* Summary stats */}
        {totalSent > 0 && (
          <div className="grid grid-cols-3 gap-4">
            {[
              { label: "Sent, all campaigns", value: totalSent.toLocaleString(), icon: <Send size={14} className="text-[var(--haip-fg-subtle)]" /> },
              { label: "Read, all campaigns", value: totalRead.toLocaleString(), icon: <Eye size={14} className="text-primary" /> },
              { label: "Read rate", value: rate(totalRead.toString(), totalSent.toString()), icon: <TrendingUp size={14} className="text-[var(--haip-status-info-fg)]" /> },
            ].map(s => (
              <div key={s.label} className="bg-[var(--haip-surface)] rounded-xl p-3 flex items-center gap-3">
                {s.icon}
                <div>
                  <p className="text-lg font-bold text-[var(--haip-fg)]">{s.value}</p>
                  <p className="text-[11.5px] text-[var(--haip-fg-subtle)]">{s.label}</p>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="flex-1 overflow-y-auto p-6">
        {isError ? (
          <div className="py-20 text-center">
            <AlertCircle size={32} className="text-[var(--haip-status-danger-fg)] mx-auto mb-3" />
            <p className="text-sm text-[var(--haip-fg-2)] font-medium">Couldn't load campaigns</p>
            <p className="text-xs text-[var(--haip-fg-subtle)] mt-1">The server didn't respond. This isn't your saved campaign history.</p>
            <button
              onClick={() => refetch()}
              disabled={isFetching}
              className="mt-4 text-xs font-semibold text-primary border border-[color-mix(in_srgb,var(--primary)_25%,transparent)] bg-[var(--haip-primary-tint)] hover:bg-[var(--haip-primary-tint)] px-3 py-1.5 rounded-lg transition-colors"
            >
              {isFetching ? "Retrying…" : "Retry"}
            </button>
          </div>
        ) : isLoading ? (
          <div className="space-y-3">{Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} className="h-28 rounded-2xl" />)}</div>
        ) : campaigns.length === 0 ? (
          <div className="py-20 text-center">
            <Megaphone size={40} className="text-[var(--haip-fg-subtle)]/70 mx-auto mb-3" />
            <p className="text-sm text-[var(--haip-fg-subtle)] font-medium">No campaigns yet</p>
            <p className="text-xs text-[var(--haip-fg-subtle)] mt-1">Create your first campaign to reach guests at scale via WhatsApp.</p>
            <button onClick={() => setShowCreate(true)}
              className="mt-4 flex items-center gap-2 bg-primary text-white px-4 py-2 rounded-xl text-sm font-medium hover:bg-primary transition-colors mx-auto">
              <Plus size={14} /> Create campaign
            </button>
          </div>
        ) : (
          <div className="space-y-4">
            {campaigns.map(c => (
              <CampaignCard
                key={c.id}
                campaign={c}
                onLaunch={(id) => launchMutation.mutate(id)}
                onPause={(id) => pauseMutation.mutate(id)}
                onDelete={(id) => deleteMutation.mutate(id)}
                onReport={setReportFor}
                onUnschedule={(id) => unscheduleMutation.mutate(id)}
              />
            ))}
          </div>
        )}
      </div>

      {showCreate && (
        <CreateCampaignModal
          templates={templates as Template[]}
          onClose={() => { setShowCreate(false); setSegment(null); }}
          initialSegment={segment}
          onCreated={() => { queryClient.invalidateQueries({ queryKey: ["wa-campaigns"] }); showToast("Campaign created!", "success"); }}
        />
      )}
      {reportFor && <CampaignReport campaignId={reportFor.id} campaignName={reportFor.name} onClose={() => setReportFor(null)} />}
      {toast && <Toast msg={toast.msg} type={toast.type} onClose={() => setToast(null)} />}
    </div>
  );
}
