"use client";
// The Ask HAIP agent's work on screen: the steps it took, each change waiting for Approve, links and downloads.
import { useState } from "react";
import Link from "next/link";
import api from "@/lib/api";
import { cn } from "@/lib/utils";
import { Check, Loader2 } from "@/lib/icons";
import { DOWNLOAD_TIMEOUT_MS, downloadErrorMessage, saveBlob, toBlob } from "@/lib/download";

export interface AgentAction { id: string; tool: string; title: string; lines: string[]; href?: string | null; link_label?: string | null; status: "waiting" | "done" | "failed" }
export interface AgentDownload { label: string; path: string; filename: string }

const BTN = "min-h-11 rounded-lg px-4 text-sm font-semibold disabled:opacity-50";

export function Steps({ steps, working }: { steps: string[]; working?: boolean }) {
  if (!steps.length && !working) return null;
  return (
    <ul className="space-y-1 text-[13px] text-[var(--haip-fg-muted)]" aria-live="polite">
      {steps.map((s, i) => (
        <li key={i} className="flex items-start gap-2"><Check size={14} className="mt-0.5 shrink-0 text-primary" aria-hidden />{s}</li>
      ))}
      {working && <li className="flex items-center gap-2"><Loader2 size={14} className="animate-spin" aria-hidden />{steps.length ? "Working on the next step…" : "Looking at your data…"}</li>}
    </ul>
  );
}

export function ActionCard({ jobId, action }: { jobId: string; action: AgentAction }) {
  const [state, setState] = useState<"waiting" | "busy" | "done" | "failed" | "no">(action.status);
  const [message, setMessage] = useState<string | null>(null);
  const [link, setLink] = useState({ href: action.href, label: action.link_label });

  const approve = async () => {
    setState("busy");
    try {
      const { data } = await api.post<{ done: string; href: string | null; link_label: string | null }>(`/analyst/ask-haip/${jobId}/actions/${action.id}`);
      if (data.href) setLink({ href: data.href, label: data.link_label });
      setMessage(data.done); setState("done");
    } catch (e) {
      const detail = (e as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail;
      setMessage(typeof detail === "string" ? detail : "That didn't go through."); setState("failed");
    }
  };

  return (
    <div className="mt-3 space-y-2 rounded-xl border border-[var(--haip-border)] bg-[var(--haip-card)] p-3">
      <p className="font-semibold text-[var(--haip-fg)] [overflow-wrap:anywhere]">{action.title}</p>
      {action.lines.map((line, i) => <p key={i} className="whitespace-pre-wrap text-[var(--haip-fg-2)] [overflow-wrap:anywhere]">{line}</p>)}
      {link.href && <Link href={link.href} className="inline-flex min-h-11 items-center font-semibold text-primary hover:underline">{link.label ?? "Open"}</Link>}
      {state === "done" ? <p role="status" className="font-semibold text-primary [overflow-wrap:anywhere]">{message ?? "Done."}</p>
        : state === "failed" ? <p role="alert" className="text-[var(--haip-status-danger-fg)]">{message ?? "That didn't go through."} Ask again to retry.</p>
        : state === "no" ? <p className="text-[var(--haip-fg-subtle)]">Left as it was.</p>
        : (
          <div className="flex flex-wrap gap-2">
            <button type="button" className={cn(BTN, "bg-primary text-primary-foreground")} onClick={approve} disabled={state === "busy"}>
              {state === "busy" ? "Working…" : "Approve"}
            </button>
            <button type="button" className={cn(BTN, "border border-[var(--haip-border)] text-[var(--haip-fg-2)]")} onClick={() => setState("no")}
              disabled={state === "busy"}>Not now</button>
          </div>
        )}
    </div>
  );
}

export function LinksAndDownloads({ links, downloads }: { links: { label: string; href: string }[]; downloads: AgentDownload[] }) {
  const [error, setError] = useState<string | null>(null);
  if (!links.length && !downloads.length) return null;
  const download = async (d: AgentDownload) => {
    setError(null);
    try {
      const res = await api.get(d.path, { responseType: "blob", timeout: DOWNLOAD_TIMEOUT_MS });
      await saveBlob(toBlob(res.data, res.headers["content-type"] as string), d.filename);
    } catch (e) {
      setError(await downloadErrorMessage(e, "The download didn't work. Try again."));
    }
  };
  return (
    <div className="mt-3 flex flex-wrap items-center gap-2">
      {downloads.map(d => (
        <button key={d.path} type="button" onClick={() => download(d)} className={cn(BTN, "bg-primary text-primary-foreground")}>Download {d.label}</button>
      ))}
      {links.map(l => (
        <Link key={l.href} href={l.href} className={cn(BTN, "inline-flex items-center border border-[var(--haip-border)] text-primary")}>{l.label}</Link>
      ))}
      {error && <p role="alert" className="w-full text-[var(--haip-status-danger-fg)]">{error}</p>}
    </div>
  );
}
