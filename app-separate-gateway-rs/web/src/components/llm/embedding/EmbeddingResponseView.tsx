import { useMemo, useState } from "react";
import { copyText } from "../../../hooks";
import { BetterDetails } from "../shared/BetterDetails";
import { CollapsibleSection } from "../shared/CollapsibleSection";
import { LabelValueRow } from "../shared/LabelValueRow";
import { OtherFieldsTable } from "../shared/OtherFieldsTable";
import { SmartViewer } from "../shared/SmartViewer";
import {
  buildCompactEmbeddingPayload,
  normalizeEmbeddingInputs,
  normalizeEmbeddingItems,
  type NormalizedEmbeddingItem,
} from "./types";

const HIGHLIGHTED_KEYS = new Set(["id", "object", "created", "model", "data", "usage"]);

function asRecord(v: unknown): Record<string, unknown> | null {
  return v !== null && typeof v === "object" && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : null;
}

function EmbeddingVectorCard({
  item,
  sourceText,
}: {
  item: NormalizedEmbeddingItem;
  sourceText?: string;
}) {
  const [showRaw, setShowRaw] = useState(false);
  const [copied, setCopied] = useState(false);
  const isLongSource = Boolean(sourceText && sourceText.length > 220);
  const [sourceExpanded, setSourceExpanded] = useState(!isLongSource);
  const summary = item.summary;

  const handleCopy = () => {
    const text = item.vector
      ? JSON.stringify(item.vector)
      : item.rawBase64 ?? "";
    if (!text) return;
    copyText(text);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div className="llm-emb-card">
      {sourceText !== undefined && (
        <div className="llm-emb-source-row">
          <span className="cf-chip cf-chip--mono">#{item.index}</span>
          <div
            className={`llm-emb-source ${sourceExpanded ? "" : "is-clamped"}`}
            onClick={() => isLongSource && setSourceExpanded((v) => !v)}
            title={isLongSource ? "Click to expand/collapse source text" : undefined}
          >
            {sourceText || <span className="cf-muted">(empty string)</span>}
          </div>
        </div>
      )}

      <div className="llm-emb-card__row">
        {sourceText === undefined && (
          <span className="cf-chip cf-chip--mono">#{item.index}</span>
        )}
        {summary ? (
          <span className="llm-meta-pill">{summary.dim}d</span>
        ) : (
          <span className="llm-meta-pill">{item.encoding}</span>
        )}
        {summary && summary.nonFiniteCount > 0 && (
          <span className="llm-meta-pill is-bad">
            {summary.nonFiniteCount} NaN/Inf
          </span>
        )}

        <div className="llm-emb-preview cf-mono">
          {summary ? (
            <>
              [{summary.preview.map((v) => v.toFixed(5)).join(", ")}
              {summary.dim > summary.preview.length
                ? `, … (${summary.dim - summary.preview.length} more)`
                : ""}
              ]
            </>
          ) : item.rawBase64 ? (
            <>base64 ({item.rawBase64.length} chars): {item.rawBase64.slice(0, 64)}…</>
          ) : (
            <span className="cf-muted">(empty)</span>
          )}
        </div>

        {(item.vector || item.rawBase64) && (
          <button
            type="button"
            className={`llm-micro-btn llm-emb-raw-toggle ${showRaw ? "is-active" : ""}`}
            onClick={() => setShowRaw((v) => !v)}
          >
            {showRaw ? "Hide raw" : "Show raw"}
          </button>
        )}
      </div>

      {showRaw && (
        <div className="llm-emb-raw-wrap">
          <button
            type="button"
            className={`llm-emb-copy-float ${copied ? "is-copied" : ""}`}
            onClick={handleCopy}
          >
            {copied ? "Copied" : "Copy vector"}
          </button>
          <pre className="llm-simple-pre llm-emb-raw">
            {item.vector ? JSON.stringify(item.vector) : item.rawBase64}
          </pre>
        </div>
      )}
    </div>
  );
}

export function EmbeddingResponseView({
  data,
  requestData,
}: {
  data: Record<string, unknown>;
  requestData?: Record<string, unknown>;
}) {
  const items = useMemo(() => normalizeEmbeddingItems(data.data), [data.data]);
  const sourceByIndex = useMemo(() => {
    const map = new Map<number, string>();
    if (!requestData || !("input" in requestData)) return map;
    for (const inp of normalizeEmbeddingInputs(requestData.input)) {
      map.set(inp.index, inp.text);
    }
    return map;
  }, [requestData]);
  const compactPayload = useMemo(() => buildCompactEmbeddingPayload(data), [data]);

  const usage = asRecord(data.usage);
  const promptTokens = typeof usage?.prompt_tokens === "number" ? usage.prompt_tokens : undefined;
  const totalTokens = typeof usage?.total_tokens === "number" ? usage.total_tokens : undefined;
  const dims = [
    ...new Set(
      items.map((i) => i.summary?.dim).filter((d): d is number => typeof d === "number"),
    ),
  ];

  return (
    <div className="llm-view">
      <CollapsibleSection title="Basic Info" defaultOpen storageKey="emb-res-basic">
        <LabelValueRow label="ID" value={typeof data.id === "string" ? data.id : undefined} />
        <LabelValueRow label="Model" value={typeof data.model === "string" ? data.model : undefined} />
        <LabelValueRow label="Vectors" value={items.length} />
        <LabelValueRow
          label="Dimensions"
          value={dims.length > 0 ? dims.join(", ") : undefined}
        />
        <LabelValueRow
          label="Prompt Tokens"
          value={promptTokens !== undefined ? promptTokens.toLocaleString() : undefined}
        />
        <LabelValueRow
          label="Total Tokens"
          value={totalTokens !== undefined ? totalTokens.toLocaleString() : undefined}
        />
        <OtherFieldsTable record={data} excludedKeys={HIGHLIGHTED_KEYS} />
      </CollapsibleSection>

      <CollapsibleSection
        title="Embeddings"
        count={items.length}
        defaultOpen
        storageKey="emb-res-vectors"
      >
        {items.length === 0 ? (
          <p className="cf-muted llm-empty-text">No embeddings</p>
        ) : (
          <div className="llm-emb-list">
            {items.map((item) => (
              <EmbeddingVectorCard
                key={item.index}
                item={item}
                sourceText={sourceByIndex.get(item.index)}
              />
            ))}
          </div>
        )}
      </CollapsibleSection>

      <BetterDetails title="Full Response (vectors compacted)">
        <SmartViewer text={JSON.stringify(compactPayload, null, 2)} />
      </BetterDetails>
    </div>
  );
}
