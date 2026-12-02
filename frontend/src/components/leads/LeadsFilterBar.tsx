"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Calendar, X } from "@/lib/icons";
import api from "@/lib/api";
import { cn } from "@/lib/utils";
import { MobileFilterSheet, MobileFilterTrigger } from "@/components/ui/MobileFilterSheet";

export interface LeadsFilters {
  source?: string;
  occasion?: string;
  assigned_to?: string;
  property_id?: string;
  enquiry_date_preset?: string;
  // Backend already accepts these as raw ISO strings, spread verbatim as
  // query params by fetchStageLeads (leads.py's date_from/date_to params
  // -- named bare, unlike checkin_date_from/to's prefixed names below,
  // because that's the existing backend contract) -- only the "custom"
  // preset option and these two date inputs were missing on the frontend.
  date_from?: string;
  date_to?: string;
  checkin_date_preset?: string;
  checkin_date_from?: string;
  checkin_date_to?: string;
  booked_date_from?: string;
  booked_date_to?: string;
  // "moved" = leads whose current stage the lead autopilot set (GET /leads?autopilot=moved)
  autopilot?: string;
  // CRM reporting (22 Oct 2026): guest | b2b | partner; paid | organic | unknown (GET /leads?lead_type=&came_from=)
  lead_type?: string;
  came_from?: string;
  // valid | invalid (a person's review, else the workspace's valid-lead rule) | not_reviewed (GET /leads?validity=)
  validity?: string;
  // one AI lead tag (services/lead_tags.py vocabulary, GET /leads/tags): GET /leads?tag=
  tag?: string;
  // unset = real leads only (shared a phone, not a business); "all" = every enquiry incl. plain DMs (GET /leads?people=)
  people?: string;
}

type TagGroups = { groups: { label: string; tags: string[] }[] };

/** AI tag filter: the vocabulary comes from the backend so the list never drifts from what the AI may write. */
function TagSelect({ value, onChange, className }: { value?: string; onChange: (v: string) => void; className?: string }) {
  const { data } = useQuery<TagGroups>({
    queryKey: ["lead-tag-vocabulary"],
    queryFn: () => api.get("/leads/tags").then(r => r.data),
    staleTime: 60 * 60_000,
  });
  return (
    <select
      aria-label="Tag"
      className={cn("text-[11px] rounded-lg px-2 py-1 flex-shrink-0", className)}
      style={{ background: "var(--haip-card)", border: "1px solid var(--haip-border)", color: "var(--haip-fg)" }}
      value={value ?? ""}
      onChange={e => onChange(e.target.value)}
    >
      <option value="">Tag</option>
      {(data?.groups ?? []).map(g => (
        <optgroup key={g.label} label={g.label}>
          {g.tags.map(t => <option key={t} value={t}>{t}</option>)}
        </optgroup>
      ))}
    </select>
  );
}

const ENQUIRY_PRESETS = [
  { value: "", label: "Any time" },
  { value: "today", label: "Today" },
  { value: "yesterday", label: "Yesterday" },
  { value: "last_7d", label: "Last 7 days" },
  { value: "last_14d", label: "Last 14 days" },
  { value: "this_month", label: "This month" },
  { value: "last_month", label: "Last month" },
  { value: "custom", label: "Custom range…" },
];

const CHECKIN_PRESETS = [
  { value: "", label: "Any dates" },
  { value: "next_7d", label: "Next 7 days" },
  { value: "next_14d", label: "Next 14 days" },
  { value: "last_7d", label: "Last 7 days" },
  { value: "last_14d", label: "Last 14 days" },
];

const SOURCE_OPTIONS = [
  "wa_direct", "click_to_wa", "meta_ig", "organic_call", "inbound_call", "outbound_call", "phone",
  "ota_airbnb", "ota_booking", "ota_vrbo", "ota_mmt", "ota_goibibo",
  "channel_manager", "walk_in", "web_chat", "website", "referral", "email",
];

function Select({
  value, onChange, options, placeholder, className,
}: {
  value: string | undefined;
  onChange: (v: string) => void;
  options: { value: string; label: string }[];
  placeholder: string;
  className?: string;
}) {
  return (
    <select
      className={cn("text-[11px] rounded-lg px-2 py-1 flex-shrink-0", className)}
      style={{ background: "var(--haip-card)", border: "1px solid var(--haip-border)", color: "var(--haip-fg)" }}
      value={value ?? ""}
      onChange={e => onChange(e.target.value)}
    >
      <option value="">{placeholder}</option>
      {options.map(o => (
        <option key={o.value} value={o.value}>{o.label}</option>
      ))}
    </select>
  );
}

