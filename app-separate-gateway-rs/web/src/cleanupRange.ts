export type CleanupPreset =
  | "older_30d"
  | "older_7d"
  | "older_24h"
  | "last_1h"
  | "last_24h"
  | "all"
  | "custom";

export interface CleanupPresetOption {
  id: Exclude<CleanupPreset, "custom">;
  label: string;
}

export const CLEANUP_PRESETS: CleanupPresetOption[] = [
  { id: "older_30d", label: "Older than 30d" },
  { id: "older_7d", label: "Older than 7d" },
  { id: "older_24h", label: "Older than 24h" },
  { id: "last_1h", label: "Last 1h" },
  { id: "last_24h", label: "Last 24h" },
  { id: "all", label: "All" },
];

export function toLocalDateTimeInput(ms: number): string {
  const date = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function presetToInputRange(
  preset: Exclude<CleanupPreset, "custom">,
  nowMs: number = Date.now(),
): { from: string; to: string } {
  const HOUR = 3_600_000;
  const DAY = 86_400_000;
  switch (preset) {
    case "older_30d":
      return { from: "", to: toLocalDateTimeInput(nowMs - 30 * DAY) };
    case "older_7d":
      return { from: "", to: toLocalDateTimeInput(nowMs - 7 * DAY) };
    case "older_24h":
      return { from: "", to: toLocalDateTimeInput(nowMs - DAY) };
    case "last_1h":
      return { from: toLocalDateTimeInput(nowMs - HOUR), to: "" };
    case "last_24h":
      return { from: toLocalDateTimeInput(nowMs - DAY), to: "" };
    case "all":
      return { from: "", to: "" };
  }
}

export function parseCleanupRange(
  from: string,
  to: string,
): { fromMs: number | null; toMs: number | null; error: string | null } {
  let fromMs: number | null = null;
  let toMs: number | null = null;

  if (from.trim()) {
    const parsed = new Date(from).getTime();
    if (Number.isNaN(parsed)) {
      return { fromMs: null, toMs: null, error: "Invalid start time." };
    }
    fromMs = parsed;
  }

  if (to.trim()) {
    const parsed = new Date(to).getTime();
    if (Number.isNaN(parsed)) {
      return { fromMs: null, toMs: null, error: "Invalid end time." };
    }
    toMs = parsed;
  }

  if (fromMs !== null && toMs !== null && fromMs > toMs) {
    return {
      fromMs,
      toMs,
      error: "Start time must be before end time.",
    };
  }

  return { fromMs, toMs, error: null };
}
