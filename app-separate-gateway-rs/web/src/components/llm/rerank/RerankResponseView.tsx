import { useMemo, useState } from "react";
import { BetterDetails } from "../shared/BetterDetails";
import { CollapsibleSection } from "../shared/CollapsibleSection";
import { LabelValueRow } from "../shared/LabelValueRow";
import { OtherFieldsTable } from "../shared/OtherFieldsTable";
import { SmartViewer } from "../shared/SmartViewer";
import {
  extractCompactUsage,
  normalizeRerankResults,
  type NormalizedRerankResult,
} from "./types";

const HIGHLIGHTED_KEYS = new Set(["id", "model", "results", "usage", "meta"]);

/**
 * Smooth, fully opaque relevance color gradient:
 * high score -> green -> mix(green, gray) -> solid gray.
 * No opacity fade so low scores stay clearly legible.
 */
function relevanceColors(score: number, denom: number) {
  const ratio = Math.max(0, Math.min(1, score / (denom > 0 ? denom : 1)));
  const greenPct = Math.round(ratio * 100);
  const accentColor =
    greenPct >= 100
      ? "var(--cf-good-solid)"
      : greenPct <= 0
        ? "var(--cf-text-muted)"
        : `color-mix(in srgb, var(--cf-good-solid) ${greenPct}%, var(--cf-text-muted))`;
  const textColor =
    greenPct >= 100
      ? "var(--cf-good-text)"
      : greenPct <= 0
        ? "var(--cf-text-muted)"
        : `color-mix(in srgb, var(--cf-good-text) ${greenPct}%, var(--cf-text-muted))`;
  return { accentColor, textColor };
}

function RerankResultCard({
  item,
  maxScore,
}: {
  item: NormalizedRerankResult;
  maxScore: number;
}) {
  const isLong = item.text.length > 320;
  const [expanded, setExpanded] = useState(!isLong);
  // Support scores in [0, 1] directly; normalize relative to maxScore if scores exceed 1.
  const denom = maxScore > 1 ? maxScore : 1;
  const barWidth = Math.max(1, Math.min(100, (Math.max(0, item.score) / denom) * 100));
  const { accentColor, textColor } = relevanceColors(item.score, denom);

  return (
    <div className="llm-rerank-card" style={{ borderLeftColor: accentColor }}>
      <div className="llm-rerank-card__head">
        <span className="llm-rerank-card__rank cf-tabular">#{item.rank}</span>
        <span
          className="cf-chip cf-chip--mono"
          title={`Original index in request.documents: ${item.index}`}
        >
          doc[{item.index}]
        </span>
        <div className="llm-score-bar" aria-hidden="true">
          <div
            className="llm-score-bar__fill"
            style={{
              width: `${barWidth.toFixed(1)}%`,
              background: accentColor,
            }}
          />
        </div>
        <span
          className="llm-rerank-card__score cf-tabular"
          style={{ color: textColor }}
        >
          {item.score.toFixed(4)}
        </span>
      </div>
      <div
        className={`llm-rerank-card__text ${expanded ? "" : "is-clamped"}`}
        onClick={() => isLong && setExpanded((v) => !v)}
      >
        {item.text || <span className="cf-muted">(no document text returned)</span>}
      </div>
      {item.extra && (
        <pre className="llm-simple-pre">{JSON.stringify(item.extra, null, 2)}</pre>
      )}
    </div>
  );
}

export function RerankResponseView({ data }: { data: Record<string, unknown> }) {
  const results = useMemo(() => normalizeRerankResults(data.results), [data.results]);
  const usageEntries = useMemo(() => extractCompactUsage(data.usage), [data.usage]);

  const stats = useMemo(() => {
    if (results.length === 0) return null;
    const scores = results.map((r) => r.score);
    const maxScore = Math.max(...scores);
    const minScore = Math.min(...scores);
    let maxGap = 0;
    let maxGapAfterRank = -1;
    for (let i = 0; i < results.length - 1; i++) {
      const gap = results[i].score - results[i + 1].score;
      if (gap > maxGap) {
        maxGap = gap;
        maxGapAfterRank = results[i].rank;
      }
    }
    return { maxScore, minScore, maxGap, maxGapAfterRank };
  }, [results]);

  return (
    <div className="llm-view">
      <CollapsibleSection title="Basic Info & Usage" defaultOpen storageKey="rerank-res-basic">
        <LabelValueRow label="ID" value={typeof data.id === "string" ? data.id : undefined} />
        <LabelValueRow label="Model" value={typeof data.model === "string" ? data.model : undefined} />
        <LabelValueRow label="Returned Results" value={results.length} />
        {usageEntries.map(([key, val]) => (
          <LabelValueRow key={key} label={key} value={val.toLocaleString()} />
        ))}
        <OtherFieldsTable record={data} excludedKeys={HIGHLIGHTED_KEYS} />
      </CollapsibleSection>

      <CollapsibleSection
        title="Ranked Results"
        count={results.length}
        defaultOpen
        storageKey="rerank-res-results"
      >
        {stats && (
          <div className="llm-rerank-summary-strip cf-tabular">
            <span>
              Top: <strong>{stats.maxScore.toFixed(4)}</strong>
            </span>
            <span>
              Lowest: <strong>{stats.minScore.toFixed(4)}</strong>
            </span>
            {stats.maxGapAfterRank > 0 && stats.maxGap >= 0.15 && (
              <span title="Largest relevance score drop between consecutive ranked results">
                Sharpest drop: <strong>-{stats.maxGap.toFixed(3)}</strong> after #{stats.maxGapAfterRank}
              </span>
            )}
          </div>
        )}

        {results.length === 0 ? (
          <p className="cf-muted llm-empty-text">No ranked results</p>
        ) : (
          <div className="llm-rerank-list">
            {results.map((item) => (
              <RerankResultCard
                key={`${item.rank}-${item.index}`}
                item={item}
                maxScore={stats?.maxScore ?? 1}
              />
            ))}
          </div>
        )}
      </CollapsibleSection>

      <BetterDetails title="Full Response">
        <SmartViewer text={JSON.stringify(data, null, 2)} />
      </BetterDetails>
    </div>
  );
}
