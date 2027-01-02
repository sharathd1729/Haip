// Hand-written types, node palette catalog, and API helpers for HAIP Playbooks.
import api from "@/lib/api";

export type TriggerType =
  | "lead.created"
  | "call.completed"
  | "message.received"
  | "quote.sent"
  | "booking.confirmed"
  | "checkin.upcoming"
  | "checkout.completed";

export type PlaybookNodeType = "trigger" | "wait" | "condition" | "quiet_hours" | "stop_if" | "action";

export type ActionName =
  | "trigger_echo_call"
  | "send_whatsapp_template"
  | "send_itinerary_quote"
  | "send_payment_link"
  | "move_lead_stage"
  | "assign_staff"
  | "create_ops_task"
  | "send_review_referral";

export interface PlaybookNodeData extends Record<string, unknown> {
  label: string;
  trigger_type?: TriggerType;
  action_name?: ActionName;
  config?: Record<string, unknown>;
}

export interface PlaybookNode {
  id: string;
  type: PlaybookNodeType;
  position: { x: number; y: number };
  data: PlaybookNodeData;
}

export interface PlaybookEdge {
  id: string;
  source: string;
  target: string;
  sourceHandle?: string | null;
  label?: string | null;
}

export interface PlaybookGraph {
  nodes: PlaybookNode[];
  edges: PlaybookEdge[];
}

export interface PlaybookStats {
  runs_30d: number;
  waiting_runs: number;
  completed_runs: number;
  completion_rate: number;
}

export interface Playbook {
  id: string;
  name: string;
  description: string;
  category: string;
  is_active: boolean;
  trigger_type: TriggerType;
  trigger_filters: Record<string, unknown>;
  graph: PlaybookGraph;
  version: number;
  created_at?: string | null;
  updated_at?: string | null;
  stats: PlaybookStats;
}

export interface PlaybookTemplate {
  key: string;
  name: string;
  category: string;
  trigger_type: TriggerType;
  description: string;
  preview_steps: string[];
  graph: PlaybookGraph;
}

export interface PlaybookRun {
  id: string;
  playbook_id: string;
  entity_type: string;
  entity_id: string;
  status: "running" | "waiting" | "completed" | "cancelled" | "failed";
  current_node_id?: string | null;
  next_run_at?: string | null;
  step_count: number;
  cancel_reason?: string | null;
  started_at?: string | null;
  completed_at?: string | null;
}

export interface PlaybookStepLog {
  id: string;
  run_id: string;
  playbook_id: string;
  node_id: string;
  node_type: string;
  action_name?: string | null;
  status: "success" | "skipped" | "deferred" | "failed";
  input: Record<string, unknown>;
  output: Record<string, unknown>;
  error_message?: string | null;
  executed_at?: string | null;
}

export interface SimulationResult {
  status: string;
  visited_nodes: string[];
  visited_edges: string[];
  steps: {
    node_id: string;
    label?: string;
    node_type: string;
    action_name?: string;
    status: string;
    detail: string;
  }[];
  error?: string;
}

export const TRIGGER_LABELS: Record<TriggerType, string> = {
  "lead.created": "Lead Created",
  "call.completed": "Call Completed",
  "message.received": "Message Received",
  "quote.sent": "Quote Sent",
  "booking.confirmed": "Booking Confirmed",
  "checkin.upcoming": "Check-In Upcoming",
  "checkout.completed": "Checkout Completed",
};

