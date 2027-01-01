// Hand-written types, deterministic client-side pricing mirror, and API helpers
// for the multi-tenant Self-Service Itinerary & Structured Quotation Builder.

import api, { API_ROOT } from "@/lib/api";

export type KmMode = "pooled" | "per_day";
export type StayType = "jlr" | "partner_estate" | "guest_arranged" | "custom";
export type QuoteStatus = "draft" | "shared" | "requested" | "booked";
export type KitBilling = "per_trip" | "per_day";

export interface ThemeConfig {
  brand_name: string;
  tagline: string;
  logo_url: string;
  primary_color: string;
  accent_color: string;
  background_color: string;
  surface_color: string;
  text_color: string;
  muted_text_color: string;
  border_color: string;
  heading_font: string;
  body_font: string;
}

export interface KitItem {
  key: string;
  name: string;
  description: string;
  price: number;
  billing: KitBilling;
  badge?: string | null;
}

export interface CaravanItem {
  key: string;
  name: string;
  tagline: string;
  description: string;
  max_guests: number;
  sleeping_capacity: number;
  theme_hint: string;
  image_url: string;
  highlights: string[];
}

export interface PricingRulesConfig {
  currency: string;
  base_daily_rate: number;
  included_km_per_day: number;
  extra_km_rate: number;
  base_guests: number;
  extra_guest_rate_per_day: number;
  child_rate_per_day?: number;
  pet_fee_per_trip?: number;
  second_driver_rate_per_day: number;
  gst_percent: number;
  advance_percent: number;
  km_mode: KmMode;
  default_validity_days: number;
  kits: KitItem[];
}

export interface InclusionsSection {
  vehicle: string[];
  crew_and_fuel: string[];
  refreshments: string[];
  exclusions: string[];
}

export interface TermsConfig {
  booking_confirmation: string[];
  cancellation_policy: string[];
  stay_policies: Record<string, string>;
  interstate_note: string;
  jlr_note: string;
  negotiable_note: string;
  general_disclaimer: string;
}

export interface ContactFooterConfig {
  company_legal_name: string;
  phone: string;
  whatsapp: string;
  email: string;
  website: string;
  address: string;
  cta_label: string;
  cta_subtext: string;
}

export interface RouteStop {
  name: string;
  lat?: number | null;
  lng?: number | null;
  overnight?: boolean;
  notes?: string;
}

export interface DayPlan {
  day_number: number;
  title: string;
  route: string;
  description: string;
  highlights: string[];
  stay_location: string;
  km: number;
  drive_hours?: number | null;
  rate_override?: number | null;
  parking_cost: number;
  meals_note: string;
}

export interface CustomAddonItem {
  key: string;
  name: string;
  amount: number;
  billing: KitBilling;
  note?: string;
}

export interface PricingOverrides {
  pricing_mode?: "itemized" | "lump_sum";
  lump_sum_amount?: number | null;
  lump_sum_label?: string;
  gst_mode?: "exclusive" | "inclusive";
  custom_addons?: CustomAddonItem[];
  km_mode?: KmMode | null;
  base_daily_rate?: number | null;
  included_km_per_day?: number | null;
  extra_km_rate?: number | null;
  base_guests?: number | null;
  extra_guest_rate_per_day?: number | null;
  child_rate_per_day?: number | null;
  pet_fee_per_trip?: number | null;
  children_count?: number;
  pet_count?: number;
  nights_override?: number | null;
  waive_extra_guest_fee?: boolean;
  gst_percent?: number | null;
  advance_percent?: number | null;
  include_second_driver: boolean;
  second_driver_rate_per_day?: number | null;
  include_parking_estimate: boolean;
  parking_per_night_override?: number | null;
  discount_amount: number;
  discount_label: string;
  day_rates: Record<string, number>;
}

export interface CustomNotes {
  stay_type: StayType;
  stay_parking_note: string;
  interstate_permit: boolean;
  interstate_note: string;
  jlr_applicable: boolean;
  jlr_note: string;
  negotiable_note: string;
  show_negotiable: boolean;
  custom_inclusions_override?: InclusionsSection | null;
  custom_terms_override?: string[] | null;
  cancellation_override?: string[] | null;
  prepared_by: string;
  footer_note: string;
  pickup_location?: string;
  return_note?: string;
  validity_label?: string;
}

