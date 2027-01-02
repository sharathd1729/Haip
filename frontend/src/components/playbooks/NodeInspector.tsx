"use client";
// Right-side node configuration inspector for the visual Playbook canvas.
import { Trash2 } from "lucide-react";
import { TRIGGER_LABELS, type PlaybookNode, type TriggerType } from "@/lib/playbooks";

export function NodeInspector({
  node,
  onChange,
  onDelete,
}: {
  node: PlaybookNode | null;
  onChange: (updated: PlaybookNode) => void;
  onDelete: (id: string) => void;
}) {
  if (!node) {
    return (
      <div className="flex h-full flex-col items-center justify-center p-6 text-center text-xs text-[#6B6458]">
        Click any block on the canvas to configure its timing, condition, or HAIP action.
      </div>
    );
  }

  const cfg = (node.data.config || {}) as Record<string, unknown>;
  const patchCfg = (next: Record<string, unknown>) =>
    onChange({ ...node, data: { ...node.data, config: { ...cfg, ...next } } });

  return (
    <div className="space-y-4 p-4">
      <div className="flex items-start justify-between border-b border-[#E6DFD1] pb-3">
        <div>
          <div className="text-[10px] font-semibold uppercase tracking-widest text-[#145441]">{node.type.replace("_", " ")}</div>
          <div className="text-sm font-semibold text-[#1A1A18]">{node.data.label}</div>
        </div>
        {node.type !== "trigger" && (
          <button
            type="button"
            onClick={() => onDelete(node.id)}
            className="rounded-md border border-[#E6DFD1] p-1.5 text-red-600 hover:bg-red-50"
            title="Remove block"
            aria-label="Remove block"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      <label className="block text-xs font-medium text-[#1A1A18]">
        Block Label
        <input
          value={node.data.label}
          onChange={(e) => onChange({ ...node, data: { ...node.data, label: e.target.value } })}
          className="mt-1 h-9 w-full rounded-lg border border-[#DCD4C5] bg-white px-2.5 text-xs"
        />
      </label>

      {node.type === "trigger" && (
        <label className="block text-xs font-medium text-[#1A1A18]">
          Trigger Event
          <select
            value={node.data.trigger_type || "lead.created"}
            onChange={(e) =>
              onChange({ ...node, data: { ...node.data, trigger_type: e.target.value as TriggerType } })
            }
            className="mt-1 h-9 w-full rounded-lg border border-[#DCD4C5] bg-white px-2.5 text-xs"
          >
            {(Object.keys(TRIGGER_LABELS) as TriggerType[]).map((k) => (
              <option key={k} value={k}>
                {TRIGGER_LABELS[k]}
              </option>
            ))}
          </select>
        </label>
      )}

      {node.type === "wait" && (
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-2">
            <label className="text-xs font-medium">
              Delay
              <input
                type="number"
                min={1}
                value={Number(cfg.amount ?? 15)}
                onChange={(e) => patchCfg({ amount: Math.max(1, Number(e.target.value) || 1) })}
                className="mt-1 h-9 w-full rounded-lg border border-[#DCD4C5] bg-white px-2 text-xs tabular-nums"
              />
            </label>
            <label className="text-xs font-medium">
              Unit
              <select
                value={String(cfg.unit ?? "minutes")}
                onChange={(e) => patchCfg({ unit: e.target.value })}
                className="mt-1 h-9 w-full rounded-lg border border-[#DCD4C5] bg-white px-2 text-xs"
              >
                <option value="minutes">Minutes</option>
                <option value="hours">Hours</option>
                <option value="days">Days</option>
              </select>
            </label>
          </div>
          <label className="flex items-center gap-2 text-xs">
            <input
              type="checkbox"
              checked={Boolean(cfg.stop_on_reply)}
              onChange={(e) => patchCfg({ stop_on_reply: e.target.checked })}
            />
            Stop if guest replies
          </label>
          <label className="flex items-center gap-2 text-xs">
            <input
              type="checkbox"
              checked={Boolean(cfg.stop_on_booked)}
              onChange={(e) => patchCfg({ stop_on_booked: e.target.checked })}
            />
            Stop if guest books
          </label>
        </div>
      )}

      {node.type === "condition" && (
        <div className="space-y-2.5">
          <label className="block text-xs font-medium">
            Field
            <input
              value={String(cfg.field ?? "")}
              onChange={(e) => patchCfg({ field: e.target.value })}
              placeholder="e.g. call.outcome, wants_quote, stage, rating"
              className="mt-1 h-9 w-full rounded-lg border border-[#DCD4C5] bg-white px-2.5 text-xs"
            />
          </label>
          <label className="block text-xs font-medium">
            Operator
            <select
              value={String(cfg.operator ?? "==")}
              onChange={(e) => patchCfg({ operator: e.target.value })}
              className="mt-1 h-9 w-full rounded-lg border border-[#DCD4C5] bg-white px-2.5 text-xs"
            >
              <option value="==">equals (==)</option>
              <option value="!=">not equals (!=)</option>
              <option value=">">&gt;</option>
              <option value=">=">&gt;=</option>
              <option value="<">&lt;</option>
              <option value="<=">&lt;=</option>
              <option value="contains">contains</option>
              <option value="exists">exists</option>
            </select>
          </label>
          <label className="block text-xs font-medium">
            Value
            <input
              value={String(cfg.value ?? "")}
              onChange={(e) => {
                const raw = e.target.value;
                const val = raw === "true" ? true : raw === "false" ? false : raw;
                patchCfg({ value: val });
              }}
              placeholder="missed, true, quoted, 4…"
              className="mt-1 h-9 w-full rounded-lg border border-[#DCD4C5] bg-white px-2.5 text-xs"
            />
          </label>
        </div>
      )}

      {node.type === "quiet_hours" && (
        <div className="grid grid-cols-2 gap-2 text-xs">
          <label className="font-medium">
            Start Hour (IST)
            <input
              type="number"
              min={0}
              max={23}
              value={Number(cfg.start_hour ?? 21)}
              onChange={(e) => patchCfg({ start_hour: Number(e.target.value) })}
              className="mt-1 h-9 w-full rounded-lg border border-[#DCD4C5] bg-white px-2 text-xs"
            />
          </label>
          <label className="font-medium">
            End Hour (IST)
            <input
              type="number"
              min={0}
              max={23}
              value={Number(cfg.end_hour ?? 8)}
              onChange={(e) => patchCfg({ end_hour: Number(e.target.value) })}
              className="mt-1 h-9 w-full rounded-lg border border-[#DCD4C5] bg-white px-2 text-xs"
            />
          </label>
          <label className="font-medium">
            Resume Hour
            <input
              type="number"
              min={0}
              max={23}
              value={Number(cfg.release_hour ?? 8)}
              onChange={(e) => patchCfg({ release_hour: Number(e.target.value) })}
              className="mt-1 h-9 w-full rounded-lg border border-[#DCD4C5] bg-white px-2 text-xs"
            />
          </label>
          <label className="font-medium">
            Resume Min
            <input
              type="number"
              min={0}
              max={59}
              value={Number(cfg.release_minute ?? 30)}
              onChange={(e) => patchCfg({ release_minute: Number(e.target.value) })}
              className="mt-1 h-9 w-full rounded-lg border border-[#DCD4C5] bg-white px-2 text-xs"
            />
          </label>
        </div>
      )}

      {node.type === "stop_if" && (
        <div className="space-y-2 text-xs">
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={Boolean(cfg.stop_on_reply)}
              onChange={(e) => patchCfg({ stop_on_reply: e.target.checked })}
            />
            Cancel remaining steps if guest replies
          </label>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={Boolean(cfg.stop_on_booked)}
              onChange={(e) => patchCfg({ stop_on_booked: e.target.checked })}
            />
            Cancel remaining steps if guest books
          </label>
        </div>
      )}

      {node.type === "action" && node.data.action_name === "trigger_echo_call" && (
        <div className="space-y-2.5 text-xs">
          <label className="block font-medium">
            Echo Script Key
            <input
              value={String(cfg.script_key ?? "default_speed_to_lead")}
              onChange={(e) => patchCfg({ script_key: e.target.value })}
              className="mt-1 h-9 w-full rounded-lg border border-[#DCD4C5] bg-white px-2.5 text-xs"
            />
          </label>
          <label className="block font-medium">
            Anti-Spam Cooldown (Hours)
            <input
              type="number"
              min={0}
              value={Number(cfg.cooldown_hours ?? 2)}
              onChange={(e) => patchCfg({ cooldown_hours: Number(e.target.value) })}
              className="mt-1 h-9 w-full rounded-lg border border-[#DCD4C5] bg-white px-2.5 text-xs"
            />
          </label>
        </div>
      )}

      {node.type === "action" && node.data.action_name === "send_whatsapp_template" && (
        <div className="space-y-2.5 text-xs">
          <label className="block font-medium">
            Template Name
            <input
              value={String(cfg.template_name ?? "")}
              onChange={(e) => patchCfg({ template_name: e.target.value })}
              className="mt-1 h-9 w-full rounded-lg border border-[#DCD4C5] bg-white px-2.5 text-xs"
            />
          </label>
          <label className="block font-medium">
            Message Preview
            <textarea
              rows={3}
              value={String(cfg.message_preview ?? "")}
              onChange={(e) => patchCfg({ message_preview: e.target.value })}
              className="mt-1 w-full rounded-lg border border-[#DCD4C5] bg-white px-2.5 py-2 text-xs"
            />
          </label>
        </div>
      )}

      {node.type === "action" && node.data.action_name === "move_lead_stage" && (
        <label className="block text-xs font-medium">
          Target Stage Key
          <input
            value={String(cfg.stage_key ?? "quoted")}
            onChange={(e) => patchCfg({ stage_key: e.target.value })}
            placeholder="contacted | quoted | follow_up | booked"
            className="mt-1 h-9 w-full rounded-lg border border-[#DCD4C5] bg-white px-2.5 text-xs"
          />
        </label>
      )}

      {node.type === "action" && node.data.action_name === "create_ops_task" && (
        <div className="space-y-2.5 text-xs">
          <label className="block font-medium">
            Task Title
            <input
              value={String(cfg.title ?? "")}
              onChange={(e) => patchCfg({ title: e.target.value })}
              className="mt-1 h-9 w-full rounded-lg border border-[#DCD4C5] bg-white px-2.5 text-xs"
            />
          </label>
          <label className="block font-medium">
            Priority
            <select
              value={String(cfg.priority ?? "high")}
              onChange={(e) => patchCfg({ priority: e.target.value })}
              className="mt-1 h-9 w-full rounded-lg border border-[#DCD4C5] bg-white px-2.5 text-xs"
            >
              <option value="low">Low</option>
              <option value="medium">Medium</option>
              <option value="high">High</option>
              <option value="urgent">Urgent</option>
            </select>
          </label>
        </div>
      )}
    </div>
  );
}
