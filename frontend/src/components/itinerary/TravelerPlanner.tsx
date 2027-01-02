"use client";
// Self-Service Traveler Itinerary & Quotation Planner (/plan/[tenantSlug]).
// Dynamically themed from itinerary_tenant_configs.theme_json — zero hardcoded HAIP colors.
import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Calendar,
  Check,
  Copy,
  FileDown,
  Loader2,
  MapPin,
  Plus,
  Printer,
  Trash2,
  Users,
  X,
} from "lucide-react";
import {
  computeLocalQuote,
  formatINR,
  googleFontsHref,
  publicItineraryApi,
  splitRouteLabel,
  themeStyleVars,
  type ItineraryConfig,
  type ItineraryDraft,
  type RouteStop,
} from "@/lib/itinerary";
import { RouteStopMap } from "./RouteStopMap";
import { PromptEditBar } from "./PromptEditBar";
import { QuotationPdfDocument } from "./QuotationPdfDocument";

export function TravelerPlanner({ tenantSlug }: { tenantSlug: string }) {
  const _router = useRouter();
  const [config, setConfig] = useState<ItineraryConfig | null>(null);
  const [draft, setDraft] = useState<ItineraryDraft | null>(null);
  const [loading, setLoading] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedWa, setCopiedWa] = useState(false);

  // Builder inputs
  const [selectedSlug, setSelectedSlug] = useState<string | null>(null);
  const [customStopName, setCustomStopName] = useState("");
  const [customStops, setCustomStops] = useState<RouteStop[]>([]);
  const [departureDate, setDepartureDate] = useState("");
  const [durationDays, setDurationDays] = useState(3);
  const [guestCount, setGuestCount] = useState(4);
  const [caravanKey, setCaravanKey] = useState<string>("");
  const [selectedKits, setSelectedKits] = useState<string[]>([]);

  // Instant 2-page A4 PDF preview overlay (zero lead-capture gate for sales agents)
  const [showPdfPreview, setShowPdfPreview] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    publicItineraryApi
      .getConfig(tenantSlug)
      .then(async (cfg) => {
        if (!active) return;
        setConfig(cfg);
        const firstCaravan = cfg.caravans?.[0]?.key || "";
        setCaravanKey(firstCaravan);
        const firstTpl = cfg.templates?.[0];
        if (firstTpl) {
          setSelectedSlug(firstTpl.slug);
          setDurationDays(firstTpl.default_days);
          setCustomStops(firstTpl.stops || []);
          const initial = await publicItineraryApi.generate(tenantSlug, {
            template_slug: firstTpl.slug,
            guest_count: 4,
            caravan_key: firstCaravan || undefined,
            selected_kits: [],
          });
          if (active) setDraft({ ...initial, pricing_overrides: { ...initial.pricing_overrides, waive_extra_guest_fee: true } });
        } else {
          const initial = await publicItineraryApi.generate(tenantSlug, {
            duration_days: 2,
            guest_count: 4,
            caravan_key: firstCaravan || undefined,
          });
          if (active) setDraft({ ...initial, pricing_overrides: { ...initial.pricing_overrides, waive_extra_guest_fee: true } });
        }
      })
      .catch((e) => {
        if (active) setError(e instanceof Error ? e.message : "Could not load planner.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [tenantSlug]);

  useEffect(() => {
    if (!config?.theme) return;
    const href = googleFontsHref(config.theme.heading_font, config.theme.body_font);
    const id = "haip-planner-fonts";
    let link = document.getElementById(id) as HTMLLinkElement | null;
    if (!link) {
      link = document.createElement("link");
      link.id = id;
      link.rel = "stylesheet";
      document.head.appendChild(link);
    }
    if (link.href !== href) link.href = href;
  }, [config?.theme]);

  const liveQuote = useMemo(() => {
    if (!draft) return null;
    return computeLocalQuote({
      duration_days: draft.duration_days,
      guest_count: draft.guest_count,
      days: draft.days,
      selected_kits: draft.selected_kits,
      pricing_overrides: draft.pricing_overrides,
      custom_notes: draft.custom_notes,
      config_snapshot: draft.config_snapshot,
    });
  }, [draft]);

  const patchOverrides = (patch: Partial<ItineraryDraft["pricing_overrides"]>) => {
    setDraft((prev) =>
      prev ? { ...prev, pricing_overrides: { ...prev.pricing_overrides, ...patch } } : prev
    );
  };

  async function regenerate(overrides?: {
    template_slug?: string | null;
    stops?: RouteStop[];
    duration_days?: number;
    guest_count?: number;
    caravan_key?: string;
    selected_kits?: string[];
    departure_date?: string;
  }) {
    if (!config) return;
    setGenerating(true);
    setError(null);
    try {
      const tSlug = overrides && "template_slug" in overrides ? overrides.template_slug : selectedSlug;
      const st = overrides?.stops ?? customStops;
      const dur = overrides?.duration_days ?? durationDays;
      const gc = overrides?.guest_count ?? guestCount;
      const ck = overrides?.caravan_key ?? caravanKey;
      const kits = overrides?.selected_kits ?? selectedKits;
      const dd = overrides?.departure_date ?? departureDate;
      const next = await publicItineraryApi.generate(tenantSlug, {
        template_slug: tSlug || undefined,
        stops: tSlug ? [] : st,
        departure_date: dd || undefined,
        duration_days: dur,
        guest_count: gc,
        caravan_key: ck || undefined,
        selected_kits: kits,
      });
      setDraft((prev) => ({
        ...next,
        quote_ref: prev?.quote_ref || next.quote_ref,
        guest_name: prev?.guest_name ?? next.guest_name,
        pricing_overrides: {
          ...next.pricing_overrides,
          waive_extra_guest_fee: prev?.pricing_overrides?.waive_extra_guest_fee ?? true,
          pricing_mode: prev?.pricing_overrides?.pricing_mode ?? "itemized",
          lump_sum_amount: prev?.pricing_overrides?.lump_sum_amount ?? null,
          lump_sum_label: prev?.pricing_overrides?.lump_sum_label ?? "",
          gst_mode: prev?.pricing_overrides?.gst_mode ?? "exclusive",
          base_daily_rate: prev?.pricing_overrides?.base_daily_rate,
          base_guests: prev?.pricing_overrides?.base_guests,
          gst_percent: prev?.pricing_overrides?.gst_percent,
          advance_percent: prev?.pricing_overrides?.advance_percent,
          km_mode: prev?.pricing_overrides?.km_mode ?? next.pricing_overrides?.km_mode,
          included_km_per_day: prev?.pricing_overrides?.included_km_per_day,
          extra_km_rate: prev?.pricing_overrides?.extra_km_rate,
          extra_guest_rate_per_day: prev?.pricing_overrides?.extra_guest_rate_per_day,
          discount_amount: prev?.pricing_overrides?.discount_amount ?? 0,
          nights_override:
            overrides && "duration_days" in overrides ? null : (prev?.pricing_overrides?.nights_override ?? null),
          children_count: prev?.pricing_overrides?.children_count ?? 0,
          pet_count: prev?.pricing_overrides?.pet_count ?? 0,
          custom_addons: prev?.pricing_overrides?.custom_addons ?? [],
        },
        custom_notes: {
          ...next.custom_notes,
          pickup_location: prev?.custom_notes?.pickup_location ?? next.custom_notes?.pickup_location ?? "",
          return_note: prev?.custom_notes?.return_note ?? next.custom_notes?.return_note ?? "",
        },
      }));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not generate itinerary.");
    } finally {
      setGenerating(false);
    }
  }

  function toggleKit(key: string) {
    const nextKits = selectedKits.includes(key)
      ? selectedKits.filter((k) => k !== key)
      : [...selectedKits, key];
    setSelectedKits(nextKits);
    if (draft) setDraft({ ...draft, selected_kits: nextKits });
  }

  async function addCustomStop() {
    const name = customStopName.trim();
    if (!name || !config) return;
    const nextStops = [...customStops, { name }];
    setCustomStops(nextStops);
    setCustomStopName("");
    setSelectedSlug(null);
    await regenerate({ template_slug: null, stops: nextStops });
  }

  async function removeStop(idx: number) {
    const nextStops = customStops.filter((_, i) => i !== idx);
    setCustomStops(nextStops);
    setSelectedSlug(null);
    if (nextStops.length > 0 && config) {
      setDraft((prev) =>
        prev ? { ...prev, stops: nextStops, route_label: splitRouteLabel(config.origin_name, nextStops) } : prev
      );
      await regenerate({ template_slug: null, stops: nextStops });
    }
  }

  function copyWhatsappSummary() {
    if (!draft || !liveQuote || typeof navigator === "undefined") return;
    const travellers = [
      `${liveQuote.guest_count} ${liveQuote.guest_count === 1 ? "adult" : "adults"}`,
      liveQuote.children_count ? `${liveQuote.children_count} ${liveQuote.children_count === 1 ? "child" : "children"}` : null,
      liveQuote.pet_count ? `${liveQuote.pet_count} ${liveQuote.pet_count === 1 ? "pet" : "pets"}` : null,
    ].filter(Boolean).join(" + ");
    const lines = [
      `*${draft.title}*`,
      draft.quote_ref ? `• Quote Ref: ${draft.quote_ref}` : null,
      draft.guest_name?.trim() ? `• Prepared for: ${draft.guest_name.trim()}` : null,
      draft.route_label ? `• Route: ${draft.route_label}` : null,
      `• Dates: ${draft.departure_date?.trim() || "Flexible (subject to availability)"}`,
      `• Duration: ${liveQuote.duration_days} ${liveQuote.duration_days === 1 ? "day" : "days"} / ${liveQuote.nights} ${liveQuote.nights === 1 ? "night" : "nights"}`,
      `• Guests: ${travellers}`,
      draft.custom_notes?.pickup_location ? `• Pickup: ${draft.custom_notes.pickup_location}` : null,
      draft.custom_notes?.return_note ? `• Return: ${draft.custom_notes.return_note}` : null,
      "",
      ...liveQuote.line_items.map((li) => `• ${li.label}: ${formatINR(li.amount)}`),
      "",
      `*Total ${formatINR(liveQuote.total_incl_gst)}* (${
        liveQuote.gst_mode === "inclusive"
          ? `incl. ${liveQuote.gst_percent}% GST ${formatINR(liveQuote.gst_amount)}`
          : `base ${formatINR(liveQuote.subtotal)} + ${liveQuote.gst_percent}% GST ${formatINR(liveQuote.gst_amount)}`
      })`,
      `Advance ${formatINR(liveQuote.advance_amount)} to confirm, balance before travel.`,
    ].filter((x) => x !== null);
    void navigator.clipboard.writeText(lines.join("\n")).then(() => {
      setCopiedWa(true);
      setTimeout(() => setCopiedWa(false), 2000);
    });
  }

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#FAF9F6] text-sm text-[#645E52]">
        <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Loading journey planner…
      </div>
    );
  }
  if (!config || !draft || !liveQuote) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#FAF9F6] p-6 text-center text-sm text-red-700">
        {error || "This workspace has not enabled the itinerary planner yet."}
      </div>
    );
  }

  const theme = config.theme;
  const monogram = (theme.brand_name || "R").charAt(0).toUpperCase();

  return (
    <div
      className="min-h-screen overflow-x-hidden"
      style={{
        ...themeStyleVars(theme),
        backgroundColor: "var(--it-bg)",
        color: "var(--it-text)",
        fontFamily: "var(--it-font-body)",
      }}
    >
      {/* Top Branded Header */}
      <header className="border-b px-4 py-4 sm:px-8" style={{ backgroundColor: "var(--it-primary)", borderColor: "var(--it-accent)" }}>
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            {theme.logo_url ? (
              <>
                <img
                  src={theme.logo_url}
                  alt={`${theme.brand_name}${theme.tagline ? ` — ${theme.tagline}` : ""}`}
                  className="h-12 w-auto object-contain sm:h-14"
                />
                <h1 className="sr-only">{theme.brand_name}</h1>
              </>
            ) : (
              <>
                <div
                  className="flex h-10 w-10 items-center justify-center rounded-sm border text-lg font-semibold"
                  style={{ borderColor: "var(--it-accent)", color: "var(--it-accent)", fontFamily: "var(--it-font-heading)" }}
                >
                  {monogram}
                </div>
                <div>
                  <h1 className="text-xl font-semibold text-white" style={{ fontFamily: "var(--it-font-heading)" }}>
                    {theme.brand_name}
                  </h1>
                  <p className="text-[10px] uppercase tracking-[0.2em]" style={{ color: "var(--it-accent)" }}>
                    {theme.tagline || "Self-Service Journey & Quotation Planner"}
                  </p>
                </div>
              </>
            )}
          </div>
          <button
            type="button"
            onClick={() => setShowPdfPreview(true)}
            className="hidden h-11 items-center gap-2 rounded-lg px-4 text-sm font-semibold transition sm:inline-flex"
            style={{ backgroundColor: "var(--it-accent)", color: "var(--it-primary)" }}
          >
            <FileDown className="h-4 w-4" />
            Preview &amp; Export PDF
          </button>
        </div>
      </header>

      <main className="mkt-surface mx-auto grid max-w-7xl grid-cols-1 gap-5 px-3 py-4 pb-28 sm:gap-6 sm:px-8 sm:py-6 lg:grid-cols-[1fr_360px] lg:pb-6">
        {/* Left Main Builder */}
        <div className="min-w-0 space-y-5 sm:space-y-6">
          {/* Curated Circuit Pills + Custom Itinerary Mode */}
          <section>
            <div className="mb-2 text-xs font-semibold uppercase tracking-widest" style={{ color: "var(--it-muted)" }}>
              Pick a Curated Circuit or Build Custom
            </div>
            <div className="-mx-3 flex flex-nowrap gap-2 overflow-x-auto px-3 pb-1 sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0 sm:pb-0">
              <button
                type="button"
                onClick={() => {
                  setSelectedSlug(null);
                  setCustomStops([]);
                  setDraft({
                    ...draft,
                    template_id: null,
                    template_slug: null,
                    title: "My Custom Caravan Journey",
                    subtitle: "Add your own stops below — distance & quote update automatically",
                    route_label: `${config.origin_name} Custom Retreat`,
                    stops: [],
                    route_geometry: null,
                    duration_days: durationDays,
                    days: Array.from({ length: Math.max(1, durationDays) }, (_, i) => ({
                      day_number: i + 1,
                      title: i === 0 ? `Day 1 · Depart ${config.origin_name}` : i === durationDays - 1 ? `Day ${i + 1} · Return to ${config.origin_name}` : `Day ${i + 1} · Scenic Exploration`,
                      route: i === 0 ? `${config.origin_name} → Stop 1` : "",
                      description: "Click to describe your preferred stops, activities, and overnight stay.",
                      highlights: [],
                      stay_location: "",
                      km: 200,
                      parking_cost: 0,
                      meals_note: "",
                    })),
                  });
                }}
                className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full border-2 px-4 text-xs font-semibold transition"
                style={{
                  backgroundColor: selectedSlug === null ? "var(--it-primary)" : "var(--it-surface)",
                  borderColor: "var(--it-accent)",
                  color: selectedSlug === null ? "#FFFFFF" : "var(--it-primary)",
                }}
              >
                <Plus className="h-3.5 w-3.5" /> Custom Itinerary (Build Your Own)
              </button>
              {config.templates.map((tpl) => {
                const active = selectedSlug === tpl.slug;
                return (
                  <button
                    key={tpl.slug}
                    type="button"
                    onClick={() => {
                      setSelectedSlug(tpl.slug);
                      setDurationDays(tpl.default_days);
                      setCustomStops(tpl.stops || []);
                      void regenerate({
                        template_slug: tpl.slug,
                        stops: [],
                        duration_days: tpl.default_days,
                      });
                    }}
                    className="min-h-11 shrink-0 rounded-full border px-4 text-xs font-medium transition"
                    style={{
                      backgroundColor: active ? "var(--it-primary)" : "var(--it-surface)",
                      borderColor: active ? "var(--it-primary)" : "var(--it-border)",
                      color: active ? "#FFFFFF" : "var(--it-text)",
                    }}
                  >
                    {tpl.name} · {tpl.default_days}D
                  </button>
                );
              })}
            </div>
          </section>

          {/* Editable Journey Title & Quick Destinations */}
          <section
            className="space-y-3 rounded-xl border p-4"
            style={{ backgroundColor: "var(--it-surface)", borderColor: selectedSlug === null ? "var(--it-accent)" : "var(--it-border)" }}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-semibold uppercase tracking-widest" style={{ color: "var(--it-muted)" }}>
                {selectedSlug === null ? "Custom Itinerary Details" : "Selected Journey (Fully Editable)"}
              </div>
              <span className="rounded-full px-2.5 py-0.5 text-[10px] font-semibold" style={{ backgroundColor: "var(--it-bg)", color: "var(--it-accent)" }}>
                {draft.route_label || `${config.origin_name} Round Trip`}
              </span>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="text-xs font-medium">
                <span className="mb-1 block" style={{ color: "var(--it-muted)" }}>Trip Title</span>
                <input
                  type="text"
                  value={draft.title}
                  onChange={(e) => setDraft({ ...draft, title: e.target.value })}
                  className="h-10 w-full rounded-lg border px-3 text-sm font-semibold"
                  style={{ borderColor: "var(--it-border)", backgroundColor: "var(--it-bg)", color: "var(--it-text)" }}
                />
              </label>
              <label className="text-xs font-medium">
                <span className="mb-1 block" style={{ color: "var(--it-muted)" }}>Tagline / Subtitle</span>
                <input
                  type="text"
                  value={draft.subtitle || ""}
                  onChange={(e) => setDraft({ ...draft, subtitle: e.target.value })}
                  className="h-10 w-full rounded-lg border px-3 text-xs"
                  style={{ borderColor: "var(--it-border)", backgroundColor: "var(--it-bg)", color: "var(--it-text)" }}
                />
              </label>
              <label className="text-xs font-medium">
                <span className="mb-1 block" style={{ color: "var(--it-muted)" }}>Prepared For (Guest Name)</span>
                <input
                  type="text"
                  value={draft.guest_name || ""}
                  onChange={(e) => setDraft({ ...draft, guest_name: e.target.value })}
                  placeholder="Optional — prints on PDF"
                  className="h-10 w-full rounded-lg border px-3 text-xs"
                  style={{ borderColor: "var(--it-border)", backgroundColor: "var(--it-bg)", color: "var(--it-text)" }}
                />
              </label>
              <label className="text-xs font-medium">
                <span className="mb-1 block" style={{ color: "var(--it-muted)" }}>Quote Ref (auto-generated)</span>
                <input
                  type="text"
                  value={draft.quote_ref || ""}
                  onChange={(e) => setDraft({ ...draft, quote_ref: e.target.value })}
                  placeholder="Auto-generated"
                  className="h-10 w-full rounded-lg border px-3 text-xs font-mono"
                  style={{ borderColor: "var(--it-border)", backgroundColor: "var(--it-bg)", color: "var(--it-text)" }}
                />
              </label>
              <label className="text-xs font-medium">
                <span className="mb-1 block" style={{ color: "var(--it-muted)" }}>Pickup Location / Time</span>
                <input
                  type="text"
                  value={draft.custom_notes?.pickup_location || ""}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      custom_notes: { ...draft.custom_notes, pickup_location: e.target.value },
                    })
                  }
                  placeholder="e.g. Bengaluru (Thu, 4 Feb noon)"
                  className="h-10 w-full rounded-lg border px-3 text-xs"
                  style={{ borderColor: "var(--it-border)", backgroundColor: "var(--it-bg)", color: "var(--it-text)" }}
                />
              </label>
              <label className="text-xs font-medium">
                <span className="mb-1 block" style={{ color: "var(--it-muted)" }}>Return Timing / Note</span>
                <input
                  type="text"
                  value={draft.custom_notes?.return_note || ""}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      custom_notes: { ...draft.custom_notes, return_note: e.target.value },
                    })
                  }
                  placeholder="e.g. Saturday night to Bengaluru"
                  className="h-10 w-full rounded-lg border px-3 text-xs"
                  style={{ borderColor: "var(--it-border)", backgroundColor: "var(--it-bg)", color: "var(--it-text)" }}
                />
              </label>
            </div>
            {selectedSlug === null && (
              <div>
                <div className="mb-1.5 text-[11px]" style={{ color: "var(--it-muted)" }}>Quick-add popular destinations:</div>
                <div className="flex flex-wrap gap-1.5">
                  {["Coorg", "Chikkamagaluru", "Udupi", "Gokarna", "Kabini", "Bandipur", "Hampi", "Tirupati", "Jog Falls", "Wayanad", "Ooty", "Maravanthe"].map((place) => (
                    <button
                      key={place}
                      type="button"
                      onClick={() => {
                        if (customStops.some((s) => s.name.toLowerCase() === place.toLowerCase())) return;
                        const nextStops = [...customStops, { name: place }];
                        setCustomStops(nextStops);
                        void regenerate({ template_slug: null, stops: nextStops });
                      }}
                      className="rounded-full border px-2.5 py-1 text-[11px] font-medium transition hover:border-[#C5A059]"
                      style={{ borderColor: "var(--it-border)", backgroundColor: "var(--it-bg)", color: "var(--it-text)" }}
                    >
                      + {place}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </section>

          {/* Core Trip Controls */}
          <section
            className="space-y-3 rounded-xl border p-4"
            style={{ backgroundColor: "var(--it-surface)", borderColor: "var(--it-border)" }}
          >
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
              <label className="col-span-2 text-xs font-medium lg:col-span-1">
                <span className="mb-1 flex items-center justify-between gap-1" style={{ color: "var(--it-muted)" }}>
                  <span className="flex items-center gap-1">
                    <Calendar className="h-3.5 w-3.5" /> Departure Date
                  </span>
                  {departureDate && (
                    <button
                      type="button"
                      onClick={() => {
                        setDepartureDate("");
                        setDraft({ ...draft, departure_date: "" });
                      }}
                      className="text-[10px] font-semibold underline"
                      style={{ color: "var(--it-accent)" }}
                    >
                      Clear
                    </button>
                  )}
                </span>
                <input
                  type="date"
                  value={departureDate}
                  onChange={(e) => {
                    setDepartureDate(e.target.value);
                    setDraft({ ...draft, departure_date: e.target.value });
                  }}
                  className="h-11 w-full rounded-lg border px-3 text-sm"
                  style={{ borderColor: "var(--it-border)", backgroundColor: "var(--it-bg)", color: "var(--it-text)" }}
                />
                {!departureDate && (
                  <span className="mt-1 block text-[10px]" style={{ color: "var(--it-muted)" }}>
                    Leave blank → prints &ldquo;Flexible / TBC&rdquo;
                  </span>
                )}
              </label>
              <div className="col-span-2 grid grid-cols-2 gap-2 lg:col-span-1 lg:gap-1.5">
                <label className="text-xs font-medium">
                  <span className="mb-1 block" style={{ color: "var(--it-muted)" }}>Days</span>
                  <input
                    type="number"
                    min={1}
                    max={30}
                    value={durationDays}
                    onChange={(e) => {
                      const d = Math.max(1, Math.min(30, Number(e.target.value) || 1));
                      setDurationDays(d);
                      void regenerate({ duration_days: d });
                    }}
                    className="h-11 w-full rounded-lg border px-2.5 text-sm font-semibold tabular-nums"
                    style={{ borderColor: "var(--it-border)", backgroundColor: "var(--it-bg)", color: "var(--it-text)" }}
                  />
                </label>
                <label className="text-xs font-medium">
                  <span className="mb-1 block" style={{ color: "var(--it-muted)" }}>Nights</span>
                  <input
                    type="number"
                    min={0}
                    max={30}
                    value={draft.pricing_overrides?.nights_override ?? Math.max(0, durationDays - 1)}
                    onChange={(e) => {
                      const n = Math.max(0, Math.min(30, Number(e.target.value) || 0));
                      patchOverrides({ nights_override: n });
                    }}
                    className="h-11 w-full rounded-lg border px-2.5 text-sm font-semibold tabular-nums"
                    style={{ borderColor: "var(--it-border)", backgroundColor: "var(--it-bg)", color: "var(--it-text)" }}
                  />
                </label>
              </div>
              <label className="text-xs font-medium">
                <span className="mb-1 flex items-center gap-1" style={{ color: "var(--it-muted)" }}>
                  <Users className="h-3.5 w-3.5" /> Adults
                </span>
                <select
                  value={guestCount}
                  onChange={(e) => {
                    const g = Number(e.target.value);
                    setGuestCount(g);
                    setDraft({ ...draft, guest_count: g });
                  }}
                  className="h-11 w-full rounded-lg border px-3 text-sm"
                  style={{ borderColor: "var(--it-border)", backgroundColor: "var(--it-bg)", color: "var(--it-text)" }}
                >
                  {[1, 2, 3, 4, 5, 6, 7, 8].map((n) => (
                    <option key={n} value={n}>
                      {n} {n === 1 ? "Adult" : "Adults"}
                    </option>
                  ))}
                </select>
              </label>
              <label className="text-xs font-medium">
                <span className="mb-1 block" style={{ color: "var(--it-muted)" }}>Children (Free)</span>
                <select
                  value={draft.pricing_overrides?.children_count ?? 0}
                  onChange={(e) => {
                    const c = Number(e.target.value) || 0;
                    setDraft({
                      ...draft,
                      pricing_overrides: { ...draft.pricing_overrides, children_count: c },
                    });
                  }}
                  className="h-11 w-full rounded-lg border px-3 text-sm"
                  style={{ borderColor: "var(--it-border)", backgroundColor: "var(--it-bg)", color: "var(--it-text)" }}
                >
                  {[0, 1, 2, 3, 4].map((n) => (
                    <option key={n} value={n}>
                      {n === 0 ? "No children" : `${n} ${n === 1 ? "Child" : "Children"}`}
                    </option>
                  ))}
                </select>
              </label>
              <label className="text-xs font-medium">
                <span className="mb-1 block" style={{ color: "var(--it-muted)" }}>Pets</span>
                <select
                  value={draft.pricing_overrides?.pet_count ?? 0}
                  onChange={(e) => {
                    const p = Number(e.target.value) || 0;
                    setDraft({
                      ...draft,
                      pricing_overrides: { ...draft.pricing_overrides, pet_count: p },
                    });
                  }}
                  className="h-11 w-full rounded-lg border px-3 text-sm"
                  style={{ borderColor: "var(--it-border)", backgroundColor: "var(--it-bg)", color: "var(--it-text)" }}
                >
                  {[0, 1, 2, 3].map((n) => (
                    <option key={n} value={n}>
                      {n === 0 ? "No pets" : `${n} ${n === 1 ? "Pet" : "Pets"}`}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div className="space-y-3 border-t pt-3" style={{ borderColor: "var(--it-border)" }}>
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]" style={{ color: "var(--it-muted)" }}>
                <div className="flex flex-wrap items-center gap-3">
                  <label className="inline-flex cursor-pointer items-center gap-1.5 font-medium" style={{ color: "var(--it-text)" }}>
                    <input
                      type="checkbox"
                      checked={!draft.pricing_overrides?.waive_extra_guest_fee}
                      onChange={(e) => patchOverrides({ waive_extra_guest_fee: !e.target.checked })}
                    />
                    Charge extra adult fee
                  </label>
                  <span>
                    (Included: {draft.pricing_overrides?.base_guests ?? config.pricing_rules.base_guests} adults · Kids free · Pets welcome)
                  </span>
                </div>
                <span className="font-semibold tabular-nums" style={{ color: "var(--it-primary)" }}>
                  Est. {liveQuote.estimated_total_km} km round-trip {generating ? "(updating…)" : ""}
                </span>
              </div>

              {/* Compact Sales Agent Pricing Overrides */}
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
                <label className="text-[11px] font-medium">
                  <span className="mb-1 block" style={{ color: "var(--it-muted)" }}>Pricing Mode</span>
                  <select
                    value={draft.pricing_overrides?.pricing_mode || "itemized"}
                    onChange={(e) => patchOverrides({ pricing_mode: e.target.value as "itemized" | "lump_sum" })}
                    className="h-10 w-full rounded-lg border px-2 text-base sm:h-9 sm:text-xs"
                    style={{ borderColor: "var(--it-border)", backgroundColor: "var(--it-bg)", color: "var(--it-text)" }}
                  >
                    <option value="itemized">Itemized</option>
                    <option value="lump_sum">Lump-Sum</option>
                  </select>
                </label>
                <label className="text-[11px] font-medium">
                  <span className="mb-1 block" style={{ color: "var(--it-muted)" }}>GST Mode</span>
                  <select
                    value={draft.pricing_overrides?.gst_mode || "exclusive"}
                    onChange={(e) => patchOverrides({ gst_mode: e.target.value as "exclusive" | "inclusive" })}
                    className="h-10 w-full rounded-lg border px-2 text-base sm:h-9 sm:text-xs"
                    style={{ borderColor: "var(--it-border)", backgroundColor: "var(--it-bg)", color: "var(--it-text)" }}
                  >
                    <option value="exclusive">+GST Extra</option>
                    <option value="inclusive">Incl. GST</option>
                  </select>
                </label>
                {draft.pricing_overrides?.pricing_mode === "lump_sum" ? (
                  <label className="col-span-2 text-[11px] font-medium">
                    <span className="mb-1 block" style={{ color: "var(--it-muted)" }}>Total Package Amount (₹)</span>
                    <input
                      type="number"
                      min={0}
                      value={draft.pricing_overrides?.lump_sum_amount ?? 0}
                      onChange={(e) => patchOverrides({ lump_sum_amount: Math.max(0, Number(e.target.value) || 0) })}
                      className="h-10 w-full rounded-lg border px-2.5 text-base font-semibold tabular-nums sm:h-9 sm:text-xs"
                      style={{ borderColor: "var(--it-accent)", backgroundColor: "var(--it-bg)", color: "var(--it-text)" }}
                    />
                  </label>
                ) : (
                  <>
                    <label className="text-[11px] font-medium">
                      <span className="mb-1 block" style={{ color: "var(--it-muted)" }}>Rate/Day (₹)</span>
                      <input
                        type="number"
                        min={0}
                        value={draft.pricing_overrides?.base_daily_rate ?? config.pricing_rules.base_daily_rate}
                        onChange={(e) => patchOverrides({ base_daily_rate: Math.max(0, Number(e.target.value) || 0) })}
                        className="h-10 w-full rounded-lg border px-2 text-base tabular-nums sm:h-9 sm:text-xs"
                        style={{ borderColor: "var(--it-border)", backgroundColor: "var(--it-bg)", color: "var(--it-text)" }}
                      />
                    </label>
                    <label className="text-[11px] font-medium">
                      <span className="mb-1 block" style={{ color: "var(--it-muted)" }}>Incl. Adults</span>
                      <input
                        type="number"
                        min={1}
                        value={draft.pricing_overrides?.base_guests ?? config.pricing_rules.base_guests}
                        onChange={(e) => patchOverrides({ base_guests: Math.max(1, Number(e.target.value) || 1) })}
                        className="h-10 w-full rounded-lg border px-2 text-base tabular-nums sm:h-9 sm:text-xs"
                        style={{ borderColor: "var(--it-border)", backgroundColor: "var(--it-bg)", color: "var(--it-text)" }}
                      />
                    </label>
                  </>
                )}
                <label className="text-[11px] font-medium">
                  <span className="mb-1 block" style={{ color: "var(--it-muted)" }}>GST %</span>
                  <input
                    type="number"
                    min={0}
                    max={50}
                    value={draft.pricing_overrides?.gst_percent ?? config.pricing_rules.gst_percent}
                    onChange={(e) => patchOverrides({ gst_percent: Math.max(0, Number(e.target.value) || 0) })}
                    className="h-10 w-full rounded-lg border px-2 text-base tabular-nums sm:h-9 sm:text-xs"
                    style={{ borderColor: "var(--it-border)", backgroundColor: "var(--it-bg)", color: "var(--it-text)" }}
                  />
                </label>
                <label className="text-[11px] font-medium">
                  <span className="mb-1 block" style={{ color: "var(--it-muted)" }}>Advance %</span>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={draft.pricing_overrides?.advance_percent ?? config.pricing_rules.advance_percent}
                    onChange={(e) => patchOverrides({ advance_percent: Math.max(0, Math.min(100, Number(e.target.value) || 0)) })}
                    className="h-10 w-full rounded-lg border px-2 text-base tabular-nums sm:h-9 sm:text-xs"
                    style={{ borderColor: "var(--it-border)", backgroundColor: "var(--it-bg)", color: "var(--it-text)" }}
                  />
                </label>
              </div>
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-5">
                <label className="text-[11px] font-medium">
                  <span className="mb-1 block" style={{ color: "var(--it-muted)" }}>KM Mode</span>
                  <select
                    value={draft.pricing_overrides?.km_mode || config.pricing_rules.km_mode || "pooled"}
                    onChange={(e) => patchOverrides({ km_mode: e.target.value as "pooled" | "per_day" })}
                    className="h-10 w-full rounded-lg border px-2 text-base sm:h-9 sm:text-xs"
                    style={{ borderColor: "var(--it-border)", backgroundColor: "var(--it-bg)", color: "var(--it-text)" }}
                  >
                    <option value="pooled">Pooled</option>
                    <option value="per_day">Per-Day</option>
                  </select>
                </label>
                <label className="text-[11px] font-medium">
                  <span className="mb-1 block" style={{ color: "var(--it-muted)" }}>Incl. KM/Day</span>
                  <input
                    type="number"
                    min={0}
                    value={draft.pricing_overrides?.included_km_per_day ?? config.pricing_rules.included_km_per_day}
                    onChange={(e) => patchOverrides({ included_km_per_day: Math.max(0, Number(e.target.value) || 0) })}
                    className="h-10 w-full rounded-lg border px-2 text-base tabular-nums sm:h-9 sm:text-xs"
                    style={{ borderColor: "var(--it-border)", backgroundColor: "var(--it-bg)", color: "var(--it-text)" }}
                  />
                </label>
                <label className="text-[11px] font-medium">
                  <span className="mb-1 block" style={{ color: "var(--it-muted)" }}>Extra KM (₹)</span>
                  <input
                    type="number"
                    min={0}
                    value={draft.pricing_overrides?.extra_km_rate ?? config.pricing_rules.extra_km_rate}
                    onChange={(e) => patchOverrides({ extra_km_rate: Math.max(0, Number(e.target.value) || 0) })}
                    className="h-10 w-full rounded-lg border px-2 text-base tabular-nums sm:h-9 sm:text-xs"
                    style={{ borderColor: "var(--it-border)", backgroundColor: "var(--it-bg)", color: "var(--it-text)" }}
                  />
                </label>
                <label className="text-[11px] font-medium">
                  <span className="mb-1 block" style={{ color: "var(--it-muted)" }}>Extra Adult (₹)</span>
                  <input
                    type="number"
                    min={0}
                    value={draft.pricing_overrides?.extra_guest_rate_per_day ?? config.pricing_rules.extra_guest_rate_per_day}
                    onChange={(e) => patchOverrides({ extra_guest_rate_per_day: Math.max(0, Number(e.target.value) || 0) })}
                    className="h-10 w-full rounded-lg border px-2 text-base tabular-nums sm:h-9 sm:text-xs"
                    style={{ borderColor: "var(--it-border)", backgroundColor: "var(--it-bg)", color: "var(--it-text)" }}
                  />
                </label>
                <label className="text-[11px] font-medium">
                  <span className="mb-1 block" style={{ color: "var(--it-muted)" }}>Discount (₹)</span>
                  <input
                    type="number"
                    min={0}
                    value={draft.pricing_overrides?.discount_amount ?? 0}
                    onChange={(e) => patchOverrides({ discount_amount: Math.max(0, Number(e.target.value) || 0) })}
                    className="h-10 w-full rounded-lg border px-2 text-base tabular-nums sm:h-9 sm:text-xs"
                    style={{ borderColor: "var(--it-border)", backgroundColor: "var(--it-bg)", color: "var(--it-text)" }}
                  />
                </label>
              </div>
            </div>
          </section>

          {/* Interactive Map & Custom Stops */}
          <section
            className="rounded-xl border p-4"
            style={{ backgroundColor: "var(--it-surface)", borderColor: "var(--it-border)" }}
          >
            <div className="mb-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-widest" style={{ color: "var(--it-muted)" }}>
                <MapPin className="h-3.5 w-3.5" style={{ color: "var(--it-accent)" }} />
                Route & Custom Stops (Free OpenStreetMap + OSRM)
              </div>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={customStopName}
                  onChange={(e) => setCustomStopName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void addCustomStop();
                    }
                  }}
                  placeholder="Add stop (e.g. Gokarna)"
                  className="h-11 min-w-0 flex-1 rounded-lg border px-3 text-base sm:h-10 sm:flex-none sm:text-xs"
                  style={{ borderColor: "var(--it-border)", backgroundColor: "var(--it-bg)" }}
                />
                <button
                  type="button"
                  onClick={() => void addCustomStop()}
                  className="inline-flex h-11 shrink-0 items-center gap-1 rounded-lg px-4 text-xs font-semibold sm:h-10 sm:px-3"
                  style={{ backgroundColor: "var(--it-primary)", color: "#FFFFFF" }}
                >
                  <Plus className="h-3.5 w-3.5" /> Add
                </button>
              </div>
            </div>

            {customStops.length > 0 && (
              <div className="mb-3 flex flex-wrap gap-1.5">
                {customStops.map((s, idx) => (
                  <span
                    key={`${s.name}-${idx}`}
                    className="inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs"
                    style={{ borderColor: "var(--it-border)", backgroundColor: "var(--it-bg)" }}
                  >
                    <span>{s.name}</span>
                    <button
                      type="button"
                      onClick={() => void removeStop(idx)}
                      className="opacity-60 hover:opacity-100"
                      aria-label={`Remove ${s.name}`}
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </span>
                ))}
              </div>
            )}

            {customStops.length > 0 && liveQuote.estimated_total_km === 0 && !generating && (
              <div className="mb-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] font-medium text-amber-800">
                Couldn&apos;t auto-locate one of those stops on the map. Try a nearby city (e.g. &quot;ECR Beach, Chennai&quot;, &quot;Mahabalipuram&quot;, &quot;Pondicherry&quot;) or enter KM directly below.
              </div>
            )}

            <RouteStopMap
              origin={{ name: config.origin_name, lat: config.origin_lat, lng: config.origin_lng }}
              stops={draft.stops || customStops}
              geometry={draft.route_geometry}
              primaryColor={theme.primary_color}
              accentColor={theme.accent_color}
            />
          </section>

          {/* Caravan Selector */}
          {config.caravans.length > 0 && (
            <section>
              <div className="mb-2 text-xs font-semibold uppercase tracking-widest" style={{ color: "var(--it-muted)" }}>
                Choose Your Sanctuary
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {config.caravans.map((c) => {
                  const chosen = (draft.caravan_key || caravanKey) === c.key;
                  return (
                    <button
                      key={c.key}
                      type="button"
                      onClick={() => {
                        setCaravanKey(c.key);
                        setDraft({ ...draft, caravan_key: c.key, caravan_name: c.name });
                      }}
                      className="rounded-xl border p-4 text-left transition"
                      style={{
                        backgroundColor: "var(--it-surface)",
                        borderColor: chosen ? "var(--it-accent)" : "var(--it-border)",
                        borderWidth: chosen ? 2 : 1,
                      }}
                    >
                      <div className="flex items-start justify-between">
                        <div>
                          <div className="text-base font-semibold" style={{ fontFamily: "var(--it-font-heading)", color: "var(--it-primary)" }}>
                            {c.name}
                          </div>
                          <div className="text-[11px]" style={{ color: "var(--it-accent)" }}>
                            {c.tagline}
                          </div>
                        </div>
                        {chosen && (
                          <span className="flex h-6 w-6 items-center justify-center rounded-full text-white" style={{ backgroundColor: "var(--it-accent)" }}>
                            <Check className="h-3.5 w-3.5" />
                          </span>
                        )}
                      </div>
                      <p className="mt-2 text-xs leading-relaxed" style={{ color: "var(--it-muted)" }}>
                        {c.description}
                      </p>
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          {/* Top-Up Kits */}
          {config.pricing_rules.kits.length > 0 && (
            <section>
              <div className="mb-2 text-xs font-semibold uppercase tracking-widest" style={{ color: "var(--it-muted)" }}>
                Optional Top-Up Kits
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {config.pricing_rules.kits.map((kit) => {
                  const chosen = selectedKits.includes(kit.key);
                  return (
                    <button
                      key={kit.key}
                      type="button"
                      onClick={() => toggleKit(kit.key)}
                      className="rounded-xl border p-3.5 text-left transition"
                      style={{
                        backgroundColor: chosen ? "var(--it-bg)" : "var(--it-surface)",
                        borderColor: chosen ? "var(--it-accent)" : "var(--it-border)",
                        borderWidth: chosen ? 2 : 1,
                      }}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-semibold">{kit.name}</span>
                        <span className="text-xs font-semibold tabular-nums" style={{ color: "var(--it-accent)" }}>
                          {formatINR(kit.price)}/{kit.billing === "per_day" ? "day" : "trip"}
                        </span>
                      </div>
                      <p className="mt-1 text-xs" style={{ color: "var(--it-muted)" }}>
                        {kit.description}
                      </p>
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          {/* Custom Add-Ons (fully customizable name, price & billing) */}
          <section className="space-y-2.5 rounded-xl border p-4" style={{ backgroundColor: "var(--it-surface)", borderColor: "var(--it-border)" }}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-semibold uppercase tracking-widest" style={{ color: "var(--it-muted)" }}>
                Custom Add-Ons &amp; Requests
              </div>
              <button
                type="button"
                onClick={() => {
                  const existing = draft.pricing_overrides?.custom_addons || [];
                  setDraft({
                    ...draft,
                    pricing_overrides: {
                      ...draft.pricing_overrides,
                      custom_addons: [
                        ...existing,
                        { key: `addon-${Date.now()}`, name: "Custom Add-On", amount: 0, billing: "per_trip", note: "" },
                      ],
                    },
                  });
                }}
                className="inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 text-[11px] font-semibold"
                style={{ borderColor: "var(--it-accent)", color: "var(--it-primary)" }}
              >
                <Plus className="h-3 w-3" /> Add Custom Add-On
              </button>
            </div>
            {(draft.pricing_overrides?.custom_addons || []).length === 0 ? (
              <p className="text-[11px]" style={{ color: "var(--it-muted)" }}>
                Need something bespoke (e.g. Private Chef, BBQ &amp; Bonfire, Airport Pickup, Decor Setup)? Add it here with any custom price.
              </p>
            ) : (
              <div className="space-y-2">
                {(draft.pricing_overrides?.custom_addons || []).map((ca, idx) => (
                  <div key={ca.key} className="grid grid-cols-1 gap-2 rounded-lg border p-2.5 sm:grid-cols-[1fr_110px_110px_auto]" style={{ borderColor: "var(--it-border)", backgroundColor: "var(--it-bg)" }}>
                    <input
                      value={ca.name}
                      onChange={(e) => {
                        const next = (draft.pricing_overrides?.custom_addons || []).map((x, i) => (i === idx ? { ...x, name: e.target.value } : x));
                        setDraft({ ...draft, pricing_overrides: { ...draft.pricing_overrides, custom_addons: next } });
                      }}
                      placeholder="Add-on name"
                      className="h-9 rounded border px-2.5 text-xs font-medium"
                      style={{ borderColor: "var(--it-border)", backgroundColor: "var(--it-surface)", color: "var(--it-text)" }}
                    />
                    <input
                      type="number"
                      min={0}
                      value={ca.amount}
                      onChange={(e) => {
                        const next = (draft.pricing_overrides?.custom_addons || []).map((x, i) =>
                          i === idx ? { ...x, amount: Math.max(0, Number(e.target.value) || 0) } : x
                        );
                        setDraft({ ...draft, pricing_overrides: { ...draft.pricing_overrides, custom_addons: next } });
                      }}
                      placeholder="₹ Amount"
                      className="h-9 rounded border px-2 text-right text-xs tabular-nums"
                      style={{ borderColor: "var(--it-border)", backgroundColor: "var(--it-surface)", color: "var(--it-text)" }}
                    />
                    <select
                      value={ca.billing}
                      onChange={(e) => {
                        const next = (draft.pricing_overrides?.custom_addons || []).map((x, i) =>
                          i === idx ? { ...x, billing: e.target.value as "per_trip" | "per_day" } : x
                        );
                        setDraft({ ...draft, pricing_overrides: { ...draft.pricing_overrides, custom_addons: next } });
                      }}
                      className="h-9 rounded border px-2 text-xs"
                      style={{ borderColor: "var(--it-border)", backgroundColor: "var(--it-surface)", color: "var(--it-text)" }}
                    >
                      <option value="per_trip">Per Trip</option>
                      <option value="per_day">Per Day</option>
                    </select>
                    <button
                      type="button"
                      onClick={() => {
                        const next = (draft.pricing_overrides?.custom_addons || []).filter((_, i) => i !== idx);
                        setDraft({ ...draft, pricing_overrides: { ...draft.pricing_overrides, custom_addons: next } });
                      }}
                      className="inline-flex h-9 w-9 items-center justify-center rounded border opacity-70 hover:opacity-100"
                      style={{ borderColor: "var(--it-border)" }}
                      title="Remove add-on"
                    >
                      <Trash2 className="h-3.5 w-3.5" style={{ color: "#B4523A" }} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* AI Prompt-to-Edit Bar */}
          <PromptEditBar
            onStartJob={(p) => publicItineraryApi.startPromptEdit(tenantSlug, p, { ...draft, computed_quote: liveQuote })}
            onPollJob={(jid) => publicItineraryApi.pollPromptEdit(tenantSlug, jid)}
            onApplied={(updated) => {
              setDraft(updated);
              setSelectedKits(updated.selected_kits || []);
              setGuestCount(updated.guest_count);
              setDurationDays(updated.duration_days);
            }}
          />

          {/* Inline Editable Day-by-Day Plan */}
          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-2xl font-semibold" style={{ fontFamily: "var(--it-font-heading)", color: "var(--it-primary)" }}>
                Day-by-Day Itinerary (Click any field to edit)
              </h2>
              <button
                type="button"
                onClick={() => {
                  const nextNum = draft.days.length + 1;
                  setDurationDays(nextNum);
                  setDraft({
                    ...draft,
                    duration_days: nextNum,
                    days: [
                      ...draft.days,
                      {
                        day_number: nextNum,
                        title: `Day ${nextNum} · Custom Stop`,
                        route: "",
                        description: "Describe your preferred sights, meals, and overnight caravan parking.",
                        highlights: [],
                        stay_location: "",
                        km: 150,
                        parking_cost: 0,
                        meals_note: "",
                      },
                    ],
                  });
                }}
                className="inline-flex h-9 items-center gap-1 rounded-lg border px-3 text-xs font-semibold transition"
                style={{ borderColor: "var(--it-accent)", backgroundColor: "var(--it-surface)", color: "var(--it-primary)" }}
              >
                <Plus className="h-3.5 w-3.5" /> Add Day
              </button>
            </div>
            {draft.days.map((day, idx) => (
              <div
                key={`day-edit-${day.day_number}-${idx}`}
                className="rounded-xl border p-4"
                style={{ backgroundColor: "var(--it-surface)", borderColor: "var(--it-border)" }}
              >
                <div className="mb-2 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex min-w-0 flex-1 items-center gap-2">
                    <span
                      className="shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-semibold"
                      style={{ backgroundColor: "var(--it-accent)", color: "#FFFFFF" }}
                    >
                      Day {day.day_number}
                    </span>
                    <input
                      type="text"
                      value={day.title}
                      onChange={(e) => {
                        const nextDays = draft.days.map((d, i) => (i === idx ? { ...d, title: e.target.value } : d));
                        setDraft({ ...draft, days: nextDays });
                      }}
                      className="flex-1 bg-transparent text-sm font-semibold outline-none focus:underline"
                      style={{ color: "var(--it-text)" }}
                    />
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="flex items-center gap-1 text-xs" style={{ color: "var(--it-muted)" }}>
                      Rate ₹:
                      <input
                        type="number"
                        min={0}
                        placeholder="Default"
                        value={day.rate_override ?? ""}
                        onChange={(e) => {
                          const val = e.target.value === "" ? null : Math.max(0, Number(e.target.value));
                          const nextDays = draft.days.map((d, i) => (i === idx ? { ...d, rate_override: val } : d));
                          setDraft({ ...draft, days: nextDays });
                        }}
                        className="w-20 rounded border px-2 py-1 text-right text-xs font-semibold tabular-nums"
                        style={{ borderColor: "var(--it-border)", backgroundColor: "var(--it-bg)", color: "var(--it-text)" }}
                      />
                    </label>
                    <label className="flex items-center gap-1 text-xs" style={{ color: "var(--it-muted)" }}>
                      KM:
                      <input
                        type="number"
                        min={0}
                        value={day.km}
                        onChange={(e) => {
                          const val = Math.max(0, Number(e.target.value) || 0);
                          const nextDays = draft.days.map((d, i) => (i === idx ? { ...d, km: val } : d));
                          setDraft({ ...draft, days: nextDays });
                        }}
                        className="w-16 rounded border px-2 py-1 text-right text-xs font-semibold tabular-nums"
                        style={{ borderColor: "var(--it-border)", backgroundColor: "var(--it-bg)", color: "var(--it-text)" }}
                      />
                    </label>
                    {draft.days.length > 1 && (
                      <button
                        type="button"
                        onClick={() => {
                          const nextDays = draft.days
                            .filter((_, i) => i !== idx)
                            .map((d, i) => ({ ...d, day_number: i + 1 }));
                          setDurationDays(nextDays.length);
                          setDraft({ ...draft, duration_days: nextDays.length, days: nextDays });
                        }}
                        className="rounded p-1 opacity-60 hover:opacity-100"
                        title="Remove day"
                        aria-label={`Remove Day ${day.day_number}`}
                      >
                        <Trash2 className="h-3.5 w-3.5" style={{ color: "#B4523A" }} />
                      </button>
                    )}
                  </div>
                </div>
                <textarea
                  rows={2}
                  value={day.description}
                  onChange={(e) => {
                    const nextDays = draft.days.map((d, i) => (i === idx ? { ...d, description: e.target.value } : d));
                    setDraft({ ...draft, days: nextDays });
                  }}
                  className="w-full resize-y rounded-lg border px-3 py-2 text-xs leading-relaxed outline-none"
                  style={{ borderColor: "var(--it-border)", backgroundColor: "var(--it-bg)", color: "var(--it-text)" }}
                />
              </div>
            ))}
          </section>
        </div>

        {/* Sticky Right Summary Card */}
        <aside className="lg:sticky lg:top-6 lg:self-start">
          <div
            className="overflow-hidden rounded-xl border shadow-sm"
            style={{ backgroundColor: "var(--it-surface)", borderColor: "var(--it-border)" }}
          >
            <div className="px-5 py-4" style={{ backgroundColor: "var(--it-primary)", color: "#FFFFFF" }}>
              <div className="text-[10px] font-semibold uppercase tracking-[0.2em]" style={{ color: "var(--it-accent)" }}>
                Indicative Quotation
              </div>
              <div className="mt-1 text-3xl font-semibold tabular-nums" style={{ fontFamily: "var(--it-font-heading)", color: "#FFFFFF" }}>
                {formatINR(liveQuote.total_incl_gst)}
              </div>
              <div className="text-[11px]" style={{ color: "rgba(255,255,255,0.78)" }}>
                {liveQuote.gst_mode === "inclusive"
                  ? `Price includes ${liveQuote.gst_percent}% GST`
                  : `Base + ${liveQuote.gst_percent}% GST added`}
              </div>
              {/* Quick 1-click GST mode toggle */}
              <div
                className="mt-3 grid grid-cols-2 gap-1 rounded-lg p-1 text-[11px] font-semibold"
                style={{ backgroundColor: "rgba(255,255,255,0.12)" }}
                role="group"
                aria-label="GST mode"
              >
                <button
                  type="button"
                  onClick={() => patchOverrides({ gst_mode: "exclusive" })}
                  className="rounded-md px-2 py-1.5 transition"
                  style={
                    liveQuote.gst_mode !== "inclusive"
                      ? { backgroundColor: "var(--it-accent)", color: "#111111" }
                      : { backgroundColor: "transparent", color: "rgba(255,255,255,0.8)" }
                  }
                >
                  + GST on base
                </button>
                <button
                  type="button"
                  onClick={() => patchOverrides({ gst_mode: "inclusive" })}
                  className="rounded-md px-2 py-1.5 transition"
                  style={
                    liveQuote.gst_mode === "inclusive"
                      ? { backgroundColor: "var(--it-accent)", color: "#111111" }
                      : { backgroundColor: "transparent", color: "rgba(255,255,255,0.8)" }
                  }
                >
                  GST incl. in price
                </button>
              </div>
            </div>

            <div className="space-y-2.5 p-5 text-xs">
              {liveQuote.line_items.map((line) => (
                <div key={line.key} className="flex items-start justify-between gap-2">
                  <span style={{ color: "var(--it-muted)" }}>{line.label}</span>
                  <span className="shrink-0 font-semibold tabular-nums">{formatINR(line.amount)}</span>
                </div>
              ))}
              <div className="border-t pt-2.5" style={{ borderColor: "var(--it-border)" }}>
                <div className="flex justify-between">
                  <span style={{ color: "var(--it-muted)" }}>
                    {liveQuote.gst_mode === "inclusive" ? "Taxable Base (excl. GST)" : "Subtotal (base, before GST)"}
                  </span>
                  <span className="font-semibold tabular-nums">{formatINR(liveQuote.subtotal)}</span>
                </div>
                <div className="mt-1 flex justify-between">
                  <span style={{ color: "var(--it-muted)" }}>
                    {liveQuote.gst_mode === "inclusive"
                      ? `GST (${liveQuote.gst_percent}%, incl.)`
                      : `GST (${liveQuote.gst_percent}%, added)`}
                  </span>
                  <span className="font-semibold tabular-nums">{formatINR(liveQuote.gst_amount)}</span>
                </div>
              </div>
              <div
                className="flex items-center justify-between rounded-lg border px-3 py-2.5"
                style={{ borderColor: "var(--it-accent)", backgroundColor: "var(--it-bg)" }}
              >
                <span className="font-medium">{liveQuote.advance_percent}% Advance</span>
                <span className="text-sm font-bold tabular-nums" style={{ color: "var(--it-accent)" }}>
                  {formatINR(liveQuote.advance_amount)}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setShowPdfPreview(true)}
                className="mt-2 inline-flex h-12 w-full items-center justify-center gap-2 rounded-lg text-sm font-semibold transition hover:opacity-90"
                style={{ backgroundColor: "var(--it-primary)", color: "#FFFFFF" }}
              >
                <FileDown className="h-4 w-4" style={{ color: "#FFFFFF" }} />
                Preview &amp; Download 2-Page PDF
              </button>
              <button
                type="button"
                onClick={copyWhatsappSummary}
                className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-lg border text-xs font-semibold transition hover:opacity-85"
                style={{ borderColor: "var(--it-border)", backgroundColor: "var(--it-bg)", color: "var(--it-primary)" }}
              >
                {copiedWa ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                {copiedWa ? "Copied WhatsApp Quote!" : "Copy WhatsApp Quote Text"}
              </button>
              <p className="text-center text-[10px]" style={{ color: "var(--it-muted)" }}>
                Instant sales-ready quotation — no lead form required.
              </p>
            </div>
          </div>
        </aside>
      </main>

      {/* Mobile Sticky Bottom Summary & Action Bar */}
      <div
        className="fixed inset-x-0 bottom-0 z-40 border-t px-3 pt-2.5 shadow-[0_-4px_20px_rgba(0,0,0,0.18)] lg:hidden print:hidden"
        style={{
          backgroundColor: "var(--it-primary)",
          borderColor: "var(--it-accent)",
          paddingBottom: "max(0.75rem, env(safe-area-inset-bottom))",
        }}
      >
        <div className="mx-auto flex max-w-xl items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="text-lg font-semibold leading-tight tabular-nums" style={{ fontFamily: "var(--it-font-heading)", color: "#FFFFFF" }}>
              {formatINR(liveQuote.total_incl_gst)}
            </div>
            <button
              type="button"
              onClick={() => patchOverrides({ gst_mode: liveQuote.gst_mode === "inclusive" ? "exclusive" : "inclusive" })}
              className="text-[10px] font-medium underline"
              style={{ color: "var(--it-accent)" }}
            >
              {liveQuote.gst_mode === "inclusive"
                ? `Incl. ${liveQuote.gst_percent}% GST · tap to switch`
                : `+${liveQuote.gst_percent}% GST · tap to switch`}
            </button>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={copyWhatsappSummary}
              className="inline-flex h-11 items-center justify-center gap-1.5 rounded-lg border px-3 text-xs font-semibold"
              style={{ borderColor: "var(--it-accent)", color: "#FFFFFF", backgroundColor: "transparent" }}
              aria-label="Copy WhatsApp Quote Text"
            >
              {copiedWa ? <Check className="h-4 w-4" style={{ color: "var(--it-accent)" }} /> : <Copy className="h-4 w-4" style={{ color: "var(--it-accent)" }} />}
              <span>{copiedWa ? "Copied" : "WA"}</span>
            </button>
            <button
              type="button"
              onClick={() => setShowPdfPreview(true)}
              className="inline-flex h-11 items-center justify-center gap-1.5 rounded-lg px-4 text-xs font-semibold"
              style={{ backgroundColor: "var(--it-accent)", color: "#111111" }}
            >
              <FileDown className="h-4 w-4" />
              <span>PDF</span>
            </button>
          </div>
        </div>
      </div>

      {/* Instant 2-Page A4 PDF Preview Modal (no lead-capture gate) */}
      {showPdfPreview && (
        <div className="fixed inset-0 z-50 overflow-y-auto bg-black/60 p-2 sm:p-4 print:static print:bg-white print:p-0">
          <div className="mx-auto mb-3 flex max-w-[794px] flex-wrap items-center justify-between gap-2 rounded-xl bg-white px-3 py-2.5 shadow-lg sm:mb-4 sm:px-4 sm:py-3 print:hidden">
            <div className="min-w-0 flex-1 truncate text-xs font-semibold text-[#111111]">
              {draft.title} · 2-Page A4 PDF
            </div>
            <div className="flex w-full items-center gap-2 sm:w-auto">
              <button
                type="button"
                onClick={copyWhatsappSummary}
                className="inline-flex h-10 flex-1 items-center justify-center gap-1.5 rounded-lg border border-[#E6DFD1] px-3 text-xs font-semibold text-[#111111] hover:bg-[#FAF9F6] sm:h-9 sm:flex-none"
              >
                {copiedWa ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                {copiedWa ? "Copied!" : "WhatsApp"}
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex h-10 flex-1 items-center justify-center gap-1.5 rounded-lg px-4 text-xs font-semibold sm:h-9 sm:flex-none"
                style={{ backgroundColor: "#111111", color: "#FFFFFF" }}
              >
                <Printer className="h-3.5 w-3.5" style={{ color: "#FFFFFF" }} />
                Save PDF
              </button>
              <button
                type="button"
                onClick={() => setShowPdfPreview(false)}
                className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-[#E6DFD1] text-[#111111] hover:bg-[#FAF9F6] sm:h-9 sm:w-9"
                aria-label="Close preview"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>
          <div className="-mx-2 overflow-x-auto px-2 pb-4 sm:mx-0 sm:px-0 print:m-0 print:overflow-visible print:p-0">
            <div className="mx-auto w-[794px] max-w-none">
              <QuotationPdfDocument draft={{ ...draft, computed_quote: liveQuote }} />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
