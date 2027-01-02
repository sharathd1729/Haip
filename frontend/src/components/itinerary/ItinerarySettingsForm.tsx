"use client";
// One-time Tenant Setup screen (/dashboard/itineraries/settings).
// Edits Brand Theme, Rate Card defaults, Top-Up Kits, Inclusions, Terms, Contact Footer & Curated Circuits.
import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Check, ExternalLink, Loader2, Plus, Save, Trash2 } from "lucide-react";
import {
  formatINR,
  staffItineraryApi,
  type ItineraryConfig,
  type ItineraryTemplate,
} from "@/lib/itinerary";

export function ItinerarySettingsForm() {
  const [config, setConfig] = useState<ItineraryConfig | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    staffItineraryApi
      .getConfig()
      .then(setConfig)
      .catch((e) => setError(e instanceof Error ? e.message : "Could not load settings."))
      .finally(() => setLoading(false));
  }, []);

  function flash(msg: string) {
    setToast(msg);
    setTimeout(() => setToast(null), 3500);
  }

  async function saveSettings() {
    if (!config) return;
    setSaving(true);
    setError(null);
    try {
      const { templates: _t, tenant_slug: _s, ...body } = config;
      const updated = await staffItineraryApi.updateConfig(body);
      setConfig(updated);
      flash("Theme, rate card & terms saved.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Save failed (requires owner role).");
    } finally {
      setSaving(false);
    }
  }

  async function saveTemplate(tpl: ItineraryTemplate) {
    try {
      const saved = tpl.id
        ? await staffItineraryApi.updateTemplate(tpl.id, tpl)
        : await staffItineraryApi.createTemplate(tpl);
      setConfig((prev) => {
        if (!prev) return prev;
        const exists = prev.templates.some((t) => t.id === saved.id || t.slug === saved.slug);
        return {
          ...prev,
          templates: exists
            ? prev.templates.map((t) => (t.id === saved.id || t.slug === saved.slug ? saved : t))
            : [...prev.templates, saved],
        };
      });
      flash(`Saved circuit "${saved.name}".`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save circuit.");
    }
  }

  async function deleteTemplate(id?: string) {
    if (!id) return;
    try {
      await staffItineraryApi.deleteTemplate(id);
      setConfig((prev) => (prev ? { ...prev, templates: prev.templates.filter((t) => t.id !== id) } : prev));
      flash("Circuit removed.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not delete circuit.");
    }
  }

  if (loading) {
    return (
      <div className="flex h-64 items-center justify-center text-sm text-[var(--haip-fg-muted)]">
        <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Loading itinerary setup…
      </div>
    );
  }
  if (!config) {
    return <div className="p-6 text-sm text-red-700">{error || "Settings unavailable."}</div>;
  }

  return (
    <div className="mx-auto max-w-5xl space-y-6 pb-12">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link href="/dashboard/itineraries" className="mb-1 inline-flex items-center gap-1 text-xs text-[var(--haip-fg-muted)] hover:underline">
            <ArrowLeft className="h-3 w-3" /> Back to Quotation Desk
          </Link>
          <h1 className="text-xl font-semibold text-[var(--haip-fg)]">One-Time Itinerary & Quotation Setup</h1>
          <p className="text-xs text-[var(--haip-fg-muted)]">
            Configure your brand theme, rate card, kits, inclusions, terms, and curated circuits once.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {config.tenant_slug && (
            <Link
              href={`/plan/${config.tenant_slug}`}
              target="_blank"
              className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-[var(--haip-border)] bg-[var(--haip-card)] px-3 text-xs font-medium"
            >
              <ExternalLink className="h-3.5 w-3.5" /> Open Public Planner
            </Link>
          )}
          <button
            type="button"
            disabled={saving}
            onClick={() => void saveSettings()}
            className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-primary px-4 text-xs font-semibold text-primary-foreground"
          >
            {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
            Save Setup
          </button>
        </div>
      </div>

      {toast && (
        <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-800">
          <Check className="h-3.5 w-3.5" /> {toast}
        </div>
      )}
      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">{error}</div>
      )}

      {/* Brand Theme */}
      <section className="space-y-4 rounded-xl border border-[var(--haip-border)] bg-[var(--haip-card)] p-5">
        <h2 className="text-sm font-semibold">Brand Theme (Drives Public Planner & 2-Page PDF)</h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <label className="text-xs font-medium">
            Brand Name
            <input
              value={config.theme.brand_name}
              onChange={(e) => setConfig({ ...config, theme: { ...config.theme, brand_name: e.target.value } })}
              className="mt-1 h-10 w-full rounded-md border border-[var(--haip-border)] px-3 text-xs"
            />
          </label>
          <label className="text-xs font-medium">
            Tagline
            <input
              value={config.theme.tagline}
              onChange={(e) => setConfig({ ...config, theme: { ...config.theme, tagline: e.target.value } })}
              className="mt-1 h-10 w-full rounded-md border border-[var(--haip-border)] px-3 text-xs"
            />
          </label>
          <label className="text-xs font-medium">
            Logo URL
            <input
              value={config.theme.logo_url}
              onChange={(e) => setConfig({ ...config, theme: { ...config.theme, logo_url: e.target.value } })}
              placeholder="https://.../logo.png"
              className="mt-1 h-10 w-full rounded-md border border-[var(--haip-border)] px-3 text-xs"
            />
          </label>
          {(
            [
              ["primary_color", "Primary Color"],
              ["accent_color", "Accent Color"],
              ["background_color", "Background Color"],
              ["text_color", "Text Color"],
              ["heading_font", "Heading Font"],
              ["body_font", "Body Font"],
            ] as const
          ).map(([key, label]) => (
            <label key={key} className="text-xs font-medium">
              {label}
              <div className="mt-1 flex items-center gap-2">
                {key.endsWith("_color") && (
                  <input
                    type="color"
                    value={config.theme[key]}
                    onChange={(e) => setConfig({ ...config, theme: { ...config.theme, [key]: e.target.value } })}
                    className="h-10 w-10 shrink-0 rounded border border-[var(--haip-border)]"
                  />
                )}
                <input
                  value={config.theme[key]}
                  onChange={(e) => setConfig({ ...config, theme: { ...config.theme, [key]: e.target.value } })}
                  className="h-10 w-full rounded-md border border-[var(--haip-border)] px-3 text-xs"
                />
              </div>
            </label>
          ))}
        </div>
      </section>

      {/* Pricing Rules */}
      <section className="space-y-4 rounded-xl border border-[var(--haip-border)] bg-[var(--haip-card)] p-5">
        <h2 className="text-sm font-semibold">Default Rate Card</h2>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {(
            [
              ["base_daily_rate", "Base Daily Rate (₹)"],
              ["included_km_per_day", "Included KM / Day"],
              ["extra_km_rate", "Extra KM Rate (₹)"],
              ["base_guests", "Included Guests"],
              ["extra_guest_rate_per_day", "Extra Adult / Day (₹)"],
              ["child_rate_per_day", "Child / Day (₹, 0=Free)"],
              ["pet_fee_per_trip", "Pet Fee / Trip (₹, 0=Free)"],
              ["second_driver_rate_per_day", "2nd Driver / Day (₹)"],
              ["gst_percent", "GST %"],
              ["advance_percent", "Advance %"],
            ] as const
          ).map(([key, label]) => (
            <label key={key} className="text-xs font-medium">
              {label}
              <input
                type="number"
                value={config.pricing_rules[key] ?? 0}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    pricing_rules: { ...config.pricing_rules, [key]: Number(e.target.value) || 0 },
                  })
                }
                className="mt-1 h-10 w-full rounded-md border border-[var(--haip-border)] px-3 text-xs tabular-nums"
              />
            </label>
          ))}
          <label className="text-xs font-medium">
            Default KM Mode
            <select
              value={config.pricing_rules.km_mode}
              onChange={(e) =>
                setConfig({
                  ...config,
                  pricing_rules: { ...config.pricing_rules, km_mode: e.target.value as "pooled" | "per_day" },
                })
              }
              className="mt-1 h-10 w-full rounded-md border border-[var(--haip-border)] px-3 text-xs"
            >
              <option value="pooled">Pooled across trip</option>
              <option value="per_day">Per-day cap</option>
            </select>
          </label>
          <label className="text-xs font-medium">
            Origin City
            <input
              value={config.origin_name}
              onChange={(e) => setConfig({ ...config, origin_name: e.target.value })}
              className="mt-1 h-10 w-full rounded-md border border-[var(--haip-border)] px-3 text-xs"
            />
          </label>
        </div>

        {/* Kits */}
        <div>
          <div className="mb-2 flex items-center justify-between">
            <span className="text-xs font-semibold text-[var(--haip-fg-muted)]">Top-Up Kits</span>
            <button
              type="button"
              onClick={() =>
                setConfig({
                  ...config,
                  pricing_rules: {
                    ...config.pricing_rules,
                    kits: [
                      ...config.pricing_rules.kits,
                      { key: `kit-${Date.now()}`, name: "New Kit", description: "", price: 5000, billing: "per_trip" },
                    ],
                  },
                })
              }
              className="inline-flex items-center gap-1 text-xs font-semibold text-primary"
            >
              <Plus className="h-3.5 w-3.5" /> Add Kit
            </button>
          </div>
          <div className="space-y-2">
            {config.pricing_rules.kits.map((kit, idx) => (
              <div key={kit.key} className="grid grid-cols-1 gap-2 rounded-lg border border-[var(--haip-border)] p-3 sm:grid-cols-[1fr_110px_110px_auto]">
                <input
                  value={kit.name}
                  onChange={(e) => {
                    const next = config.pricing_rules.kits.map((k, i) => (i === idx ? { ...k, name: e.target.value } : k));
                    setConfig({ ...config, pricing_rules: { ...config.pricing_rules, kits: next } });
                  }}
                  className="h-9 rounded-md border border-[var(--haip-border)] px-2.5 text-xs font-medium"
                />
                <input
                  type="number"
                  value={kit.price}
                  onChange={(e) => {
                    const next = config.pricing_rules.kits.map((k, i) =>
                      i === idx ? { ...k, price: Number(e.target.value) || 0 } : k
                    );
                    setConfig({ ...config, pricing_rules: { ...config.pricing_rules, kits: next } });
                  }}
                  className="h-9 rounded-md border border-[var(--haip-border)] px-2 text-xs tabular-nums"
                />
                <select
                  value={kit.billing}
                  onChange={(e) => {
                    const next = config.pricing_rules.kits.map((k, i) =>
                      i === idx ? { ...k, billing: e.target.value as "per_trip" | "per_day" } : k
                    );
                    setConfig({ ...config, pricing_rules: { ...config.pricing_rules, kits: next } });
                  }}
                  className="h-9 rounded-md border border-[var(--haip-border)] px-2 text-xs"
                >
                  <option value="per_trip">Per Trip</option>
                  <option value="per_day">Per Day</option>
                </select>
                <button
                  type="button"
                  onClick={() =>
                    setConfig({
                      ...config,
                      pricing_rules: { ...config.pricing_rules, kits: config.pricing_rules.kits.filter((_, i) => i !== idx) },
                    })
                  }
                  className="inline-flex h-9 w-9 items-center justify-center rounded-md border border-[var(--haip-border)] text-red-600"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Contact Footer */}
      <section className="space-y-3 rounded-xl border border-[var(--haip-border)] bg-[var(--haip-card)] p-5">
        <h2 className="text-sm font-semibold">Contact Footer & CTA</h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          {(
            [
              ["company_legal_name", "Legal / Brand Footer"],
              ["phone", "Phone"],
              ["whatsapp", "WhatsApp"],
              ["email", "Email"],
              ["website", "Website"],
              ["cta_label", "CTA Headline"],
            ] as const
          ).map(([key, label]) => (
            <label key={key} className="text-xs font-medium">
              {label}
              <input
                value={config.contact_footer[key]}
                onChange={(e) =>
                  setConfig({ ...config, contact_footer: { ...config.contact_footer, [key]: e.target.value } })
                }
                className="mt-1 h-10 w-full rounded-md border border-[var(--haip-border)] px-3 text-xs"
              />
            </label>
          ))}
        </div>
      </section>

      {/* Curated Circuits */}
      <section className="space-y-3 rounded-xl border border-[var(--haip-border)] bg-[var(--haip-card)] p-5">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold">Curated Circuits ({config.templates.length})</h2>
          <button
            type="button"
            onClick={() =>
              void saveTemplate({
                slug: `circuit-${Date.now().toString().slice(-4)}`,
                name: "New Circuit",
                subtitle: "Curated scenic road trip",
                category: "circuit",
                stops: [],
                default_days: 2,
                days: [],
                stay_type: "partner_estate",
                default_parking_per_night: 0,
                interstate: false,
                default_permits_note: "",
                hero_image_url: "",
                is_active: true,
                sort_order: config.templates.length + 1,
              })
            }
            className="inline-flex h-9 items-center gap-1 rounded-md border border-[var(--haip-border)] px-3 text-xs font-semibold"
          >
            <Plus className="h-3.5 w-3.5" /> Add Circuit
          </button>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {config.templates.map((tpl) => (
            <div key={tpl.id || tpl.slug} className="rounded-lg border border-[var(--haip-border)] p-3.5">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-xs font-semibold">{tpl.name}</div>
                  <div className="text-[11px] text-[var(--haip-fg-muted)]">
                    {tpl.default_days}D · {tpl.stay_type} · {tpl.interstate ? "Inter-State" : "Intra-State"} · Parking {formatINR(tpl.default_parking_per_night)}/n
                  </div>
                </div>
                {tpl.id && (
                  <button
                    type="button"
                    onClick={() => void deleteTemplate(tpl.id)}
                    className="p-1 text-red-600 opacity-70 hover:opacity-100"
                    title="Delete circuit"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
              <p className="mt-1.5 text-[11px] text-[var(--haip-fg-muted)]">{tpl.subtitle}</p>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
