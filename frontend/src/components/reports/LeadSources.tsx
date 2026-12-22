"use client";
// "Your lead sources" (owner, 22 Dec 2026, canvas board "Your lead sources"): the client's own list, checked from top to
// bottom, so a lead counts once under the first source it fits. GET/PUT /reports/lead-source-daily/settings; the counts and
// "N would move here" come from POST /reports/lead-source-daily/preview (no writes). Also the Instagram ad opening lines.
import { useState } from "react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import api from "@/lib/api";
import { cn } from "@/lib/utils";
import { useToast } from "@/components/ui/toast";
import { EmptyState } from "@/components/ui/kit";
import { X } from "@/lib/icons";
import { card, h2, link, n, pill, solid } from "./leads/ui";

export interface SourceDef { key: string; name: string; rules: string[] }
export interface SourceSettings {
  sources: SourceDef[]; ad_lines: string[]; rules: { key: string; label: string }[];
  ad_line_suggestions?: { text: string; chats: number }[];
}
export interface Preview {
  sources: { key: string; name: string; count: number; moved_from: { name: string; count: number }[] }[];
  not_sorted: number;
}

const ADD: [string, string][] = [["Airbnb", "airbnb"], ["Booking.com", "booking_com"], ["Travel agents", "travel_agent"], ["Past guests", "referral"], ["Walk-in", "walk_in"], ["Something else", "tag:"]];
const NEW = "__new";

/** What saving the opening lines did, in words. */
export function adLinesResult(tagged: number, untagged: number): string {
  const s = (k: number, verb: string) => `${k} past chat${k === 1 ? ` ${verb}s` : `s ${verb}`}`;
  return [tagged ? `${s(tagged, "now count")} as ad leads.` : "", untagged ? `${s(untagged, "no longer count")} as ad leads.` : ""].filter(Boolean).join(" ");
}

export function ruleText(rule: string, rules: SourceSettings["rules"]): string {
  if (rule.startsWith("tag:")) return `The link tag says ${rule.slice(4)}`;
  return rules.find(r => r.key === rule)?.label ?? rule;
}

/** "8 leads this month would be here. 6 of them are under Website now." */
export function previewLine(p: Preview["sources"][number] | undefined): string {
  if (!p) return "";
  const moved = p.moved_from.map(m => `${n(m.count)} of them ${m.count === 1 ? "is" : "are"} under ${m.name} now`).join(", ");
  return `${n(p.count)} ${p.count === 1 ? "lead" : "leads"} this month ${p.count === 1 ? "matches" : "match"}.${moved ? ` ${moved} and will move here.` : ""}`;
}

const move = <T,>(list: T[], from: number, to: number) => {
  const next = [...list];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
};

