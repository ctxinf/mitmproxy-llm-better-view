export interface NormalizedRerankDoc {
  index: number;
  text: string;
  extra?: Record<string, unknown>;
}

export interface NormalizedRerankResult {
  rank: number;
  index: number;
  score: number;
  text: string;
  extra?: Record<string, unknown>;
}

function asRecord(v: unknown): Record<string, unknown> | null {
  return v !== null && typeof v === "object" && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : null;
}

function extractDocumentText(doc: unknown): { text: string; extra?: Record<string, unknown> } {
  if (typeof doc === "string") {
    return { text: doc };
  }
  const rec = asRecord(doc);
  if (!rec) {
    return { text: doc == null ? "" : String(doc) };
  }
  const text =
    typeof rec.text === "string"
      ? rec.text
      : typeof rec.content === "string"
        ? rec.content
        : JSON.stringify(rec);
  const extraEntries = Object.entries(rec).filter(
    ([k, v]) => k !== "text" && k !== "content" && v !== null && v !== undefined,
  );
  return extraEntries.length > 0
    ? { text, extra: Object.fromEntries(extraEntries) }
    : { text };
}

export function normalizeRerankDocuments(rawDocs: unknown): NormalizedRerankDoc[] {
  if (!Array.isArray(rawDocs)) return [];
  return rawDocs.map((doc, index) => {
    const { text, extra } = extractDocumentText(doc);
    return { index, text, extra };
  });
}

export function normalizeRerankResults(rawResults: unknown): NormalizedRerankResult[] {
  if (!Array.isArray(rawResults)) return [];
  return rawResults.map((entry, idx) => {
    const rec = asRecord(entry);
    const index = typeof rec?.index === "number" ? rec.index : idx;
    const score =
      typeof rec?.relevance_score === "number" && Number.isFinite(rec.relevance_score)
        ? rec.relevance_score
        : typeof rec?.score === "number" && Number.isFinite(rec.score)
          ? rec.score
          : 0;
    const { text, extra } = extractDocumentText(rec?.document);
    return {
      rank: idx + 1,
      index,
      score,
      text,
      extra,
    };
  });
}

export function rerankScoreTone(score: number): "high" | "mid" | "low" {
  if (score >= 0.7) return "high";
  if (score >= 0.3) return "mid";
  return "low";
}

/**
 * Filter usage object to non-zero / informative entries so noisy zero-filled gateway fields
 * (like claude_cache_creation_5_m_tokens: 0) do not clutter Rerank views.
 */
export function extractCompactUsage(rawUsage: unknown): [string, number][] {
  const rec = asRecord(rawUsage);
  if (!rec) return [];
  const preferredOrder = [
    "prompt_tokens",
    "input_tokens",
    "completion_tokens",
    "output_tokens",
    "total_tokens",
  ];
  const entries: [string, number][] = [];
  for (const key of preferredOrder) {
    const val = rec[key];
    if (typeof val === "number" && Number.isFinite(val) && val > 0) {
      entries.push([key, val]);
    }
  }
  for (const [key, val] of Object.entries(rec)) {
    if (preferredOrder.includes(key)) continue;
    if (typeof val === "number" && Number.isFinite(val) && val > 0) {
      entries.push([key, val]);
    }
  }
  return entries;
}
