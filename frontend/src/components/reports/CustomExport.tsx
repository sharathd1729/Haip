"use client";

import { useState, useMemo } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useSession } from "next-auth/react";
import { Tabs } from "@/components/ui/kit";
import { DailyLeadReport } from "@/components/reports/DailyLeadReport";
import { CheckinCoverage } from "@/components/reports/CheckinCoverage";
import { OutcomeReasons } from "@/components/reports/OutcomeReasons";
import { CheckinMonths } from "@/components/reports/CheckinMonths";
import api from "@/lib/api";
import { DOWNLOAD_TIMEOUT_MS, downloadErrorMessage, saveBlob, toBlob } from "@/lib/download";
import { cn } from "@/lib/utils";
import { FilterControl, activeFilters, type FilterDef, type FilterValue } from "@/components/reports/ReportFilters";
import { Phone, Users, MessageSquare, BarChart2, Star, Zap, Download, CheckSquare, Square, Loader2, AlertCircle, ChevronRight, FileText, RefreshCw, Check, FileSpreadsheet } from "@/lib/icons";

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

interface FieldDef {
  key: string;
  label: string;
  default: boolean;
}

interface ReportDef {
  id: string;
  name: string;
  description: string;
  icon: React.ReactNode;
  gradient: string;
  fields: FieldDef[];
  filters: FilterDef[];
}

// Raw shape returned by GET /reports/catalog -- the backend is the single
// source of truth for report ids/fields/filters, and it only lists the
// reports this person's role may run. Deriving REPORTS from the API response
// (never a second hand-kept copy) keeps the two in sync by construction.
interface CatalogEntry {
  id: string;
  name: string;
  description: string;
  icon: string;
  fields: FieldDef[];
  filters: FilterDef[];
}

interface PreviewMeta {
  total: number | null;   // exact match count; null where a report can't give one cheaply
  scope: "own" | "workspace";
}

interface Payload {
  report_id: string;
  fields: string[];
  date_from: string;
  date_to: string;
  filters: Record<string, FilterValue>;
}

// A download stops here, and says so up front rather than after the fact.
const MAX_DOWNLOAD_ROWS = 50_000;

const ICON_MAP: Record<string, React.ReactNode> = {
  phone: <Phone size={22} />,
  zap: <Zap size={22} />,
  users: <Users size={22} />,
  star: <Star size={22} />,
  "bar-chart": <BarChart2 size={22} />,
  "message-square": <MessageSquare size={22} />,
};

const GRADIENT_MAP: Record<string, string> = {
  calls: "from-primary to-primary",
  inquiries: "from-primary to-[var(--haip-primary-hover)]",
  guests: "from-primary to-primary",
  qa_scores: "from-[var(--haip-amber)] to-[var(--haip-amber)]",
  revenue: "from-primary to-primary",
  whatsapp: "from-primary to-primary",
  team: "from-primary to-primary",
};

const DATE_HINT: Record<string, string> = {
  inquiries: "Filters by the day the enquiry came in (India time).",
  calls: "Filters by the day of the call.",
};

function catalogToReportDef(entry: CatalogEntry): ReportDef {
  return {
    id: entry.id,
    name: entry.name,
    description: entry.description,
    icon: ICON_MAP[entry.icon] ?? <FileText size={22} />,
    gradient: GRADIENT_MAP[entry.id] ?? "from-[var(--haip-fg-subtle)] to-[var(--haip-fg-2)]",
    fields: entry.fields,
    filters: entry.filters ?? [],
  };
}

// Dates are India calendar days. toISOString() is UTC, which is a day behind
// for the first five and a half hours of every Indian morning.
const IST_DAY = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" });
function isoToday() {
  return IST_DAY.format(new Date());
}
function isoMinus(days: number) {
  return IST_DAY.format(new Date(Date.now() - days * 86_400_000));
}
function monthRange(offset: 0 | -1) {
  const [y, m] = isoToday().split("-").map(Number);
  const first = new Date(Date.UTC(y, m - 1 + offset, 1));
  const last = new Date(Date.UTC(y, m + offset, 0));
  return { from: first.toISOString().slice(0, 10), to: offset === 0 ? isoToday() : last.toISOString().slice(0, 10) };
}