export interface QuoteLineItem {
  key: string;
  label: string;
  detail: string;
  amount: number;
}

export interface ComputedQuote {
  currency: string;
  duration_days: number;
  nights: number;
  guest_count: number;
  children_count?: number;
  pet_count?: number;
  waive_extra_guest_fee?: boolean;
  base_guests: number;
  extra_guests: number;
  km_mode: KmMode;
  estimated_total_km: number;
  included_km_per_day: number;
  included_km_total: number;
  extra_km: number;
  base_daily_rate: number;
  extra_km_rate: number;
  extra_guest_rate_per_day: number;
  second_driver_rate_per_day: number;
  has_festive_override: boolean;
  base_total: number;
  extra_guest_amount: number;
  child_amount?: number;
  pet_amount?: number;
  extra_km_amount: number;
  kits_total: number;
  kit_lines: { key: string; name: string; billing: KitBilling; unit_price: number; qty: number; amount: number }[];
  custom_addons_total?: number;
  custom_addon_lines?: { key: string; name: string; billing: KitBilling; unit_price: number; qty: number; amount: number; note?: string }[];
  pricing_mode?: "itemized" | "lump_sum";
  gst_mode?: "exclusive" | "inclusive";
  second_driver_amount: number;
  parking_amount: number;
  discount_amount: number;
  subtotal: number;
  gst_percent: number;
  gst_amount: number;
  total_incl_gst: number;
  advance_percent: number;
  advance_amount: number;
  balance_amount: number;
  line_items: QuoteLineItem[];
  day_breakdown: { day_number: number; rate: number; is_custom: boolean; km: number; included_km: number; extra_km: number }[];
  footnotes: { key: string; label: string; text: string }[];
}

export interface ItineraryTemplate {
  id?: string;
  slug: string;
  name: string;
  subtitle: string;
  category: string;
  stops: RouteStop[];
  default_days: number;
  days: DayPlan[];
  stay_type: StayType;
  default_parking_per_night: number;
  interstate: boolean;
  default_permits_note: string;
  hero_image_url: string;
  is_active: boolean;
  sort_order: number;
}

export interface ItineraryConfig {
  tenant_slug?: string;
  origin_name: string;
  origin_lat: number;
  origin_lng: number;
  theme: ThemeConfig;
  pricing_rules: PricingRulesConfig;
  inclusions: InclusionsSection;
  terms: TermsConfig;
  caravans: CaravanItem[];
  contact_footer: ContactFooterConfig;
  templates: ItineraryTemplate[];
}

export interface ItineraryDraft {
  id?: string;
  inquiry_id?: string | null;
  booking_id?: string | null;
  template_id?: string | null;
  template_slug?: string | null;
  quote_ref?: string;
  share_token?: string;
  valid_until?: string | null;
  guest_name?: string | null;
  guest_phone?: string | null;
  guest_email?: string | null;
  title: string;
  subtitle: string;
  route_label: string;
  departure_date: string;
  duration_days: number;
  guest_count: number;
  caravan_key: string | null;
  caravan_name: string | null;
  stops: RouteStop[];
  route_geometry: { type: string; coordinates: [number, number][] } | null;
  route_source?: string;
  days: DayPlan[];
  selected_kits: string[];
  pricing_overrides: PricingOverrides;
  custom_notes: CustomNotes;
  computed_quote: ComputedQuote;
  config_snapshot: Omit<ItineraryConfig, "templates">;
  edit_history?: { at: string; actor: string; summary: string }[];
  status?: QuoteStatus;
  origin?: string;
  updated_at?: string | null;
}

export interface RouteKmResult {
  source: string;
  road_factor: number;
  total_km: number;
  total_drive_hours: number;
  legs: { from: string; to: string; km: number; drive_hours: number }[];
  resolved_stops: RouteStop[];
  unresolved_stops?: string[];
  geometry: { type: string; coordinates: [number, number][] };
}

export function formatINR(amount: number | null | undefined): string {
  const n = Math.round(Number(amount ?? 0));
  const sign = n < 0 ? "-" : "";
  const s = String(Math.abs(n));
  if (s.length <= 3) return `${sign}₹${s}`;
  const last3 = s.slice(-3);
  let rest = s.slice(0, -3);
  const groups: string[] = [];
  while (rest.length > 2) {
    groups.unshift(rest.slice(-2));
    rest = rest.slice(0, -2);
  }
  if (rest) groups.unshift(rest);
  return `${sign}₹${groups.join(",")},${last3}`;
}

