import type { Flow } from "./types";
export interface SessionGroup {
  id: string;
  label: string;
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
          label:
            sessionEnabled && row.session
              ? (row.session_source.startsWith("affinity:")
                  ? "Affinity hint"
                  : row.session_source === "response_id"
                    ? "Responses session"
                    : "Conversation") +
                " · " +
                row.session.slice(0, 8)
              : "",
          items: [],
        };
        bySession.set(id, sub);
        group.sessions.push(sub);
      }
      sub.items.push(row);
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