const QUICK_RANGES: { label: string; range: () => { from: string; to: string } }[] = [
  { label: "Today",        range: () => ({ from: isoToday(),    to: isoToday() }) },
  { label: "Last 7 days",  range: () => ({ from: isoMinus(7),   to: isoToday() }) },
  { label: "Last 30 days", range: () => ({ from: isoMinus(30),  to: isoToday() }) },
  { label: "This month",   range: () => monthRange(0) },
  { label: "Last month",   range: () => monthRange(-1) },
  { label: "Last 90 days", range: () => ({ from: isoMinus(90),  to: isoToday() }) },
];

// One-click reports. Each fills in the type, dates, columns and filters, then
// shows the preview -- so the common asks ("leads who gave a number") don't
// need the four steps. A preset only appears if this person's catalog has the
// report and every filter it uses (an agent has no "owner" filter, for one).
interface Preset {
  id: string; label: string; hint: string; report: string;
  filters: Record<string, FilterValue>;
  range: () => { from: string; to: string };
  fields?: string[];
}

const LEAD_COLUMNS = ["created_at", "guest_name", "guest_phone", "source", "stage", "owner", "ai_summary", "next_step"];

const PRESETS: Preset[] = [
  {
    id: "phone-leads", label: "Leads who shared a phone number", hint: "This month, with owner and AI note",
    report: "inquiries", filters: { has_phone: "true" }, range: () => monthRange(0), fields: LEAD_COLUMNS,
  },
  {
    id: "leads-month", label: "All leads this month", hint: "Every channel, spam left out",
    report: "inquiries", filters: {}, range: () => monthRange(0), fields: LEAD_COLUMNS,
  },
  {
    id: "no-owner", label: "Leads with no owner yet", hint: "Last 30 days",
    report: "inquiries", filters: { owner: "unassigned" }, range: () => ({ from: isoMinus(30), to: isoToday() }), fields: LEAD_COLUMNS,
  },
  {
    id: "calls-week", label: "Calls, last 7 days", hint: "With agent, outcome and QA score",
    report: "calls", filters: {}, range: () => ({ from: isoMinus(7), to: isoToday() }),
  },
];

function extractErrorMessage(err: unknown): string {
  const e = err as { response?: { status?: number; data?: { detail?: unknown } }; message?: string } | null;
  const detail = e?.response?.data?.detail;
  const text = typeof detail === "string" ? detail
    : Array.isArray(detail) ? detail.map(d => (d as { msg?: string })?.msg).filter(Boolean).join("; ") : "";
  return text
    || (e?.response?.status ? `Server returned ${e.response.status}` : undefined)
    || e?.message
    || "Something went wrong. Check your connection and try again.";
}

// ---------------------------------------------------------------------------
// Step indicator
// ---------------------------------------------------------------------------

