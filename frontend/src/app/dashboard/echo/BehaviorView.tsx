"use client";
import { useCallback, useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/components/ui/toast";
import { Card, CardBody, CardHeader } from "@/components/ui/kit";
import { AlertCircle, ChevronDown, ChevronRight, Lock } from "@/lib/icons";
import { ToolToggleRow } from "@/components/echo/ToolToggleRow";
import {
  applyToolDependency,
  fetchEchoBehavior,
  saveEchoBehavior,
  type EchoToolItem,
} from "@/lib/echo";
import { cn } from "@/lib/utils";

const BARGE_LABELS: Record<number, { label: string; desc: string }> = {
  1: { label: "Patient", desc: "Waits ~1.4s before interrupting." },
  2: { label: "Calm", desc: "Waits ~1.1s before yielding." },
  3: { label: "Balanced", desc: "Waits ~0.8s — default for phone calls." },
  4: { label: "Responsive", desc: "Yields within ~0.55s when the guest speaks." },
  5: { label: "Quick", desc: "Yields immediately (~0.35s) on voice activity." },
};

export function BehaviorView() {
  const qc = useQueryClient();
  const { toast } = useToast();
  const { data, isLoading, error } = useQuery({
    queryKey: ["echo", "behavior", "sales"],
    queryFn: () => fetchEchoBehavior("sales"),
  });

  const [persona, setPersona] = useState("");
  const [tools, setTools] = useState<EchoToolItem[]>([]);
  const [bargeIn, setBargeIn] = useState(3);
  const [escalation, setEscalation] = useState("");
  const [dirty, setDirty] = useState(false);
  const [cascadeNote, setCascadeNote] = useState<string | null>(null);
  const [showPreview, setShowPreview] = useState(false);

  useEffect(() => {
    if (!data) return;
    setPersona(data.persona_prompt);
    setTools(data.tools);
    setBargeIn(data.barge_in);
    setEscalation(data.escalation_number);
    setDirty(false);
    setCascadeNote(null);
  }, [data]);

  const saveMut = useMutation({
    mutationFn: () =>
      saveEchoBehavior({
        agent: "sales",
        persona_prompt: persona,
        tools: tools.map(t => ({ key: t.key, enabled: t.enabled })),
        barge_in: bargeIn,
        escalation_number: escalation,
      }),
    onSuccess: res => {
      qc.setQueryData(["echo", "behavior", "sales"], res);
      setDirty(false);
      toast({ title: `Saved · prompt v${res.prompt_version}`, variant: "success" });
    },
    onError: (err: { response?: { data?: { detail?: string } } }) => {
      toast({ title: err?.response?.data?.detail || "Could not save behavior settings.", variant: "error" });
    },
  });

  const handleSave = useCallback(() => {
    if (!dirty || saveMut.isPending) return;
    saveMut.mutate();
  }, [dirty, saveMut]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        handleSave();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [handleSave]);

  if (isLoading) {
    return <div className="h-96 max-w-[720px] rounded-[calc(var(--radius)+4px)] border border-[var(--haip-border)] bg-[var(--haip-surface)]" />;
  }

  if (error || !data) {
    return (
      <div className="rounded-xl border border-[var(--haip-status-danger-bg)] bg-[var(--haip-status-danger-bg)] px-4 py-3 text-[13.5px] text-[var(--haip-status-danger-fg)]">
        Could not load behavior settings.
      </div>
    );
  }

  const moneyToolOn = tools.some(t => (t.key === "negotiate" || t.key === "send_hold_link") && t.enabled);

  return (
    <div className="max-w-[720px] space-y-4 pb-20">
      {!data.has_clone && (
        <div className="flex items-center gap-2 rounded-xl bg-[var(--haip-status-danger-bg)] px-3.5 py-2.5 text-[13px] text-[var(--haip-status-danger-fg)]">
          <AlertCircle size={15} className="shrink-0" />
          <span>No cloned voice yet, Echo will use the default voice.</span>
        </div>
      )}

      <Card>
        <CardHeader
          tone="plain"
          title="Persona"
          description={`Prompt v${data.prompt_version} · Echo Sales`}
        />
        <CardBody className="space-y-3 pt-1">
          <div className="rounded-xl border border-[var(--haip-border)] bg-[var(--haip-surface)] p-3 text-[12.5px] leading-relaxed text-[var(--haip-fg-subtle)]">
            <div className="mb-1 flex items-center gap-1.5 font-semibold text-[var(--haip-fg-2)]">
              <Lock size={13} /> Fixed hard rules (always applied above persona)
            </div>
            <p>{data.hard_rules}</p>
          </div>

          <div>
            <textarea
              value={persona}
              maxLength={2000}
              rows={5}
              onChange={e => {
                setPersona(e.target.value);
                setDirty(true);
              }}
              placeholder="Optional tone, language preferences, or hospitality details appended after the hard rules."
              className="w-full rounded-xl border border-[var(--haip-border)] bg-[var(--haip-card)] p-3 text-[14px] leading-relaxed text-[var(--haip-fg)] placeholder:text-[var(--haip-fg-subtle)] focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
            />
            <div className="mt-1 flex justify-end text-[12px] tabular-nums text-[var(--haip-fg-subtle)]">
              {persona.length} / 2000
            </div>
          </div>

          <div>
            <button
              type="button"
              onClick={() => setShowPreview(v => !v)}
              aria-expanded={showPreview}
              className="inline-flex min-h-9 items-center gap-1.5 text-[13px] font-semibold text-primary"
            >
              {showPreview ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
              Preview compiled prompt
            </button>
            {showPreview && (
              <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap rounded-xl border border-[var(--haip-border)] bg-[var(--haip-surface)] p-3 font-mono text-[11.5px] leading-relaxed text-[var(--haip-fg-2)]">
                {data.compiled_prompt_preview}
              </pre>
            )}
          </div>
        </CardBody>
      </Card>

      <Card>
        <CardHeader tone="plain" title="Tools" description="Control what Echo can read or send mid-call" />
        <CardBody className="pt-1">
          {tools.map(tool => (
            <ToolToggleRow
              key={tool.key}
              tool={tool}
              note={tool.key === "availability_quote" ? cascadeNote : null}
              onToggle={(key, next) => {
                const res = applyToolDependency(tools, key, next);
                setTools(res.tools);
                setCascadeNote(res.cascadeNote);
                setDirty(true);
              }}
            />
          ))}
        </CardBody>
      </Card>

      <Card>
        <CardHeader tone="plain" title="Barge-in sensitivity" description="How quickly Echo stops speaking when the caller interrupts" />
        <CardBody className="space-y-2.5 pt-1">
          <div role="radiogroup" aria-label="Barge-in sensitivity" className="grid grid-cols-5 gap-1.5 rounded-xl bg-[var(--haip-surface)] p-1">
            {[1, 2, 3, 4, 5].map(step => {
              const active = bargeIn === step;
              return (
                <button
                  key={step}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => {
                    setBargeIn(step);
                    setDirty(true);
                  }}
                  onKeyDown={e => {
                    if (e.key === "ArrowRight") {
                      setBargeIn(Math.min(5, step + 1));
                      setDirty(true);
                    } else if (e.key === "ArrowLeft") {
                      setBargeIn(Math.max(1, step - 1));
                      setDirty(true);
                    }
                  }}
                  className={cn(
                    "min-h-11 rounded-lg text-[13px] font-semibold transition-colors",
                    active
                      ? "bg-primary text-primary-foreground shadow-[var(--haip-shadow-sm)]"
                      : "text-[var(--haip-fg-2)] hover:bg-[var(--hover-bg)]",
                  )}
                >
                  {step}
                </button>
              );
            })}
          </div>
          <p className="text-[12.5px] text-[var(--haip-fg-subtle)]">
            <span className="font-semibold text-[var(--haip-fg-2)]">{BARGE_LABELS[bargeIn]?.label}:</span> {BARGE_LABELS[bargeIn]?.desc}
          </p>
        </CardBody>
      </Card>

      <Card>
        <CardHeader tone="plain" title="Escalation number" description="Calls forward here when paused or handed to a person" />
        <CardBody className="pt-1">
          <input
            type="tel"
            value={escalation}
            onChange={e => {
              setEscalation(e.target.value);
              setDirty(true);
            }}
            placeholder="+91 98450 00000"
            aria-label="Escalation phone number"
            className="h-11 w-full rounded-xl border border-[var(--haip-border)] bg-[var(--haip-card)] px-3.5 text-[14px] tabular-nums text-[var(--haip-fg)] placeholder:text-[var(--haip-fg-subtle)] focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
          />
          {moneyToolOn && !escalation.trim() && (
            <p className="mt-2 text-[12.5px] text-[var(--haip-accent-ink)]">
              Required while Negotiate or Send hold link is turned on.
            </p>
          )}
        </CardBody>
      </Card>

      {dirty && (
        <div className="fixed inset-x-4 bottom-4 z-40 mx-auto flex max-w-[720px] items-center justify-between gap-3 rounded-2xl border border-[var(--haip-border-strong)] bg-[var(--haip-card)] px-4 py-3 shadow-[var(--haip-shadow-lg)] transition-transform duration-150 ease-out">
          <span className="text-[13.5px] font-medium text-[var(--haip-fg)]">Unsaved changes</span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setPersona(data.persona_prompt);
                setTools(data.tools);
                setBargeIn(data.barge_in);
                setEscalation(data.escalation_number);
                setDirty(false);
                setCascadeNote(null);
              }}
              className="min-h-11 rounded-xl border border-[var(--haip-border)] px-4 text-[13.5px] font-semibold text-[var(--haip-fg-2)]"
            >
              Discard
            </button>
            <button
              type="button"
              disabled={saveMut.isPending}
              onClick={handleSave}
              className="min-h-11 rounded-xl bg-primary px-4 text-[13.5px] font-semibold text-primary-foreground active:scale-[0.98] disabled:opacity-50"
            >
              {saveMut.isPending ? "Saving…" : "Save changes"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
