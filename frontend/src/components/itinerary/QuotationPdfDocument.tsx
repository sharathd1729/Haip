"use client";
// Client-ready 2-page A4 Quotation PDF layout (matches reference editorial luxury layout).
// Fully dynamic via CSS variables from `config_snapshot.theme` so every tenant renders in its own brand.
import { useEffect } from "react";
import {
  formatINR,
  googleFontsHref,
  themeStyleVars,
  type ItineraryDraft,
} from "@/lib/itinerary";

function ensureFonts(heading?: string, body?: string) {
  if (typeof document === "undefined") return;
  const href = googleFontsHref(heading, body);
  const id = "haip-itinerary-fonts";
  let link = document.getElementById(id) as HTMLLinkElement | null;
  if (!link) {
    link = document.createElement("link");
    link.id = id;
    link.rel = "stylesheet";
    document.head.appendChild(link);
  }
  if (link.href !== href) link.href = href;
}

const STAY_TYPE_LABELS: Record<string, string> = {
  jlr: "Jungle Lodges & Resorts (JLR) / Wildlife Stay",
  partner_estate: "Verified Partner Estate / Waterfront Stay",
  guest_arranged: "Guest-Arranged Private Venue / Property",
  custom: "Custom Overnight Caravan Parking",
};

export function QuotationPdfDocument({
  draft,
  previewScale = false,
}: {
  draft: ItineraryDraft;
  previewScale?: boolean;
}) {
  const cfg = draft.config_snapshot || ({} as ItineraryDraft["config_snapshot"]);
  const theme = cfg.theme || ({} as NonNullable<ItineraryDraft["config_snapshot"]>["theme"]);
  const inclusions = draft.custom_notes?.custom_inclusions_override || cfg.inclusions || {
    vehicle: [],
    crew_and_fuel: [],
    refreshments: [],
    exclusions: [],
  };
  const terms = cfg.terms || {
    booking_confirmation: [],
    cancellation_policy: [],
    stay_policies: {},
    interstate_note: "",
    jlr_note: "",
    negotiable_note: "",
    general_disclaimer: "",
  };
  const footer = cfg.contact_footer || {
    company_legal_name: theme?.brand_name || "",
    phone: "",
    whatsapp: "",
    email: "",
    website: "",
    address: "",
    cta_label: "Reserve Your Journey",
    cta_subtext: "",
  };
  const kitsCatalog = cfg.pricing_rules?.kits || [];
  const selectedKitSet = new Set(draft.selected_kits || []);
  const cq = draft.computed_quote;
  const stayType = draft.custom_notes?.stay_type || "partner_estate";
  const stayNote =
    draft.custom_notes?.stay_parking_note ||
    terms.stay_policies?.[stayType] ||
    "Overnight caravan parking is coordinated with the operations team prior to departure.";
  const bookingTerms = draft.custom_notes?.custom_terms_override?.length
    ? draft.custom_notes.custom_terms_override
    : terms.booking_confirmation || [];
  const cancelTerms = draft.custom_notes?.cancellation_override?.length
    ? draft.custom_notes.cancellation_override
    : terms.cancellation_policy || [];

  useEffect(() => {
    ensureFonts(theme?.heading_font, theme?.body_font);
  }, [theme?.heading_font, theme?.body_font]);

  const monogram = (theme?.brand_name || "R").trim().charAt(0).toUpperCase();
  const pageClass =
    "itinerary-a4-page relative mx-auto w-full max-w-[794px] bg-[var(--it-surface)] text-[var(--it-text)] shadow-sm print:shadow-none print:max-w-none print:m-0";

  return (
    <div
      className={`itinerary-pdf-root mkt-surface ${previewScale ? "space-y-6" : "space-y-8 print:space-y-0"}`}
      style={{
        ...themeStyleVars(theme),
        fontFamily: "var(--it-font-body)",
      }}
    >
      {/* ══════════════════════ PAGE 1 ══════════════════════ */}
      <article
        className={`${pageClass} flex min-h-[1122px] flex-col justify-between overflow-hidden rounded-sm border print:min-h-[296mm] print:rounded-none print:border-0`}
        style={{ borderColor: "var(--it-border)", backgroundColor: "var(--it-surface)" }}
      >
        <div>
          {/* Branded Header */}
          <header
            className="flex items-center justify-between px-8 py-6 text-white"
            style={{ backgroundColor: "var(--it-primary)" }}
          >
            <div className="flex items-center gap-3.5">
              {theme?.logo_url ? (
                <>
                  <img
                    src={theme.logo_url}
                    alt={`${theme.brand_name || "Brand"}${theme.tagline ? ` — ${theme.tagline}` : ""}`}
                    className="h-14 w-auto max-w-[160px] object-contain"
                  />
                  <h1 className="sr-only">{theme.brand_name || "Private Retreat"}</h1>
                </>
              ) : (
                <>
                  <div
                    className="flex h-11 w-11 items-center justify-center rounded-sm border text-xl font-semibold"
                    style={{
                      borderColor: "var(--it-accent)",
                      color: "var(--it-accent)",
                      fontFamily: "var(--it-font-heading)",
                    }}
                  >
                    {monogram}
                  </div>
                  <div>
                    <h1
                      className="text-2xl font-semibold tracking-wide"
                      style={{ fontFamily: "var(--it-font-heading)", color: "#FFFFFF" }}
                    >
                      {theme?.brand_name || "Private Retreat"}
                    </h1>
                    {theme?.tagline && (
                      <p className="text-[10px] uppercase tracking-[0.22em]" style={{ color: "var(--it-accent)" }}>
                        {theme.tagline}
                      </p>
                    )}
                  </div>
                </>
              )}
            </div>
            <div className="text-right">
              <div className="text-[10px] uppercase tracking-[0.22em] text-white/70">Itinerary & Quotation</div>
              <div className="mt-0.5 text-sm font-medium" style={{ color: "var(--it-accent)" }}>
                {draft.quote_ref || "DRAFT QUOTE"}
              </div>
            </div>
          </header>

          {/* Quotation Meta Bar */}
          <div
            className={`grid grid-cols-2 gap-3 border-b px-8 py-3 text-xs ${
              draft.guest_name?.trim() ? "sm:grid-cols-4" : "sm:grid-cols-3"
            }`}
            style={{
              backgroundColor: "var(--it-bg)",
              borderColor: "var(--it-border)",
            }}
          >
            <div>
              <div className="text-[9px] font-semibold uppercase tracking-[0.16em]" style={{ color: "var(--it-muted)" }}>
                Quote Ref
              </div>
              <div className="mt-0.5 font-semibold">{draft.quote_ref?.trim() || "—"}</div>
            </div>
            {draft.guest_name?.trim() && (
              <div>
                <div className="text-[9px] font-semibold uppercase tracking-[0.16em]" style={{ color: "var(--it-muted)" }}>
                  Prepared For
                </div>
                <div className="mt-0.5 font-semibold">{draft.guest_name.trim()}</div>
              </div>
            )}
            <div>
              <div className="text-[9px] font-semibold uppercase tracking-[0.16em]" style={{ color: "var(--it-muted)" }}>
                Caravan / Vehicle
              </div>
              <div className="mt-0.5 font-semibold">{draft.caravan_name || "Private Retreat Vehicle"}</div>
            </div>
            <div>
              <div className="text-[9px] font-semibold uppercase tracking-[0.16em]" style={{ color: "var(--it-muted)" }}>
                Valid Until
              </div>
              <div className="mt-0.5 font-semibold">{draft.valid_until || "7 Days from issue"}</div>
            </div>
          </div>

          {/* Editorial Hero + Route */}
          <section className="px-8 pb-5 pt-6">
            <div
              className="mb-1.5 inline-block border-b pb-0.5 text-[10px] font-semibold uppercase tracking-[0.2em]"
              style={{ borderColor: "var(--it-accent)", color: "var(--it-accent)" }}
            >
              Curated Private Journey
            </div>
            <h2
              className="text-3xl font-semibold leading-tight"
              style={{ fontFamily: "var(--it-font-heading)", color: "var(--it-primary)" }}
            >
              {draft.title || "Custom Caravan Journey"}
            </h2>
            {draft.subtitle && (
              <p className="mt-1 text-sm" style={{ color: "var(--it-muted)" }}>
                {draft.subtitle}
              </p>
            )}
            {draft.route_label && (
              <p className="mt-2.5 text-xs font-medium tracking-wide" style={{ color: "var(--it-text)" }}>
                {draft.route_label}
              </p>
            )}
            {(draft.custom_notes?.pickup_location || draft.custom_notes?.return_note) && (
              <div className="mt-2 flex flex-wrap gap-4 text-[11px]" style={{ color: "var(--it-muted)" }}>
                {draft.custom_notes?.pickup_location && (
                  <span><strong style={{ color: "var(--it-primary)" }}>Pickup:</strong> {draft.custom_notes.pickup_location}</span>
                )}
                {draft.custom_notes?.return_note && (
                  <span><strong style={{ color: "var(--it-primary)" }}>Return:</strong> {draft.custom_notes.return_note}</span>
                )}
              </div>
            )}
          </section>

          {/* 5-Column Trip Specs Strip */}
          <section className="px-8 pb-5">
            <div
              className="grid grid-cols-5 divide-x rounded-sm border"
              style={{
                borderColor: "var(--it-border)",
                backgroundColor: "var(--it-bg)",
              }}
            >
              {[
                { label: "Dates", value: draft.departure_date?.trim() || "Flexible / TBC" },
                { label: "Duration", value: `${cq.duration_days}D / ${cq.nights}N` },
                {
                  label: "Travellers",
                  value: [
                    `${cq.guest_count} ${cq.guest_count === 1 ? "Adult" : "Adults"}`,
                    cq.children_count ? `${cq.children_count} ${cq.children_count === 1 ? "Child" : "Kids"}` : null,
                    cq.pet_count ? `${cq.pet_count} ${cq.pet_count === 1 ? "Pet" : "Pets"}` : null,
                  ].filter(Boolean).join(" · "),
                },
                { label: "Est. Distance", value: `${cq.estimated_total_km} km` },
                {
                  label: "Included KM",
                  value: `${cq.included_km_total} km (${cq.km_mode === "pooled" ? "Pooled" : "Daily"})`,
                },
              ].map((spec) => (
                <div key={spec.label} className="px-3 py-3 text-center" style={{ borderColor: "var(--it-border)" }}>
                  <div className="text-[9px] font-semibold uppercase tracking-[0.14em]" style={{ color: "var(--it-muted)" }}>
                    {spec.label}
                  </div>
                  <div className="mt-0.5 text-xs font-semibold" style={{ color: "var(--it-primary)" }}>
                    {spec.value}
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* Proposed Day-by-Day Itinerary Table */}
          <section className="px-8 pb-5">
            <h3
              className="mb-2.5 text-lg font-semibold"
              style={{ fontFamily: "var(--it-font-heading)", color: "var(--it-primary)" }}
            >
              Proposed Day-by-Day Itinerary
            </h3>
            <div className="overflow-hidden rounded-sm border" style={{ borderColor: "var(--it-border)" }}>
              <table className="w-full border-collapse text-left text-[11px]">
                <thead>
                  <tr style={{ backgroundColor: "var(--it-primary)", color: "#FFFFFF" }}>
                    <th className="w-16 px-3 py-2 font-medium uppercase tracking-wider">Day</th>
                    <th className="px-3 py-2 font-medium uppercase tracking-wider">Experience & Route</th>
                    <th className="w-32 px-3 py-2 font-medium uppercase tracking-wider">Overnight</th>
                    <th className="w-16 px-3 py-2 text-right font-medium uppercase tracking-wider">KM</th>
                  </tr>
                </thead>
                <tbody>
                  {(draft.days || []).map((day, idx) => (
                    <tr
                      key={`${day.day_number}-${idx}`}
                      className="border-t align-top"
                      style={{
                        borderColor: "var(--it-border)",
                        backgroundColor: idx % 2 === 1 ? "var(--it-bg)" : "transparent",
                      }}
                    >
                      <td className="px-3 py-2.5 font-semibold" style={{ color: "var(--it-accent)" }}>
                        Day {day.day_number}
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="font-semibold" style={{ color: "var(--it-text)" }}>
                          {day.title}
                        </div>
                        {day.route && (
                          <div className="text-[10px] font-medium" style={{ color: "var(--it-muted)" }}>
                            {day.route}
                          </div>
                        )}
                        <p className="mt-1 leading-relaxed" style={{ color: "var(--it-muted)" }}>
                          {day.description}
                        </p>
                      </td>
                      <td className="px-3 py-2.5 text-[10px]" style={{ color: "var(--it-text)" }}>
                        {day.stay_location || "—"}
                      </td>
                      <td className="px-3 py-2.5 text-right font-medium tabular-nums">
                        {day.km ? `${Math.round(day.km)}` : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* Itemized Quotation Breakdown */}
          <section className="px-8 pb-4">
            <h3
              className="mb-2.5 text-lg font-semibold"
              style={{ fontFamily: "var(--it-font-heading)", color: "var(--it-primary)" }}
            >
              Itemized Quotation
            </h3>
            <div className="overflow-hidden rounded-sm border" style={{ borderColor: "var(--it-border)" }}>
              <table className="w-full border-collapse text-[11px]">
                <tbody>
                  {(cq.line_items || []).map((line) => (
                    <tr key={line.key} className="border-b" style={{ borderColor: "var(--it-border)" }}>
                      <td className="px-3.5 py-2">
                        <div className="font-medium" style={{ color: "var(--it-text)" }}>
                          {line.label}
                        </div>
                        {line.detail && (
                          <div className="text-[10px]" style={{ color: "var(--it-muted)" }}>
                            {line.detail}
                          </div>
                        )}
                      </td>
                      <td className="px-3.5 py-2 text-right font-semibold tabular-nums">
                        {formatINR(line.amount)}
                      </td>
                    </tr>
                  ))}
                  <tr className="border-b" style={{ backgroundColor: "var(--it-bg)", borderColor: "var(--it-border)" }}>
                    <td className="px-3.5 py-2 font-medium" style={{ color: "var(--it-muted)" }}>
                      {cq.gst_mode === "inclusive" ? "Taxable Value (excl. GST)" : "Subtotal (base, before GST)"}
                    </td>
                    <td className="px-3.5 py-2 text-right font-semibold tabular-nums">
                      {formatINR(cq.subtotal)}
                    </td>
                  </tr>
                  <tr className="border-b" style={{ backgroundColor: "var(--it-bg)", borderColor: "var(--it-border)" }}>
                    <td className="px-3.5 py-2 font-medium" style={{ color: "var(--it-muted)" }}>
                      {cq.gst_mode === "inclusive"
                        ? `GST (${cq.gst_percent}%, included in price)`
                        : `GST (${cq.gst_percent}%, added on base)`}
                    </td>
                    <td className="px-3.5 py-2 text-right font-semibold tabular-nums">
                      {formatINR(cq.gst_amount)}
                    </td>
                  </tr>
                  <tr style={{ backgroundColor: "var(--it-primary)", color: "#FFFFFF" }}>
                    <td className="px-3.5 py-3 text-xs font-semibold uppercase tracking-wider">
                      {cq.gst_mode === "inclusive"
                        ? `Total Payable (incl. ${cq.gst_percent}% GST)`
                        : `Total Payable (base + ${cq.gst_percent}% GST)`}
                    </td>
                    <td className="px-3.5 py-3 text-right text-base font-semibold tabular-nums" style={{ color: "var(--it-accent)" }}>
                      {formatINR(cq.total_incl_gst)}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>

            {/* Advance bar */}
            <div
              className="mt-2.5 flex items-center justify-between rounded-sm border px-4 py-2.5 text-xs"
              style={{ borderColor: "var(--it-accent)", backgroundColor: "var(--it-bg)" }}
            >
              <div>
                <span className="font-semibold" style={{ color: "var(--it-primary)" }}>
                  {cq.advance_percent}% Advance to Confirm Dates:
                </span>{" "}
                <span className="font-bold tabular-nums" style={{ color: "var(--it-accent)" }}>
                  {formatINR(cq.advance_amount)}
                </span>
              </div>
              <div style={{ color: "var(--it-muted)" }}>
                Balance before departure: <strong className="tabular-nums">{formatINR(cq.balance_amount)}</strong>
              </div>
            </div>

            {/* Dynamic footnotes */}
            {cq.footnotes?.length > 0 && (
              <div className="mt-3 space-y-1 text-[10px]" style={{ color: "var(--it-muted)" }}>
                {cq.footnotes.map((fn) => (
                  <p key={fn.key}>
                    <strong style={{ color: "var(--it-text)" }}>{fn.label}:</strong> {fn.text}
                  </p>
                ))}
              </div>
            )}
          </section>
        </div>

        {/* Page 1 Footer */}
        <footer
          className="flex items-center justify-between border-t px-8 py-3 text-[10px]"
          style={{ borderColor: "var(--it-border)", color: "var(--it-muted)" }}
        >
          <span>{footer.company_legal_name || theme?.brand_name}</span>
          <span>Page 1 of 2{draft.quote_ref?.trim() ? ` · ${draft.quote_ref.trim()}` : ""}</span>
        </footer>
      </article>

      {/* ══════════════════════ PAGE 2 ══════════════════════ */}
      <article
        className={`${pageClass} itinerary-page-break flex min-h-[1122px] flex-col justify-between overflow-hidden rounded-sm border print:min-h-[296mm] print:rounded-none print:border-0`}
        style={{ borderColor: "var(--it-border)", backgroundColor: "var(--it-surface)" }}
      >
        <div>
          {/* Slim Page 2 Header */}
          <header
            className="flex items-center justify-between border-b-2 px-8 py-4"
            style={{ borderColor: "var(--it-accent)", backgroundColor: "var(--it-bg)" }}
          >
            <span
              className="text-lg font-semibold"
              style={{ fontFamily: "var(--it-font-heading)", color: "var(--it-primary)" }}
            >
              {theme?.brand_name || "Private Retreat"} — Inclusions, Stays & Terms
            </span>
            <span className="text-[11px] font-medium" style={{ color: "var(--it-muted)" }}>
              {draft.quote_ref || "Draft Quotation"}
            </span>
          </header>

          {/* Inclusions (3 Columns) */}
          <section className="px-8 pb-5 pt-6">
            <h3
              className="mb-3 text-xl font-semibold"
              style={{ fontFamily: "var(--it-font-heading)", color: "var(--it-primary)" }}
            >
              What&apos;s Included
            </h3>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              {[
                { title: "The Caravan", items: inclusions.vehicle || [] },
                { title: "Crew & Fuel", items: inclusions.crew_and_fuel || [] },
                { title: "On-Board Refreshments", items: inclusions.refreshments || [] },
              ].map((col) => (
                <div
                  key={col.title}
                  className="rounded-sm border p-4"
                  style={{ borderColor: "var(--it-border)", backgroundColor: "var(--it-bg)" }}
                >
                  <div
                    className="mb-2 border-b pb-1 text-xs font-semibold uppercase tracking-wider"
                    style={{ borderColor: "var(--it-accent)", color: "var(--it-primary)" }}
                  >
                    {col.title}
                  </div>
                  <ul className="space-y-1.5 text-[11px] leading-relaxed" style={{ color: "var(--it-muted)" }}>
                    {col.items.map((item, i) => (
                      <li key={i} className="flex gap-1.5">
                        <span style={{ color: "var(--it-accent)" }}>•</span>
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
            {(inclusions.exclusions || []).length > 0 && (
              <div className="mt-3 text-[10.5px]" style={{ color: "var(--it-muted)" }}>
                <strong style={{ color: "var(--it-text)" }}>Excluded / At Actuals: </strong>
                {(inclusions.exclusions || []).join(" · ")}
              </div>
            )}
          </section>

          {/* Stays & Caravan Parking */}
          <section className="px-8 pb-5">
            <h3
              className="mb-2.5 text-xl font-semibold"
              style={{ fontFamily: "var(--it-font-heading)", color: "var(--it-primary)" }}
            >
              Stays & Caravan Parking
            </h3>
            <div
              className="rounded-sm border-l-4 border p-4 text-xs"
              style={{
                borderColor: "var(--it-border)",
                borderLeftColor: "var(--it-accent)",
                backgroundColor: "var(--it-bg)",
              }}
            >
              <div className="text-[11px] font-semibold uppercase tracking-wider" style={{ color: "var(--it-primary)" }}>
                {STAY_TYPE_LABELS[stayType] || "Stay & Parking Arrangement"}
              </div>
              <p className="mt-1.5 leading-relaxed" style={{ color: "var(--it-muted)" }}>
                {stayNote}
              </p>
            </div>
          </section>

          {/* Optional Top-Up Kits (highlighting selected kits) */}
          {kitsCatalog.length > 0 && (
            <section className="px-8 pb-5">
              <h3
                className="mb-2.5 text-xl font-semibold"
                style={{ fontFamily: "var(--it-font-heading)", color: "var(--it-primary)" }}
              >
                Optional Top-Up Experience Kits
              </h3>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {kitsCatalog.map((kit) => {
                  const chosen = selectedKitSet.has(kit.key);
                  return (
                    <div
                      key={kit.key}
                      className="rounded-sm border p-3.5"
                      style={{
                        borderColor: chosen ? "var(--it-accent)" : "var(--it-border)",
                        backgroundColor: chosen ? "var(--it-bg)" : "transparent",
                        borderWidth: chosen ? 2 : 1,
                      }}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="text-xs font-semibold" style={{ color: "var(--it-primary)" }}>
                          {kit.name}
                          {chosen && (
                            <span
                              className="ml-2 rounded-full px-2 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-white"
                              style={{ backgroundColor: "var(--it-accent)" }}
                            >
                              Selected
                            </span>
                          )}
                        </div>
                        <div className="shrink-0 text-xs font-semibold tabular-nums" style={{ color: "var(--it-accent)" }}>
                          {formatINR(kit.price)}
                          <span className="text-[9px] font-normal" style={{ color: "var(--it-muted)" }}>
                            {kit.billing === "per_day" ? "/day" : "/trip"}
                          </span>
                        </div>
                      </div>
                      <p className="mt-1 text-[10.5px] leading-relaxed" style={{ color: "var(--it-muted)" }}>
                        {kit.description}
                      </p>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* Booking Confirmation & Cancellation Terms */}
          <section className="px-8 pb-5">
            <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
              <div>
                <h4
                  className="mb-2 border-b pb-1 text-base font-semibold"
                  style={{ fontFamily: "var(--it-font-heading)", borderColor: "var(--it-border)", color: "var(--it-primary)" }}
                >
                  Booking Confirmation
                </h4>
                <ul className="space-y-1.5 text-[10.5px] leading-relaxed" style={{ color: "var(--it-muted)" }}>
                  {bookingTerms.map((t, i) => (
                    <li key={i} className="flex gap-1.5">
                      <span style={{ color: "var(--it-accent)" }}>{i + 1}.</span>
                      <span>{t}</span>
                    </li>
                  ))}
                </ul>
              </div>
              <div>
                <h4
                  className="mb-2 border-b pb-1 text-base font-semibold"
                  style={{ fontFamily: "var(--it-font-heading)", borderColor: "var(--it-border)", color: "var(--it-primary)" }}
                >
                  Cancellation Policy
                </h4>
                <ul className="space-y-1.5 text-[10.5px] leading-relaxed" style={{ color: "var(--it-muted)" }}>
                  {cancelTerms.map((t, i) => (
                    <li key={i} className="flex gap-1.5">
                      <span style={{ color: "var(--it-accent)" }}>•</span>
                      <span>{t}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
            {(terms.general_disclaimer || draft.custom_notes?.footer_note) && (
              <p className="mt-4 text-[10px] italic" style={{ color: "var(--it-muted)" }}>
                {draft.custom_notes?.footer_note || terms.general_disclaimer}
              </p>
            )}
          </section>
        </div>

        {/* Reserve CTA Footer */}
        <div>
          <section
            className="mx-8 mb-5 flex flex-col items-start justify-between gap-4 rounded-sm px-6 py-5 text-white sm:flex-row sm:items-center"
            style={{ backgroundColor: "var(--it-primary)" }}
          >
            <div>
              <div className="text-[10px] uppercase tracking-[0.2em]" style={{ color: "var(--it-accent)" }}>
                Ready to depart?
              </div>
              <div className="mt-0.5 text-xl font-semibold" style={{ fontFamily: "var(--it-font-heading)" }}>
                {footer.cta_label || "Reserve Your Journey"}
              </div>
              {footer.cta_subtext && <p className="mt-0.5 text-[11px] text-white/75">{footer.cta_subtext}</p>}
            </div>
            <div className="space-y-0.5 text-left text-[11px] sm:text-right">
              {footer.phone && <div className="font-semibold" style={{ color: "var(--it-accent)" }}>{footer.phone}</div>}
              {footer.email && <div className="text-white/85">{footer.email}</div>}
              {footer.website && <div className="text-white/70">{footer.website.replace(/^https?:\/\//, "")}</div>}
            </div>
          </section>
          <footer
            className="flex items-center justify-between border-t px-8 py-3 text-[10px]"
            style={{ borderColor: "var(--it-border)", color: "var(--it-muted)" }}
          >
            <span>{footer.address || footer.company_legal_name || theme?.brand_name}</span>
            <span>Page 2 of 2 · {draft.quote_ref || "Draft"}</span>
          </footer>
        </div>
      </article>
    </div>
  );
}