export function computeLocalQuote(draft: {
  duration_days: number;
  guest_count: number;
  days: DayPlan[];
  selected_kits: string[];
  pricing_overrides?: Partial<PricingOverrides>;
  custom_notes?: Partial<CustomNotes>;
  config_snapshot?: { pricing_rules?: Partial<PricingRulesConfig>; terms?: Partial<TermsConfig> };
}): ComputedQuote {
  const rules = draft.config_snapshot?.pricing_rules ?? {};
  const terms = draft.config_snapshot?.terms ?? {};
  const ov = draft.pricing_overrides ?? {};
  const notes = draft.custom_notes ?? {};

  const dur = Math.max(1, Math.round(draft.duration_days || draft.days.length || 1));
  const guests = Math.max(1, Math.round(draft.guest_count || 1));

  const baseDailyRate = Number(ov.base_daily_rate ?? rules.base_daily_rate ?? 25000);
  const includedKmPerDay = Number(ov.included_km_per_day ?? rules.included_km_per_day ?? 250);
  const extraKmRate = Number(ov.extra_km_rate ?? rules.extra_km_rate ?? 100);
  const baseGuests = Math.max(1, Number(ov.base_guests ?? rules.base_guests ?? 4));
  const extraGuestRate = Number(ov.extra_guest_rate_per_day ?? rules.extra_guest_rate_per_day ?? 0);
  const childRate = Number(ov.child_rate_per_day ?? rules.child_rate_per_day ?? 0);
  const petFee = Number(ov.pet_fee_per_trip ?? rules.pet_fee_per_trip ?? 0);
  const childrenCount = Math.max(0, Math.round(Number(ov.children_count ?? 0)));
  const petCount = Math.max(0, Math.round(Number(ov.pet_count ?? 0)));
  const waiveExtraGuest = Boolean(ov.waive_extra_guest_fee);
  const secondDriverRate = Number(ov.second_driver_rate_per_day ?? rules.second_driver_rate_per_day ?? 0);
  const gstPercent = Number(ov.gst_percent ?? rules.gst_percent ?? 18);
  const gstMode: "exclusive" | "inclusive" = ov.gst_mode === "inclusive" ? "inclusive" : "exclusive";
  const pricingMode: "itemized" | "lump_sum" = ov.pricing_mode === "lump_sum" ? "lump_sum" : "itemized";
  const lumpSumRaw = ov.lump_sum_amount;
  const advancePercent = Number(ov.advance_percent ?? rules.advance_percent ?? 50);
  const kmMode: KmMode = (ov.km_mode ?? rules.km_mode) === "per_day" ? "per_day" : "pooled";

  const byDay = new Map<number, DayPlan>();
  for (const d of draft.days ?? []) {
    if (d.day_number >= 1) byDay.set(d.day_number, d);
  }

  let baseTotal = 0;
  let hasFestive = false;
  let totalKm = 0;
  let perDayExtraKm = 0;
  const dayBreakdown: ComputedQuote["day_breakdown"] = [];

  for (let dn = 1; dn <= dur; dn++) {
    const dayObj = byDay.get(dn);
    const overrideRaw = dayObj?.rate_override ?? ov.day_rates?.[String(dn)];
    const rate = overrideRaw !== null && overrideRaw !== undefined ? Math.max(0, Number(overrideRaw)) : baseDailyRate;
    const isCustom = overrideRaw !== null && overrideRaw !== undefined && rate !== baseDailyRate;
    if (isCustom) hasFestive = true;
    baseTotal += rate;

    const km = Math.max(0, Number(dayObj?.km ?? 0));
    totalKm += km;
    const dayExtra = kmMode === "per_day" ? Math.max(0, km - includedKmPerDay) : 0;
    perDayExtraKm += dayExtra;
    dayBreakdown.push({ day_number: dn, rate: Math.round(rate), is_custom: isCustom, km, included_km: includedKmPerDay, extra_km: dayExtra });
  }

  const includedKmTotal = includedKmPerDay * dur;
  const extraKm = kmMode === "per_day" ? perDayExtraKm : Math.max(0, totalKm - includedKmTotal);
  const extraKmAmount = Math.round(extraKm * extraKmRate);

  const extraGuests = waiveExtraGuest ? 0 : Math.max(0, guests - baseGuests);
  const extraGuestAmount = Math.round(extraGuests * extraGuestRate * dur);
  const childAmount = Math.round(childrenCount * childRate * dur);
  const petAmount = Math.round(petCount * petFee);

  const catalogKits = new Map<string, KitItem>();
  for (const k of rules.kits ?? []) catalogKits.set(k.key, k);
  const seen = new Set<string>();
  const kitLines: ComputedQuote["kit_lines"] = [];
  let kitsTotal = 0;
  for (const key of draft.selected_kits ?? []) {
    if (seen.has(key) || !catalogKits.has(key)) continue;
    seen.add(key);
    const kd = catalogKits.get(key)!;
    const qty = kd.billing === "per_day" ? dur : 1;
    const amount = Math.round(kd.price * qty);
    kitsTotal += amount;
    kitLines.push({ key, name: kd.name, billing: kd.billing, unit_price: kd.price, qty, amount });
  }

  const secondDriverAmount = ov.include_second_driver && secondDriverRate > 0 ? Math.round(secondDriverRate * dur) : 0;
  const nights =
    ov.nights_override !== null && ov.nights_override !== undefined
      ? Math.max(0, Math.round(Number(ov.nights_override)))
      : Math.max(0, dur - 1);
  let parkingAmount = 0;
  if (ov.include_parking_estimate) {
    if (ov.parking_per_night_override !== null && ov.parking_per_night_override !== undefined) {
      parkingAmount = Math.round(Math.max(0, Number(ov.parking_per_night_override)) * (nights || 1));
    } else {
      for (const d of byDay.values()) parkingAmount += Math.max(0, Number(d.parking_cost ?? 0));
      parkingAmount = Math.round(parkingAmount);
    }
  }

  const customAddonLines: NonNullable<ComputedQuote["custom_addon_lines"]> = [];
  let customAddonsTotal = 0;
  for (const ca of ov.custom_addons ?? []) {
    if (!ca.name?.trim()) continue;
    const qty = ca.billing === "per_day" ? dur : 1;
    const amount = Math.round(Math.max(0, Number(ca.amount || 0)) * qty);
    customAddonsTotal += amount;
    customAddonLines.push({
      key: ca.key,
      name: ca.name.trim(),
      billing: ca.billing,
      unit_price: Math.round(Math.max(0, Number(ca.amount || 0))),
      qty,
      amount,
      note: ca.note || "",
    });
  }

  const gross =
    pricingMode === "lump_sum" && lumpSumRaw !== null && lumpSumRaw !== undefined
      ? Math.max(0, Math.round(Number(lumpSumRaw))) + customAddonsTotal
      : Math.round(baseTotal) + extraGuestAmount + childAmount + petAmount + extraKmAmount + kitsTotal + customAddonsTotal + secondDriverAmount + parkingAmount;
  const discount = Math.min(gross, Math.max(0, Math.round(Number(ov.discount_amount ?? 0))));
  const afterDiscount = gross - discount;
  const safeGst = Math.max(0, gstPercent);
  let subtotal: number;
  let gstAmount: number;
  let totalInclGst: number;
  if (gstMode === "inclusive") {
    totalInclGst = afterDiscount;
    subtotal = Math.round(totalInclGst / (1 + safeGst / 100));
    gstAmount = totalInclGst - subtotal;
  } else {
    subtotal = afterDiscount;
    gstAmount = Math.round((subtotal * safeGst) / 100);
    totalInclGst = subtotal + gstAmount;
  }
  const advanceAmount = Math.round((totalInclGst * Math.max(0, Math.min(100, advancePercent))) / 100);
  const balanceAmount = totalInclGst - advanceAmount;

  const lineItems: QuoteLineItem[] = [];
  if (pricingMode === "lump_sum" && lumpSumRaw !== null && lumpSumRaw !== undefined) {
    lineItems.push({
      key: "lump_sum_package",
      label: ov.lump_sum_label || `Custom Package (${dur} ${dur === 1 ? "day" : "days"})`,
      detail: `Agreed package total (${gstMode === "inclusive" ? "incl. GST" : "+ GST"})`,
      amount: Math.max(0, Math.round(Number(lumpSumRaw))),
    });
    for (const cal of customAddonLines) {
      lineItems.push({
        key: `custom_addon_${cal.key}`,
        label: cal.name,
        detail: cal.billing === "per_day" ? `${formatINR(cal.unit_price)} × ${cal.qty} days` : cal.note || "Custom add-on",
        amount: cal.amount,
      });
    }
  } else if (hasFestive) {
    for (const row of dayBreakdown) {
      lineItems.push({
        key: `day_${row.day_number}`,
        label: `Day ${row.day_number} Charter${row.is_custom ? " (Custom / Festive Rate)" : ""}`,
        detail: `Includes ${includedKmPerDay} km & up to ${baseGuests} guests`,
        amount: row.rate,
      });
    }
  } else {
    lineItems.push({
      key: "base_charter",
      label: `Base Caravan Charter (${dur} ${dur === 1 ? "day" : "days"} × ${formatINR(baseDailyRate)})`,
      detail: `Includes ${includedKmPerDay} km/day & up to ${baseGuests} guests`,
      amount: Math.round(baseTotal),
    });
  }
  if (pricingMode !== "lump_sum") {
    if (extraGuests > 0 && extraGuestAmount > 0) {
      lineItems.push({
        key: "extra_guests",
        label: `Extra Adults (${extraGuests} × ${formatINR(extraGuestRate)}/day × ${dur} ${dur === 1 ? "day" : "days"})`,
        detail: `Beyond ${baseGuests} included adults`,
        amount: extraGuestAmount,
      });
    }
    if (childrenCount > 0 && childAmount > 0) {
      lineItems.push({
        key: "children",
        label: `Children (${childrenCount} × ${formatINR(childRate)}/day × ${dur} ${dur === 1 ? "day" : "days"})`,
        detail: "Kids travelling on board",
        amount: childAmount,
      });
    }
    if (petCount > 0 && petAmount > 0) {
      lineItems.push({
        key: "pets",
        label: `Pet Fee (${petCount} × ${formatINR(petFee)})`,
        detail: "Extra deep-cleaning & pet comfort prep",
        amount: petAmount,
      });
    }
    if (extraKmAmount > 0) {
      lineItems.push({
        key: "extra_km",
        label: `Extra Distance (${Math.round(extraKm)} km × ${formatINR(extraKmRate)}/km)`,
        detail: `Est. ${Math.round(totalKm)} km vs ${Math.round(includedKmTotal)} km included (${kmMode === "pooled" ? "pooled across trip" : "calculated per day"})`,
        amount: extraKmAmount,
      });
    }
    for (const kl of kitLines) {
      lineItems.push({
        key: `kit_${kl.key}`,
        label: `Top-Up Kit: ${kl.name}`,
        detail: kl.billing === "per_day" ? `${formatINR(kl.unit_price)} × ${kl.qty} days` : "Flat per trip",
        amount: kl.amount,
      });
    }
    for (const cal of customAddonLines) {
      lineItems.push({
        key: `custom_addon_${cal.key}`,
        label: cal.name,
        detail: cal.billing === "per_day" ? `${formatINR(cal.unit_price)} × ${cal.qty} days` : cal.note || "Custom add-on",
        amount: cal.amount,
      });
    }
    if (secondDriverAmount > 0) {
      lineItems.push({
        key: "second_driver",
        label: `Optional 2nd Driver (${dur} ${dur === 1 ? "day" : "days"} × ${formatINR(secondDriverRate)})`,
        detail: "Recommended for long-haul or night stretches",
        amount: secondDriverAmount,
      });
    }
    if (parkingAmount > 0) {
      lineItems.push({
        key: "parking_estimate",
        label: "Estimated Caravan Parking / Stay Access",
        detail: "Estimated partner/property overnight parking",
        amount: parkingAmount,
      });
    }
  }
  if (discount > 0) {
    lineItems.push({
      key: "discount",
      label: ov.discount_label || "Special Adjustment",
      detail: "Applied before GST",
      amount: -discount,
    });
  }

  const footnotes: ComputedQuote["footnotes"] = [];
  if (notes.jlr_applicable) {
    footnotes.push({ key: "jlr", label: "JLR / Wildlife", text: notes.jlr_note || terms.jlr_note || "JLR safari, meals, and stay tariffs are billed directly at actuals." });
  }
  if (notes.interstate_permit) {
    footnotes.push({ key: "interstate", label: "Inter-State Permit", text: notes.interstate_note || terms.interstate_note || "Inter-state border permits and tolls are payable at actuals." });
  }
  if (notes.show_negotiable) {
    footnotes.push({ key: "negotiable", label: "Flexible Terms", text: notes.negotiable_note || terms.negotiable_note || "Indicative quotation — terms are negotiable upon confirmation." });
  }

  return {
    currency: rules.currency || "INR",
    duration_days: dur,
    nights,
    guest_count: guests,
    children_count: childrenCount,
    pet_count: petCount,
    waive_extra_guest_fee: waiveExtraGuest,
    base_guests: baseGuests,
    extra_guests: extraGuests,
    km_mode: kmMode,
    estimated_total_km: Math.round(totalKm),
    included_km_per_day: Math.round(includedKmPerDay),
    included_km_total: Math.round(includedKmTotal),
    extra_km: Math.round(extraKm),
    base_daily_rate: Math.round(baseDailyRate),
    extra_km_rate: Math.round(extraKmRate),
    extra_guest_rate_per_day: Math.round(extraGuestRate),
    second_driver_rate_per_day: Math.round(secondDriverRate),
    has_festive_override: hasFestive,
    base_total: Math.round(baseTotal),
    extra_guest_amount: extraGuestAmount,
    child_amount: childAmount,
    pet_amount: petAmount,
    extra_km_amount: extraKmAmount,
    kits_total: kitsTotal,
    kit_lines: kitLines,
    custom_addons_total: customAddonsTotal,
    custom_addon_lines: customAddonLines,
    pricing_mode: pricingMode,
    gst_mode: gstMode,
    second_driver_amount: secondDriverAmount,
    parking_amount: parkingAmount,
    discount_amount: discount,
    subtotal,
    gst_percent: gstPercent,
    gst_amount: gstAmount,
    total_incl_gst: totalInclGst,
    advance_percent: advancePercent,
    advance_amount: advanceAmount,
    balance_amount: balanceAmount,
    line_items: lineItems,
    day_breakdown: dayBreakdown,
    footnotes,
  };
}

