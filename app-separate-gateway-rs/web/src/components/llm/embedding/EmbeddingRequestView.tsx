import { useMemo, useState } from "react";
import { BetterDetails } from "../shared/BetterDetails";
import { CollapsibleSection } from "../shared/CollapsibleSection";
import { LabelValueRow } from "../shared/LabelValueRow";
import { OtherFieldsTable } from "../shared/OtherFieldsTable";
import { SmartViewer } from "../shared/SmartViewer";
import { normalizeEmbeddingInputs, type NormalizedEmbeddingInput } from "./types";

const HIGHLIGHTED_KEYS = new Set([
  "model",
  "input",
  "encoding_format",
  "dimensions",
  "user",
]);

function EmbeddingInputRow({ item }: { item: NormalizedEmbeddingInput }) {
  const isLong = item.text.length > 220;
  const [expanded, setExpanded] = useState(!isLong);

  return (
    <div className="llm-rerank-doc-row">
      <span className="llm-rerank-doc-row__idx cf-mono cf-tabular">{item.index}.</span>
      <div className="llm-rerank-doc-row__body">
        <div
          className={`llm-rerank-doc-row__text ${expanded ? "" : "is-clamped"}`}
          onClick={() => isLong && setExpanded((v) => !v)}
          title={isLong ? "Click to expand/collapse" : undefined}
        >
          {item.text || <span className="cf-muted">(empty string)</span>}
        </div>
      </div>
    </div>
  );
}

export function EmbeddingRequestView({ data }: { data: Record<string, unknown> }) {
  const inputs = useMemo(() => normalizeEmbeddingInputs(data.input), [data.input]);
  const totalChars = inputs.reduce((acc, item) => acc + item.charCount, 0);
  const [showRawInputs, setShowRawInputs] = useState(false);
  const [filter, setFilter] = useState("");

  const filteredInputs = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return inputs;
    return inputs.filter(
      (item) =>
        item.text.toLowerCase().includes(q) ||
        String(item.index) === q ||
        `${item.index}.` === q,
    );
  }, [inputs, filter]);

  return (
    <div className="llm-view">
      <CollapsibleSection title="Basic Info" defaultOpen storageKey="emb-req-basic">
        <LabelValueRow label="Model" value={typeof data.model === "string" ? data.model : undefined} />
        <LabelValueRow label="Input Count" value={inputs.length} />
        <LabelValueRow label="Total Characters" value={totalChars.toLocaleString()} />
        <LabelValueRow
          label="Dimensions"
          value={typeof data.dimensions === "number" ? data.dimensions : undefined}
        />
        <LabelValueRow
          label="Encoding Format"
          value={typeof data.encoding_format === "string" ? data.encoding_format : undefined}
        />
        <LabelValueRow label="User" value={typeof data.user === "string" ? data.user : undefined} />
        <OtherFieldsTable record={data} excludedKeys={HIGHLIGHTED_KEYS} />
      </CollapsibleSection>

      <CollapsibleSection
        title="Inputs"
        count={inputs.length}
        visibleCount={showRawInputs ? inputs.length : filteredInputs.length}
        defaultOpen
        storageKey="emb-req-inputs"
        headerActions={
          <>
            {!showRawInputs && inputs.length > 5 && (
              <input
                type="search"
                className="llm-inline-search"
                placeholder="Filter inputs…"
                aria-label="Filter inputs"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
              />
            )}
            <button
              type="button"
              className={`llm-micro-btn ${showRawInputs ? "is-active" : ""}`}
              onClick={() => setShowRawInputs((v) => !v)}
            >
              View Raw
            </button>
          </>
        }
      >
        {showRawInputs ? (
          <SmartViewer text={JSON.stringify(data.input ?? null, null, 2)} defaultExpanded />
        ) : filteredInputs.length === 0 ? (
          <p className="cf-muted llm-empty-text">
            {inputs.length === 0 ? "No inputs" : "No matching inputs"}
          </p>
        ) : (
          <div className="llm-rerank-doc-list">
            {filteredInputs.map((item) => (
              <EmbeddingInputRow key={item.index} item={item} />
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
