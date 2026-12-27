"use client";
// Marketing Studio "Create" home (mockup: HAIP Marketing Studio, Main). One question on top, the ways to make something,
// what is worth making this week (the theme radar: what guests ask + what is rising outside) and what is on the table.
// Scannable on purpose: one line per evidence, the long reasons stay one click away (Strategy, the content drawer).
// Every query shows an ErrorState with Retry; a failed list or count never reads as "nothing here".
import Link from "next/link";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import api from "@/lib/api";
import { Camera, Film, Image as ImageIcon, LayoutGrid, Megaphone, Pencil } from "@/lib/icons";
import { Skeleton } from "@/components/ui/skeleton";
import { Card, EmptyState, ErrorState, StatusPill } from "@/components/ui/kit";
import { ContentDrawer } from "./ContentDrawer";
import { IgHealthStrip } from "./IgHealthStrip";
import { MakePost } from "./MakePost";
import { KIND_LABEL, STATUS, STUDIO, btn, btnPrimary, inputCls, studioError, studioHref, type Asset, type ContentItem, type Kind } from "./types";

interface Theme { theme: string; kind: string; dates: { from: string; to: string } | null; score: number; shoot_by: string;
  evidence: { kind: "own" | "platform" | "google"; text: string }[] }

/** The waiting-for-your-OK count, shared with the section bar so both read one cache entry. */
export function useApprovalCount() {
  return useQuery<{ count: number }>({ queryKey: ["studio-approvals"], queryFn: () => api.get(`${STUDIO}/approvals`).then(r => r.data) });
}

const FORMATS: { label: string; hint: string; icon: typeof Film; tab?: string; post?: boolean }[] = [
  { label: "Reel or Short", hint: "From your clips", icon: Film, tab: "produce" },
  { label: "Carousel", hint: "Swipe slides", icon: LayoutGrid, tab: "content" },
  { label: "Post", hint: "One picture", icon: ImageIcon, post: true },
  { label: "Story", hint: "Gone in 24 hours", icon: Camera, tab: "content" },
  { label: "WhatsApp or ad", hint: "From any post you made", icon: Megaphone, tab: "ads" },
];

const tile = "flex min-h-[44px] flex-col gap-2 rounded-2xl border border-[var(--haip-border)] bg-[var(--haip-card)] p-4 text-left transition hover:border-[var(--haip-border-strong)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary";
const SIGNAL: Record<string, string> = { own: "Your guests", google: "Outside", platform: "Outside" };
const shortDate = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short" });

/** First library picture the item uses, when the list carries the current version (it often does not: then no picture). */
function coverId(c: ContentItem): string | null {
  const p = c.current?.payload as { media?: { asset_id?: string }; slides?: { media?: { asset_id?: string } }[] } | undefined;
  return p?.media?.asset_id ?? p?.slides?.[0]?.media?.asset_id ?? null;
}