export function LeadSources({ onBack }: { onBack: () => void }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const q = useQuery<SourceSettings>({ queryKey: ["lead-source-settings"], queryFn: () => api.get("/reports/lead-source-daily/settings").then(r => r.data) });
  const s = q.data;
  const [draft, setDraft] = useState<SourceDef | null>(null);
  const [drag, setDrag] = useState<number | null>(null);
  const [line, setLine] = useState("");
  const proposed = s ? (draft ? (draft.key === NEW ? [...s.sources, draft] : s.sources.map(x => (x.key === draft.key ? draft : x))) : s.sources) : [];
  const complete = proposed.every(x => x.name.trim() && x.rules.length && x.rules.every(r => r !== "tag:"));
  const preview = useQuery<Preview>({
    queryKey: ["lead-source-preview", JSON.stringify(proposed)],
    queryFn: () => api.post("/reports/lead-source-daily/preview", { sources: proposed.map(x => ({ ...x, key: x.key === NEW ? undefined : x.key })) }).then(r => r.data),
    enabled: !!s && complete,
    placeholderData: keepPreviousData,
    retry: false,
  });
  const save = useMutation({
    mutationFn: (body: { sources?: SourceDef[]; ad_lines?: string[] }) => api.put("/reports/lead-source-daily/settings", body).then(r => r.data),
    onSuccess: (out: { chats_tagged?: number; chats_untagged?: number }) => {
      for (const k of [["lead-source-settings"], ["lead-source-preview"], ["report-lead-source"], ["report-leads"], ["report-lead-day"]]) qc.invalidateQueries({ queryKey: k });
      setDraft(null);
      setLine("");
      toast({ variant: "success", title: "Saved", description: out?.chats_tagged || out?.chats_untagged ? adLinesResult(out.chats_tagged ?? 0, out.chats_untagged ?? 0) : undefined });
    },
    onError: (e: { response?: { data?: { detail?: string } } }) =>
      toast({ title: "Not saved", description: typeof e?.response?.data?.detail === "string" ? e.response.data.detail : "Please try again.", variant: "error" }),
  });
  const saveList = (sources: SourceDef[]) => save.mutate({ sources: sources.map(x => ({ ...x, key: x.key === NEW ? "" : x.key })) });
  const at = draft && s ? s.sources.findIndex(x => x.key === draft.key) : -1;
  const counts = new Map((preview.data?.sources ?? []).map(p => [p.key, p]));
  // The preview keys a new source by its name; it is the last one sent.
  const draftPreview = draft ? (draft.key === NEW ? preview.data?.sources[proposed.length - 1] : counts.get(draft.key)) : undefined;

  return (
    <div className="space-y-4">
      <div>
        <button type="button" className={cn(link, "min-h-11 text-[14px]")} onClick={onBack}>Back to leads</button>
        <h2 className="font-[family-name:var(--font-display)] text-[28px] font-bold text-[var(--haip-fg)]">Your lead sources</h2>
        <p className="text-[14.5px] text-[var(--haip-fg-2)]">Add, rename, reorder or remove any source. Every report changes with it, past days too.</p>
      </div>
      {q.isPending ? <div aria-busy="true" className="h-72 animate-pulse rounded-[16px] bg-[var(--haip-surface)]" /> : !s ? (
        <EmptyState title="Couldn't load your sources" hint="Check your connection and try again." action={<button type="button" onClick={() => q.refetch()} className={pill}>Try again</button>} />
      ) : (
        <>
          <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
            <section className={card} aria-label="Sources, in the order they are checked">
              <h3 className={h2}>Checked from top to bottom</h3>
              <p className="pb-2 pt-1 text-[14px] text-[var(--haip-fg-2)]">A lead goes to the first source it fits, so it is never counted twice. Drag to change the order.</p>
              <ol>
                {s.sources.map((src, i) => (
                  <li key={src.key} draggable onDragStart={() => setDrag(i)} onDragOver={e => e.preventDefault()}
                    onDrop={() => { if (drag !== null && drag !== i) saveList(move(s.sources, drag, i)); setDrag(null); }}
                    className={cn("grid grid-cols-[1.5rem_minmax(0,1fr)_auto_auto] items-center gap-x-3 border-t border-[var(--haip-border)] px-1 py-3", draft?.key === src.key && "rounded-xl bg-[var(--haip-primary-tint)]")}>
                    <span className="cursor-grab text-[13px] text-[var(--haip-fg-muted)]" aria-hidden>{i + 1}</span>
                    <span className="min-w-0">
                      <span className="block text-[15px] font-semibold text-[var(--haip-fg)]">{src.name}</span>
                      <span className="block text-[13px] text-[var(--haip-fg-muted)]">{src.rules.map((r, j) => { const t = ruleText(r, s.rules); return j ? `or ${t.charAt(0).toLowerCase()}${t.slice(1)}` : t; }).join(", ")}</span>
                    </span>
                    <span className="font-[family-name:var(--font-display)] text-[22px] font-bold tabular-nums text-[var(--haip-fg)]">{n(counts.get(src.key)?.count ?? 0)}</span>
                    <button type="button" className={pill} aria-label={`Edit ${src.name}`} onClick={() => setDraft({ ...src, rules: [...src.rules] })}>{draft?.key === src.key ? "Editing" : "Edit"}</button>
                  </li>
                ))}
              </ol>
              <p className="mt-2 rounded-xl bg-[var(--haip-surface)] px-4 py-3 text-[14px] text-[var(--haip-fg)]">
                A lead that fits no source is shown as <b>Not sorted</b>, never hidden.{" "}
                {preview.data && (preview.data.not_sorted ? `There are ${n(preview.data.not_sorted)} this month.` : "There are none this month.")}
              </p>
            </section>

            {draft ? (
              <section className={card} aria-label={`Editing ${draft.name || "a new source"}`}>
                <h3 className={h2}>{draft.name || "New source"}</h3>
                <label className="mt-3 grid gap-1 text-[13.5px] text-[var(--haip-fg-2)]">
                  Name in reports
                  <input value={draft.name} maxLength={40} onChange={e => setDraft({ ...draft, name: e.target.value })}
                    className="h-11 rounded-xl border border-[var(--haip-border)] bg-[var(--haip-card)] px-3 text-[16px] text-[var(--haip-fg)]" />
                </label>
                <p className="mt-3 text-[13.5px] font-semibold text-[var(--haip-fg)]">A lead belongs here when</p>
                <ul className="mt-1 grid grid-cols-1 gap-2">
                  {draft.rules.map((rule, i) => {
                    const tag = rule.startsWith("tag:");
                    const set = (v: string) => setDraft({ ...draft, rules: draft.rules.map((r, j) => (j === i ? v : r)) });
                    return (
                      <li key={i} className="grid min-w-0 grid-cols-1 gap-2">
                        {i > 0 && <span className="text-[13px] text-[var(--haip-fg-muted)]">or</span>}
                        <span className="flex min-w-0 items-center gap-2">
                          <select aria-label={`Rule ${i + 1}`} value={tag ? "tag" : rule} onChange={e => set(e.target.value === "tag" ? "tag:" : e.target.value)}
                            className="h-11 min-w-0 flex-1 rounded-xl border border-[var(--haip-border)] bg-[var(--haip-card)] px-3 text-[16px] sm:text-[14px]">
                            {s.rules.map(r => <option key={r.key} value={r.key}>{r.label}</option>)}
                            <option value="tag">The link tag says…</option>
                          </select>
                          <button type="button" className="inline-flex size-11 shrink-0 items-center justify-center rounded-full" aria-label={`Remove rule ${i + 1}`}
                            onClick={() => setDraft({ ...draft, rules: draft.rules.filter((_, j) => j !== i) })}><X size={16} aria-hidden /></button>
                        </span>
                        {tag && <input aria-label="Link tag" value={rule.slice(4)} maxLength={40} placeholder="e.g. justdial" onChange={e => set(`tag:${e.target.value}`)}
                          className="h-11 rounded-xl border border-[var(--haip-border)] bg-[var(--haip-card)] px-3 text-[16px]" />}
                      </li>
                    );
                  })}
                </ul>
                {draft.rules.length < 6 && <button type="button" className={cn(link, "mt-1 min-h-11 text-[14px]")} onClick={() => setDraft({ ...draft, rules: [...draft.rules, "ad"] })}>Add another rule</button>}
                <p role="status" className="border-t border-[var(--haip-border)] pt-3 text-[14px] text-[var(--haip-fg-2)]">{complete ? previewLine(draftPreview) : "Give it a name and finish its rules."}</p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <button type="button" className={solid} disabled={save.isPending || !complete}
                    onClick={() => saveList(proposed)}>Save source</button>
                  {draft.key !== NEW && <button type="button" className={pill} disabled={save.isPending || s.sources.length < 2}
                    onClick={() => saveList(s.sources.filter(x => x.key !== draft.key))}>Remove source</button>}
                  <button type="button" className={pill} onClick={() => setDraft(null)}>Cancel</button>
                </div>
                {at >= 0 && (
                  <div className="mt-3 flex gap-2 border-t border-[var(--haip-border)] pt-3">
                    <button type="button" className={pill} disabled={save.isPending || at === 0} onClick={() => saveList(move(s.sources, at, at - 1))}>Move up</button>
                    <button type="button" className={pill} disabled={save.isPending || at === s.sources.length - 1} onClick={() => saveList(move(s.sources, at, at + 1))}>Move down</button>
                  </div>
                )}
              </section>
            ) : (
              <section className={card}><p className="text-[14px] text-[var(--haip-fg-muted)]">Pick a source and tap Edit to change its name or what belongs to it.</p></section>
            )}
          </div>

          <section className={card}>
            <h3 className={h2}>Add a source</h3>
            <div className="mt-3 flex flex-wrap gap-2">
              {ADD.filter(([, rule]) => rule === "tag:" || !s.sources.some(x => x.rules.includes(rule))).map(([name, rule]) => (
                <button key={name} type="button" className={pill} disabled={s.sources.length >= 20}
                  aria-label={`Add ${name}`} onClick={() => setDraft({ key: NEW, name: rule === "tag:" ? "" : name, rules: [rule] })}>+ {name}</button>
              ))}
            </div>
          </section>

          <section className={card} aria-labelledby="ad-lines-title">
            <h3 id="ad-lines-title" className={h2}>Instagram ad opening lines</h3>
            <p className="mt-1 text-[14px] text-[var(--haip-fg-muted)]">
              Your Instagram ads put a ready-made first message in the guest&apos;s box. A chat that starts with one of these lines counts as a lead from an ad, for past chats too (last 4 months).
            </p>
            {s.ad_lines.length > 0 && (
              <ul className="mt-3 grid gap-1.5">
                {s.ad_lines.map(l => (
                  <li key={l} className="flex items-center justify-between gap-3 rounded-xl bg-[var(--haip-surface)] px-3 py-2">
                    <span className="min-w-0 text-[14px] text-[var(--haip-fg)]">{l}</span>
                    <button type="button" className={pill} disabled={save.isPending} onClick={() => save.mutate({ ad_lines: s.ad_lines.filter(x => x !== l) })} aria-label={`Remove ${l}`}>Remove</button>
                  </li>
                ))}
              </ul>
            )}
            <form className="mt-3 flex gap-2" onSubmit={e => { e.preventDefault(); if (line.trim()) save.mutate({ ad_lines: [...s.ad_lines, line.trim()] }); }}>
              <input value={line} onChange={e => setLine(e.target.value)} placeholder="e.g. Can I know more about this trip?" aria-label="Ad opening line" maxLength={200}
                className="h-11 min-w-0 flex-1 rounded-xl border border-[var(--haip-border)] bg-[var(--haip-card)] px-3 text-[16px]" />
              <button type="submit" className={pill} disabled={save.isPending || !line.trim()}>Add</button>
            </form>
            {!!s.ad_line_suggestions?.length && (
              <div className="mt-3 grid gap-1.5">
                <p className="text-[13px] font-semibold text-[var(--haip-fg-2)]">Chats often start with</p>
                {s.ad_line_suggestions.map(sg => (
                  <div key={sg.text} className="flex items-center justify-between gap-3">
                    <span className="min-w-0 text-[14px] text-[var(--haip-fg-2)]">&ldquo;{sg.text}&rdquo; <span className="text-[var(--haip-fg-muted)]">· {sg.chats} chats</span></span>
                    <button type="button" className={pill} disabled={save.isPending} onClick={() => save.mutate({ ad_lines: [...s.ad_lines, sg.text] })}>Add</button>
                  </div>
                ))}
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