function DateField({
  label, value, onChange, className,
}: {
  label: string;
  value: string | undefined;
  onChange: (v: string) => void;
  className?: string;
}) {
  return (
    <label className={cn("flex items-center gap-1.5 text-[11px] flex-shrink-0", className)} style={{ color: "var(--haip-fg-subtle)" }}>
      {label}
      <input
        type="date"
        value={value ?? ""}
        onChange={e => onChange(e.target.value)}
        className="text-[11px] rounded-lg px-1.5 py-1"
        style={{ background: "var(--haip-card)", border: "1px solid var(--haip-border)", color: "var(--haip-fg)" }}
      />
    </label>
  );
}

// ─── Shared control set, rendered inline on desktop and stacked inside the
// mobile bottom sheet — same state, two layouts, so there's exactly one
// place these controls are defined. ────────────────────────────────────────

export function FilterControls({
  filters, set, clearAll, activeCount, users, properties, layout,
}: {
  filters: LeadsFilters;
  set: (patch: Partial<LeadsFilters>) => void;
  clearAll: () => void;
  activeCount: number;
  users: { id: string; name: string }[];
  properties: { id: string; name: string }[];
  layout: "row" | "column";
}) {
  const wrapCls = layout === "row"
    ? "flex items-center gap-2 flex-wrap"
    : "flex flex-col gap-2.5";
  const fieldCls = layout === "column" ? "w-full" : undefined;

  return (
    <div className={wrapCls}>
      <div className={cn("flex items-center gap-1", fieldCls)}>
        <Calendar size={11} style={{ color: "var(--haip-fg-subtle)" }} />
        <Select
          value={filters.enquiry_date_preset}
          onChange={v => set({
            enquiry_date_preset: v || undefined,
            ...(v !== "custom" ? { date_from: undefined, date_to: undefined } : {}),
          })}
          options={ENQUIRY_PRESETS.filter(p => p.value)}
          placeholder="Enquiry date"
          className={fieldCls}
        />
      </div>

      {filters.enquiry_date_preset === "custom" && (
        <div className={cn("flex items-center gap-2", layout === "column" && "flex-col items-start gap-1.5")}>
          <DateField label="From" value={filters.date_from} onChange={v => set({ date_from: v || undefined })} className={fieldCls} />
          <DateField label="To" value={filters.date_to} onChange={v => set({ date_to: v || undefined })} className={fieldCls} />
        </div>
      )}

      <Select
        value={filters.checkin_date_preset}
        onChange={v => set({ checkin_date_preset: v || undefined, checkin_date_from: undefined, checkin_date_to: undefined })}
        options={CHECKIN_PRESETS.filter(p => p.value)}
        placeholder="Check-in date"
        className={fieldCls}
      />

      <Select
        value={filters.source}
        onChange={v => set({ source: v || undefined })}
        options={SOURCE_OPTIONS.map(s => ({ value: s, label: s.replace(/_/g, " ") }))}
        placeholder="Source"
        className={fieldCls}
      />

      <Select
        value={filters.people}
        onChange={v => set({ people: v || undefined })}
        options={[{ value: "all", label: "All contacts and DMs" }]}
        placeholder="Leads only"
        className={fieldCls}
      />

      <Select
        value={filters.lead_type}
        onChange={v => set({ lead_type: v || undefined })}
        options={[{ value: "guest", label: "Guests" }, { value: "b2b", label: "B2B / trade" }, { value: "partner", label: "Partners" }, { value: "vendor", label: "Businesses" }]}
        placeholder="Type"
        className={fieldCls}
      />

      <Select
        value={filters.validity}
        onChange={v => set({ validity: v || undefined })}
        options={[{ value: "valid", label: "Valid" }, { value: "invalid", label: "Invalid" }, { value: "not_reviewed", label: "Not reviewed" }]}
        placeholder="Valid?"
        className={fieldCls}
      />

      <TagSelect value={filters.tag} onChange={v => set({ tag: v || undefined })} className={fieldCls} />

      <Select
        value={filters.came_from}
        onChange={v => set({ came_from: v || undefined })}
        options={[{ value: "paid", label: "Came from: Paid ad" }, { value: "organic", label: "Came from: Organic" }, { value: "unknown", label: "Came from: Unknown" }]}
        placeholder="Came from"
        className={fieldCls}
      />

      <Select
        value={filters.autopilot}
        onChange={v => set({ autopilot: v || undefined })}
        options={[{ value: "moved", label: "Moved by autopilot" }]}
        placeholder="Autopilot"
        className={fieldCls}
      />

      <Select
        value={filters.assigned_to}
        onChange={v => set({ assigned_to: v || undefined })}
        options={[{ value: "unassigned", label: "Unassigned" }, ...users.map(u => ({ value: u.id, label: u.name }))]}
        placeholder="Assigned to"
        className={fieldCls}
      />

      <Select
        value={filters.property_id}
        onChange={v => set({ property_id: v || undefined })}
        options={properties.map(p => ({ value: p.id, label: p.name }))}
        placeholder="Property"
        className={fieldCls}
      />

      <input
        className={cn("text-[11px] rounded-lg px-2 py-1 flex-shrink-0", layout === "row" ? "w-28" : "w-full")}
        style={{ background: "var(--haip-card)", border: "1px solid var(--haip-border)", color: "var(--haip-fg)" }}
        placeholder="Occasion…"
        value={filters.occasion ?? ""}
        onChange={e => set({ occasion: e.target.value || undefined })}
      />

      {activeCount > 0 && (
        <button
          onClick={clearAll}
          className="flex items-center gap-1 text-[11px] flex-shrink-0"
          style={{ color: "var(--haip-fg-subtle)" }}
        >
          <X size={11} /> Clear
        </button>
      )}
    </div>
  );
}

