"use client";
// Site Settings panel inside PuckDesignStudio (HAIP chrome).
// Controls Global Header/Footer (rendered on every page) AND Booking Engine / Channel Manager connection.
import type { BookingProvider, SiteIdentityConfig } from "@/site-blocks/design/tokens";

const PROVIDERS: { key: BookingProvider; label: string; hint: string }[] = [
  { key: "rentalwise", label: "Rentalwise", hint: "https://booking.rentalwise.com/…" },
  { key: "beds24", label: "Beds24", hint: "https://beds24.com/booking2.php?…" },
  { key: "cloudbeds", label: "Cloudbeds", hint: "https://hotels.cloudbeds.com/reservation/…" },
  { key: "staah", label: "STAAH", hint: "https://www.staah.net/be/indexpackdetail?…" },
  { key: "custom", label: "Custom URL", hint: "https://book.yourproperty.com" },
];

interface SiteSettingsPanelProps {
  siteConfig: SiteIdentityConfig;
  onChange: (next: SiteIdentityConfig) => void;
}

export function SiteSettingsPanel({ siteConfig, onChange }: SiteSettingsPanelProps) {
  const booking = siteConfig.bookingEngine || { mode: "haip_native" as const };
  const footer = siteConfig.globalFooter || { tagline: siteConfig.tagline, ctaLabel: "Chat on WhatsApp", showPolicies: true };

  const patchContact = (key: keyof SiteIdentityConfig["contact"], val: string) =>
    onChange({ ...siteConfig, contact: { ...siteConfig.contact, [key]: val } });

  return (
    <div className="flex h-full flex-col gap-5 overflow-y-auto bg-[var(--haip-card)] p-4 text-sm text-[var(--haip-fg)]">
      <div>
        <h2 className="text-base font-semibold tracking-tight">Site Settings</h2>
        <p className="text-xs text-[var(--haip-fg-muted)]">
          Global Header, Global Footer, and Booking Engine routing across every page.
        </p>
      </div>

      {/* Booking Engine / Channel Manager Connection */}
      <fieldset className="grid gap-2.5 rounded-xl border border-[var(--haip-border)] bg-[var(--haip-surface)] p-3">
        <legend className="text-[11px] font-semibold uppercase tracking-wider text-[var(--haip-fg-muted)]">
          Booking Engine
        </legend>
        <div className="grid grid-cols-2 gap-1.5">
          {(
            [
              ["haip_native", "HAIP Native"],
              ["external", "External / CM"],
            ] as const
          ).map(([mode, label]) => (
            <button
              key={mode}
              type="button"
              aria-pressed={booking.mode === mode}
              onClick={() =>
                onChange({
                  ...siteConfig,
                  bookingEngine: { ...booking, mode },
                })
              }
              className={`min-h-9 rounded-lg border text-xs font-semibold ${
                booking.mode === mode
                  ? "border-[var(--primary)] bg-[var(--haip-primary-tint)]"
                  : "border-[var(--haip-border)] bg-[var(--haip-card)]"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {booking.mode === "haip_native" ? (
          <p className="text-[11px] leading-snug text-[var(--haip-fg-muted)]">
            StickyBookingBar and hero CTAs connect directly to HAIP availability, rates &amp; WhatsApp concierge.
          </p>
        ) : (
          <div className="grid gap-2 pt-1">
            <label className="grid gap-1">
              <span className="text-xs font-semibold">Channel manager / engine</span>
              <select
                value={booking.provider || "rentalwise"}
                onChange={e =>
                  onChange({
                    ...siteConfig,
                    bookingEngine: { ...booking, provider: e.target.value as BookingProvider },
                  })
                }
                className="h-9 rounded-lg border border-[var(--haip-border)] bg-[var(--haip-card)] px-2 text-xs"
              >
                {PROVIDERS.map(p => (
                  <option key={p.key} value={p.key}>
                    {p.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="grid gap-1">
              <span className="text-xs font-semibold">External booking URL</span>
              <input
                type="url"
                value={booking.externalUrl || ""}
                onChange={e =>
                  onChange({
                    ...siteConfig,
                    bookingEngine: { ...booking, externalUrl: e.target.value },
                  })
                }
                placeholder={PROVIDERS.find(p => p.key === (booking.provider || "rentalwise"))?.hint}
                className="h-9 rounded-lg border border-[var(--haip-border)] bg-[var(--haip-card)] px-2.5 text-xs"
              />
            </label>
            <label className="grid gap-1">
              <span className="text-xs font-semibold">Optional embed snippet</span>
              <textarea
                rows={2}
                value={booking.embedCode || ""}
                onChange={e =>
                  onChange({
                    ...siteConfig,
                    bookingEngine: { ...booking, embedCode: e.target.value },
                  })
                }
                placeholder="<script src=...></script>"
                className="rounded-lg border border-[var(--haip-border)] bg-[var(--haip-card)] p-2 font-mono text-[10.5px]"
              />
            </label>
          </div>
        )}
      </fieldset>

      {/* Global Header */}
      <fieldset className="grid gap-2.5">
        <legend className="text-[11px] font-semibold uppercase tracking-wider text-[var(--haip-fg-muted)]">
          Global Header
        </legend>
        <label className="grid gap-1">
          <span className="text-xs font-semibold">Site brand name</span>
          <input
            value={siteConfig.name}
            onChange={e => onChange({ ...siteConfig, name: e.target.value })}
            className="h-9 rounded-lg border border-[var(--haip-border)] bg-[var(--haip-surface)] px-2.5 text-xs"
          />
        </label>
        <label className="grid gap-1">
          <span className="text-xs font-semibold">Header CTA button text</span>
          <input
            value={siteConfig.headerCtaLabel || ""}
            onChange={e => onChange({ ...siteConfig, headerCtaLabel: e.target.value })}
            placeholder={booking.mode === "external" ? "Book now" : "Enquire"}
            className="h-9 rounded-lg border border-[var(--haip-border)] bg-[var(--haip-surface)] px-2.5 text-xs"
          />
        </label>
      </fieldset>

      {/* Global Footer (auto-rendered on every page) */}
      <fieldset className="grid gap-2.5">
        <legend className="text-[11px] font-semibold uppercase tracking-wider text-[var(--haip-fg-muted)]">
          Global Footer (every page)
        </legend>
        <label className="grid gap-1">
          <span className="text-xs font-semibold">Footer tagline</span>
          <textarea
            rows={2}
            value={footer.tagline ?? siteConfig.tagline}
            onChange={e => onChange({ ...siteConfig, globalFooter: { ...footer, tagline: e.target.value } })}
            className="rounded-lg border border-[var(--haip-border)] bg-[var(--haip-surface)] p-2 text-xs"
          />
        </label>
        <label className="grid gap-1">
          <span className="text-xs font-semibold">WhatsApp CTA label</span>
          <input
            value={footer.ctaLabel || ""}
            onChange={e => onChange({ ...siteConfig, globalFooter: { ...footer, ctaLabel: e.target.value } })}
            placeholder="Chat on WhatsApp"
            className="h-9 rounded-lg border border-[var(--haip-border)] bg-[var(--haip-surface)] px-2.5 text-xs"
          />
        </label>
        <label className="flex items-center gap-2 text-xs">
          <input
            type="checkbox"
            checked={footer.showPolicies !== false}
            onChange={e => onChange({ ...siteConfig, globalFooter: { ...footer, showPolicies: e.target.checked } })}
            className="accent-[var(--primary)]"
          />
          Show Policies &amp; Terms link
        </label>
      </fieldset>

      {/* Contact Info */}
      <fieldset className="grid gap-2.5">
        <legend className="text-[11px] font-semibold uppercase tracking-wider text-[var(--haip-fg-muted)]">
          Contact &amp; Address
        </legend>
        {(
          [
            ["whatsapp", "WhatsApp number"],
            ["phone", "Phone number"],
            ["email", "Email"],
            ["address", "Address"],
          ] as const
        ).map(([k, label]) => (
          <label key={k} className="grid gap-1">
            <span className="text-xs font-semibold">{label}</span>
            <input
              value={siteConfig.contact[k] || ""}
              onChange={e => patchContact(k, e.target.value)}
              className="h-9 rounded-lg border border-[var(--haip-border)] bg-[var(--haip-surface)] px-2.5 text-xs"
            />
          </label>
        ))}
      </fieldset>
    </div>
  );
}
