// IDs are independent of labels and shared only for equivalent protocol fields.
export const SUMMARY_FIELD_DEFS = [
  { id: "model", label: "Model", example: "z-ai/glm-5.3-flash" },
  { id: "effort", label: "Effort", example: "low" },
  { id: "stream", label: "Stream", example: "true" },
  { id: "tokens", label: "Tokens", example: "3,762 (68% cache)" },
  { id: "inputs", label: "Inputs", example: 11 },
  { id: "tools", label: "Tools", example: 6 },
  { id: "outputs", label: "Outputs", example: 2 },
  { id: "status", label: "Status", example: "completed" },
  { id: "sse_events", label: "SSE events", example: 79 },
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
export type SummaryPart = { id: SummaryFieldId; label: string; value: string | number };

const labels = new Map<SummaryFieldId, string>(SUMMARY_FIELD_DEFS.map(field => [field.id, field.label]));

export function summaryPart(id: SummaryFieldId, value: string | number): SummaryPart {
  return { id, label: labels.get(id)!, value };
}

export function defaultSummaryFieldEnabled(id: SummaryFieldId): boolean {
  return id !== "api_key";
}

/** Preserve valid saved booleans; default new fields enabled except api_key (off by default). */
export function normalizeSummaryVisibility(saved: unknown): SummaryVisibility {
  const source = saved !== null && typeof saved === "object"
    ? saved as Partial<Record<SummaryFieldId, unknown>> : {};
  return Object.fromEntries(SUMMARY_FIELD_DEFS.map(({ id }) =>
    [id, Object.hasOwn(source, id) && typeof source[id] === "boolean" ? source[id] : defaultSummaryFieldEnabled(id)],
  )) as SummaryVisibility;
}

export const DEFAULT_SUMMARY_VISIBILITY = normalizeSummaryVisibility(undefined);

export function visibleSummaryParts(parts: SummaryPart[], visibility: SummaryVisibility): SummaryPart[] {
  return parts.filter(part => visibility[part.id] !== false);
}
