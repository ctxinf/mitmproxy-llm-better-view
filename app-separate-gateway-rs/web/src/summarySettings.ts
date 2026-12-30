// IDs are independent of labels and shared only for equivalent protocol fields.
export const SUMMARY_FIELD_DEFS = [
  { id: "model", label: "Model", example: "z-ai/glm-5.3-flash" },
  { id: "effort", label: "Effort", example: "low" },
  { id: "stream", label: "Stream", example: "true" },
  { id: "tokens", label: "Tokens", example: "3,762" },
  { id: "price", label: "Price", example: "$0.001234" },
  { id: "inputs", label: "Inputs", example: 11 },
  { id: "tools", label: "Tools", example: 6 },
  { id: "outputs", label: "Outputs", example: 2 },
  { id: "status", label: "Status", example: "completed" },
  { id: "sse_events", label: "SSE events", example: 79 },
  { id: "size", label: "Size", example: "↑ 12.4 KiB  ↓ 3.2 KiB" },
  { id: "api_key", label: "API key", example: "sk-or**18" },
  { id: "messages", label: "Messages", example: 11 },
  { id: "contents", label: "Contents", example: 11 },
  { id: "choices", label: "Choices", example: 2 },
  { id: "blocks", label: "Blocks", example: 2 },
  { id: "candidates", label: "Candidates", example: 2 },
  { id: "finish", label: "Finish", example: "stop" },
  { id: "stop_reason", label: "Stop reason", example: "end_turn" },
] as const;

export type SummaryFieldId = (typeof SUMMARY_FIELD_DEFS)[number]["id"];
export type SummaryVisibility = Record<SummaryFieldId, boolean>;
export type SummaryPartSub = { text: string; title: string; tone?: "good" };
export type SummaryPart = {
  id: SummaryFieldId;
  label: string;
  value: string | number;
  sub?: SummaryPartSub;
  title?: string;
};

const labels = new Map<SummaryFieldId, string>(SUMMARY_FIELD_DEFS.map(field => [field.id, field.label]));

export function summaryPart(id: SummaryFieldId, value: string | number, sub?: SummaryPartSub): SummaryPart {
  return sub ? { id, label: labels.get(id)!, value, sub } : { id, label: labels.get(id)!, value };
}

const DEFAULT_DISABLED_SUMMARY_FIELDS = new Set<SummaryFieldId>([
  "api_key",
  "choices",
  "sse_events",
  "size",
  "price",
]);

export function defaultSummaryFieldEnabled(id: SummaryFieldId): boolean {
  return !DEFAULT_DISABLED_SUMMARY_FIELDS.has(id);
}

/** Preserve saved booleans; newly added fields use their own defaults. */
export function normalizeSummaryVisibility(saved: unknown): SummaryVisibility {
  const source = saved !== null && typeof saved === "object"
    ? saved as Partial<Record<SummaryFieldId, unknown>> : {};
  return Object.fromEntries(SUMMARY_FIELD_DEFS.map(({ id }) =>
    [id, Object.hasOwn(source, id) && typeof source[id] === "boolean" ? source[id] : defaultSummaryFieldEnabled(id)],
  )) as SummaryVisibility;
}

export const DEFAULT_SUMMARY_VISIBILITY = normalizeSummaryVisibility(undefined);

export function visibleSummaryParts(parts: SummaryPart[], visibility: SummaryVisibility): SummaryPart[] {
  return parts.filter(part => visibility[part.id] ?? defaultSummaryFieldEnabled(part.id));
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;
}

export function sizeSummaryPart(requestBytes: number, responseBytes: number): SummaryPart {
  return {
    ...summaryPart("size", `↑ ${formatBytes(requestBytes)}  ↓ ${formatBytes(responseBytes)}`),
    title: `Request body: ${requestBytes.toLocaleString()} bytes · Response body: ${responseBytes.toLocaleString()} bytes`,
  };
}

export function priceSummaryPart(cost: number): SummaryPart {
  const value = cost > 0 && cost < 0.00000001
    ? "<$0.00000001"
    : cost.toLocaleString("en-US", {
      style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 8,
    });
  return {
    ...summaryPart("price", value),
    title: `Provider-reported cost: $${cost} USD`,
  };
}
