export interface NormalizedEmbeddingInput {
  index: number;
  kind: "text" | "tokens" | "unknown";
  text: string;
  charCount: number;
  tokenCount?: number;
}

export interface VectorSummary {
  dim: number;
  nonFiniteCount: number;
  preview: number[];
}

export interface NormalizedEmbeddingItem {
  index: number;
  encoding: "float" | "base64" | "unknown";
  vector: number[] | null;
  rawBase64?: string;
  summary: VectorSummary | null;
}

function asRecord(v: unknown): Record<string, unknown> | null {
  return v !== null && typeof v === "object" && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : null;
}

export function normalizeEmbeddingInputs(rawInput: unknown): NormalizedEmbeddingInput[] {
  if (typeof rawInput === "string") {
    return [{ index: 0, kind: "text", text: rawInput, charCount: rawInput.length }];
  }
  if (!Array.isArray(rawInput)) {
    return [];
  }
  // OpenAI allows a single token-id array: input: [15339, 1917]
  if (rawInput.length > 0 && rawInput.every((item) => typeof item === "number")) {
    const text = `[${rawInput.join(", ")}]`;
    return [
      {
        index: 0,
        kind: "tokens",
        text,
        charCount: text.length,
        tokenCount: rawInput.length,
      },
    ];
  }
  return rawInput.map((item, index) => {
    if (typeof item === "string") {
      return { index, kind: "text", text: item, charCount: item.length };
    }
    if (Array.isArray(item) && item.every((n) => typeof n === "number")) {
      const text = `[${item.join(", ")}]`;
      return {
        index,
        kind: "tokens",
        text,
        charCount: text.length,
        tokenCount: item.length,
      };
    }
    const text = typeof item === "undefined" ? "" : JSON.stringify(item);
    return { index, kind: "unknown", text, charCount: text.length };
  });
}

export function summarizeVector(vec: number[]): VectorSummary {
  let nonFiniteCount = 0;
  for (let i = 0; i < vec.length; i++) {
    if (!Number.isFinite(vec[i])) nonFiniteCount++;
  }
  return {
    dim: vec.length,
    nonFiniteCount,
    preview: vec.slice(0, 6),
  };
}

export function normalizeEmbeddingItems(rawData: unknown): NormalizedEmbeddingItem[] {
  if (!Array.isArray(rawData)) return [];
  return rawData.map((entry, fallbackIndex) => {
    const rec = asRecord(entry);
    const index = typeof rec?.index === "number" ? rec.index : fallbackIndex;
    const emb = rec?.embedding;
    if (Array.isArray(emb)) {
      const nums = emb.filter((n): n is number => typeof n === "number");
      return {
        index,
        encoding: "float",
        vector: nums,
        summary: summarizeVector(nums),
      };
    }
    if (typeof emb === "string") {
      return {
        index,
        encoding: "base64",
        vector: null,
        rawBase64: emb,
        summary: null,
      };
    }
    return { index, encoding: "unknown", vector: null, summary: null };
  });
}

/** Build a DOM-safe summary of the raw response that replaces huge float arrays with placeholders. */
export function buildCompactEmbeddingPayload(raw: Record<string, unknown>): Record<string, unknown> {
  const data = Array.isArray(raw.data)
    ? raw.data.map((entry) => {
        const rec = asRecord(entry);
        if (!rec) return entry;
        const emb = rec.embedding;
        if (Array.isArray(emb) && emb.length > 16) {
          const preview = emb
            .slice(0, 4)
            .map((v) => (typeof v === "number" ? Number(v.toFixed(6)) : v))
            .join(", ");
          return {
            ...rec,
            embedding: `[${preview}, ... (${emb.length} floats omitted)]`,
          };
        }
        return rec;
      })
    : raw.data;
  return { ...raw, data };
}
