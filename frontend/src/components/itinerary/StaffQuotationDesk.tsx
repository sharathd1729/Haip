"use client";
// Staff Quotation Desk (/dashboard/itineraries)
// Split-screen: Left pane = full structured inline editor + Prompt-to-Edit bar + quick toggles;
// Right pane = live 2-page A4 Quotation PDF preview.
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  Check,
  Loader2,
  MessageCircle,
  Plus,
  Printer,
  Save,
  Settings,
  Trash2,
} from "lucide-react";
import {
  computeLocalQuote,
  formatINR,
  staffItineraryApi,
  type ItineraryConfig,
  type ItineraryDraft,
  type QuoteStatus,
  type StayType,
} from "@/lib/itinerary";
import { QuotationPdfDocument } from "./QuotationPdfDocument";
import { PromptEditBar } from "./PromptEditBar";

export function StaffQuotationDesk() {
  const searchParams = useSearchParams();
  const qInquiryId = searchParams.get("inquiryId") || "";
  const qGuestName = searchParams.get("guestName") || "";
  const qGuestPhone = searchParams.get("guestPhone") || "";
  const qIdParam = searchParams.get("quote") || "";

  const [config, setConfig] = useState<ItineraryConfig | null>(null);
  const [quotes, setQuotes] = useState<ItineraryDraft[]>([]);
  const [active, setActive] = useState<ItineraryDraft | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [sendingWa, setSendingWa] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  function flash(msg: string) {
    setToast(msg);
    setTimeout(() => setToast(null), 3500);
  }

  useEffect(() => {
    let mounted = true;
    Promise.all([staffItineraryApi.getConfig(), staffItineraryApi.list()])
      .then(([cfg, listRes]) => {
        if (!mounted) return;
        setConfig(cfg);
        setQuotes(listRes.items || []);
        if (qIdParam) {
          const found = listRes.items.find((x) => x.id === qIdParam);
          if (found) setActive(found);
        } else if (listRes.items.length > 0 && !qInquiryId) {
          setActive(listRes.items[0]);
        } else if (qInquiryId) {
          // Pre-create draft context from lead profile
          void createNewQuote(cfg, undefined, {
            inquiry_id: qInquiryId,
            guest_name: qGuestName,
            guest_phone: qGuestPhone,
          });
        }
      })
      .catch((e) => {
        if (mounted) setError(e instanceof Error ? e.message : "Could not load quotation desk.");
      })
      .finally(() => {
        if (mounted) setLoading(false);
      });
    return () => {
      mounted = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const liveDraft: ItineraryDraft | null = useMemo(() => {
    if (!active) return null;
    const computed = computeLocalQuote({
      duration_days: active.duration_days,
      guest_count: active.guest_count,
      days: active.days,
      selected_kits: active.selected_kits,
      pricing_overrides: active.pricing_overrides,
      custom_notes: active.custom_notes,
      config_snapshot: active.config_snapshot,
    });
    return { ...active, computed_quote: computed };
  }, [active]);

  async function createNewQuote(
    cfgArg?: ItineraryConfig,
    templateSlug?: string,
    prefill?: { inquiry_id?: string; guest_name?: string; guest_phone?: string }
  ) {
    const cfg = cfgArg || config;
    if (!cfg) return;
    try {
      const slug = templateSlug || cfg.templates?.[0]?.slug;
      const created = await staffItineraryApi.create({
        template_slug: slug || undefined,
        inquiry_id: prefill?.inquiry_id || undefined,
        guest_name: prefill?.guest_name || "",
        guest_phone: prefill?.guest_phone || "",
        duration_days: cfg.templates?.find((t) => t.slug === slug)?.default_days || 2,
        guest_count: cfg.pricing_rules.base_guests || 4,
        caravan_key: cfg.caravans?.[0]?.key || undefined,
        days: slug
          ? []
          : [
              {
                day_number: 1,
                title: "Day 1 Departure",
                route: `${cfg.origin_name} → Destination`,
                description: "Custom itinerary day.",
                highlights: [],
                stay_location: "Overnight Stay",
                km: 250,
                parking_cost: 0,
                meals_note: "",
              },
            ],
      });
      setQuotes((prev) => [created, ...prev]);
      setActive(created);
      flash("New quotation draft created.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not create quotation.");
    }
  }

  async function saveActive() {
    if (!liveDraft?.id) return;
    setSaving(true);
    setError(null);
    try {
      const saved = await staffItineraryApi.update(liveDraft.id, {
        quote_ref: liveDraft.quote_ref,
        valid_until: liveDraft.valid_until,
        guest_name: liveDraft.guest_name,
        guest_phone: liveDraft.guest_phone,
        guest_email: liveDraft.guest_email,
        title: liveDraft.title,
        subtitle: liveDraft.subtitle,
        route_label: liveDraft.route_label,
        departure_date: liveDraft.departure_date,
        duration_days: liveDraft.duration_days,
        guest_count: liveDraft.guest_count,
        caravan_key: liveDraft.caravan_key,
        caravan_name: liveDraft.caravan_name,
        days: liveDraft.days,
        selected_kits: liveDraft.selected_kits,
        pricing_overrides: liveDraft.pricing_overrides,
        custom_notes: liveDraft.custom_notes,
        status: liveDraft.status,
      });
      setActive(saved);
      setQuotes((prev) => prev.map((q) => (q.id === saved.id ? saved : q)));
      flash("Quotation saved & recalculated.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Save failed.");
    } finally {
      setSaving(false);
    }
  }

  async function sendWhatsapp() {
    if (!liveDraft?.id) return;
    setSendingWa(true);
    setError(null);
    try {
      await saveActive();
      const shareBase = typeof window !== "undefined" ? window.location.origin : "";
      const res = await staffItineraryApi.sendWhatsapp(liveDraft.id, {
        phone: liveDraft.guest_phone || undefined,
        share_base_url: shareBase,
      });
      setActive((prev) => (prev ? { ...prev, status: "shared" } : prev));
      flash(res.queued ? "Quotation queued on WhatsApp!" : "WhatsApp message recorded & share link ready.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not send on WhatsApp.");
    } finally {
      setSendingWa(false);
    }
  }

  async function deleteQuote(id: string) {
    try {
      await staffItineraryApi.remove(id);
      const rest = quotes.filter((q) => q.id !== id);
      setQuotes(rest);
      setActive(rest[0] || null);
      flash("Quotation deleted.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not delete.");
    }
  }

  if (loading) {
    return (
      <div className="flex h-96 items-center justify-center text-sm text-[var(--haip-fg-muted)]">
        <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Loading Quotation Desk…
      </div>
    );
  }

  const ov = active?.pricing_overrides || {
    km_mode: "pooled",
    include_second_driver: false,
    include_parking_estimate: false,
    discount_amount: 0,
    discount_label: "",
    day_rates: {},
  };
  const cn = active?.custom_notes || {
    stay_type: "partner_estate" as StayType,
    stay_parking_note: "",
    interstate_permit: false,
    interstate_note: "",
    jlr_applicable: false,
    jlr_note: "",
    negotiable_note: "",
    show_negotiable: false,
    prepared_by: "",
    footer_note: "",
  };

  return (
    <div className="space-y-4">
      {/* Top Toolbar (hidden on print) */}
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <div>
          <h1 className="text-xl font-semibold text-[var(--haip-fg)]">Itinerary & Quotation Desk</h1>
          <p className="text-xs text-[var(--haip-fg-muted)]">
            Generate, inline-edit or prompt-edit structured 2-page A4 client quotations with deterministic pricing.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link
            href="/dashboard/itineraries/settings"
            className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-[var(--haip-border)] bg-[var(--haip-card)] px-3 text-xs font-medium text-[var(--haip-fg)] hover:bg-black/5"
          >
            <Settings className="h-3.5 w-3.5" /> One-Time Setup
          </Link>
          <button
            type="button"
            onClick={() => void createNewQuote()}
            className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-primary px-3 text-xs font-semibold text-primary-foreground"
          >
            <Plus className="h-3.5 w-3.5" /> New Quotation
          </button>
        </div>
      </div>

      {toast && (
        <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-800 print:hidden">
          <Check className="h-3.5 w-3.5" /> {toast}
        </div>
      )}
      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700 print:hidden">
          {error}
        </div>
      )}

      {/* Quote Switcher Strip */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1 print:hidden">
        {quotes.map((q) => {
          const isSel = q.id === active?.id;
          return (
            <button
              key={q.id}
              type="button"
              onClick={() => setActive(q)}
              className={`shrink-0 rounded-lg border px-3 py-2 text-left text-xs transition ${
                isSel
                  ? "border-primary bg-primary/5 text-[var(--haip-fg)]"
                  : "border-[var(--haip-border)] bg-[var(--haip-card)] text-[var(--haip-fg-muted)]"
              }`}
            >
              <div className="font-semibold">{q.quote_ref} · {q.guest_name || "Draft"}</div>
              <div className="text-[11px] opacity-80">
                {q.title} · {formatINR(q.computed_quote?.total_incl_gst)} · {q.status}
              </div>
            </button>
          );
        })}
        {quotes.length === 0 && (
          <div className="rounded-lg border border-dashed border-[var(--haip-border)] px-4 py-3 text-xs text-[var(--haip-fg-muted)]">
            No quotations yet — click <strong>New Quotation</strong> to start.
          </div>
        )}
      </div>

      {/* Split-Screen Editor + Live 2-Page A4 Preview */}
      {active && liveDraft && (
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-[460px_1fr]">
          {/* Left Editor Pane */}
          <div className="space-y-4 print:hidden">
            {/* Action bar */}
            <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[var(--haip-border)] bg-[var(--haip-card)] p-3">
              <button
                type="button"
                disabled={saving}
                onClick={() => void saveActive()}
                className="inline-flex h-10 flex-1 items-center justify-center gap-1.5 rounded-lg bg-primary px-3 text-xs font-semibold text-primary-foreground"
              >
                {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                Save
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex h-10 items-center justify-center gap-1.5 rounded-lg border border-[var(--haip-border)] bg-[var(--haip-card)] px-3 text-xs font-semibold"
              >
                <Printer className="h-3.5 w-3.5" /> Export PDF
              </button>
              <button
                type="button"
                disabled={sendingWa}
                onClick={() => void sendWhatsapp()}
                className="inline-flex h-10 items-center justify-center gap-1.5 rounded-lg bg-emerald-700 px-3 text-xs font-semibold text-white"
              >
                <MessageCircle className="h-3.5 w-3.5" /> WhatsApp
              </button>
              {active.id && (
                <button
                  type="button"
                  onClick={() => void deleteQuote(active.id!)}
                  className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-[var(--haip-border)] text-red-600 hover:bg-red-50"
                  title="Delete quotation"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            {/* Prompt-to-Edit */}
            {active.id && (
              <PromptEditBar
                onStartJob={(p) => staffItineraryApi.startPromptEdit(active.id!, p)}
                onPollJob={(jid) => staffItineraryApi.pollPromptEdit(active.id!, jid)}
                onApplied={(updated, summary) => {
                  setActive(updated);
                  setQuotes((prev) => prev.map((q) => (q.id === updated.id ? updated : q)));
                  flash(`AI Edit applied: ${summary}`);
                }}
              />
            )}

            {/* Meta & Guest */}
            <div className="space-y-3 rounded-xl border border-[var(--haip-border)] bg-[var(--haip-card)] p-4">
              <div className="text-xs font-semibold uppercase tracking-wider text-[var(--haip-fg-muted)]">
                Quotation & Guest Details
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <label className="text-[11px] font-medium">
                  Quote Ref
                  <input
                    value={active.quote_ref || ""}
                    onChange={(e) => setActive({ ...active, quote_ref: e.target.value })}
                    className="mt-1 h-9 w-full rounded-md border border-[var(--haip-border)] px-2.5 text-xs"
                  />
                </label>
                <label className="text-[11px] font-medium">
                  Valid Until
                  <input
                    type="date"
                    value={active.valid_until || ""}
                    onChange={(e) => setActive({ ...active, valid_until: e.target.value })}
                    className="mt-1 h-9 w-full rounded-md border border-[var(--haip-border)] px-2.5 text-xs"
                  />
                </label>
                <label className="text-[11px] font-medium">
                  Guest Name
                  <input
                    value={active.guest_name || ""}
                    onChange={(e) => setActive({ ...active, guest_name: e.target.value })}
                    className="mt-1 h-9 w-full rounded-md border border-[var(--haip-border)] px-2.5 text-xs"
                  />
                </label>
                <label className="text-[11px] font-medium">
                  WhatsApp Phone
                  <input
                    value={active.guest_phone || ""}
                    onChange={(e) => setActive({ ...active, guest_phone: e.target.value })}
                    className="mt-1 h-9 w-full rounded-md border border-[var(--haip-border)] px-2.5 text-xs"
                  />
                </label>
              </div>
              <label className="block text-[11px] font-medium">
                Title
                <input
                  value={active.title}
                  onChange={(e) => setActive({ ...active, title: e.target.value })}
                  className="mt-1 h-9 w-full rounded-md border border-[var(--haip-border)] px-2.5 text-xs"
                />
              </label>
              <label className="block text-[11px] font-medium">
                Subtitle
                <input
                  value={active.subtitle || ""}
                  onChange={(e) => setActive({ ...active, subtitle: e.target.value })}
                  className="mt-1 h-9 w-full rounded-md border border-[var(--haip-border)] px-2.5 text-xs"
                />
              </label>
              <label className="block text-[11px] font-medium">
                Route Line
                <input
                  value={active.route_label || ""}
                  onChange={(e) => setActive({ ...active, route_label: e.target.value })}
                  className="mt-1 h-9 w-full rounded-md border border-[var(--haip-border)] px-2.5 text-xs"
                />
              </label>
              <div className="grid grid-cols-3 gap-2">
                <label className="text-[11px] font-medium">
                  Date
                  <input
                    type="date"
                    value={active.departure_date || ""}
                    onChange={(e) => setActive({ ...active, departure_date: e.target.value })}
                    className="mt-1 h-9 w-full rounded-md border border-[var(--haip-border)] px-2 text-xs"
                  />
                </label>
                <label className="text-[11px] font-medium">
                  Guests
                  <input
                    type="number"
                    min={1}
                    value={active.guest_count}
                    onChange={(e) => setActive({ ...active, guest_count: Math.max(1, Number(e.target.value) || 1) })}
                    className="mt-1 h-9 w-full rounded-md border border-[var(--haip-border)] px-2 text-xs"
                  />
                </label>
                <label className="text-[11px] font-medium">
                  Status
                  <select
                    value={active.status || "draft"}
                    onChange={(e) => setActive({ ...active, status: e.target.value as QuoteStatus })}
                    className="mt-1 h-9 w-full rounded-md border border-[var(--haip-border)] px-2 text-xs"
                  >
                    <option value="draft">Draft</option>
                    <option value="shared">Shared</option>
                    <option value="requested">Requested</option>
                    <option value="booked">Booked</option>
                  </select>
                </label>
              </div>
              {(config?.caravans?.length || 0) > 0 && (
                <label className="block text-[11px] font-medium">
                  Vehicle / Caravan
                  <select
                    value={active.caravan_key || ""}
                    onChange={(e) => {
                      const found = config!.caravans.find((c) => c.key === e.target.value);
                      setActive({
                        ...active,
                        caravan_key: e.target.value,
                        caravan_name: found?.name || e.target.value,
                      });
                    }}
                    className="mt-1 h-9 w-full rounded-md border border-[var(--haip-border)] px-2.5 text-xs"
                  >
                    {config!.caravans.map((c) => (
                      <option key={c.key} value={c.key}>{c.name}</option>
                    ))}
                  </select>
                </label>
              )}
            </div>

            {/* Quick Pricing & Policy Toggles */}
            <div className="space-y-3 rounded-xl border border-[var(--haip-border)] bg-[var(--haip-card)] p-4">
              <div className="text-xs font-semibold uppercase tracking-wider text-[var(--haip-fg-muted)]">
                Pricing Mode, GST &amp; Footnotes
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <label className="text-[11px] font-medium">
                  Pricing Mode
                  <select
                    value={ov.pricing_mode || "itemized"}
                    onChange={(e) =>
                      setActive({
                        ...active,
                        pricing_overrides: {
                          ...ov,
                          pricing_mode: e.target.value as "itemized" | "lump_sum",
                        },
                      })
                    }
                    className="mt-1 h-9 w-full rounded-md border border-[var(--haip-border)] px-2 text-xs"
                  >
                    <option value="itemized">Itemized Rate Card</option>
                    <option value="lump_sum">Lump-Sum Package Amount</option>
                  </select>
                </label>
                <label className="text-[11px] font-medium">
                  GST Calculation
                  <select
                    value={ov.gst_mode || "exclusive"}
                    onChange={(e) =>
                      setActive({
                        ...active,
                        pricing_overrides: {
                          ...ov,
                          gst_mode: e.target.value as "exclusive" | "inclusive",
                        },
                      })
                    }
                    className="mt-1 h-9 w-full rounded-md border border-[var(--haip-border)] px-2 text-xs"
                  >
                    <option value="exclusive">Exclusive (+GST on top)</option>
                    <option value="inclusive">Inclusive (extract GST from total)</option>
                  </select>
                </label>
              </div>
              {ov.pricing_mode === "lump_sum" && (
                <div className="grid grid-cols-2 gap-2.5 rounded-lg border border-amber-200 bg-amber-50/50 p-2.5">
                  <label className="text-[11px] font-medium">
                    Agreed Package Total (₹)
                    <input
                      type="number"
                      min={0}
                      value={ov.lump_sum_amount ?? 0}
                      onChange={(e) =>
                        setActive({
                          ...active,
                          pricing_overrides: { ...ov, lump_sum_amount: Math.max(0, Number(e.target.value) || 0) },
                        })
                      }
                      className="mt-1 h-9 w-full rounded-md border border-[var(--haip-border)] bg-white px-2 text-xs font-semibold tabular-nums"
                    />
                  </label>
                  <label className="text-[11px] font-medium">
                    Package Line Label
                    <input
                      value={ov.lump_sum_label || ""}
                      onChange={(e) =>
                        setActive({
                          ...active,
                          pricing_overrides: { ...ov, lump_sum_label: e.target.value },
                        })
                      }
                      placeholder="e.g. Hampi × 2 days"
                      className="mt-1 h-9 w-full rounded-md border border-[var(--haip-border)] bg-white px-2 text-xs"
                    />
                  </label>
                </div>
              )}
              <div className="grid grid-cols-2 gap-2.5">
                <label className="text-[11px] font-medium">
                  Pickup Location / Time
                  <input
                    value={cn.pickup_location || ""}
                    onChange={(e) => setActive({ ...active, custom_notes: { ...cn, pickup_location: e.target.value } })}
                    placeholder="Bengaluru (Thu noon)"
                    className="mt-1 h-9 w-full rounded-md border border-[var(--haip-border)] px-2 text-xs"
                  />
                </label>
                <label className="text-[11px] font-medium">
                  Return Timing
                  <input
                    value={cn.return_note || ""}
                    onChange={(e) => setActive({ ...active, custom_notes: { ...cn, return_note: e.target.value } })}
                    placeholder="Saturday night to Bengaluru"
                    className="mt-1 h-9 w-full rounded-md border border-[var(--haip-border)] px-2 text-xs"
                  />
                </label>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <label className="text-[11px] font-medium">
                  KM Mode
                  <select
                    value={ov.km_mode || config?.pricing_rules.km_mode || "pooled"}
                    onChange={(e) =>
                      setActive({
                        ...active,
                        pricing_overrides: { ...ov, km_mode: e.target.value as "pooled" | "per_day" },
                      })
                    }
                    className="mt-1 h-9 w-full rounded-md border border-[var(--haip-border)] px-2 text-xs"
                  >
                    <option value="pooled">Pooled (across trip)</option>
                    <option value="per_day">Per-Day (&gt;daily cap)</option>
                  </select>
                </label>
                <label className="text-[11px] font-medium">
                  Stay / Parking Policy
                  <select
                    value={cn.stay_type}
                    onChange={(e) => {
                      const st = e.target.value as StayType;
                      const tplNote = config?.terms?.stay_policies?.[st] || cn.stay_parking_note;
                      setActive({
                        ...active,
                        custom_notes: {
                          ...cn,
                          stay_type: st,
                          stay_parking_note: tplNote,
                          jlr_applicable: st === "jlr" ? true : cn.jlr_applicable,
                        },
                      });
                    }}
                    className="mt-1 h-9 w-full rounded-md border border-[var(--haip-border)] px-2 text-xs"
                  >
                    <option value="partner_estate">Partner Estate</option>
                    <option value="jlr">JLR / Wildlife</option>
                    <option value="guest_arranged">Guest-Arranged</option>
                    <option value="custom">Custom</option>
                  </select>
                </label>
              </div>
              <div className="grid grid-cols-2 gap-2 text-xs">
                {[
                  {
                    label: "Include 2nd Driver",
                    checked: Boolean(ov.include_second_driver),
                    onChange: (v: boolean) => setActive({ ...active, pricing_overrides: { ...ov, include_second_driver: v } }),
                  },
                  {
                    label: "Parking Estimate",
                    checked: Boolean(ov.include_parking_estimate),
                    onChange: (v: boolean) => setActive({ ...active, pricing_overrides: { ...ov, include_parking_estimate: v } }),
                  },
                  {
                    label: "JLR Footnote",
                    checked: Boolean(cn.jlr_applicable),
                    onChange: (v: boolean) => setActive({ ...active, custom_notes: { ...cn, jlr_applicable: v } }),
                  },
                  {
                    label: "Inter-State Permit",
                    checked: Boolean(cn.interstate_permit),
                    onChange: (v: boolean) => setActive({ ...active, custom_notes: { ...cn, interstate_permit: v } }),
                  },
                  {
                    label: "Negotiable Note",
                    checked: Boolean(cn.show_negotiable),
                    onChange: (v: boolean) => setActive({ ...active, custom_notes: { ...cn, show_negotiable: v } }),
                  },
                  {
                    label: "Waive Extra Adult Fee",
                    checked: Boolean(ov.waive_extra_guest_fee),
                    onChange: (v: boolean) => setActive({ ...active, pricing_overrides: { ...ov, waive_extra_guest_fee: v } }),
                  },
                ].map((tg) => (
                  <label key={tg.label} className="flex items-center gap-2 rounded-md border border-[var(--haip-border)] px-2.5 py-2">
                    <input
                      type="checkbox"
                      checked={tg.checked}
                      onChange={(e) => tg.onChange(e.target.checked)}
                    />
                    <span>{tg.label}</span>
                  </label>
                ))}
              </div>
              <div className="grid grid-cols-2 gap-2">
                <label className="text-[11px] font-medium">
                  Discount (₹ before GST)
                  <input
                    type="number"
                    min={0}
                    value={ov.discount_amount || 0}
                    onChange={(e) =>
                      setActive({
                        ...active,
                        pricing_overrides: { ...ov, discount_amount: Math.max(0, Number(e.target.value) || 0) },
                      })
                    }
                    className="mt-1 h-9 w-full rounded-md border border-[var(--haip-border)] px-2 text-xs tabular-nums"
                  />
                </label>
                <label className="text-[11px] font-medium">
                  Discount Label
                  <input
                    value={ov.discount_label || ""}
                    onChange={(e) => setActive({ ...active, pricing_overrides: { ...ov, discount_label: e.target.value } })}
                    placeholder="Early-bird privilege"
                    className="mt-1 h-9 w-full rounded-md border border-[var(--haip-border)] px-2 text-xs"
                  />
                </label>
              </div>
              <label className="block text-[11px] font-medium">
                Stay & Parking Note (Page 2)
                <textarea
                  rows={2}
                  value={cn.stay_parking_note || ""}
                  onChange={(e) => setActive({ ...active, custom_notes: { ...cn, stay_parking_note: e.target.value } })}
                  className="mt-1 w-full rounded-md border border-[var(--haip-border)] px-2.5 py-1.5 text-xs"
                />
              </label>

              {/* Kits */}
              {(config?.pricing_rules?.kits?.length || 0) > 0 && (
                <div>
                  <div className="mb-1.5 text-[11px] font-medium">Top-Up Kits</div>
                  <div className="flex flex-wrap gap-1.5">
                    {config!.pricing_rules.kits.map((kit) => {
                      const on = active.selected_kits.includes(kit.key);
                      return (
                        <button
                          key={kit.key}
                          type="button"
                          onClick={() => {
                            const next = on
                              ? active.selected_kits.filter((k) => k !== kit.key)
                              : [...active.selected_kits, kit.key];
                            setActive({ ...active, selected_kits: next });
                          }}
                          className={`rounded-full border px-3 py-1 text-[11px] font-medium ${
                            on ? "border-primary bg-primary text-primary-foreground" : "border-[var(--haip-border)]"
                          }`}
                        >
                          {kit.name} ({formatINR(kit.price)})
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            {/* Day-by-Day Inline Editor (with Festive Rate Override!) */}
            <div className="space-y-2.5 rounded-xl border border-[var(--haip-border)] bg-[var(--haip-card)] p-4">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold uppercase tracking-wider text-[var(--haip-fg-muted)]">
                  Day-by-Day Editor & Festive Rates
                </span>
                <button
                  type="button"
                  onClick={() => {
                    const nextNum = (active.days?.length || 0) + 1;
                    setActive({
                      ...active,
                      duration_days: nextNum,
                      days: [
                        ...(active.days || []),
                        {
                          day_number: nextNum,
                          title: `Day ${nextNum} Experience`,
                          route: "",
                          description: "",
                          highlights: [],
                          stay_location: "",
                          km: 0,
                          parking_cost: 0,
                          meals_note: "",
                        },
                      ],
                    });
                  }}
                  className="text-xs font-semibold text-primary hover:underline"
                >
                  + Add Day
                </button>
              </div>
              {active.days.map((day, idx) => (
                <div key={`staff-day-${day.day_number}-${idx}`} className="space-y-2 rounded-lg border border-[var(--haip-border)] p-3">
                  <div className="flex items-center gap-2">
                    <span className="shrink-0 rounded bg-primary px-2 py-0.5 text-[10px] font-semibold text-primary-foreground">
                      D{day.day_number}
                    </span>
                    <input
                      value={day.title}
                      onChange={(e) => {
                        const next = active.days.map((d, i) => (i === idx ? { ...d, title: e.target.value } : d));
                        setActive({ ...active, days: next });
                      }}
                      className="h-8 flex-1 rounded border border-[var(--haip-border)] px-2 text-xs font-medium"
                    />
                  </div>
                  <textarea
                    rows={2}
                    value={day.description}
                    onChange={(e) => {
                      const next = active.days.map((d, i) => (i === idx ? { ...d, description: e.target.value } : d));
                      setActive({ ...active, days: next });
                    }}
                    className="w-full rounded border border-[var(--haip-border)] px-2 py-1.5 text-xs"
                  />
                  <div className="grid grid-cols-3 gap-2">
                    <label className="text-[10px] text-[var(--haip-fg-muted)]">
                      KM
                      <input
                        type="number"
                        min={0}
                        value={day.km}
                        onChange={(e) => {
                          const next = active.days.map((d, i) =>
                            i === idx ? { ...d, km: Math.max(0, Number(e.target.value) || 0) } : d
                          );
                          setActive({ ...active, days: next });
                        }}
                        className="mt-0.5 h-8 w-full rounded border border-[var(--haip-border)] px-2 text-xs tabular-nums"
                      />
                    </label>
                    <label className="text-[10px] text-[var(--haip-fg-muted)]">
                      Festive Rate (₹)
                      <input
                        type="number"
                        min={0}
                        placeholder="Default"
                        value={day.rate_override ?? ""}
                        onChange={(e) => {
                          const val = e.target.value === "" ? null : Math.max(0, Number(e.target.value));
                          const next = active.days.map((d, i) => (i === idx ? { ...d, rate_override: val } : d));
                          setActive({ ...active, days: next });
                        }}
                        className="mt-0.5 h-8 w-full rounded-md border border-[var(--haip-border)] px-2 text-xs tabular-nums"
                      />
                    </label>
                    <label className="text-[10px] text-[var(--haip-fg-muted)]">
                      Parking (₹)
                      <input
                        type="number"
                        min={0}
                        value={day.parking_cost || 0}
                        onChange={(e) => {
                          const next = active.days.map((d, i) =>
                            i === idx ? { ...d, parking_cost: Math.max(0, Number(e.target.value) || 0) } : d
                          );
                          setActive({ ...active, days: next });
                        }}
                        className="mt-0.5 h-8 w-full rounded-md border border-[var(--haip-border)] px-2 text-xs tabular-nums"
                      />
                    </label>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Right Live 2-Page A4 Preview */}
          <div className="overflow-x-auto rounded-xl bg-[#EAE6DC] p-4 print:overflow-visible print:bg-white print:p-0">
            <QuotationPdfDocument draft={liveDraft} previewScale />
          </div>
        </div>
      )}
    </div>
  );
}
