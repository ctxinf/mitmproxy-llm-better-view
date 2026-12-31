import { useMemo, useState } from "react";
import { copyText } from "../../../hooks";
import { BetterDetails } from "../shared/BetterDetails";
import { CollapsibleSection } from "../shared/CollapsibleSection";
import { LabelValueRow } from "../shared/LabelValueRow";
import { OtherFieldsTable } from "../shared/OtherFieldsTable";
import { SmartViewer } from "../shared/SmartViewer";
import { normalizeDecisionQuestions, type NormalizedDecisionQuestion } from "./types";

const TOP_HIGHLIGHTED_KEYS = new Set(["model", "state", "questions"]);

function QuestionSpecCard({ q, rawQuestion }: { q: NormalizedDecisionQuestion; rawQuestion: unknown }) {
  const [showRaw, setShowRaw] = useState(false);

  return (
    <div className="llm-s1-q-card">
      <div className="llm-s1-q-card__head">
        <span className="cf-strong cf-mono">{q.name}</span>
        <span className={`llm-meta-pill ${q.type === "noul" ? "is-info" : ""}`}>{q.type}</span>
        {q.criteria.length > 0 && (
          <span className="cf-muted llm-s1-q-card__count">
            {q.criteria.length} {q.criteria.length === 1 ? "option" : "options"}
          </span>
        )}
        <div className="llm-section__spacer" />
        <button
          type="button"
          className={`llm-micro-btn ${showRaw ? "is-active" : ""}`}
          onClick={() => setShowRaw((v) => !v)}
        >
          View Raw
        </button>
      </div>

      {showRaw ? (
        <SmartViewer text={JSON.stringify(rawQuestion ?? {}, null, 2)} defaultExpanded />
      ) : (
        <>
          {q.instructions && <p className="llm-s1-q-card__inst">{q.instructions}</p>}
          {q.criteria.length > 0 && (
            <div className="llm-tool-card__params">
              <div className="llm-sub-label">OPTIONS</div>
              <div className="llm-param-tree">
                {q.criteria.map(([key, desc]) => (
                  <div key={key} className="llm-param-row">
                    <div className="llm-param-row__head">
                      <span className="llm-param-bullet" aria-hidden="true" />
                      <code className="llm-param-name">{key}</code>
                    </div>
                    {desc && <p className="llm-param-desc">{desc}</p>}
                  </div>
                ))}
              </div>
            </div>
          )}
          {q.extra && (
            <pre className="llm-simple-pre">{JSON.stringify(q.extra, null, 2)}</pre>
          )}
        </>
      )}
    </div>
  );
}

export function SystemOneRequestView({ data }: { data: Record<string, unknown> }) {
  const questions = useMemo(() => normalizeDecisionQuestions(data.questions), [data.questions]);
  const rawQuestionsMap =
    data.questions && typeof data.questions === "object" && !Array.isArray(data.questions)
      ? (data.questions as Record<string, unknown>)
      : {};

  const [showRawQuestions, setShowRawQuestions] = useState(false);
  const [copiedState, setCopiedState] = useState(false);

  const hasState = "state" in data && data.state !== undefined;
  const stateJsonText = useMemo(() => {
    try {
      return JSON.stringify(data.state ?? null, null, 2);
    } catch {
      return String(data.state);
    }
  }, [data.state]);

  const handleCopyState = () => {
    copyText(stateJsonText);
    setCopiedState(true);
    window.setTimeout(() => setCopiedState(false), 1500);
  };

  return (
    <div className="llm-view">
      <CollapsibleSection title="Basic Info" defaultOpen storageKey="s1-req-basic">
        <LabelValueRow label="Model" value={typeof data.model === "string" ? data.model : undefined} />
        <LabelValueRow label="Questions" value={questions.length} />
        <OtherFieldsTable record={data} excludedKeys={TOP_HIGHLIGHTED_KEYS} />
      </CollapsibleSection>

      <CollapsibleSection
        title="Action / State"
        defaultOpen
        storageKey="s1-req-state"
      >
        {!hasState ? (
          <p className="cf-muted llm-empty-text">No state provided</p>
        ) : (
          <div className="llm-s1-json-wrap">
            <button
              type="button"
              className={`llm-emb-copy-float ${copiedState ? "is-copied" : ""}`}
              onClick={handleCopyState}
            >
              {copiedState ? "Copied" : "Copy"}
            </button>
            <pre className="llm-simple-pre llm-s1-raw-pre">{stateJsonText}</pre>
          </div>
        )}
      </CollapsibleSection>

      <CollapsibleSection
        title="Questions"
        count={questions.length}
        defaultOpen
        storageKey="s1-req-questions"
        headerActions={
          <button
            type="button"
            className={`llm-micro-btn ${showRawQuestions ? "is-active" : ""}`}
            onClick={() => setShowRawQuestions((v) => !v)}
          >
            View Raw
          </button>
        }
      >
        {showRawQuestions ? (
          <SmartViewer text={JSON.stringify(data.questions ?? {}, null, 2)} defaultExpanded />
        ) : questions.length === 0 ? (
          <p className="cf-muted llm-empty-text">No questions</p>
        ) : (
          <div className="llm-s1-q-list">
            {questions.map((q) => (
              <QuestionSpecCard key={q.name} q={q} rawQuestion={rawQuestionsMap[q.name]} />
            ))}
          </div>
        )}
      </CollapsibleSection>

      <BetterDetails title="Full Request">
        <SmartViewer text={JSON.stringify(data, null, 2)} />
      </BetterDetails>
    </div>
  );
}
