"use client";
import { useState } from "react";
import { Card, Sparkline, StatusPill, type Tone } from "@/components/ui/kit";
import { Phone, Volume2 } from "@/lib/icons";
import { formatRelativeTime, type EchoFleetAgent } from "@/lib/echo";
import { cn } from "@/lib/utils";

const STATE_PILL: Record<EchoFleetAgent["state"], { label: string; tone: Tone }> = {
  live: { label: "Live", tone: "success" },
  paused: { label: "Paused", tone: "warning" },
  not_set_up: { label: "Not set up", tone: "neutral" },
};

export function AgentCard({
  agent,
  onSelect,
  onToggle,
  busy,
}: {
  agent: EchoFleetAgent;
  onSelect?: (key: string) => void;
  onToggle?: (key: string, next: boolean) => void;
  busy?: boolean;
}) {
  const [confirmPause, setConfirmPause] = useState(false);
  const pill = STATE_PILL[agent.state];
  const isNotSetUp = agent.state === "not_set_up";

  if (isNotSetUp) {
    return (
      <Card
        data-testid={`agent-card-${agent.key}`}
        className="flex flex-col justify-between border-dashed border-[var(--haip-border-strong)] bg-[var(--haip-surface)] p-5 shadow-none"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="font-[family-name:var(--font-display)] text-[19px] font-semibold text-[var(--haip-fg)]">
              {agent.label}
            </h3>
            <p className="mt-1.5 text-[13.5px] text-[var(--haip-fg-subtle)]">
              {agent.label} is not set up yet
            </p>
          </div>
          <StatusPill tone={pill.tone}>{pill.label}</StatusPill>
        </div>
        <div className="mt-5 flex items-center justify-between gap-3">
          <span className="text-[12.5px] text-[var(--haip-fg-subtle)]">Coming in a later phase</span>
          <button
            type="button"
            disabled
            className="min-h-11 rounded-xl border border-[var(--haip-border)] bg-[var(--haip-card)] px-4 text-[13.5px] font-semibold text-[var(--haip-fg-subtle)] opacity-60"
          >
            Set up
          </button>
        </div>
      </Card>
    );
  }

  const handleSwitchClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (busy || !onToggle) return;
    if (agent.enabled) {
      setConfirmPause(true);
    } else {
      onToggle(agent.key, true);
    }
  };

  return (
    <Card
      data-testid={`agent-card-${agent.key}`}
      onClick={() => onSelect?.(agent.key)}
      role="button"
      tabIndex={0}
      onKeyDown={e => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onSelect?.(agent.key);
        }
      }}
      className={cn(
        "cursor-pointer p-5 text-left transition-shadow hover:shadow-[var(--haip-shadow-md)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary",
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-[family-name:var(--font-display)] text-[20px] font-semibold text-[var(--haip-fg)]">
              {agent.label}
            </h3>
            <StatusPill tone={pill.tone} className="transition-opacity duration-200">{pill.label}</StatusPill>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px] text-[var(--haip-fg-2)]">
            <span className="inline-flex items-center gap-1.5 tabular-nums">
              <Phone size={14} className="text-[var(--haip-icon-neutral)]" />
              {agent.vobiz_number || "Number pending"}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <Volume2 size={14} className="text-[var(--haip-icon-neutral)]" />
              {agent.voice.name || "Default"} · {agent.voice.language || "hi-IN"}
            </span>
          </div>
        </div>

        <button
          type="button"
          role="switch"
          aria-checked={agent.enabled}
          aria-label={`Toggle ${agent.label}`}
          disabled={busy}
          onClick={handleSwitchClick}
          className={cn(
            "relative flex h-11 w-[56px] shrink-0 items-center rounded-full p-1 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary",
            agent.enabled ? "bg-primary" : "bg-[var(--haip-border-strong)]",
            busy && "opacity-60",
          )}
        >
          <span
            aria-hidden
            className={cn(
              "size-9 rounded-full bg-[var(--haip-card)] shadow-[var(--haip-shadow-sm)] transition-transform duration-150 ease-out",
              agent.enabled ? "translate-x-3" : "translate-x-0",
            )}
          />
        </button>
      </div>

      <div className="mt-5 grid grid-cols-3 gap-3 border-t border-[var(--haip-border)] pt-4">
        <div>
          <div className="text-[11.5px] font-medium text-[var(--haip-fg-subtle)]">Calls (24h)</div>
          <div className="num mt-0.5 text-[18px] font-semibold text-[var(--haip-fg)]">{agent.calls_24h}</div>
        </div>
        <div>
          <div className="text-[11.5px] font-medium text-[var(--haip-fg-subtle)]">Escalations</div>
          <div className={cn("num mt-0.5 text-[18px] font-semibold", agent.escalations_24h > 0 ? "text-[var(--haip-accent-ink)]" : "text-[var(--haip-fg)]")}>
            {agent.escalations_24h}
          </div>
        </div>
        <div>
          <div className="text-[11.5px] font-medium text-[var(--haip-fg-subtle)]">Last call</div>
          <div className="mt-1 text-[13.5px] font-medium text-[var(--haip-fg-2)]">
            {formatRelativeTime(agent.last_call_at)}
          </div>
        </div>
      </div>

      {agent.state === "live" && agent.hourly_24h.length >= 2 && (
        <div className="mt-3 flex items-center justify-between gap-2 text-[12px] text-[var(--haip-fg-subtle)]">
          <span>24h call volume</span>
          <Sparkline
            values={agent.hourly_24h}
            label={`24-hour call volume: ${agent.hourly_24h.join(", ")}`}
            width={110}
            height={22}
            className="text-primary"
          />
        </div>
      )}

      {agent.state === "paused" && (
        <p className="mt-3 text-[12.5px] text-[var(--haip-accent-ink)]">
          Callers are forwarded to {agent.escalation_number || "WhatsApp fallback"}.
        </p>
      )}

      {confirmPause && (
        <div
          onClick={e => e.stopPropagation()}
          className="mt-4 rounded-xl border border-[var(--haip-border)] bg-[var(--haip-surface)] p-3"
        >
          <p className="text-[13px] text-[var(--haip-fg)]">
            Callers will be forwarded to <span className="font-semibold tabular-nums">{agent.escalation_number || "your fallback message"}</span>.
          </p>
          <div className="mt-2.5 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setConfirmPause(false)}
              className="min-h-11 rounded-xl border border-[var(--haip-border)] bg-[var(--haip-card)] px-3.5 text-[13px] font-semibold text-[var(--haip-fg-2)] active:scale-[0.98]"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => {
                setConfirmPause(false);
                onToggle?.(agent.key, false);
              }}
              className="min-h-11 rounded-xl bg-[var(--haip-action)] px-3.5 text-[13px] font-semibold text-[var(--haip-on-action)] active:scale-[0.98]"
            >
              Pause {agent.label}
            </button>
          </div>
        </div>
      )}
    </Card>
  );
}