/** Number of filters in use, for a "Filters (2)" trigger outside this bar. */
export function activeFilterCount(filters: LeadsFilters): number {
  return Object.values(filters).filter(Boolean).length;
}

/** `desktopOpen`: the page owns the desktop "Filters" trigger (it sits in the stage row), so on desktop this bar only shows
 *  its controls while open and takes no row of its own otherwise. Phones keep their own trigger and bottom sheet. */
export function LeadsFilterBar({
  filters, onChange, desktopOpen,
}: {
  filters: LeadsFilters;
  onChange: (f: LeadsFilters) => void;
  desktopOpen: boolean;
}) {
  const [sheetOpen, setSheetOpen] = useState(false);

  const { data: users = [] } = useQuery<{ id: string; name: string }[]>({
    queryKey: ["users-lite"],
    // /users is owner/manager-only and 403s for every other role, which
    // silently emptied this dropdown -- /users/lite is name-only but open
    // to any authenticated role.
    queryFn: () => api.get("/users/lite").then(r => r.data),
    staleTime: 5 * 60_000,
  });
  const { data: properties = [] } = useQuery<{ id: string; name: string }[]>({
    queryKey: ["properties-lite"],
    queryFn: () => api.get("/properties").then(r => r.data),
    staleTime: 5 * 60_000,
  });

  const activeCount = activeFilterCount(filters);

  function set(patch: Partial<LeadsFilters>) {
    onChange({ ...filters, ...patch });
  }

  function clearAll() {
    onChange({});
  }

  return (
    <>
      {/* Desktop: the controls, only while the page's Filters trigger has them open */}
      {desktopOpen && (
        <div className="hidden md:flex items-center gap-2 px-4 py-2 flex-wrap" style={{ borderBottom: "1px solid var(--haip-border)" }}>
          <FilterControls filters={filters} set={set} clearAll={clearAll} activeCount={activeCount} users={users} properties={properties} layout="row" />
        </div>
      )}

      {/* Mobile: compact trigger, controls live in a bottom sheet instead of
          wrapping across several lines inline. */}
      <div className="md:hidden px-3 py-1" style={{ borderBottom: "1px solid var(--haip-border)" }}>
        <MobileFilterTrigger onClick={() => setSheetOpen(true)} hasActiveFilters={activeCount > 0} />
      </div>
      <MobileFilterSheet open={sheetOpen} onOpenChange={setSheetOpen} hasActiveFilters={activeCount > 0}>
        <FilterControls filters={filters} set={set} clearAll={clearAll} activeCount={activeCount} users={users} properties={properties} layout="column" />
      </MobileFilterSheet>
    </>
  );
}
