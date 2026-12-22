"use client";
// Reports > Lead check (GET /lead-check, backend lead_check.overview; owner 22 Dec 2026, canvas board "Lead check"). Everybody who
// called or wrote in a month, each person once, and what HAIP decided: a lead, not a guest, a missed call, or not clear yet.
// Nothing here waits for approval. "Change" = PUT /leads/{id}/contact-type. Private calls never show their words (server rule).
import { useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import api from "@/lib/api";
import { cn } from "@/lib/utils";
import { useToast } from "@/components/ui/toast";
import { Drawer, EmptyState, StatusPill, type Tone } from "@/components/ui/kit";
import { LeadCheckRules, useGuestCheck, type Place } from "@/components/settings/LeadCheckRules";
import { ChevronLeft, ChevronRight } from "@/lib/icons";
import { shiftMonth } from "./LeadSourceDaily";

type State = "lead" | "not_guest" | "missed" | "unclear";
type Where = Place | "instagram" | "lead_form" | "email" | "website";
export interface CheckRow {
  guest_id: string; inquiry_id: string | null; name: string | null; state: State; why: string; kind: string | null; contact_type: string | null;
  place: Where | null; agent: string | null; at: string; seconds: number | null; quote: string | null; reason: string | null; private: boolean; reading: boolean;
}
export interface LeadCheckData {
  month: string; label: string; enabled: boolean; places: Record<Place, string>; reads_calls: boolean;
  contacts: number; people: number; joined: number; leads: number; not_guests: number; missed: number; unclear: number;
  total: number; page: number; rows: CheckRow[];
  example: { name: string | null; steps: { place: Where; at: string | null }[] } | null;
}

const PAGE = 50, FIRST = 8;
const n = (v: number) => v.toLocaleString("en-IN");
const WHERE: Record<Where, string> = {
  staff_phones: "Call on a staff phone", office_line: "Call on the office line", personal_whatsapp: "Personal WhatsApp",
  official_whatsapp: "Official WhatsApp", instagram: "Instagram", lead_form: "Meta lead form", email: "Email", website: "Website",
};
const PILL: Record<State, { label: string; tone: Tone; cls?: string }> = {
  lead: { label: "Lead", tone: "success" }, not_guest: { label: "Not a lead", tone: "neutral" }, missed: { label: "Missed call", tone: "warning" },
  unclear: { label: "Not clear yet", tone: "neutral", cls: "border-[var(--haip-dom-call-bd)] bg-[var(--haip-dom-call-bg)] text-[var(--haip-dom-call-ink)]" },
};
const LEAD_WHY: Record<string, string> = {
  asked: "Asked about a stay", talked: "Someone talked", wrote: "Wrote to you", booked: "Has a booking", quoted: "Got a quote", ad: "Came from an ad",
  trip_details: "Shared trip details", other_way: "Shared their number", team: "Marked as a guest by your team",
};
const NOT_WHY: Record<string, string> = {
  vendor: "A supplier", collaboration: "Asked for a collaboration", partner_collab: "Asked for a collaboration", colleague: "A colleague",
  personal: "A personal call", wrong_number: "A wrong number", other: "Not a guest",
};

const ist = (iso: string, o: Intl.DateTimeFormatOptions) => new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", ...o });

/** "Call on Dev's phone", "Missed call, office line", "Personal WhatsApp". */
export function whereLine(r: Pick<CheckRow, "place" | "agent" | "state">): string {
  if (!r.place) return "New number";
  if (r.state === "missed" && (r.place === "office_line" || r.place === "staff_phones"))
    return `Missed call, ${r.place === "office_line" ? "office line" : r.agent ? `${r.agent}'s phone` : "staff phone"}`;
  return r.place === "staff_phones" && r.agent ? `Call on ${r.agent}'s phone` : WHERE[r.place];
}
/** What HAIP read, and why it decided so. */
export function whyLines(r: CheckRow): { said: string; quoted: boolean; why: string } {
  if (r.state === "missed") return { said: "Nobody talked", quoted: false, why: "Becomes a lead once someone talks" };
  const why = r.state === "lead" ? LEAD_WHY[r.why === "talked" && r.quote ? "asked" : r.why] ?? "A guest"
    : r.state === "not_guest" ? NOT_WHY[r.kind ?? ""] ?? NOT_WHY[r.contact_type ?? ""] ?? "Not a guest"
    : r.reading ? "HAIP is reading it" : r.quote ? "HAIP reads again when they write" : "Nothing to read, for example no recording";
  if (r.private) return { said: "Private, words not shown", quoted: false, why };
  return r.quote ? { said: r.quote, quoted: true, why } : { said: r.reason ?? why, quoted: false, why: r.reason ? why : "" };
}

const card = "rounded-[16px] border border-[var(--haip-border)] bg-[var(--haip-card)] p-4 sm:p-6";
const h2 = "font-[family-name:var(--font-display)] text-[20px] font-semibold text-[var(--haip-fg)]";
const pill = "inline-flex min-h-11 items-center justify-center rounded-full border border-[var(--haip-border)] bg-[var(--haip-card)] px-4 text-[14px] font-semibold text-[var(--haip-fg)] disabled:opacity-50 [@media(hover:hover)]:hover:bg-[var(--haip-surface)]";
const link = "font-semibold text-primary underline underline-offset-2 disabled:opacity-50";

const SEGMENTS: { state: State; key: "leads" | "not_guests" | "missed" | "unclear"; label: string; fill: string; dot: string }[] = [
  { state: "lead", key: "leads", label: "leads", fill: "fill-primary", dot: "bg-primary" },
  { state: "not_guest", key: "not_guests", label: "not guests", fill: "fill-[var(--haip-check-other)]", dot: "bg-[var(--haip-check-other)]" },
  { state: "missed", key: "missed", label: "missed calls, nobody talked", fill: "fill-[var(--haip-check-missed)]", dot: "bg-[var(--haip-check-missed)]" },
  { state: "unclear", key: "unclear", label: "not clear yet", fill: "fill-[var(--haip-check-unclear)]", dot: "bg-[var(--haip-check-unclear)]" },
];

function Funnel({ d, show, onShow }: { d: LeadCheckData; show: State | null; onShow: (s: State | null) => void }) {
  const steps = [
    { v: d.contacts, label: "calls and chats", hint: "Each person once per channel: office line, staff phones, both WhatsApps, Instagram, forms and website" },
    { v: d.people, label: "different people", hint: d.joined ? `${n(d.joined)} ${d.joined === 1 ? "was" : "were"} the same person on another channel, so they were joined` : "Nobody came through two channels" },
    { v: d.leads, label: "leads", hint: "People who asked about a stay", main: true },
  ];
  let x = 0;
  return (
    <section className={card} aria-label={`Who got in touch in ${d.label}`}>
      <dl className="grid gap-4 sm:grid-cols-3 sm:gap-8">
        {steps.map(s => (
          <div key={s.label} className="flex flex-col">
            <dt className="order-2 mt-1 text-[15px] font-semibold text-[var(--haip-fg)]">{s.label}</dt>
            <dd className={cn("order-1 font-[family-name:var(--font-display)] text-[40px] font-bold leading-none tabular-nums sm:text-[52px]", s.main ? "text-primary" : "text-[var(--haip-fg)]")}>{n(s.v)}</dd>
            <dd className="order-3 mt-1 max-w-[42ch] text-[13.5px] text-[var(--haip-fg-muted)]">{s.hint}</dd>
          </div>
        ))}
      </dl>
      {d.people > 0 && (
        <svg viewBox="0 0 1000 30" preserveAspectRatio="none" className="mt-5 block h-[30px] w-full rounded-[4px]" aria-hidden>
          {SEGMENTS.map(s => {
            const w = (d[s.key] / d.people) * 1000, at = x;
            x += w;
            return w > 0 ? <rect key={s.key} x={at} y="0" width={Math.max(1, w - 2)} height="30" className={s.fill}><title>{`${n(d[s.key])} ${s.label}`}</title></rect> : null;
          })}
        </svg>
      )}
      <ul className="mt-2 flex flex-wrap gap-x-5 text-[14.5px] text-[var(--haip-fg)]">
        {SEGMENTS.map(s => (
          <li key={s.key}>
            <button type="button" aria-pressed={show === s.state} onClick={() => onShow(show === s.state ? null : s.state)}
              className={cn("inline-flex min-h-11 items-center gap-2 underline-offset-4 [@media(hover:hover)]:hover:underline", show === s.state && "underline")}>
              <span aria-hidden className={cn("size-2.5 rounded-[2px]", s.dot)} /><span><b className="tabular-nums">{n(d[s.key])}</b> {s.label}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

const TYPES: { value: string; label: string; hint: string }[] = [
  { value: "guest", label: "A guest", hint: "Counts as a lead" }, { value: "travel_agent", label: "A travel agent", hint: "Counts as a lead" },
  { value: "vendor", label: "A supplier", hint: "Not a lead" }, { value: "partner_collab", label: "A collaboration request", hint: "Not a lead" },
  { value: "other", label: "Personal, a colleague or a wrong number", hint: "Not a lead" },
];

function ChangeDrawer({ row, onClose }: { row: CheckRow | null; onClose: () => void }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const save = useMutation({
    mutationFn: (contact_type: string) => api.put(`/leads/${row!.inquiry_id}/contact-type`, { contact_type }),
    onSuccess: () => {
      for (const k of [["lead-check"], ["leads"], ["work-queue"], ["report-lead-source"], ["business-overview"]]) qc.invalidateQueries({ queryKey: k });
      toast({ title: "Changed", description: "The counts are corrected." }); onClose();
    },
    onError: () => toast({ variant: "error", title: "Not saved", description: "Check your connection and try again." }),
  });
  return (
    <Drawer open={!!row} onOpenChange={o => !o && onClose()} title="Who is this?" description={row ? `${whereLine(row)}. HAIP won't change your answer.` : undefined}>
      <ul className="grid gap-2">
        {TYPES.map(t => (
          <li key={t.value}>
            <button type="button" disabled={save.isPending} onClick={() => save.mutate(t.value)}
              className="flex min-h-12 w-full items-center justify-between gap-3 rounded-xl border border-[var(--haip-border)] px-4 py-2 text-left text-[14.5px] disabled:opacity-60 [@media(hover:hover)]:hover:bg-[var(--haip-surface)]">
              <span className="font-semibold text-[var(--haip-fg)]">{t.label}</span><span className="shrink-0 text-[13px] text-[var(--haip-fg-muted)]">{t.hint}</span>
            </button>
          </li>
        ))}
      </ul>
    </Drawer>
  );
}

function Row({ r, onChange }: { r: CheckRow; onChange: () => void }) {
  const w = whyLines(r), p = PILL[r.state];
  const mins = r.seconds ? (r.seconds < 60 ? `, ${r.seconds} sec` : `, ${Math.round(r.seconds / 60)} min`) : "";
  return (
    <li className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 border-t border-[var(--haip-border)] py-2.5 md:grid-cols-[minmax(0,15rem)_minmax(0,1fr)_7.5rem_3.75rem]">
      <div className="min-w-0">
        <p className="truncate text-[14px] font-semibold text-[var(--haip-fg)]">{whereLine(r)}</p>
        <p className="truncate text-[13px] text-[var(--haip-fg-muted)]">
          {ist(r.at, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}{mins}
          {r.state === "lead" && r.name && r.inquiry_id && <> · <Link href={`/dashboard/leads/${r.inquiry_id}`} className="font-semibold text-primary hover:underline">{r.name}</Link></>}
        </p>
      </div>
      <div className="min-w-0 max-md:order-3">
        <p className={cn("line-clamp-2 text-[14px]", w.quoted ? "text-[var(--haip-fg)]" : "text-[var(--haip-fg-muted)]")}>{w.quoted ? <>&ldquo;{w.said}&rdquo;</> : w.said}</p>
        {w.why && <p className="text-[13px] text-[var(--haip-fg-muted)]">{w.why}</p>}
      </div>
      <div><StatusPill tone={p.tone} className={p.cls}>{p.label}</StatusPill></div>
      <div className="text-right max-md:order-4">
        {r.inquiry_id && <button type="button" onClick={onChange} aria-label={`Change: ${whereLine(r)}, ${p.label}`} className={cn(link, "min-h-11 text-[14px]")}>Change</button>}
      </div>
    </li>
  );
}

function Rules({ d, onEdit }: { d: LeadCheckData; onEdit: () => void }) {
  const READ = "Counts after HAIP reads the call or chat";
  const words: Record<string, string> = { read: READ, talk: "Counts when someone talks", asks: "Counts when they ask something", at_once: "Counts as soon as they write" };
  const lines: [string, string][] = d.enabled ? [
    ["Ads, forms and website", "Counts as soon as they share a number"],
    ["Instagram", "Counts when they share a number"],
    ["Official WhatsApp", words[d.places.official_whatsapp]],
    ...(d.places.staff_phones === "read" && d.places.personal_whatsapp === "read"
      ? [["Staff phones and personal WhatsApp", READ]] as [string, string][]
      : [["Staff phones", words[d.places.staff_phones]], ["Personal WhatsApp", words[d.places.personal_whatsapp]]] as [string, string][]),
    ["Office line", words[d.places.office_line]],
    ["Missed calls, any line", "Never a lead until the guest or your team picks up and talks"],
  ] : [["Every new number", "Counts as a lead at once, missed calls too"]];
  return (
    <section className={card}>
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3">
        <h2 className={h2}>What counts as a lead</h2>
        <button type="button" className={pill} onClick={onEdit}>Change rules</button>
      </div>
      <dl>
        {lines.map(([t, v]) => (
          <div key={t} className="border-t border-[var(--haip-border)] py-3">
            <dt className="text-[14.5px] font-semibold text-[var(--haip-fg)]">{t}</dt><dd className="text-[13.5px] text-[var(--haip-fg-muted)]">{v}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

const STEP: Record<Where, [string, string]> = {
  staff_phones: ["Called a staff phone", "Call"], office_line: ["Called the office line", "Call"], personal_whatsapp: ["Wrote on personal WhatsApp", "WhatsApp"],
  official_whatsapp: ["Wrote on the official number", "WhatsApp"], instagram: ["Wrote on Instagram", "Instagram"], lead_form: ["Filled in a form", "Meta form"],
  email: ["Sent an email", "Email"], website: ["Asked on the website", "Website"],
};

export function LeadCheck() {
  const [month, setMonth] = useState<string | null>(null);
  const [show, setShow] = useState<State | null>(null);
  const [page, setPage] = useState(0);
  const [all, setAll] = useState(false);
  const [rules, setRules] = useState(false);
  const [changing, setChanging] = useState<CheckRow | null>(null);
  const cfg = useGuestCheck();
  const q = useQuery<LeadCheckData>({
    queryKey: ["lead-check", month ?? "now", show ?? "all", page],
    queryFn: () => api.get("/lead-check", { params: { ...(month ? { month } : {}), ...(show ? { show } : {}), page } }).then(r => r.data),
    staleTime: 60_000, placeholderData: prev => prev,
  });
  const d = q.data;
  const current = d?.month ?? month;
  const go = (m: string) => { setMonth(m); setPage(0); setAll(false); };
  const rows = all ? d?.rows ?? [] : d?.rows.slice(0, FIRST) ?? [];
  const pages = d ? Math.ceil(d.total / PAGE) : 0;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <p className="min-w-0 flex-1 basis-72 text-[14px] text-[var(--haip-fg-muted)]">
          {d && !d.enabled ? "The check is off, so every new number counts as a lead." : "HAIP reads every call and chat first. Only people asking about a stay are counted, once."}
        </p>
        <div className="flex items-center gap-2 max-sm:w-full max-sm:justify-between">
        <button type="button" className={cn(pill, "w-11 px-0")} aria-label="Previous month" disabled={!current} onClick={() => current && go(shiftMonth(current, -1))}><ChevronLeft size={16} /></button>
        <span className="min-w-32 text-center text-[14px] font-semibold text-[var(--haip-fg)]">{d?.label ?? "…"}</span>
        <button type="button" className={cn(pill, "w-11 px-0")} aria-label="Next month" disabled={!current} onClick={() => current && go(shiftMonth(current, 1))}><ChevronRight size={16} /></button>
        </div>
      </div>
      {q.isPending ? <div aria-busy="true" className="h-72 animate-pulse rounded-[16px] bg-[var(--haip-surface)]" /> : q.isError || !d ? (
        <EmptyState title="Couldn't load the lead check" hint="Check your connection and try again."
          action={<button type="button" onClick={() => q.refetch()} className={pill}>Try again</button>} />
      ) : (
        <>
          {!d.enabled && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-[16px] border border-[var(--haip-status-warning-border)] bg-[var(--haip-status-warning-bg)] px-4 py-3">
              <p className="min-w-0 flex-1 basis-72 text-[14px] text-[var(--haip-fg)]">Turn the check on to leave out missed calls, suppliers, colleagues and personal calls.</p>
              <button type="button" onClick={() => setRules(true)} className="min-h-11 rounded-full bg-primary px-4 text-[14px] font-semibold text-primary-foreground">Turn it on</button>
            </div>
          )}
          {d.enabled && !d.reads_calls && (
            <p className="rounded-[16px] border border-[var(--haip-status-warning-border)] bg-[var(--haip-status-warning-bg)] px-4 py-3 text-[14px] text-[var(--haip-fg)]">
              HAIP can&apos;t read your calls because call reading is off, so staff phone calls stay not clear. <Link href="/dashboard/settings/ai" className={link}>Turn it on in Settings</Link>
            </p>
          )}
          <Funnel d={d} show={show} onShow={s => { setShow(s); setPage(0); setAll(false); }} />
          <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.9fr)_minmax(0,1fr)]">
            <section className={card} aria-busy={q.isFetching}>
              <div className="flex flex-wrap items-baseline justify-between gap-2 pb-3">
                <h2 className={h2}>What HAIP decided</h2>
                <p className="text-[13px] text-[var(--haip-fg-muted)]">{show ? <button type="button" className={link} onClick={() => setShow(null)}>Show everyone</button> : "Decided by itself, nothing to approve"}</p>
              </div>
              {rows.length === 0 ? <p className="border-t border-[var(--haip-border)] py-8 text-center text-[14px] text-[var(--haip-fg-muted)]">Nobody here in {d.label}.</p>
                : <ul>{rows.map(r => <Row key={r.guest_id} r={r} onChange={() => setChanging(r)} />)}</ul>}
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--haip-border)] pt-3 text-[13.5px]">
                {!all && d.total > FIRST ? <button type="button" className={cn(link, "min-h-11")} onClick={() => setAll(true)}>Show all {n(d.total)} people</button>
                  : pages > 1 ? (
                    <span className="flex items-center gap-2">
                      <button type="button" className={pill} disabled={page === 0} onClick={() => setPage(page - 1)}>Newer</button>
                      <span className="tabular-nums text-[var(--haip-fg-muted)]">{page + 1} of {pages}</span>
                      <button type="button" className={pill} disabled={page + 1 >= pages} onClick={() => setPage(page + 1)}>Older</button>
                    </span>
                  ) : <span />}
                <span className="text-[var(--haip-fg-muted)]">If HAIP gets one wrong, tap Change and the counts correct themselves.</span>
              </div>
            </section>
            <div className="grid gap-4">
              {d.example && (
                <section className={card}>
                  <h2 className={h2}>One person, one lead</h2>
                  <p className="pb-3 pt-1 text-[13.5px] text-[var(--haip-fg-muted)]">{d.example.name ?? "One guest"} reached you on {d.example.steps.length} channels.</p>
                  <ul>
                    {d.example.steps.map(s => (
                      <li key={s.place} className="flex items-baseline gap-3 border-t border-[var(--haip-border)] py-2.5 text-[13.5px]">
                        <span className="w-14 shrink-0 text-[var(--haip-fg-muted)]">{s.at ? ist(s.at, { day: "numeric", month: "short" }) : ""}</span>
                        <span className="min-w-0 flex-1 font-semibold text-[var(--haip-fg)]">{STEP[s.place][0]}</span>
                        <span className="text-[var(--haip-fg-muted)]">{STEP[s.place][1]}</span>
                      </li>
                    ))}
                  </ul>
                  <p className="mt-2 rounded-xl bg-[var(--haip-primary-tint)] px-4 py-3 text-[13.5px] text-[var(--haip-fg)]">
                    <b>Counted once.</b> HAIP joins people by phone number, never by name. If they come back later for another trip, that is a returning guest, not a new lead.
                  </p>
                </section>
              )}
              <Rules d={d} onEdit={() => setRules(true)} />
            </div>
          </div>
        </>
      )}
      <Drawer open={rules} onOpenChange={setRules} title="What counts as a lead" description="Each change saves at once.">
        {cfg.data ? <LeadCheckRules cfg={cfg.data} month={current ?? undefined} /> : <p className="text-[14px] text-[var(--haip-fg-muted)]">{cfg.isError ? "Couldn't load the rules." : "Loading…"}</p>}
      </Drawer>
      <ChangeDrawer row={changing} onClose={() => setChanging(null)} />
    </div>
  );
}