export function themeStyleVars(theme?: Partial<ThemeConfig>): React.CSSProperties {
  return {
    ["--it-primary" as string]: theme?.primary_color || "#111111",
    ["--it-accent" as string]: theme?.accent_color || "#C5A059",
    ["--it-bg" as string]: theme?.background_color || "#FAF9F6",
    ["--it-surface" as string]: theme?.surface_color || "#FFFFFF",
    ["--it-text" as string]: theme?.text_color || "#1A1A1A",
    ["--it-muted" as string]: theme?.muted_text_color || "#645E52",
    ["--it-border" as string]: theme?.border_color || "#E6DFD1",
    ["--it-font-heading" as string]: `"${theme?.heading_font || "Cormorant Garamond"}", Georgia, serif`,
    ["--it-font-body" as string]: `"${theme?.body_font || "Inter"}", system-ui, -apple-system, sans-serif`,
  };
}

export function googleFontsHref(headingFont?: string, bodyFont?: string): string {
  const families = new Set<string>();
  const h = (headingFont || "Cormorant Garamond").trim();
  const b = (bodyFont || "Inter").trim();
  if (h) families.add(`family=${encodeURIComponent(h)}:wght@400;500;600;700`);
  if (b && b !== h) families.add(`family=${encodeURIComponent(b)}:wght@400;500;600;700`);
  return `https://fonts.googleapis.com/css2?${[...families].join("&")}&display=swap`;
}

