"use client";
// Trip fields, edited in place: tap a value, change it, Enter or leave the field to save (PATCH /inquiries/{id}),
// Escape to cancel. Nights are worked out from the dates. Availability per unit comes with the feed. `bare` = the lead
// page's Stay section layout from the design canvas (Dec 2026): the dates as two stops with the nights between and how far
// away they are, the free units, then the other fields in a compact grid. The card layout (Inbox guest panel) is unchanged.
import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import api from "@/lib/api";
import { cn } from "@/lib/utils";
import { useSegment } from "@/lib/segments";
import { Home, Pencil, Truck } from "@/lib/icons";
import { Card, CardBody, CardHeader, StatusPill } from "@/components/ui/kit";
import { useToast } from "@/components/ui/toast";
import { inr, istDate, nights } from "./format";
import type { LeadDetail, LeadFeed } from "./types";

type Kind = "text" | "date" | "number";
interface Field { key: string; label: string; kind: Kind; wide?: boolean; value: string; display: string; readOnly?: boolean }

export function TripFields({ lead, feed, canEdit, bare }: { lead: LeadDetail; feed?: LeadFeed; canEdit: boolean; bare?: boolean }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const seg = useSegment();
  const booking = seg.booking.One;   // Trip | Stay
  const trip_ = seg.sections.bookingDetail.route;  // route + pickup are trip things: villas and other stays have neither
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const trip = feed?.trip ?? lead.trip ?? {};          // the lead page has the feed; the Inbox panel has only the detail
  const n = nights(lead.check_in, lead.check_out);

  const save = useMutation({
    mutationFn: (patch: Record<string, string | number>) => api.patch(`/inquiries/${lead.inquiry_id}`, patch),
    onSuccess: () => {
      toast({ variant: "success", title: `${booking} details saved` });
      qc.invalidateQueries({ queryKey: ["lead", lead.inquiry_id] });
      qc.invalidateQueries({ queryKey: ["lead-feed", lead.inquiry_id] });
      qc.invalidateQueries({ queryKey: ["lead-detail", lead.inquiry_id] });     // the Inbox guest panel
    },
    onError: (e: unknown) => {
      const d = (e as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail;
      toast({ variant: "error", title: "Not saved", description: typeof d === "string" ? d : "Please try again." });
    },
  });

  const fields: Field[] = [
    ...(trip_ ? [{ key: "route_mentioned", label: "Destination / route", kind: "text", value: trip.route ?? "", display: trip.route || "Add", wide: true } as Field] : []),
    { key: "check_in", label: "Check-in", kind: "date", value: lead.check_in ?? "", display: lead.check_in ? istDate(lead.check_in) : "Add" },
    { key: "check_out", label: "Check-out", kind: "date", value: lead.check_out ?? "", display: lead.check_out ? istDate(lead.check_out) : "Add" },
    { key: "nights", label: "Nights", kind: "text", value: "", display: n == null ? "—" : `${n} night${n === 1 ? "" : "s"}`, readOnly: true },
    { key: "adults", label: "Adults", kind: "number", value: lead.adults ? String(lead.adults) : "", display: lead.adults ? String(lead.adults) : "Add" },
    { key: "children", label: "Children", kind: "number", value: lead.children ? String(lead.children) : "", display: lead.children ? String(lead.children) : "None" },
    ...(trip_ ? [{ key: "pickup", label: "Pickup", kind: "text", value: trip.pickup ?? "", display: trip.pickup || "Add" } as Field] : []),
    { key: "guest_location", label: "Guest location (city)", kind: "text", value: lead.guest_location ?? "", display: lead.guest_location || "Add" },
    { key: "budget", label: "Budget (₹)", kind: "number", value: lead.budget_estimate ? String(lead.budget_estimate) : "",
      display: lead.budget_range_label || (lead.budget_estimate ? inr(lead.budget_estimate) : "Add") },
    { key: "occasion", label: "Occasion", kind: "text", value: lead.occasion ?? "", display: lead.occasion || "Add" },
    { key: "special_requests", label: "Special requests", kind: "text", value: trip.special_requests ?? "", display: trip.special_requests || "Add", wide: true },
  ];

  function commit(f: Field) {
    setEditing(null);
    const v = draft.trim();
    if (v === f.value) return;
    if (f.kind === "date") {
      const ci = f.key === "check_in" ? v : lead.check_in;
      const co = f.key === "check_out" ? v : lead.check_out;
      if (!v) return;
      if (ci && co && co < ci) { toast({ variant: "error", title: "Check-out must be after check-in" }); return; }
    }
    if (f.kind === "number") {
      if (!v) return;
      const num = Number(v);
      if (!Number.isFinite(num) || num < 0) { toast({ variant: "error", title: `${f.label}: enter a number` }); return; }
      save.mutate({ [f.key]: f.key === "budget" ? num : Math.round(num) });
      return;
    }
    save.mutate({ [f.key]: v });
  }

  const vehicles = feed?.availability ?? [];
  const Unit = seg.key === "caravan" ? Truck : Home;
  const edit = (f: Field) => { setDraft(f.value); setEditing(f.key); };
  const input = (f: Field, cls?: string) => (
    <input autoFocus type={f.kind} inputMode={f.kind === "number" ? "numeric" : undefined} value={draft} aria-label={f.label}
      onChange={e => setDraft(e.target.value)} onBlur={() => commit(f)}
      onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); commit(f); } if (e.key === "Escape") setEditing(null); }}
      className={cn("min-h-11 w-full rounded-lg border border-[var(--haip-border-strong)] bg-[var(--haip-card)] px-2.5 text-[16px] text-[var(--haip-fg)]", cls)} />
  );

  if (bare) {
    const byKey = Object.fromEntries(fields.map(f => [f.key, f])) as Record<string, Field>;
    const stop = (f: Field) => {
      const d = f.value ? stopParts(f.value) : null;
      if (editing === f.key) return <span className="w-[150px]">{input(f)}</span>;
      const inner = (
        <span className="flex flex-col leading-tight">
          <strong className={cn("whitespace-nowrap text-[15px] font-semibold", d ? "text-[var(--haip-fg)]" : "text-[var(--haip-fg-subtle)]")}>{d ? d.day : "Add"}</strong>
          <span className="text-[12px] text-[var(--haip-fg-subtle)]">{d ? d.weekday : f.label}</span>
        </span>
      );
      return canEdit ? (
        <button type="button" onClick={() => edit(f)} aria-label={`${f.label}: ${f.display}, edit`}
          className="-mx-1.5 min-h-11 rounded-lg px-1.5 text-left hover:bg-[var(--haip-surface)]">{inner}</button>
      ) : inner;
    };
    const away = lead.check_in ? awayText(lead.check_in, seg.start) : null;
    const grid = [
      ...(lead.property_interest?.length ? [{ key: "unit", label: `Which ${seg.unit.one}`, kind: "text", value: "", display: lead.property_interest.join(", "), readOnly: true } as Field] : []),
      byKey.adults, byKey.children,
      ...(trip_ ? [byKey.route_mentioned, byKey.pickup] : []),
      byKey.budget, byKey.occasion, { ...byKey.guest_location, label: "Guest from" }, byKey.special_requests,
    ];
    return (
      <div className="grid gap-3">
        <div className="grid gap-1.5">
          <span className="text-[12px] font-semibold text-[var(--haip-fg-subtle)]">{cap(seg.start)} → {seg.end}</span>
          <div className="flex min-w-0 flex-wrap items-center gap-2.5">
            {stop(byKey.check_in)}
            <span aria-hidden className="relative flex min-w-11 max-w-[132px] flex-1 items-center justify-center self-stretch">
              <span className="absolute inset-x-0.5 top-1/2 border-t-[1.5px] border-dashed border-[var(--haip-border-strong)]" />
              <span className="absolute left-0 top-[calc(50%-3px)] size-1.5 rounded-full bg-[var(--haip-fg-subtle)]" />
              <span className="absolute right-0 top-[calc(50%-3px)] size-1.5 rounded-full bg-[var(--haip-fg-subtle)]" />
              <span className="relative whitespace-nowrap rounded-full bg-[var(--haip-surface)] px-2 py-0.5 text-[12px] font-semibold text-[var(--haip-fg-2)]">
                {n == null ? "dates?" : `${n} night${n === 1 ? "" : "s"}`}
              </span>
            </span>
            {stop(byKey.check_out)}
          </div>
          {away && <span className="text-[12.5px] font-semibold text-[var(--haip-accent-ink)]">{away}</span>}
        </div>
        {vehicles.length > 0 && (
          <div className="grid gap-1.5">
            <span className="text-[12px] font-semibold text-[var(--haip-fg-subtle)]">Free on these dates</span>
            <span className="flex flex-wrap gap-1.5">
              {vehicles.map(v => (
                <StatusPill key={v.property_id} tone={v.free ? "success" : "danger"}><Unit size={12} aria-hidden /> {v.name} · {v.free ? "free" : "booked"}</StatusPill>
              ))}
            </span>
          </div>
        )}
        <dl className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-x-3.5">
          {grid.map(f => (
            <div key={f.key} className={cn("min-w-0 border-t border-[var(--haip-border)] py-2", f.wide && "col-span-full")}>
              <dt className="text-[12px] font-semibold text-[var(--haip-fg-subtle)]">{f.label}</dt>
              <dd className="mt-0.5">
                {editing === f.key ? input(f, "mt-1") : f.readOnly || !canEdit ? (
                  <span className="block text-[14px] font-semibold leading-snug text-[var(--haip-fg)]">{f.display}</span>
                ) : (
                  <button type="button" onClick={() => edit(f)} aria-label={`${f.label}: ${f.display}, edit`}
                    className="group -mx-1 flex min-h-9 w-[calc(100%+0.5rem)] items-center gap-1.5 rounded-md px-1 text-left hover:bg-[var(--haip-surface)]">
                    <span className={cn("min-w-0 flex-1 break-words text-[14px] leading-snug",
                      f.display === "Add" || f.display === "None" ? "font-medium text-[var(--haip-fg-subtle)]" : "font-semibold text-[var(--haip-fg)]")}>{f.display}</span>
                    <Pencil size={12} className="shrink-0 text-[var(--haip-fg-subtle)] opacity-60 group-hover:opacity-100" aria-hidden />
                  </button>
                )}
              </dd>
            </div>
          ))}
        </dl>
      </div>
    );
  }

  const body = (
      <>
        <dl className="grid grid-cols-2 gap-x-3 gap-y-1">
          {fields.map(f => (
            <div key={f.key} className={cn("min-w-0", f.wide && "col-span-2")}>
              <dt className="pl-2 text-[12px] font-semibold text-[var(--haip-fg-subtle)]">{f.label}</dt>
              <dd>
                {editing === f.key ? (
                  <input autoFocus type={f.kind} inputMode={f.kind === "number" ? "numeric" : undefined} value={draft} aria-label={f.label}
                    onChange={e => setDraft(e.target.value)} onBlur={() => commit(f)}
                    onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); commit(f); } if (e.key === "Escape") setEditing(null); }}
                    className="min-h-11 w-full rounded-lg border border-[var(--haip-border-strong)] bg-[var(--haip-card)] px-2.5 text-[16px] text-[var(--haip-fg)]" />
                ) : f.readOnly || !canEdit ? (
                  <p className="flex min-h-11 items-center px-2 text-[14.5px] font-medium text-[var(--haip-fg)]">{f.display}</p>
                ) : (
                  <button type="button" onClick={() => { setDraft(f.value); setEditing(f.key); }} aria-label={`${f.label}: ${f.display}, edit`}
                    className="group flex min-h-11 w-full items-center justify-between gap-1.5 rounded-lg border border-dashed border-transparent px-2 text-left text-[14.5px] font-medium text-[var(--haip-fg)] hover:border-[var(--haip-border-strong)] hover:bg-[var(--haip-surface)]">
                    <span className={cn("min-w-0 break-words", (f.display === "Add" || f.display === "None") && "text-[var(--haip-fg-subtle)]")}>{f.display}</span>
                    <Pencil size={13} className="shrink-0 text-[var(--haip-fg-subtle)] opacity-50 group-hover:opacity-100" aria-hidden />
                  </button>
                )}
              </dd>
            </div>
          ))}
        </dl>
        {vehicles.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            {vehicles.map(v => (
              <StatusPill key={v.property_id} tone={v.free ? "success" : "danger"}><Unit size={12} aria-hidden /> {v.name} {v.free ? "free" : "booked"}</StatusPill>
            ))}
            <span className="text-[12.5px] text-[var(--haip-fg-subtle)]">for these dates</span>
          </div>
        )}
      </>
  );
  return (
    <Card>
      <CardHeader title={booking} description={canEdit ? "Tap a value to change it" : undefined} />
      <CardBody className="grid gap-3 pt-1">{body}</CardBody>
    </Card>
  );
}

