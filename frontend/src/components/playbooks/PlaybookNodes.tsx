"use client";
// Custom @xyflow/react nodes styled in HAIP's hospitality design system:
// Evergreen (#145441) Triggers, Warm Gold (#B88A44) Logic/Waits, Sage/Charcoal (#2F453E) Actions.
import { Handle, Position, type NodeProps } from "@xyflow/react";
import {
  Bell,
  Clock,
  GitBranch,
  Moon,
  Play,
  ShieldAlert,
  Zap,
} from "lucide-react";
import type { PlaybookNodeData, PlaybookNodeType } from "@/lib/playbooks";

const HEADER_STYLE: Record<PlaybookNodeType, { bg: string; label: string; Icon: typeof Zap }> = {
  trigger: { bg: "#145441", label: "Trigger", Icon: Zap },
  wait: { bg: "#B88A44", label: "Wait", Icon: Clock },
  condition: { bg: "#B88A44", label: "Condition", Icon: GitBranch },
  quiet_hours: { bg: "#B88A44", label: "Quiet Hours", Icon: Moon },
  stop_if: { bg: "#B88A44", label: "Stop Guard", Icon: ShieldAlert },
  action: { bg: "#2F453E", label: "HAIP Action", Icon: Play },
};

function NodeSubtitle(type: PlaybookNodeType, data: PlaybookNodeData): string {
  const cfg = (data.config || {}) as Record<string, unknown>;
  if (type === "trigger") return String(data.trigger_type || "Event");
  if (type === "wait") return `${cfg.amount ?? 15} ${String(cfg.unit ?? "minutes")}`;
  if (type === "condition") return `${String(cfg.field ?? "field")} ${String(cfg.operator ?? "==")} ${String(cfg.value ?? "")}`;
  if (type === "quiet_hours") return `${cfg.start_hour ?? 21}:00–${cfg.end_hour ?? 8}:00 IST → ${cfg.release_hour ?? 8}:${String(cfg.release_minute ?? 30).padStart(2, "0")}`;
  if (type === "stop_if") {
    const flags = [cfg.stop_on_reply ? "reply" : null, cfg.stop_on_booked ? "booking" : null].filter(Boolean);
    return flags.length ? `Stop on ${flags.join(" or ")}` : "Continue";
  }
  return String(data.action_name || "action").replaceAll("_", " ");
}

function BasePlaybookNode({ type, data, selected }: { type: PlaybookNodeType; data: PlaybookNodeData & { _simulated?: boolean }; selected?: boolean }) {
  const meta = HEADER_STYLE[type] || HEADER_STYLE.action;
  const Icon = meta.Icon;
  const highlighted = Boolean(data._simulated);
  const isCondition = type === "condition";

  return (
    <div
      className={`min-w-[215px] max-w-[240px] overflow-hidden rounded-xl border bg-white shadow-sm transition ${
        highlighted
          ? "border-[#E8876B] ring-2 ring-[#E8876B]/50"
          : selected
          ? "border-[#145441] ring-2 ring-[#145441]/25"
          : "border-[#E2DACB]"
      }`}
    >
      {type !== "trigger" && (
        <Handle type="target" position={Position.Top} className="!h-2.5 !w-2.5 !border-2 !border-white !bg-[#145441]" />
      )}
      <div className="flex items-center justify-between px-3 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-white" style={{ backgroundColor: meta.bg }}>
        <span className="flex items-center gap-1.5">
          <Icon className="h-3 w-3" />
          {meta.label}
        </span>
        {highlighted && <span className="rounded bg-[#E8876B] px-1.5 py-0.5 text-[9px] text-white">Trace</span>}
      </div>
      <div className="px-3 py-2.5">
        <div className="text-xs font-semibold text-[#1A1A18]">{data.label}</div>
        <div className="mt-0.5 truncate text-[11px] text-[#6B6458]">{NodeSubtitle(type, data)}</div>
      </div>

      {isCondition ? (
        <div className="flex items-center justify-between border-t border-[#EFEAE0] bg-[#FAF8F4] px-4 py-1 text-[10px] font-semibold">
          <span className="text-[#145441]">Yes</span>
          <span className="text-[#B4523A]">No</span>
          <Handle
            type="source"
            id="yes"
            position={Position.Bottom}
            style={{ left: "28%", background: "#145441" }}
            className="!h-2.5 !w-2.5 !border-2 !border-white"
          />
          <Handle
            type="source"
            id="no"
            position={Position.Bottom}
            style={{ left: "72%", background: "#B4523A" }}
            className="!h-2.5 !w-2.5 !border-2 !border-white"
          />
        </div>
      ) : (
        <Handle type="source" position={Position.Bottom} className="!h-2.5 !w-2.5 !border-2 !border-white !bg-[#145441]" />
      )}
    </div>
  );
}

export const PLAYBOOK_NODE_TYPES = {
  trigger: (props: NodeProps) => <BasePlaybookNode type="trigger" data={props.data as PlaybookNodeData} selected={props.selected} />,
  wait: (props: NodeProps) => <BasePlaybookNode type="wait" data={props.data as PlaybookNodeData} selected={props.selected} />,
  condition: (props: NodeProps) => <BasePlaybookNode type="condition" data={props.data as PlaybookNodeData} selected={props.selected} />,
  quiet_hours: (props: NodeProps) => <BasePlaybookNode type="quiet_hours" data={props.data as PlaybookNodeData} selected={props.selected} />,
  stop_if: (props: NodeProps) => <BasePlaybookNode type="stop_if" data={props.data as PlaybookNodeData} selected={props.selected} />,
  action: (props: NodeProps) => <BasePlaybookNode type="action" data={props.data as PlaybookNodeData} selected={props.selected} />,
};

export { Bell };
