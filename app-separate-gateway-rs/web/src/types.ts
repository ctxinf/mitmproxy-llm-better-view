export type Standard =
  | "openai"
  | "openai-response"
  | "openai-embedding"
  | "claude"
  | "gemini"
  | "rerank"
  | "systemone"
  | "other";

export type StandardFilter = Standard | "openai-family" | "";
export type GroupMode = "none" | "time" | "session";
export type NonTargetApiMode = "none" | "dim" | "hide";
export type DisplayFieldId =
  | "time"
  | "icon"
  | "client"
  | "host"
  | "model"
  | "key"
  | "method"
  | "path"
  | "message_count"
  | "finish_reason"
  | "ago"
  | "preview";

export interface DisplayLayout {
  line1: DisplayFieldId[];
  line2: DisplayFieldId[];
  enabled: Record<DisplayFieldId, boolean>;
}

export const DEFAULT_DISPLAY_LAYOUT: DisplayLayout = {
  line1: ["time", "icon", "host", "client", "model", "key", "method", "path", "message_count", "finish_reason", "ago"],
  line2: ["preview"],
  enabled: {
    time: false,
    icon: true,
    client: true,
    host: true,
    model: true,
    key: false,
    method: false,
    path: false,
    message_count: false,
    finish_reason: false,
    ago: true,
    preview: false,
  },
};

export interface Flow {
  id: string;
  started: number;
  finished: number | null;
  route: string;
  host: string;
  method: string;
  path: string;
  standard: Standard;
  model: string;
  key_id: string;
  key_mask: string;
  session: string;
  session_source: string;
  status: number | null;
  state: string;
  content_type: string;
  req_bytes: number;
  res_bytes: number;
  req_truncated: boolean;
  res_truncated: boolean;
  error: string | null;
  preview_role?: string;
  preview_text?: string;
  message_count?: number | null;
  finish_reason?: string;
  client?: string;
}
export interface Detail extends Flow {
  request_headers: [string, string][];
  response_headers: [string, string][];
  request_body: string;
  response_body: string;
}
export interface Facets {
  hosts: string[];
  models: string[];
  keys: [string, string][];
  standards: [Standard, number][];
}
export interface FlowList {
  items: Flow[];
  total: number;
}
export interface Settings {
  auth_enabled: boolean;
  capture_bytes: number;
  max_request_bytes: number;
  gap_minutes: number;
  proxy_prefix: string;
}
export interface Route {
  name: string;
  upstream: string;
  enabled: boolean;
}
export interface BuildInfo {
  version: string;
  build_hash: string;
  build_time: number;
}
export interface Session {
  auth_enabled: boolean;
  needs_setup?: boolean;
  authenticated: boolean;
  server?: BuildInfo;
}
export interface SessionTiming {
  created_at: number;
  expires_at: number;
  refreshed_at: number;
}
export interface PerformanceInfo {
  storage: {
    queue_slots_used: number;
    queue_slots_limit: number;
    writer_active_commands: number;
    capture_buffer_bytes: number;
    capture_buffer_limit: number;
    dropped_flows: number;
    dropped_capture_bytes: number;
    write_errors: number;
    write_batches: number;
    write_commands: number;
    write_avg_us: number;
    write_max_us: number;
    queue_wait_avg_us: number;
    queue_wait_max_us: number;
    request_rejected: number;
    finish_scan_skipped: number;
    first_response_avg_us: number;
    first_response_max_us: number;
  };
  request_memory_bytes: number;
  request_memory_limit: number;
  inspect_memory_bytes: number;
  inspect_memory_limit: number;
}
export interface SystemInfo {
  server: BuildInfo;
  listen: string;
  startup_args: string[];
  db_path: string;
  db_bytes: number;
  wal_bytes: number;
  flow_count: number;
  performance?: PerformanceInfo;
  session: SessionTiming | null;
}
export const labels: Record<Standard, string> = {
  openai: "OpenAI Chat",
  "openai-response": "OpenAI Responses",
  "openai-embedding": "OpenAI Embeddings",
  claude: "Claude",
  gemini: "Gemini",
  rerank: "Rerank",
  systemone: "SystemOne Decision",
  other: "Other HTTP",
};
