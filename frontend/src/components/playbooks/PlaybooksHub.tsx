"use client";
// HAIP Playbooks Hub (/dashboard/playbooks)
// Warm Stone #F7F3EC, Evergreen #145441, Terracotta #E8876B, Fraunces + Onest.
import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  Loader2,
  MessageSquareText,
  Plus,
  Trash2,
  Workflow,
} from "lucide-react";
import {
  playbooksApi,
  TRIGGER_LABELS,
  type Playbook,
  type PlaybookTemplate,
} from "@/lib/playbooks";

export function PlaybooksHub() {
  const router = useRouter();
  const [playbooks, setPlaybooks] = useState<Playbook[]>([]);
  const [templates, setTemplates] = useState<PlaybookTemplate[]>([]);
  const [loading, setLoading] = useState(true);
  const [cloningKey, setCloningKey] = useState<string | null>(null);
  const [prompt, setPrompt] = useState("");
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([playbooksApi.list(), playbooksApi.templates()])
      .then(([listRes, tplRes]) => {
        setPlaybooks(listRes.items || []);
        setTemplates(tplRes.items || []);
      })
      .catch((e) => setError(e instanceof Error ? e.message : "Could not load playbooks."))
      .finally(() => setLoading(false));
  }, []);

  async function useTemplate(key: string) {
    setCloningKey(key);
    setError(null);
    try {
      const created = await playbooksApi.cloneTemplate(key);
      router.push(`/dashboard/playbooks/${created.id}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not clone template.");
      setCloningKey(null);
    }
  }

  async function togglePlaybook(pb: Playbook) {
    try {
      const res = await playbooksApi.toggle(pb.id);
      setPlaybooks((prev) => prev.map((x) => (x.id === pb.id ? { ...x, is_active: res.is_active } : x)));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not toggle playbook.");
    }
  }

  async function deletePlaybook(id: string) {
    try {
      await playbooksApi.remove(id);
      setPlaybooks((prev) => prev.filter((x) => x.id !== id));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not delete playbook.");
    }
  }

  async function handlePromptGenerate(e: React.FormEvent) {
    e.preventDefault();
    const clean = prompt.trim();
    if (!clean || generating) return;
    setGenerating(true);
    setError(null);
    try {
      const { job_id } = await playbooksApi.promptGenerate(clean);
      const started = Date.now();
      while (Date.now() - started < 60_000) {
        await new Promise((r) => setTimeout(r, 1200));
        const res = await playbooksApi.pollPromptGenerate(job_id);
        if (res.status === "ready" && res.playbook_id) {
          router.push(`/dashboard/playbooks/${res.playbook_id}`);
          return;
        }
        if (res.status === "failed") {
          setError(res.error || "Could not generate playbook.");
          setGenerating(false);
          return;
        }
      }
      setError("Generation timed out. Try again or clone a template.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not start workflow builder.");
    } finally {
      setGenerating(false);
    }
  }

  return (
    <div className="min-h-[calc(100vh-4rem)] space-y-8 bg-[#F7F3EC] p-4 sm:p-8">
      {/* Header */}
      <div className="mx-auto max-w-6xl space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <div className="mb-1 inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.18em] text-[#145441]">
              <Workflow className="h-3.5 w-3.5" /> HAIP Playbooks
            </div>
            <h1 className="font-[family-name:var(--font-display)] text-3xl font-semibold text-[#1A1A18]">
              Automated Guest Journeys
            </h1>
            <p className="mt-1 text-sm text-[#6B6458]">
              Build calm, client-configurable workflows with quiet-hours protection, Echo calls, WhatsApp follow-ups, and full dry-run simulation.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void useTemplate("instant_lead_to_echo_call")}
            className="inline-flex h-11 items-center gap-2 rounded-xl bg-[#145441] px-4 text-sm font-semibold !text-white shadow-sm hover:bg-[#0f4032]"
          >
            <Plus className="h-4 w-4 text-white" /> New from Template
          </button>
        </div>

        {/* Phase 3 AI "Describe Your Workflow" Bar */}
        <form
          onSubmit={handlePromptGenerate}
          className="rounded-2xl border border-[#E2DACB] bg-white p-4 shadow-sm"
        >
          <div className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.16em] text-[#B4523A]">
            <MessageSquareText className="h-3.5 w-3.5" /> Describe Your Workflow (Creates a Draft)
          </div>
          <div className="flex flex-col gap-2 sm:flex-row">
            <input
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              disabled={generating}
              placeholder='e.g. "When a Meta Ad lead arrives, wait 2 minutes, call with Echo; if missed, send WhatsApp and retry tomorrow at 9 AM"'
              className="h-11 flex-1 rounded-xl border border-[#DCD4C5] bg-[#F7F3EC]/60 px-3.5 text-sm outline-none focus:border-[#145441]"
            />
            <button
              type="submit"
              disabled={generating || !prompt.trim()}
              className="inline-flex h-11 shrink-0 items-center justify-center gap-2 rounded-xl bg-[#C85A3D] px-5 text-sm font-semibold !text-white transition hover:bg-[#b04b31] disabled:bg-[#D5CEC0] disabled:!text-[#5A544A]"
            >
              {generating ? <Loader2 className="h-4 w-4 animate-spin text-white" /> : <ArrowRight className="h-4 w-4 text-white" />}
              {generating ? "Drafting…" : "Generate Draft"}
            </button>
          </div>
        </form>

        {error && (
          <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-medium text-red-700">
            {error}
          </div>
        )}

        {/* Active & Draft Playbooks */}
        <section className="space-y-3">
          <h2 className="text-sm font-semibold uppercase tracking-wider text-[#6B6458]">
            Your Playbooks ({playbooks.length})
          </h2>
          {loading ? (
            <div className="flex h-28 items-center justify-center rounded-2xl border border-[#E2DACB] bg-white text-xs text-[#6B6458]">
              <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Loading playbooks…
            </div>
          ) : playbooks.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[#CFC5B2] bg-white/70 p-8 text-center text-sm text-[#6B6458]">
              No playbooks yet — pick any ready-made hospitality template below to launch in one click.
            </div>
          ) : (
            <div className="overflow-x-auto rounded-2xl border border-[#E2DACB] bg-white shadow-sm">
              <table className="w-full min-w-[680px] text-left text-xs">
                <thead className="border-b border-[#EFEAE0] bg-[#FAF8F4] text-[10px] font-semibold uppercase tracking-wider text-[#6B6458]">
                  <tr>
                    <th className="px-4 py-3">Playbook</th>
                    <th className="px-4 py-3">Trigger</th>
                    <th className="px-4 py-3 text-center">Runs (30D)</th>
                    <th className="px-4 py-3 text-center">Waiting</th>
                    <th className="px-4 py-3 text-center">Completion</th>
                    <th className="px-4 py-3 text-center">Active</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F0ECE3]">
                  {playbooks.map((pb) => (
                    <tr key={pb.id} className="hover:bg-[#F7F3EC]/40">
                      <td className="px-4 py-3.5">
                        <Link href={`/dashboard/playbooks/${pb.id}`} className="font-semibold text-[#1A1A18] hover:text-[#145441] hover:underline">
                          {pb.name}
                        </Link>
                        {pb.description && <div className="mt-0.5 line-clamp-1 text-[11px] text-[#6B6458]">{pb.description}</div>}
                      </td>
                      <td className="px-4 py-3.5">
                        <span className="rounded-full bg-[#145441]/10 px-2.5 py-1 text-[11px] font-medium text-[#145441]">
                          {TRIGGER_LABELS[pb.trigger_type] || pb.trigger_type}
                        </span>
                      </td>
                      <td className="px-4 py-3.5 text-center font-semibold tabular-nums">{pb.stats?.runs_30d ?? 0}</td>
                      <td className="px-4 py-3.5 text-center font-semibold tabular-nums text-[#B88A44]">{pb.stats?.waiting_runs ?? 0}</td>
                      <td className="px-4 py-3.5 text-center font-semibold tabular-nums">{pb.stats?.completion_rate ?? 0}%</td>
                      <td className="px-4 py-3.5 text-center">
                        <button
                          type="button"
                          onClick={() => void togglePlaybook(pb)}
                          aria-label={`Toggle ${pb.name}`}
                          className={`inline-flex h-6 w-11 items-center rounded-full p-0.5 transition ${
                            pb.is_active ? "bg-[#145441]" : "bg-[#D5CEC0]"
                          }`}
                        >
                          <span
                            className={`h-5 w-5 rounded-full bg-white shadow transition ${
                              pb.is_active ? "translate-x-5" : "translate-x-0"
                            }`}
                          />
                        </button>
                      </td>
                      <td className="px-4 py-3.5 text-right">
                        <div className="inline-flex items-center gap-2">
                          <Link
                            href={`/dashboard/playbooks/${pb.id}`}
                            className="inline-flex h-8 items-center gap-1 rounded-lg border border-[#DCD4C5] bg-white px-3 font-medium text-[#145441] hover:bg-[#F7F3EC]"
                          >
                            Edit <ArrowRight className="h-3 w-3" />
                          </Link>
                          <button
                            type="button"
                            onClick={() => void deletePlaybook(pb.id)}
                            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[#DCD4C5] text-red-600 hover:bg-red-50"
                            title="Delete playbook"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* 1-Click Template Gallery */}
        <section className="space-y-3">
          <h2 className="text-sm font-semibold uppercase tracking-wider text-[#6B6458]">
            1-Click Hospitality Templates
          </h2>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
            {templates.map((tpl) => (
              <div
                key={tpl.key}
                className="flex flex-col justify-between rounded-2xl border border-[#E2DACB] bg-white p-5 shadow-sm transition hover:border-[#145441]/50"
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="rounded-full bg-[#145441]/10 px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-[#145441]">
                      {TRIGGER_LABELS[tpl.trigger_type] || tpl.trigger_type}
                    </span>
                    <span className="text-[10px] uppercase tracking-wider text-[#6B6458]">
                      {tpl.category.replace("_", " ")}
                    </span>
                  </div>
                  <h3 className="mt-2.5 font-[family-name:var(--font-display)] text-lg font-semibold text-[#1A1A18]">
                    {tpl.name}
                  </h3>
                  <p className="mt-1 text-xs leading-relaxed text-[#6B6458]">{tpl.description}</p>
                  <ul className="mt-3 space-y-1 border-t border-[#F0ECE3] pt-3 text-[11px] text-[#4E4940]">
                    {tpl.preview_steps.map((st, idx) => (
                      <li key={idx} className="flex gap-1.5">
                        <span className="font-semibold text-[#145441]">{idx + 1}.</span>
                        <span>{st}</span>
                      </li>
                    ))}
                  </ul>
                </div>
                <button
                  type="button"
                  disabled={cloningKey === tpl.key}
                  onClick={() => void useTemplate(tpl.key)}
                  className="mt-4 inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-xl bg-[#145441] text-xs font-semibold !text-white transition hover:bg-[#0f4032] disabled:opacity-60"
                >
                  {cloningKey === tpl.key ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                  {cloningKey === tpl.key ? "Cloning…" : "Use Template"}
                </button>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
