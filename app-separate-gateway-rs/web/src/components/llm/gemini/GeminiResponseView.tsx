import type { GeminiResponse } from "@/types/gemini/response";
import { BetterDetails } from "../shared/BetterDetails";
import { CollapsibleSection } from "../shared/CollapsibleSection";
import { LabelValueRow } from "../shared/LabelValueRow";
import { OtherFieldsTable } from "../shared/OtherFieldsTable";
import { SmartViewer } from "../shared/SmartViewer";
import { GeminiPartView } from "./GeminiPartView";

function finishClass(reason: string | null | undefined): string {
  const r = (reason ?? "").toLowerCase();
  if (r === "stop") return "is-good";
  if (r === "max_tokens") return "is-warn";
  if (r === "safety" || r === "recitation") return "is-bad";
  return "";
}

const HIGHLIGHTED_KEYS = new Set([
  "candidates",
  "usageMetadata",
  "promptFeedback",
  "modelVersion",
  "responseId",
]);

export function GeminiResponseView({
  data,
}: {
  data: GeminiResponse;
  sseEvents?: number;
}) {
  const candidates = data.candidates ?? [];
  const usage = data.usageMetadata;
  const totalTokens = usage?.totalTokenCount ?? 0;
  const hasSafetyBlock = candidates.some(
    (c) =>
      c.finishReason?.toLowerCase() === "safety" ||
      c.finishReason?.toLowerCase() === "recitation",
  );

  return (
    <div className="llm-view">
      {hasSafetyBlock && (
        <CollapsibleSection
          title="Safety Block Detected"
          defaultOpen
          storageKey="gemini-res-safety-block"
          variant="error"
        >
          <div className="cf-banner cf-banner--error">
            One or more candidates were blocked due to safety settings or recitation policy.
          </div>
        </CollapsibleSection>
      )}

      {data.promptFeedback && (
        <CollapsibleSection
          title="Prompt Feedback"
          defaultOpen
          storageKey="gemini-res-feedback"
          variant="system"
        >
          <LabelValueRow
            label="Block Reason"
            value={data.promptFeedback.blockReason || "Not blocked"}
          />
          {data.promptFeedback.safetyRatings && data.promptFeedback.safetyRatings.length > 0 && (
            <div className="llm-safety-list">
              {data.promptFeedback.safetyRatings.map((r, idx) => (
                <div key={idx} className="llm-safety-row">
                  <span className="cf-mono">{r.category}</span>
                  <span className={`cf-status-pill ${r.blocked ? "is-bad" : ""}`}>
                    {r.probability}
                    {r.blocked ? " · BLOCKED" : ""}
                  </span>
                </div>
              ))}
            </div>
          )}
        </CollapsibleSection>
      )}

      {usage && (
        <CollapsibleSection title="Token Usage" defaultOpen storageKey="gemini-res-usage">
          <div className="llm-usage-grid">
            {usage.promptTokenCount !== undefined && (
              <div className="llm-usage-stat">
                <span className="llm-usage-stat__label">Prompt Tokens</span>
                <span className="llm-usage-stat__val">
                  {usage.promptTokenCount.toLocaleString()}
                </span>
              </div>
            )}
            {usage.candidatesTokenCount !== undefined && (
              <div className="llm-usage-stat">
                <span className="llm-usage-stat__label">Candidates Tokens</span>
                <span className="llm-usage-stat__val">
                  {usage.candidatesTokenCount.toLocaleString()}
                </span>
              </div>
            )}
            {usage.thoughtsTokenCount !== undefined && usage.thoughtsTokenCount > 0 && (
              <div className="llm-usage-stat">
                <span className="llm-usage-stat__label">Thoughts Tokens</span>
                <span className="llm-usage-stat__val">
                  {usage.thoughtsTokenCount.toLocaleString()}
                </span>
              </div>
            )}
            {usage.cachedContentTokenCount !== undefined && usage.cachedContentTokenCount > 0 && (
              <div className="llm-usage-stat">
                <span className="llm-usage-stat__label">Cached Tokens</span>
                <span className="llm-usage-stat__val">
                  {usage.cachedContentTokenCount.toLocaleString()}
                </span>
              </div>
            )}
            <div className="llm-usage-stat llm-usage-stat--accent">
              <span className="llm-usage-stat__label">Total Tokens</span>
              <span className="llm-usage-stat__val">{totalTokens.toLocaleString()}</span>
            </div>
          </div>
        </CollapsibleSection>
      )}

      <CollapsibleSection
        title="Candidates"
        count={candidates.length}
        defaultOpen
        storageKey="gemini-res-candidates"
      >
        {candidates.length === 0 ? (
          <p className="cf-muted llm-empty-text">No candidates</p>
        ) : (
          <div className="llm-msg-flow">
            {candidates.map((cand, idx) => (
              <div key={cand.index ?? idx} className="llm-choice-card">
                {candidates.length > 1 && (
                  <div className="llm-choice-card__head">
                    <span className="cf-strong">Candidate #{(cand.index ?? idx) + 1}</span>
                    {cand.finishReason && (
                      <span className={`cf-status-pill ${finishClass(cand.finishReason)}`}>
                        {cand.finishReason}
                      </span>
                    )}
                  </div>
                )}
                <div className="llm-choice-card__body">
                  {(cand.content?.parts ?? []).map((part, pIdx) => (
                    <GeminiPartView key={pIdx} part={part} index={pIdx} />
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </CollapsibleSection>

      <CollapsibleSection title="Response Info" defaultOpen={false} storageKey="gemini-res-info">
        <LabelValueRow label="Model Version" value={data.modelVersion} />
        <LabelValueRow label="Response ID" value={data.responseId} />
        <OtherFieldsTable
          record={data as unknown as Record<string, unknown>}
          excludedKeys={HIGHLIGHTED_KEYS}
        />
      </CollapsibleSection>

      <BetterDetails title="Full Response">
        <SmartViewer text={JSON.stringify(data, null, 2)} />
      </BetterDetails>
    </div>
  );
}