export const PALETTE_ITEMS: {
  group: "Triggers" | "Logic & Timing" | "HAIP Actions";
  type: PlaybookNodeType;
  label: string;
  trigger_type?: TriggerType;
  action_name?: ActionName;
  defaultConfig?: Record<string, unknown>;
  hint: string;
}[] = [
  // Triggers
  { group: "Triggers", type: "trigger", trigger_type: "lead.created", label: "Lead Created", hint: "New Meta, website or call lead" },
  { group: "Triggers", type: "trigger", trigger_type: "call.completed", label: "Call Completed", hint: "After Echo or staff call finishes" },
  { group: "Triggers", type: "trigger", trigger_type: "message.received", label: "Message Received", hint: "Inbound WhatsApp or IG DM" },
  { group: "Triggers", type: "trigger", trigger_type: "quote.sent", label: "Quote Sent", hint: "Tariff or itinerary shared" },
  { group: "Triggers", type: "trigger", trigger_type: "booking.confirmed", label: "Booking Confirmed", hint: "Reservation locked" },
  { group: "Triggers", type: "trigger", trigger_type: "checkin.upcoming", label: "Check-In Upcoming", hint: "24h prior to arrival" },
  { group: "Triggers", type: "trigger", trigger_type: "checkout.completed", label: "Checkout Completed", hint: "After stay ends" },
  // Logic & Timing
  { group: "Logic & Timing", type: "wait", label: "Wait / Delay", defaultConfig: { amount: 15, unit: "minutes", stop_on_reply: true, stop_on_booked: true }, hint: "Pause safely in Postgres" },
  { group: "Logic & Timing", type: "condition", label: "Condition (If / Else)", defaultConfig: { field: "call.outcome", operator: "==", value: "missed" }, hint: "Branch Yes or No" },
  { group: "Logic & Timing", type: "quiet_hours", label: "Quiet Hours (IST)", defaultConfig: { start_hour: 21, end_hour: 8, release_hour: 8, release_minute: 30 }, hint: "9 PM–8 AM → 8:30 AM" },
  { group: "Logic & Timing", type: "stop_if", label: "Stop If", defaultConfig: { stop_on_reply: true, stop_on_booked: true }, hint: "Cancel if guest replies/books" },
  // HAIP Actions
  { group: "HAIP Actions", type: "action", action_name: "trigger_echo_call", label: "Trigger Echo Call", defaultConfig: { script_key: "default_speed_to_lead", cooldown_hours: 2 }, hint: "AI voice call (2h cooldown)" },
  { group: "HAIP Actions", type: "action", action_name: "send_whatsapp_template", label: "Send WhatsApp", defaultConfig: { template_name: "welcome_brochure_v1", message_preview: "" }, hint: "Approved WABA template" },
  { group: "HAIP Actions", type: "action", action_name: "send_itinerary_quote", label: "Send Itinerary Quote", defaultConfig: { channel: "whatsapp" }, hint: "Latest branded quotation" },
  { group: "HAIP Actions", type: "action", action_name: "send_payment_link", label: "Send Payment Link", defaultConfig: { include_packing_tips: false }, hint: "Advance or balance Razorpay link" },
  { group: "HAIP Actions", type: "action", action_name: "move_lead_stage", label: "Move Lead Stage", defaultConfig: { stage_key: "quoted" }, hint: "Update pipeline stage" },
  { group: "HAIP Actions", type: "action", action_name: "assign_staff", label: "Assign Staff", defaultConfig: { role: "reservations", escalate: false }, hint: "Assign or escalate owner" },
  { group: "HAIP Actions", type: "action", action_name: "create_ops_task", label: "Create Ops Task", defaultConfig: { title: "Follow up", priority: "high", due_minutes: 30 }, hint: "Add SLA-tracked task" },
  { group: "HAIP Actions", type: "action", action_name: "send_review_referral", label: "Review & Referral", defaultConfig: { include_discount_text: true }, hint: "Personal loyalty code" },
];

export const SAMPLE_SCENARIOS: { key: string; label: string; payload: Record<string, unknown>; simulated_hour_ist: number }[] = [
  { key: "meta_missed", label: "Meta Ad Lead — Echo Call Missed (10 PM IST)", payload: { source: "meta_fb", call: { outcome: "missed" }, wants_quote: false, stage: "new" }, simulated_hour_ist: 22 },
  { key: "wants_quote", label: "Call Completed — Wants Quote (11 AM IST)", payload: { source: "inbound_call", call: { outcome: "answered" }, wants_quote: true, stage: "contacted" }, simulated_hour_ist: 11 },
  { key: "quoted_open", label: "Abandoned Quote — Still Quoted (2 PM IST)", payload: { stage: "quoted", replied: false, booked: false }, simulated_hour_ist: 14 },
  { key: "happy_checkout", label: "Post-Checkout — 5★ Rating", payload: { rating: 5, booked: true }, simulated_hour_ist: 16 },
  { key: "ops_open", label: "Pre-Arrival Ops Task Still Open", payload: { task_status: "open" }, simulated_hour_ist: 10 },
];

export const playbooksApi = {
  templates: () => api.get<{ items: PlaybookTemplate[]; count: number }>("/playbooks/templates").then(r => r.data),
  cloneTemplate: (key: string) => api.post<Playbook>(`/playbooks/from-template/${encodeURIComponent(key)}`).then(r => r.data),
  list: () => api.get<{ items: Playbook[]; count: number }>("/playbooks").then(r => r.data),
  get: (id: string) => api.get<Playbook>(`/playbooks/${id}`).then(r => r.data),
  create: (payload: { name: string; description?: string; category?: string; trigger_type: TriggerType; graph: PlaybookGraph; is_active?: boolean }) =>
    api.post<Playbook>("/playbooks", payload).then(r => r.data),
  update: (id: string, payload: Partial<{ name: string; description: string; category: string; trigger_type: TriggerType; graph: PlaybookGraph; is_active: boolean }>) =>
    api.put<Playbook>(`/playbooks/${id}`, payload).then(r => r.data),
  remove: (id: string) => api.delete(`/playbooks/${id}`).then(r => r.data),
  toggle: (id: string) => api.post<{ id: string; is_active: boolean }>(`/playbooks/${id}/toggle`).then(r => r.data),
  simulate: (id: string, body: { payload: Record<string, unknown>; simulated_hour_ist?: number }) =>
    api.post<SimulationResult>(`/playbooks/${id}/simulate`, body).then(r => r.data),
  runs: (id: string) => api.get<{ items: PlaybookRun[]; count: number }>(`/playbooks/${id}/runs`).then(r => r.data),
  runLogs: (runId: string) => api.get<{ run: PlaybookRun; logs: PlaybookStepLog[] }>(`/playbooks/runs/${runId}/logs`).then(r => r.data),
  promptGenerate: (prompt: string) => api.post<{ job_id: string; status: string }>("/playbooks/prompt-generate", { prompt }).then(r => r.data),
  pollPromptGenerate: (jobId: string) =>
    api.get<{ job_id: string; status: "pending" | "ready" | "failed"; playbook_id?: string; name?: string; error?: string }>(`/playbooks/prompt-generate/${jobId}`).then(r => r.data),
};
