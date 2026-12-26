import api, { API_ROOT } from "@/lib/api";

export type EchoView = "fleet" | "twin" | "behavior" | "calls";
export type EchoAgentState = "live" | "paused" | "not_set_up";
export type EchoOutcome = "quoted" | "hold_sent" | "escalated" | "dropped";
export type EchoBuildStage = "queued" | "transcribing" | "extracting" | "cloning" | "ready" | "failed";

export interface EchoFleetAgent {
  key: string;
  label: string;
  state: EchoAgentState;
  enabled: boolean;
  gear: string;
  vobiz_number: string;
  escalation_number: string;
  voice: { name: string; language: string; status: "none" | "ready" | "failed" };
  calls_24h: number;
  escalations_24h: number;
  last_call_at: string | null;
  hourly_24h: number[];
}

export interface EchoSourceItem {
  source_id: string;
  filename: string;
  r2_key: string;
  size_bytes: number | null;
  status: string;
  origin: "upload" | "r2";
  added_at: string;
}

export interface EchoBuildJob {
  job_id: string;
  status: EchoBuildStage;
  stage: EchoBuildStage;
  error: string | null;
  rep_name?: string;
  language?: string;
  created_at?: string;
  updated_at?: string;
}

export interface EchoStyleDna {
  rep_name?: string;
  language?: string;
  persona_summary?: string;
  tone_markers?: string[];
  opening_patterns?: string[];
  hinglish_codemix_phrases?: string[];
  discovery_questions?: string[];
  objection_playbooks?: Array<{ objection?: string; rebuttal?: string; closing_nudge?: string } | string>;
  forbidden_habits?: string[];
  ideal_call_flow?: string[];
  system_prompt_draft?: string;
  [key: string]: unknown;
}

export interface EchoTwinData {
  rep_name: string;
  language: string;
  reference: {
    exists: boolean;
    duration_s: number;
    sample_rate: number;
    url: string | null;
    peaks: number[];
  };
  clone: {
    voice_id: string;
    voice_id_masked: string;
    status: "none" | "ready" | "failed";
    created_at: string | null;
  };
  style_dna: EchoStyleDna;
  fillers: number;
  sources: EchoSourceItem[];
  build_job: EchoBuildJob | null;
}

export interface EchoToolItem {
  key: "availability_quote" | "negotiate" | "send_hold_link";
  label: string;
  why: string;
  enabled: boolean;
}

export interface EchoBehaviorData {
  agent: string;
  persona_prompt: string;
  hard_rules: string;
  tools: EchoToolItem[];
  barge_in: number;
  escalation_number: string;
  prompt_version: number;
  has_clone: boolean;
  compiled_prompt_preview: string;
}

export interface EchoCallRow {
  id: string;
  agent: string;
  guest_name: string | null;
  guest_phone_masked: string;
  lead_id: string | null;
  started_at: string | null;
  duration_s: number;
  outcome: EchoOutcome;
  escalated: boolean;
  tool_call_count: number;
  summary: string;
}

export interface EchoTurn {
  speaker: "echo" | "guest";
  text: string;
  start: number;
  end: number;
}

export interface EchoToolCall {
  name: string;
  at: number;
  ok: boolean;
  summary: string;
}

export interface EchoCallDetail extends EchoCallRow {
  turns: EchoTurn[];
  tool_calls: EchoToolCall[];
  recording: { exists: boolean; url: string | null };
  peaks: number[];
  transfer_reason: string | null;
}

export interface EchoCallsResponse {
  items: EchoCallRow[];
  total: number;
  page: number;
  page_size: number;
}

export const OUTCOME_LABEL: Record<EchoOutcome, string> = {
  quoted: "Quoted",
  hold_sent: "Hold sent",
  escalated: "Escalated",
  dropped: "Dropped",
};

export function maskPhoneNumber(phone: string | null | undefined): string {
  if (!phone) return "";
  const digits = phone.replace(/\D/g, "");
  if (digits.length < 4) return "••••";
  return `••••${digits.slice(-4)}`;
}

