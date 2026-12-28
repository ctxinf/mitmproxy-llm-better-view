export type Standard =
  | "openai"
  | "openai-response"
  | "claude"
  | "gemini"
  | "other";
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
}
export interface Route {
  name: string;
  upstream: string;
  enabled: boolean;
}
export interface Session {
  auth_enabled: boolean;
  authenticated: boolean;
}
export const labels: Record<Standard, string> = {
  openai: "OpenAI Chat",
  "openai-response": "OpenAI Responses",
  claude: "Claude",
  gemini: "Gemini",
  other: "Other HTTP",
};
