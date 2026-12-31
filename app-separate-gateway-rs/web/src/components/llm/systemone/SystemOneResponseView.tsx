import { useMemo, useState } from "react";
import { BetterDetails } from "../shared/BetterDetails";
import { CollapsibleSection } from "../shared/CollapsibleSection";
import { LabelValueRow } from "../shared/LabelValueRow";
import { OtherFieldsTable } from "../shared/OtherFieldsTable";
import { SmartViewer } from "../shared/SmartViewer";
import {
  formatPct,
  normalizeDecisionAnswers,
  type NormalizedDecisionAnswer,
} from "./types";

const HIGHLIGHTED_KEYS = new Set([
  "id",
  "object",
  "created",
  "model",
  "answers",
  "usage",
  "diagnostics",
  "joint",
]);

function asRecord(v: unknown): Record<string, unknown> | null {
  return v !== null && typeof v === "object" && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : null;
}

function DecisionAnswerCard({ answer }: { answer: NormalizedDecisionAnswer }) {
  const [showAllProbs, setShowAllProbs] = useState(false);

  const visibleProbs = useMemo(() => {
    if (showAllProbs || answer.probabilities.length <= 4) {
      return answer.probabilities;
    }
    return answer.probabilities.filter((entry, idx) => idx < 3 || entry.probability >= 0.01);
  }, [answer.probabilities, showAllProbs]);

  const hiddenCount = answer.probabilities.length - visibleProbs.length;

  return (
    <div className={`llm-s1-answer-card is-${answer.tone}`}>
      <div className="llm-s1-answer-card__head">
        <span className="cf-strong cf-mono">{answer.name}</span>
        <span className="llm-meta-pill">{answer.type}</span>
        <span className={`cf-status-pill is-${answer.tone === "neutral" ? "info" : answer.tone}`}>
          {answer.verdict}
        </span>
        {answer.confidence !== undefined && (
          <span className="llm-s1-conf cf-tabular" title={`Confidence: ${answer.confidence.toFixed(6)}`}>
            {formatPct(answer.confidence)}
          </span>
        )}
        <div className="llm-section__spacer" />
        {answer.diagnostic && (
          <span
            className={`llm-meta-pill cf-tabular ${answer.diagnostic.healthy ? "is-good" : "is-warn"}`}
            title={`label_mass=${answer.diagnostic.labelMass ?? "?"}, argmax_is_label=${answer.diagnostic.argmaxIsLabel ?? "?"}`}
          >
            mass {answer.diagnostic.labelMass !== undefined ? answer.diagnostic.labelMass.toFixed(3) : "?"}
            {answer.diagnostic.argmaxIsLabel === false ? " · non-label argmax!" : ""}
          </span>
        )}
      </div>

      {visibleProbs.length > 0 && (
        <div className="llm-s1-probs">
          {visibleProbs.map((entry, idx) => {
            const width = Math.max(0.8, Math.min(100, entry.probability * 100));
            const isTop = idx === 0;
            return (
              <div key={entry.label} className={`llm-s1-prob-row ${isTop ? "is-top" : ""}`}>
                <span className="llm-s1-prob-row__label cf-mono" title={entry.label}>
                  {entry.label}
                </span>
                <div className="llm-score-bar" aria-hidden="true">
                  <div
                    className={`llm-score-bar__fill ${isTop ? `is-${answer.tone}` : "is-muted"}`}
                    style={{ width: `${width.toFixed(1)}%` }}
                  />
                </div>
                <span className="llm-s1-prob-row__val cf-tabular">
                  {formatPct(entry.probability)}
                </span>
              </div>
            );
          })}

          {hiddenCount > 0 && (
            <button
              type="button"
              className="cf-btn cf-btn--ghost cf-btn--xs llm-s1-more-btn"
              onClick={() => setShowAllProbs(true)}
            >
              + {hiddenCount} low-probability {hiddenCount === 1 ? "option" : "options"} (&lt;1%)
            </button>
          )}
          {showAllProbs && answer.probabilities.length > 4 && (
            <button
              type="button"
              className="cf-btn cf-btn--ghost cf-btn--xs llm-s1-more-btn"
              onClick={() => setShowAllProbs(false)}
            >
              Hide low-probability tail
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export function SystemOneResponseView({ data }: { data: Record<string, unknown> }) {
  const answers = useMemo(
    () => normalizeDecisionAnswers(data.answers, data.diagnostics),
    [data.answers, data.diagnostics],
  );
  const usage = asRecord(data.usage);
  const inputTokens = typeof usage?.input_tokens === "number" ? usage.input_tokens : undefined;
  const outputTokens = typeof usage?.output_tokens === "number" ? usage.output_tokens : undefined;

  return (
    <div className="llm-view">
      <CollapsibleSection title="Basic Info & Usage" defaultOpen storageKey="s1-res-basic">
        <LabelValueRow label="ID" value={typeof data.id === "string" ? data.id : undefined} />
        <LabelValueRow label="Object" value={typeof data.object === "string" ? data.object : undefined} />
        <LabelValueRow label="Model" value={typeof data.model === "string" ? data.model : undefined} />
        <LabelValueRow
          label="Input Tokens"
          value={inputTokens !== undefined ? inputTokens.toLocaleString() : undefined}
        />
        <LabelValueRow
          label="Output Tokens"
          value={outputTokens !== undefined ? outputTokens.toLocaleString() : undefined}
        />
        <OtherFieldsTable record={data} excludedKeys={HIGHLIGHTED_KEYS} />
      </CollapsibleSection>

      <CollapsibleSection
        title="Answers & Distributions"
        count={answers.length}
        defaultOpen
        storageKey="s1-res-answers"
      >
        {answers.length === 0 ? (
          <p className="cf-muted llm-empty-text">No decision answers</p>
        ) : (
          <div className="llm-s1-answer-list">
            {answers.map((ans) => (
              <DecisionAnswerCard key={ans.name} answer={ans} />
            ))}
          </div>
        )}
      </CollapsibleSection>

      {data.joint != null && (
        <CollapsibleSection title="Joint Distribution" defaultOpen storageKey="s1-res-joint">
          <SmartViewer text={JSON.stringify(data.joint, null, 2)} />
        </CollapsibleSection>
      )}

      <BetterDetails title="Full Response">
        <SmartViewer text={JSON.stringify(data, null, 2)} />
      </BetterDetails>
    </div>
  );
}