export function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${String(rem).padStart(2, "0")}`;
}

export function formatRelativeTime(iso: string | null | undefined): string {
  if (!iso) return "No calls yet";
  const ts = new Date(iso).getTime();
  if (!Number.isFinite(ts)) return "—";
  const diffMin = Math.floor((Date.now() - ts) / 60_000);
  if (diffMin < 1) return "Just now";
  if (diffMin < 60) return `${diffMin} min ago`;
  const diffH = Math.floor(diffMin / 60);
  if (diffH < 24) return `${diffH}h ago`;
  return `${Math.floor(diffH / 24)}d ago`;
}

/** Downsample an arbitrary peak array into `targetCount` normalized 0–1 bars. */
export function downsamplePeaks(peaks: number[], targetCount = 120): number[] {
  if (!peaks.length || targetCount <= 0) return [];
  if (peaks.length <= targetCount) {
    return peaks.map(v => Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0)));
  }
  const out: number[] = [];
  const step = peaks.length / targetCount;
  for (let i = 0; i < targetCount; i++) {
    const start = Math.floor(i * step);
    const end = Math.max(start + 1, Math.min(peaks.length, Math.floor((i + 1) * step)));
    let max = 0;
    for (let j = start; j < end; j++) {
      const v = Number.isFinite(peaks[j]) ? peaks[j] : 0;
      if (v > max) max = v;
    }
    out.push(Math.max(0, Math.min(1, Number(max.toFixed(3)))));
  }
  return out;
}

/** Group Echo call rows by outcome while preserving fixed outcome order. */
export function groupCallsByOutcome(items: EchoCallRow[]): Record<EchoOutcome, EchoCallRow[]> {
  const out: Record<EchoOutcome, EchoCallRow[]> = {
    escalated: [],
    hold_sent: [],
    quoted: [],
    dropped: [],
  };
  for (const row of items) {
    const key: EchoOutcome = row.outcome in out ? row.outcome : "dropped";
    out[key].push(row);
  }
  return out;
}

export function applyToolDependency(tools: EchoToolItem[], key: EchoToolItem["key"], nextEnabled: boolean): {
  tools: EchoToolItem[];
  cascadeNote: string | null;
} {
  if (key === "availability_quote" && !nextEnabled) {
    const turnedOffOthers = tools.some(t => t.key !== "availability_quote" && t.enabled);
    return {
      tools: tools.map(t => ({ ...t, enabled: false })),
      cascadeNote: turnedOffOthers
        ? "Negotiate and Send hold link require Check availability & quote, so they were turned off too."
        : null,
    };
  }
  if (key !== "availability_quote" && nextEnabled) {
    return {
      tools: tools.map(t => (t.key === key || t.key === "availability_quote" ? { ...t, enabled: true } : t)),
      cascadeNote: null,
    };
  }
  return {
    tools: tools.map(t => (t.key === key ? { ...t, enabled: nextEnabled } : t)),
    cascadeNote: null,
  };
}

export function echoMediaUrl(path: string | null, token?: string | null): string | null {
  if (!path) return null;
  const base = path.startsWith("http") ? path : `${API_ROOT}${path.startsWith("/") ? "" : "/"}${path}`;
  if (!token) return base;
  return `${base}${base.includes("?") ? "&" : "?"}token=${encodeURIComponent(token)}`;
}

// ── API calls ─────────────────────────────────────────────────────────────────────────────────────────────────────────

export const fetchEchoFleet = () => api.get<{ agents: EchoFleetAgent[] }>("/echo/fleet").then(r => r.data);
export const toggleEchoAgent = (key: string, enabled: boolean) =>
  api.patch<{ key: string; enabled: boolean; state: EchoAgentState; escalation_number: string }>(`/echo/agents/${key}`, { enabled }).then(r => r.data);

export const fetchEchoTwin = () => api.get<EchoTwinData>("/echo/twin").then(r => r.data);
export const uploadEchoSource = (file: File) => {
  const fd = new FormData();
  fd.append("file", file);
  return api.post<EchoSourceItem>("/echo/twin/source", fd, {
    headers: { "Content-Type": "multipart/form-data" },
    timeout: 60_000,
  }).then(r => r.data);
};
export const importEchoSourceR2 = (r2Key: string) =>
  api.post<EchoSourceItem>("/echo/twin/source", { r2_key: r2Key }).then(r => r.data);
export const removeEchoSource = (sourceId: string) =>
  api.delete<{ removed: string }>(`/echo/twin/source/${sourceId}`).then(r => r.data);
export const startEchoTwinBuild = (payload?: { rep_name?: string; language?: string }) =>
  api.post<{ job_id: string; status: EchoBuildStage }>("/echo/twin/build", payload ?? {}).then(r => r.data);
export const pollEchoTwinBuild = (jobId: string) =>
  api.get<EchoBuildJob>(`/echo/twin/build/${jobId}`).then(r => r.data);

export const fetchEchoBehavior = (agent = "sales") =>
  api.get<EchoBehaviorData>("/echo/behavior", { params: { agent } }).then(r => r.data);
export const saveEchoBehavior = (body: {
  agent: string;
  persona_prompt: string;
  tools: Array<{ key: EchoToolItem["key"]; enabled: boolean }>;
  barge_in: number;
  escalation_number: string;
}) => api.put<EchoBehaviorData>("/echo/behavior", body).then(r => r.data);

export const fetchEchoCalls = (params: {
  agent?: string;
  outcome?: string;
  date_from?: string;
  date_to?: string;
  has_tool?: boolean;
  q?: string;
  page?: number;
}) => api.get<EchoCallsResponse>("/echo/calls", { params }).then(r => r.data);

export const fetchEchoCallDetail = (id: string) =>
  api.get<EchoCallDetail>(`/echo/calls/${id}`).then(r => r.data);