export function splitRouteLabel(origin: string, stops: RouteStop[]): string {
  const names = stops.map(s => s.name.trim()).filter(Boolean);
  if (!names.length) return `${origin} Custom Retreat`;
  return `${origin} → ${names.join(" → ")} → ${origin}`;
}

// ── Public API (fetch — no auth header) ───────────────────────────────────────

async function pubFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_ROOT}/api/v1/public/itinerary${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
    cache: "no-store",
  });
  if (!res.ok) {
    let msg = `Request failed (${res.status})`;
    try {
      const data = await res.json();
      msg = typeof data?.detail === "string" ? data.detail : data?.detail?.message || msg;
    } catch { /* keep fallback */ }
    throw new Error(msg);
  }
  return res.json() as Promise<T>;
}

export const publicItineraryApi = {
  getConfig: (tenantSlug: string) => pubFetch<ItineraryConfig>(`/${encodeURIComponent(tenantSlug)}/config`),
  routeKm: (tenantSlug: string, stops: RouteStop[], roundTrip = true) =>
    pubFetch<RouteKmResult>(`/${encodeURIComponent(tenantSlug)}/route-km`, {
      method: "POST",
      body: JSON.stringify({ stops, round_trip: roundTrip }),
    }),
  generate: (tenantSlug: string, payload: Record<string, unknown>) =>
    pubFetch<ItineraryDraft>(`/${encodeURIComponent(tenantSlug)}/generate`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  startPromptEdit: (tenantSlug: string, prompt: string, itinerary: ItineraryDraft) =>
    pubFetch<{ job_id: string; status: string }>(`/${encodeURIComponent(tenantSlug)}/prompt-edit`, {
      method: "POST",
      body: JSON.stringify({ prompt, itinerary }),
    }),
  pollPromptEdit: (tenantSlug: string, jobId: string) =>
    pubFetch<{ job_id: string; status: "pending" | "ready" | "failed"; summary?: string; itinerary?: ItineraryDraft; error?: string }>(
      `/${encodeURIComponent(tenantSlug)}/prompt-edit/${encodeURIComponent(jobId)}`
    ),
  submit: (
    tenantSlug: string,
    payload: { guest_name: string; guest_phone: string; guest_email?: string; notes?: string; itinerary: ItineraryDraft }
  ) =>
    pubFetch<{ status: string; quote_id: string; quote_ref: string; share_token: string; pdf_url: string; inquiry_id?: string; quote: ItineraryDraft }>(
      `/${encodeURIComponent(tenantSlug)}/submit`,
      { method: "POST", body: JSON.stringify(payload) }
    ),
  getShared: (shareToken: string) => pubFetch<ItineraryDraft>(`/share/${encodeURIComponent(shareToken)}`),
};

// ── Authenticated Staff API (axios `api` with JWT) ────────────────────────────

export const staffItineraryApi = {
  getConfig: () => api.get<ItineraryConfig>("/itineraries/config").then(r => r.data),
  updateConfig: (payload: Omit<ItineraryConfig, "templates">) =>
    api.put<ItineraryConfig>("/itineraries/config", payload).then(r => r.data),
  createTemplate: (tpl: ItineraryTemplate) => api.post<ItineraryTemplate>("/itineraries/templates", tpl).then(r => r.data),
  updateTemplate: (id: string, tpl: ItineraryTemplate) =>
    api.put<ItineraryTemplate>(`/itineraries/templates/${id}`, tpl).then(r => r.data),
  deleteTemplate: (id: string) => api.delete(`/itineraries/templates/${id}`).then(r => r.data),
  routeKm: (stops: RouteStop[], roundTrip = true) =>
    api.post<RouteKmResult>("/itineraries/route-km", { stops, round_trip: roundTrip }).then(r => r.data),
  list: (params?: { status?: QuoteStatus; inquiry_id?: string }) =>
    api.get<{ items: ItineraryDraft[]; count: number }>("/itineraries", { params }).then(r => r.data),
  get: (id: string) => api.get<ItineraryDraft>(`/itineraries/${id}`).then(r => r.data),
  create: (payload: Record<string, unknown>) => api.post<ItineraryDraft>("/itineraries", payload).then(r => r.data),
  update: (id: string, payload: Record<string, unknown>) => api.patch<ItineraryDraft>(`/itineraries/${id}`, payload).then(r => r.data),
  remove: (id: string) => api.delete(`/itineraries/${id}`).then(r => r.data),
  startPromptEdit: (id: string, prompt: string) =>
    api.post<{ job_id: string; status: string }>(`/itineraries/${id}/prompt-edit`, { prompt }).then(r => r.data),
  pollPromptEdit: (id: string, jobId: string) =>
    api
      .get<{ job_id: string; status: "pending" | "ready" | "failed"; summary?: string; itinerary?: ItineraryDraft; error?: string }>(
        `/itineraries/${id}/prompt-edit/${jobId}`
      )
      .then(r => r.data),
  sendWhatsapp: (id: string, payload: { phone?: string; message?: string; share_base_url?: string }) =>
    api.post<{ sent: boolean; queued: boolean; pdf_url: string; text: string }>(`/itineraries/${id}/send-whatsapp`, payload).then(r => r.data),
};