const cap = (w: string) => w.charAt(0).toUpperCase() + w.slice(1);
const DAY = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short" });
const WEEKDAY = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", weekday: "short", year: "numeric" });
const at = (ymd: string) => new Date(`${ymd.slice(0, 10)}T06:30:00Z`);   // noon IST, so the day never shifts

/** "5 Jan" over "Tue, 2027": one stop of the dates. */
export function stopParts(ymd: string): { day: string; weekday: string } | null {
  const d = at(ymd);
  return Number.isNaN(d.getTime()) ? null : { day: DAY.format(d), weekday: WEEKDAY.format(d) };
}

/** "Check-in in 3 weeks" / "Pickup tomorrow" / "Check-in was 4 days ago", counted in IST days. */
export function awayText(ymd: string, start: string, now = Date.now()): string | null {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date(now));
  const days = Math.round((at(ymd).getTime() - at(today).getTime()) / 86_400_000);
  if (!Number.isFinite(days)) return null;
  const s = cap(start);
  if (days === 0) return `${s} today`;
  if (days === 1) return `${s} tomorrow`;
  if (days < 0) return `${s} was ${-days} day${days === -1 ? "" : "s"} ago`;
  if (days < 14) return `${s} in ${days} days`;
  if (days < 60) return `${s} in ${Math.round(days / 7)} weeks`;
  return `${s} in ${Math.round(days / 30)} months`;
}