function StepBadge({ step, current }: { step: number; current: number }) {
  const done = current > step;
  const active = current === step;
  return (
    <div className={cn(
      "w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold transition-all flex-shrink-0",
      done ? "bg-primary text-white" : active ? "bg-primary text-white" : "bg-[var(--haip-border)] text-[var(--haip-fg-subtle)]"
    )}>
      {done ? <Check size={13} /> : step}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Main page
// ---------------------------------------------------------------------------

/** The old report wizard (pick a report, dates, columns, filters, download), kept as Reports > Custom export (Dec 2026). */
export function CustomExport() {
  const [step, setStep] = useState(1); // 1=type 2=date 3=fields 4=preview
  const [selectedReport, setSelectedReport] = useState<ReportDef | null>(null);
  const [dateFrom, setDateFrom] = useState(isoMinus(30));
  const [dateTo, setDateTo]     = useState(isoToday());
  const [activeFields, setActiveFields] = useState<Set<string>>(new Set());
  const [filterVals, setFilterVals]     = useState<Record<string, FilterValue>>({});
  const [preview, setPreview]           = useState<Record<string, unknown>[] | null>(null);
  const [previewCols, setPreviewCols]   = useState<string[]>([]);
  const [previewMeta, setPreviewMeta]   = useState<PreviewMeta>({ total: null, scope: "workspace" });
  // Owner / manager: two CRM reports beside the builder (GET /reports/daily-validation, /reports/checkin-coverage).
  const { data: session } = useSession();
  const role = (session?.user as { role?: string } | undefined)?.role ?? "";
  const canCrmReports = role === "owner" || role === "manager";
  const [tab, setTab] = useState<"builder" | "daily" | "coverage" | "months" | "outcomes">("builder");
  const view = canCrmReports ? tab : "builder";

  const {
    data: catalogData, isLoading: catalogLoading, isError: catalogIsError, error: catalogError, refetch: refetchCatalog,
  } = useQuery({
    queryKey: ["reports-catalog"],
    queryFn: () => api.get<CatalogEntry[]>("/reports/catalog").then(r => r.data),
    staleTime: 5 * 60 * 1000,
    // Default is 3 retries with exponential backoff -- against a 20s axios
    // timeout that's several minutes of a silent spinner with no way out
    // before the user ever sees an error. One retry, then show it.
    retry: 1,
  });
  const REPORTS = useMemo(() => (catalogData ?? []).map(catalogToReportDef), [catalogData]);
  const presets = useMemo(
    () => PRESETS.filter(p => {
      const report = REPORTS.find(r => r.id === p.report);
      return !!report && Object.keys(p.filters).every(k => report.filters.some(f => f.key === k));
    }),
    [REPORTS],
  );

  // Columns go out in the report's own order, not the order they were ticked.
  function orderedFields(report: ReportDef, chosen: Set<string>) {
    return report.fields.filter(f => chosen.has(f.key)).map(f => f.key);
  }

  function selectReport(r: ReportDef) {
    setSelectedReport(r);
    setActiveFields(new Set(r.fields.filter(f => f.default).map(f => f.key)));
    setFilterVals({});
    setPreview(null);
    setStep(2);
  }

  function toggleField(key: string) {
    setActiveFields(prev => {
      const n = new Set(prev);
      if (n.has(key)) n.delete(key); else n.add(key);
      return n;
    });
  }

  function applyRange(range: { from: string; to: string }) {
    setDateFrom(range.from);
    setDateTo(range.to);
  }

  function currentPayload(): Payload {
    return {
      report_id: selectedReport!.id,
      fields: orderedFields(selectedReport!, activeFields),
      date_from: dateFrom,
      date_to: dateTo,
      filters: activeFilters(filterVals),
    };
  }

  // Preview -- no mock-data fallback. This used to silently swap in generated
  // rows on any error, rendering fabricated numbers indistinguishable from
  // real ones. Surface the failure instead.
  const previewMutation = useMutation({
    mutationFn: (p: Payload) => api.post("/reports/preview", { ...p, limit: 10 }),
    onSuccess: (res, p) => {
      setPreview(res.data?.rows ?? []);
      setPreviewCols(p.fields);
      setPreviewMeta({ total: res.data?.total ?? null, scope: res.data?.scope ?? "workspace" });
      setStep(4);
    },
  });

  // `format` goes on the query string: the backend reads it via Query(), not
  // from the JSON body.
  // lib/download.ts: keeps the content type, a link in the document, the share sheet in an installed iOS app, a longer
  // timeout than the global 20 s, and the server's own error text (a blob request's error body is a Blob).
  const downloadMutation = useMutation({
    mutationFn: async (fmt: "csv" | "json" | "xlsx") => {
      try {
        const res = await api.post(`/reports/download?format=${fmt}`, currentPayload(), { responseType: "blob", timeout: DOWNLOAD_TIMEOUT_MS });
        const slug = selectedReport!.name.toLowerCase().replace(/[^a-z0-9]+/g, "_");
        return await saveBlob(toBlob(res.data, String(res.headers?.["content-type"] ?? "")), `haip_${slug}_${dateFrom}_${dateTo}.${fmt}`);
      } catch (e) {
        throw new Error(await downloadErrorMessage(e));
      }
    },
  });

  function applyPreset(p: Preset) {
    const report = REPORTS.find(r => r.id === p.report);
    if (!report) return;
    const keys = p.fields
      ? report.fields.filter(f => p.fields!.includes(f.key)).map(f => f.key)
      : report.fields.filter(f => f.default).map(f => f.key);
    const range = p.range();
    setSelectedReport(report);
    setActiveFields(new Set(keys));
    setFilterVals(p.filters);
    applyRange(range);
    setPreview(null);
    previewMutation.mutate({
      report_id: report.id, fields: keys, date_from: range.from, date_to: range.to, filters: p.filters,
    });
  }

  const canPreview = !!selectedReport && activeFields.size > 0;
  const filterCount = Object.keys(activeFilters(filterVals)).length;
  const noun = selectedReport?.id === "inquiries" ? "leads" : "rows";
  const total = previewMeta.total;
  const overCap = (total ?? 0) > MAX_DOWNLOAD_ROWS;

  return (
    <div className="h-full flex flex-col">
      {/* Header */}
      <div className="px-3 py-2 sm:px-6 sm:py-5 bg-white border-b border-[var(--haip-border)] flex-shrink-0">
        <p className="hidden text-[13px] text-[var(--haip-fg-subtle)] sm:block">
          Pick a report, filter it down to the rows you want, and download it as Excel or CSV.
        </p>

        {/* Step tracker */}
        <div className={cn("flex items-center gap-2 sm:mt-4", view !== "builder" && "hidden")}>
          {[
            { n: 1, label: "Choose type" },
            { n: 2, label: "Date range" },
            { n: 3, label: "Columns & filters" },
            { n: 4, label: "Preview & download" },
          ].map((s, i, arr) => (
            <div key={s.n} className="flex items-center gap-2">
              <button
                onClick={() => step > s.n && setStep(s.n)}
                className={cn("flex items-center gap-1.5", step > s.n && "cursor-pointer hover:opacity-80")}
              >
                <StepBadge step={s.n} current={step} />
                <span className={cn("text-xs font-medium hidden sm:block", step === s.n ? "text-[var(--haip-fg)]" : "text-[var(--haip-fg-subtle)]")}>
                  {s.label}
                </span>
              </button>
              {i < arr.length - 1 && <ChevronRight size={13} className="text-[var(--haip-fg-subtle)]/70 mx-1" />}
            </div>
          ))}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-3 sm:p-6">
        <div className="max-w-4xl space-y-4 sm:space-y-5">
          {canCrmReports && (
            <Tabs label="Reports" value={view} onChange={v => setTab(v as typeof tab)} className="w-full sm:w-fit"
              items={[{ value: "builder", label: "Build a report" }, { value: "daily", label: "Daily lead report" }, { value: "coverage", label: "Check-in coverage" }, { value: "months", label: "By check-in month" }, { value: "outcomes", label: "Why we win / lose" }]} />
          )}
          {view === "daily" && <DailyLeadReport />}
          {view === "coverage" && <CheckinCoverage />}
          {view === "months" && <CheckinMonths />}
          {view === "outcomes" && <OutcomeReasons />}
          {view === "builder" && (<>

          {/* Quick reports */}
          {presets.length > 0 && (
            <div>
              <p className="text-xs font-semibold text-[var(--haip-fg-muted)] uppercase tracking-wider mb-2">Quick reports</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {presets.map(p => (
                  <button
                    key={p.id}
                    onClick={() => applyPreset(p)}
                    disabled={previewMutation.isPending}
                    className="flex items-center justify-between gap-3 px-4 py-3 rounded-xl border border-[var(--haip-border)] bg-white text-left hover:border-primary hover:shadow-sm transition-all disabled:opacity-60 outline-none focus-visible:ring-2 focus-visible:ring-primary"
                  >
                    <span className="min-w-0">
                      <span className="block text-sm font-semibold text-[var(--haip-fg)] truncate">{p.label}</span>
                      <span className="block text-[11px] text-[var(--haip-fg-subtle)] mt-0.5">{p.hint}</span>
                    </span>
                    {previewMutation.isPending && previewMutation.variables?.filters === p.filters
                      ? <Loader2 size={14} className="animate-spin text-primary flex-shrink-0" />
                      : <ChevronRight size={14} className="text-[var(--haip-fg-subtle)]/70 flex-shrink-0" />}
                  </button>
                ))}
              </div>
              {previewMutation.isError && step !== 3 && (
                <div className="flex items-start gap-2 mt-3 px-4 py-3 bg-[var(--haip-status-danger-bg)] border border-[var(--haip-status-danger-border)] rounded-xl text-sm text-[var(--haip-status-danger-fg)]">
                  <AlertCircle size={15} className="flex-shrink-0 mt-0.5" />
                  <div>
                    <p className="font-medium">Couldn&apos;t load that report.</p>
                    <p className="text-xs text-[var(--haip-status-danger-fg)]/80 mt-0.5">{extractErrorMessage(previewMutation.error)}</p>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* STEP 1 — Report type */}
          <Section
            title="1. Choose report type"
            done={step > 1}
            open={step >= 1}
            onEdit={() => setStep(1)}
            summary={selectedReport?.name}
          >
            {catalogLoading ? (
              <div className="flex items-center gap-2 text-sm text-[var(--haip-fg-subtle)] py-6">
                <Loader2 size={14} className="animate-spin" /> Loading report types…
              </div>
            ) : catalogIsError ? (
              <div className="flex items-start gap-3 px-4 py-3.5 bg-[var(--haip-status-danger-bg)] border border-[var(--haip-status-danger-border)] rounded-xl text-sm text-[var(--haip-status-danger-fg)]">
                <AlertCircle size={16} className="flex-shrink-0 mt-0.5" />
                <div className="flex-1">
                  <p className="font-medium">Couldn&apos;t load report types.</p>
                  <p className="text-xs text-[var(--haip-status-danger-fg)]/80 mt-0.5">{extractErrorMessage(catalogError)}</p>
                </div>
                <button
                  onClick={() => refetchCatalog()}
                  className="flex items-center gap-1.5 px-3 py-1.5 bg-white border border-[var(--haip-status-danger-border)] text-[var(--haip-status-danger-fg)] rounded-lg text-xs font-semibold hover:bg-[var(--haip-status-danger-bg)] transition-colors flex-shrink-0"
                >
                  <RefreshCw size={12} /> Retry
                </button>
              </div>
            ) : REPORTS.length === 0 ? (
              <p className="text-sm text-[var(--haip-fg-subtle)] py-4">No reports are available for your role. Ask an owner or manager for access.</p>
            ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
              {REPORTS.map(r => (
                <button
                  key={r.id}
                  onClick={() => selectReport(r)}
                  className={cn(
                    "flex items-start gap-3 p-4 min-h-[64px] rounded-2xl border-2 text-left transition-all",
                    selectedReport?.id === r.id
                      ? "border-primary bg-[var(--haip-primary-tint)] shadow-sm"
                      : "bg-white border-[var(--haip-border)] hover:border-[color-mix(in_srgb,var(--primary)_25%,transparent)] hover:shadow-sm"
                  )}
                >
                  <div className={cn("w-10 h-10 rounded-xl bg-gradient-to-br flex items-center justify-center text-white flex-shrink-0 shadow-sm", r.gradient)}>
                    {r.icon}
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-[var(--haip-fg)]">{r.name}</p>
                    <p className="text-[11px] text-[var(--haip-fg-subtle)] leading-snug mt-0.5">{r.description}</p>
                  </div>
                </button>
              ))}
            </div>
            )}
          </Section>

          {/* STEP 2 — Date range */}
          <Section
            title="2. Set date range"
            done={step > 2}
            open={step >= 2}
            onEdit={() => setStep(2)}
            summary={step > 2 ? `${dateFrom} → ${dateTo}` : undefined}
          >
            <div className="space-y-4">
              <div className="flex flex-wrap gap-2">
                {QUICK_RANGES.map(r => (
                  <button
                    key={r.label}
                    onClick={() => applyRange(r.range())}
                    className="px-3 py-1.5 bg-white border border-[var(--haip-border)] rounded-lg text-xs font-medium text-[var(--haip-fg-muted)] hover:border-primary hover:text-primary transition-colors"
                  >
                    {r.label}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-3">
                <div>
                  <label className="block text-xs font-medium text-[var(--haip-fg-subtle)] mb-1">From</label>
                  <input type="date" value={dateFrom} onChange={e => setDateFrom(e.target.value)}
                    className="px-3 py-2 border border-[var(--haip-border)] rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary/30 bg-white" />
                </div>
                <span className="text-[var(--haip-fg-subtle)] mt-5">→</span>
                <div>
                  <label className="block text-xs font-medium text-[var(--haip-fg-subtle)] mb-1">To</label>
                  <input type="date" value={dateTo} onChange={e => setDateTo(e.target.value)}
                    className="px-3 py-2 border border-[var(--haip-border)] rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary/30 bg-white" />
                </div>
              </div>
              {selectedReport && DATE_HINT[selectedReport.id] && (
                <p className="text-[11px] text-[var(--haip-fg-subtle)]">{DATE_HINT[selectedReport.id]} Both days are included.</p>
              )}
              <button
                onClick={() => setStep(3)}
                className="flex items-center gap-2 px-5 py-2.5 bg-primary text-white rounded-xl text-sm font-semibold hover:bg-primary transition-colors"
              >
                Continue <ChevronRight size={14} />
              </button>
            </div>
          </Section>

          {/* STEP 3 — Columns & filters */}
          <Section
            title="3. Choose columns & filters"
            done={step > 3}
            open={step >= 3}
            onEdit={() => setStep(3)}
            summary={step > 3 ? `${activeFields.size} columns${filterCount ? ` · ${filterCount} filter${filterCount === 1 ? "" : "s"}` : ""}` : undefined}
          >
            {selectedReport && (
              <div className="space-y-5">
                {/* Filters first: they decide which rows you get. */}
                {selectedReport.filters.length > 0 && (
                  <div>
                    <div className="flex items-center justify-between mb-2">
                      <p className="text-xs font-semibold text-[var(--haip-fg-muted)] uppercase tracking-wider">Filters <span className="font-normal text-[var(--haip-fg-subtle)] normal-case">(optional)</span></p>
                      {filterCount > 0 && (
                        <button onClick={() => setFilterVals({})} className="text-[11px] text-[var(--haip-fg-subtle)] hover:text-[var(--haip-fg-2)] hover:underline">
                          Clear all
                        </button>
                      )}
                    </div>
                    <div className="space-y-3">
                      {selectedReport.filters.map(f => (
                        <div key={f.key} className={cn(f.type === "boolean" && "flex items-center justify-between gap-3")}>
                          <label className={cn("text-xs font-medium text-[var(--haip-fg-muted)]", f.type === "boolean" ? "" : "block mb-1.5")}>{f.label}</label>
                          <FilterControl
                            def={f}
                            value={filterVals[f.key]}
                            onChange={v => setFilterVals(prev => ({ ...prev, [f.key]: v }))}
                          />
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Columns */}
                <div>
                  <div className="flex items-center justify-between mb-2">
                    <p className="text-xs font-semibold text-[var(--haip-fg-muted)] uppercase tracking-wider">Columns</p>
                    <div className="flex gap-2">
                      <button onClick={() => setActiveFields(new Set(selectedReport.fields.map(f => f.key)))} className="text-[11px] text-primary hover:underline">All</button>
                      <span className="text-[var(--haip-fg-subtle)]/70">|</span>
                      <button onClick={() => setActiveFields(new Set(selectedReport.fields.filter(f => f.default).map(f => f.key)))} className="text-[11px] text-primary hover:underline">Default</button>
                      <span className="text-[var(--haip-fg-subtle)]/70">|</span>
                      <button onClick={() => setActiveFields(new Set())} className="text-[11px] text-[var(--haip-fg-subtle)] hover:underline">None</button>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    {selectedReport.fields.map(f => {
                      const checked = activeFields.has(f.key);
                      return (
                        <button
                          key={f.key}
                          onClick={() => toggleField(f.key)}
                          className={cn(
                            "flex items-center gap-2 px-3 min-h-11 sm:min-h-0 sm:py-2.5 rounded-xl border text-sm transition-all text-left",
                            checked ? "border-[color-mix(in_srgb,var(--primary)_25%,transparent)] bg-[var(--haip-primary-tint)] text-[var(--accent-foreground)]" : "border-[var(--haip-border)] bg-white text-[var(--haip-fg-muted)] hover:border-[var(--haip-border-strong)]"
                          )}
                        >
                          {checked ? <CheckSquare size={13} className="text-primary flex-shrink-0" /> : <Square size={13} className="text-[var(--haip-fg-subtle)]/70 flex-shrink-0" />}
                          <span className="text-xs font-medium truncate">{f.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <button
                  onClick={() => previewMutation.mutate(currentPayload())}
                  disabled={!canPreview || previewMutation.isPending}
                  className="flex items-center gap-2 px-5 py-2.5 bg-primary text-white rounded-xl text-sm font-semibold hover:bg-primary transition-colors disabled:opacity-50"
                >
                  {previewMutation.isPending ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}
                  Preview & count
                </button>

                {previewMutation.isError && (
                  <div className="flex items-start gap-2 px-4 py-3 bg-[var(--haip-status-danger-bg)] border border-[var(--haip-status-danger-border)] rounded-xl text-sm text-[var(--haip-status-danger-fg)]">
                    <AlertCircle size={15} className="flex-shrink-0 mt-0.5" />
                    <div>
                      <p className="font-medium">Couldn&apos;t load preview.</p>
                      <p className="text-xs text-[var(--haip-status-danger-fg)]/80 mt-0.5">
                        {extractErrorMessage(previewMutation.error)}
                      </p>
                    </div>
                  </div>
                )}
              </div>
            )}
          </Section>

          {/* STEP 4 — Preview & download */}
          {step >= 4 && preview && (
            <div className="bg-white rounded-2xl border border-[var(--haip-border)] shadow-sm overflow-hidden">
              <div className="px-5 py-4 border-b border-[var(--haip-border)] flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-semibold text-[var(--haip-fg)]">
                    {total != null
                      ? `${total.toLocaleString("en-IN")} ${total === 1 ? noun.replace(/s$/, "") : noun} match`
                      : "4. Preview & download"}
                    {selectedReport?.id === "inquiries" ? (
                      // The Leads list's one visibility rule (lead_report_service): mine + unassigned, or the whole team.
                      <span className="ml-2 text-[11px] font-medium text-primary bg-[var(--haip-primary-tint)] px-2 py-0.5 rounded-full">
                        {previewMeta.scope === "own" ? "Showing: your leads + unassigned" : "Showing: whole team"}
                      </span>
                    ) : previewMeta.scope === "own" && (
                      <span className="ml-2 text-[11px] font-medium text-primary bg-[var(--haip-primary-tint)] px-2 py-0.5 rounded-full">Yours only</span>
                    )}
                  </p>
                  <p className="text-xs text-[var(--haip-fg-subtle)] mt-0.5">
                    Showing the first {preview.length} · {previewCols.length} columns · {dateFrom} → {dateTo}
                    {filterCount > 0 && ` · ${filterCount} filter${filterCount === 1 ? "" : "s"}`}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => downloadMutation.mutate("xlsx")}
                    disabled={downloadMutation.isPending || preview.length === 0}
                    className="flex items-center gap-1.5 px-4 min-h-11 sm:min-h-0 sm:py-2 bg-primary text-white rounded-xl text-xs font-semibold hover:bg-primary transition-colors disabled:opacity-50"
                  >
                    {downloadMutation.isPending ? <Loader2 size={12} className="animate-spin" /> : <FileSpreadsheet size={12} />}
                    Excel
                  </button>
                  <button
                    onClick={() => downloadMutation.mutate("csv")}
                    disabled={downloadMutation.isPending || preview.length === 0}
                    className="flex items-center gap-1.5 px-4 min-h-11 sm:min-h-0 sm:py-2 bg-primary text-white rounded-xl text-xs font-semibold hover:bg-primary transition-colors disabled:opacity-50"
                  >
                    {downloadMutation.isPending ? <Loader2 size={12} className="animate-spin" /> : <Download size={12} />}
                    CSV
                  </button>
                  <button
                    onClick={() => downloadMutation.mutate("json")}
                    disabled={downloadMutation.isPending || preview.length === 0}
                    className="flex items-center gap-1.5 px-4 min-h-11 sm:min-h-0 sm:py-2 bg-white border border-[var(--haip-border)] text-[var(--haip-fg-muted)] rounded-xl text-xs font-semibold hover:border-[var(--haip-border-strong)] transition-colors disabled:opacity-50"
                  >
                    JSON
                  </button>
                </div>
              </div>

              {overCap && (
                <div className="flex items-start gap-2 mx-5 mt-4 px-4 py-3 bg-[var(--haip-status-warning-bg)] border border-[var(--haip-status-warning-border)] rounded-xl text-sm text-[var(--haip-status-warning-fg)]">
                  <AlertCircle size={15} className="flex-shrink-0 mt-0.5" />
                  <p>
                    More than {MAX_DOWNLOAD_ROWS.toLocaleString("en-IN")} rows match. A download stops at {MAX_DOWNLOAD_ROWS.toLocaleString("en-IN")}: narrow the dates or add a filter to get the rest.
                  </p>
                </div>
              )}

              {downloadMutation.isError && (
                <div className="flex items-start gap-2 mx-5 mt-4 px-4 py-3 bg-[var(--haip-status-danger-bg)] border border-[var(--haip-status-danger-border)] rounded-xl text-sm text-[var(--haip-status-danger-fg)]">
                  <AlertCircle size={15} className="flex-shrink-0 mt-0.5" />
                  <div>
                    <p className="font-medium">Download failed.</p>
                    <p className="text-xs text-[var(--haip-status-danger-fg)]/80 mt-0.5">{(downloadMutation.error as Error | null)?.message}</p>
                  </div>
                </div>
              )}

              {preview.length === 0 && (
                <div className="mx-5 my-4 px-4 py-6 text-center text-sm text-[var(--haip-fg-subtle)] bg-[var(--haip-surface)] rounded-xl">
                  Nothing matches these dates and filters. Try a wider date range or clear a filter.
                </div>
              )}

              {/* Table */}
              {preview.length > 0 && (
              <>
              {/* Phones and tablets: each row as a card (first column as the title), so nothing scrolls sideways; the table from lg up */}
              <ul className="divide-y divide-[var(--haip-border)] lg:hidden">
                {preview.map((row, i) => (
                  <li key={i} className="px-4 py-3">
                    <p className="text-sm font-semibold text-[var(--haip-fg)] break-words">{String(row[previewCols[0]] ?? "—")}</p>
                    <dl className="mt-1.5 grid grid-cols-2 gap-x-3 gap-y-1.5 text-xs md:grid-cols-4">
                      {previewCols.slice(1).filter(c => row[c] != null && row[c] !== "").map(c => (
                        <div key={c} className="min-w-0">
                          <dt className="text-[11.5px] uppercase tracking-wide text-[var(--haip-fg-subtle)]">{selectedReport?.fields.find(f => f.key === c)?.label ?? c}</dt>
                          <dd className="text-[var(--haip-fg-2)] break-words">{String(row[c] ?? "—")}</dd>
                        </div>
                      ))}
                    </dl>
                  </li>
                ))}
              </ul>
              <div className="hidden lg:block overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-[var(--haip-surface)] border-b border-[var(--haip-border)]">
                    <tr>
                      {previewCols.map(c => (
                        <th key={c} className="px-4 py-2.5 text-left font-semibold text-[var(--haip-fg-subtle)] whitespace-nowrap">
                          {selectedReport?.fields.find(f => f.key === c)?.label ?? c}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--haip-border)]">
                    {preview.map((row, i) => (
                      <tr key={i} className="hover:bg-[var(--haip-surface)]/50">
                        {previewCols.map(c => (
                          <td key={c} className="px-4 py-2.5 text-[var(--haip-fg-2)] whitespace-nowrap max-w-[200px] truncate">
                            {String(row[c] ?? "—")}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              </>
              )}

              <div className="px-5 py-3 bg-[var(--haip-surface)] border-t border-[var(--haip-border)] flex items-center justify-between">
                <p className="text-[11px] text-[var(--haip-fg-subtle)]">The preview shows a few rows. The download has every matching row.</p>
                <button
                  onClick={() => { setStep(1); setSelectedReport(null); setPreview(null); setFilterVals({}); }}
                  className="text-xs text-[var(--haip-fg-subtle)] hover:text-[var(--haip-fg-2)]"
                >
                  Start new report
                </button>
              </div>
            </div>
          )}
          </>)}
        </div>
      </div>
    </div>
  );
}

/* ── Section wrapper ─────────────────────────────────────────────────────────── */
function Section({
  title, done, open, children, onEdit, summary,
}: {
  title: string; done: boolean; open: boolean;
  children?: React.ReactNode; onEdit?: () => void; summary?: string;
}) {
  return (
    <div className={cn(
      "bg-white rounded-2xl border shadow-sm transition-all",
      done ? "border-[color-mix(in_srgb,var(--primary)_25%,transparent)]" : open ? "border-[var(--haip-border)]" : "border-[var(--haip-border)] opacity-50"
    )}>
      <div className="px-5 py-4 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className={cn("w-5 h-5 rounded-full flex items-center justify-center flex-shrink-0",
            done ? "bg-primary" : "bg-[var(--haip-border)]"
          )}>
            {done ? <Check size={11} className="text-white" /> : null}
          </div>
          <p className={cn("text-sm font-semibold", done ? "text-[var(--haip-fg-2)]" : "text-[var(--haip-fg)]")}>{title}</p>
          {summary && <span className="text-xs text-primary bg-[var(--haip-primary-tint)] px-2 py-0.5 rounded-full font-medium">{summary}</span>}
        </div>
        {done && onEdit && (
          <button onClick={onEdit} className="text-xs text-[var(--haip-fg-subtle)] hover:text-primary transition-colors">Edit</button>
        )}
      </div>
      {open && !done && children && (
        <div className="px-5 pb-5">
          {children}
        </div>
      )}
    </div>
  );
}