export function CreateHome({ onOpenTab }: { onOpenTab: (tab: string) => void }) {
  const [brief, setBrief] = useState("");
  const [making, setMaking] = useState<string | null>(null);   // text to start from, null = closed
  const [open, setOpen] = useState<string | null>(null);

  const radar = useQuery<{ top: Theme[] }>({ queryKey: ["studio-radar"], queryFn: () => api.get(`${STUDIO}/radar`).then(r => r.data) });
  const content = useQuery<ContentItem[]>({ queryKey: ["studio-content", ""], queryFn: () => api.get(`${STUDIO}/content`).then(r => r.data) });
  const media = useQuery<Asset[]>({ queryKey: ["studio-media"], queryFn: () => api.get(`${STUDIO}/media`).then(r => r.data), staleTime: 60_000 });
  const approvals = useApprovalCount();

  const pictures = (media.data ?? []).filter(a => a.mime_type.startsWith("image/") && a.url && (a.status ?? "active") === "active");
  const byId = new Map(pictures.map(a => [a.id, a]));
  const themes = radar.data?.top ?? [];
  const items = (content.data ?? []).slice(0, 10);

  return (
    <div className="space-y-9">
      <section className="space-y-4">
        <h2 className="font-[family-name:var(--font-display)] text-[28px] font-semibold leading-tight tracking-tight text-[var(--haip-fg)] sm:text-[34px]">
          What shall we make today?
        </h2>
        <form className="flex flex-wrap items-center gap-2 rounded-2xl border-2 border-primary bg-[var(--haip-card)] p-2.5 pl-4"
          onSubmit={e => { e.preventDefault(); if (brief.trim().length >= 3) setMaking(brief.trim()); }}>
          <label htmlFor="studio-brief" className="sr-only">Say what you want to make</label>
          <input id="studio-brief" className={`${inputCls} min-w-0 flex-1 basis-60 border-0 bg-transparent text-[17px] shadow-none`} maxLength={160}
            placeholder="e.g. A reel for couples, for the long weekend" value={brief} onChange={e => setBrief(e.target.value)} />
          <button type="button" className={btn} onClick={() => onOpenTab("library")}>Photos and clips</button>
          <button type="submit" className={btnPrimary} disabled={brief.trim().length < 3}>Make it</button>
        </form>
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          {FORMATS.map(f => {
            const Icon = f.icon;
            const inner = (<>
              <span className="flex size-10 items-center justify-center rounded-xl bg-[var(--haip-primary-tint)] text-primary"><Icon size={20} /></span>
              <span><span className="block text-[15px] font-semibold text-[var(--haip-fg)]">{f.label}</span>
                <span className="block text-[13px] text-[var(--haip-fg-subtle)]">{f.hint}</span></span>
            </>);
            return <li key={f.label}>{f.post
              ? <button type="button" className={`${tile} w-full`} onClick={() => setMaking(brief.trim())}>{inner}</button>
              : <Link className={`${tile} h-full`} href={studioHref(f.tab!)}>{inner}</Link>}</li>;
          })}
        </ul>
      </section>

      <IgHealthStrip />

      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-[family-name:var(--font-display)] text-[22px] font-semibold text-[var(--haip-fg)]">Worth making this week</h2>
          <Link className="inline-flex min-h-11 items-center text-sm font-semibold text-primary" href={studioHref("strategy")}>See where these come from</Link>
        </div>
        {radar.isLoading ? <div className="grid gap-4 md:grid-cols-3"><Skeleton className="h-72" /><Skeleton className="h-72" /><Skeleton className="h-72" /></div>
          : radar.isError ? <ErrorState inline title="Couldn't load this week's ideas" detail={studioError(radar.error, "Try again.")} onRetry={() => radar.refetch()} retrying={radar.isFetching} />
          : !themes.length ? <Card><EmptyState title="No ideas yet" hint="Ideas appear once guests have messaged, or competitors and Google have something to read. Connect Instagram and add a place in Set up." /></Card>
          : (
            <ul className="grid gap-4 md:grid-cols-3">
              {themes.slice(0, 3).map((t, i) => {
                const cover = pictures.length ? pictures[i % pictures.length] : null;
                const lines = [...t.evidence.filter(e => e.kind === "own"), ...t.evidence.filter(e => e.kind !== "own")].slice(0, 2);
                return (
                  <li key={t.theme}>
                    <Card className="flex h-full flex-col overflow-hidden">
                      <div className="relative h-40 bg-[var(--haip-primary-tint)]">
                        {cover?.url && /* eslint-disable-next-line @next/next/no-img-element */ <img src={cover.url} alt={cover.alt_text ?? ""} className="size-full object-cover" />}
                        <span className="absolute left-3 top-3"><StatusPill tone="info">{t.kind}</StatusPill></span>
                      </div>
                      <div className="flex flex-1 flex-col gap-3 p-4">
                        <p className="font-[family-name:var(--font-display)] text-[19px] font-semibold leading-snug text-[var(--haip-fg)]">{t.theme}</p>
                        {t.dates && <p className="text-[13px] text-[var(--haip-fg-subtle)]">{shortDate(t.dates.from)} to {shortDate(t.dates.to)} · shoot by {shortDate(t.shoot_by)}</p>}
                        <ul className="space-y-1.5 text-[13.5px] leading-snug text-[var(--haip-fg-2)]">
                          {lines.map(e => <li key={e.text}><strong className="font-semibold text-[var(--haip-fg)]">{SIGNAL[e.kind]}:</strong> {e.text}</li>)}
                        </ul>
                        <div className="mt-auto pt-1"><button type="button" className={btn} onClick={() => setMaking(t.theme)}><Pencil size={16} /> Make this</button></div>
                      </div>
                    </Card>
                  </li>
                );
              })}
            </ul>
          )}
      </section>

      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-[family-name:var(--font-display)] text-[22px] font-semibold text-[var(--haip-fg)]">On the table</h2>
          {approvals.isError && !approvals.data
            ? <ErrorState inline title="Couldn't check what's waiting for your OK" onRetry={() => approvals.refetch()} retrying={approvals.isFetching} />
            : approvals.data && approvals.data.count > 0
              ? <button type="button" className={btn} onClick={() => onOpenTab("approvals")}>Check the {approvals.data.count} waiting for you</button> : null}
        </div>
        {content.isLoading ? <Skeleton className="h-40 w-full" />
          : content.isError && !content.data ? <ErrorState inline title="Couldn't load your posts" detail={studioError(content.error, "Try again.")} onRetry={() => content.refetch()} retrying={content.isFetching} />
          : !items.length ? <Card><EmptyState title="Nothing on the table yet" hint="Say what you want to make above and it shows up here for your OK." /></Card>
          : (
            <ul className="flex gap-3 overflow-x-auto pb-2 [scrollbar-width:thin]">
              {items.map(c => {
                const a = byId.get(coverId(c) ?? "");
                return (
                  <li key={c.id} className="w-36 shrink-0">
                    <button type="button" onClick={() => setOpen(c.id)} className="flex w-full flex-col gap-2 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
                      <span className="flex h-36 w-full items-center justify-center overflow-hidden rounded-xl bg-[var(--haip-primary-tint)] text-primary">
                        {a?.url /* eslint-disable-next-line @next/next/no-img-element */ ? <img src={a.url} alt="" className="size-full object-cover" /> : <ImageIcon size={22} aria-hidden />}
                      </span>
                      <span className="line-clamp-2 text-[13.5px] font-semibold leading-snug text-[var(--haip-fg)]">{c.title}</span>
                      <span className="flex flex-wrap gap-1"><StatusPill tone={STATUS[c.status].tone}>{STATUS[c.status].label}</StatusPill>
                        <span className="text-xs text-[var(--haip-fg-subtle)]">{KIND_LABEL[c.kind as Kind]}</span></span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
      </section>

      <MakePost open={making !== null} initial={making ?? ""} onClose={() => setMaking(null)} onReady={id => { setMaking(null); setOpen(id); }} />
      <ContentDrawer id={open} onClose={() => setOpen(null)} />
    </div>
  );
}
