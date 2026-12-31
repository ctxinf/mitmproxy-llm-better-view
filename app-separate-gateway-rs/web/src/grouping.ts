import type { Flow } from "./types";
export interface SessionGroup {
  id: string;
  label: string;
  tooltip?: string;
  items: Flow[];
}
export interface TimeGroup {
  id: string;
  started: number;
  items: Flow[];
  sessions: SessionGroup[];
}
// Rows are newest-to-oldest. Gaps are measured between adjacent visible rows.
export function groupFlows(
  rows: Flow[],
  timeEnabled: boolean,
  sessionEnabled: boolean,
  gapMinutes: number,
): TimeGroup[] {
  const groups: TimeGroup[] = [];
  for (const row of rows) {
    let group = groups.at(-1);
    if (
      !group ||
      (timeEnabled &&
        group.items.at(-1)!.started - row.started > gapMinutes * 60000)
    ) {
      group = { id: row.id, started: row.started, items: [], sessions: [] };
      groups.push(group);
    }
    group.items.push(row);
  }
  for (const group of groups) {
    const bySession = new Map<string, SessionGroup>();
    for (const row of group.items) {
      const id = sessionEnabled && row.session ? row.session : row.id;
      let sub = bySession.get(id);
      if (!sub) {
        sub = {
          id,
          label: "",
          items: [],
        };
        bySession.set(id, sub);
        group.sessions.push(sub);
      }
      sub.items.push(row);
    }
    for (const sub of group.sessions) {
      if (!sessionEnabled || !sub.items[0]?.session) continue;
      const sources = [...new Set(sub.items.map(row => row.session_source).filter(Boolean))];
      const inferred = sources.some(source => source.startsWith("affinity:"));
      const label = inferred
        ? "Session (inferred)"
        : sources[0] === "response_id" || sources[0] === "previous_response_id"
          ? "Responses session"
          : "Conversation";
      sub.label = `${label} · ${sub.id.slice(0, 8)}`;
      const reasons = sources.map(source => source.startsWith("affinity:") ? source.slice("affinity:".length) : source);
      sub.tooltip = [
        reasons.length ? `Grouping source: ${reasons.join(", ")}` : "Grouping source: unknown",
        inferred ? "Shared affinity or cache keys can span different conversations." : "",
      ].filter(Boolean).join("\n");
    }
  }
  return groups;
}
export function relativeTime(ms: number, now = Date.now()) {
  const n = Math.max(0, Math.floor((now - ms) / 1000));
  if (n < 60) return n < 5 ? "Just now" : n + "s ago";
  if (n < 3600) return Math.floor(n / 60) + "m ago";
  if (n < 86400) return Math.floor(n / 3600) + "h ago";
  return Math.floor(n / 86400) + "d ago";
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

// Universal 24-hour date-time format clear across English and Chinese locales: YYYY-MM-DD HH:mm:ss
export function formatDateTime(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

// Today (since 00:00 local): HH:mm:ss; before today 00:00: YYYY-MM-DD HH:mm:ss
export function formatAdaptiveTimestamp(ms: number, now = Date.now()): string {
  const d = new Date(ms);
  const startOfToday = new Date(now);
  startOfToday.setHours(0, 0, 0, 0);
  if (ms >= startOfToday.getTime()) {
    return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
  }
  return formatDateTime(ms);
}
