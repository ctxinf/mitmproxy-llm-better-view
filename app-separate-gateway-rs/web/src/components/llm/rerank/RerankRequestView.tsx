import { useMemo, useState } from "react";
import { BetterDetails } from "../shared/BetterDetails";
import { CollapsibleSection } from "../shared/CollapsibleSection";
import { LabelValueRow } from "../shared/LabelValueRow";
import { OtherFieldsTable } from "../shared/OtherFieldsTable";
import { SmartViewer } from "../shared/SmartViewer";
import { normalizeRerankDocuments, type NormalizedRerankDoc } from "./types";

const HIGHLIGHTED_KEYS = new Set(["model", "query", "documents", "top_n", "return_documents"]);

function CandidateDocRow({ doc }: { doc: NormalizedRerankDoc }) {
  const isLong = doc.text.length > 220;
  const [expanded, setExpanded] = useState(!isLong);

  return (
    <div className="llm-rerank-doc-row">
      <span className="llm-rerank-doc-row__idx cf-mono cf-tabular">{doc.index}.</span>
      <div className="llm-rerank-doc-row__body">
        <div
          className={`llm-rerank-doc-row__text ${expanded ? "" : "is-clamped"}`}
          onClick={() => isLong && setExpanded((v) => !v)}
          title={isLong ? "Click to expand/collapse" : undefined}
        >
          {doc.text || <span className="cf-muted">(empty document)</span>}
        </div>
        {doc.extra && (
          <pre className="llm-simple-pre">{JSON.stringify(doc.extra, null, 2)}</pre>
        )}
      </div>
    </div>
  );
}

export function RerankRequestView({ data }: { data: Record<string, unknown> }) {
  const query = typeof data.query === "string" ? data.query : "";
  const docs = useMemo(() => normalizeRerankDocuments(data.documents), [data.documents]);
  const [filter, setFilter] = useState("");

  const filteredDocs = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return docs;
    return docs.filter(
      (d) =>
        d.text.toLowerCase().includes(q) ||
        String(d.index) === q ||
        `${d.index}.` === q,
    );
  }, [docs, filter]);

  return (
    <div className="llm-view">
      <CollapsibleSection title="Basic Info" defaultOpen storageKey="rerank-req-basic">
        <LabelValueRow label="Model" value={typeof data.model === "string" ? data.model : undefined} />
        <LabelValueRow label="Candidate Documents" value={docs.length} />
        <LabelValueRow
          label="Top N"
          value={typeof data.top_n === "number" ? data.top_n : undefined}
        />
        <LabelValueRow
          label="Return Documents"
          value={
            typeof data.return_documents === "boolean"
              ? String(data.return_documents)
              : undefined
          }
        />
        <OtherFieldsTable record={data} excludedKeys={HIGHLIGHTED_KEYS} />
      </CollapsibleSection>

      <CollapsibleSection title="Query" defaultOpen variant="system" storageKey="rerank-req-query">
        <div className="llm-rerank-query">
          {query || <span className="cf-muted">(empty query)</span>}
        </div>
      </CollapsibleSection>

      <CollapsibleSection
        title="Candidate Documents"
        count={docs.length}
        visibleCount={filteredDocs.length}
        defaultOpen
        storageKey="rerank-req-docs"
        headerActions={
          docs.length > 5 ? (
            <input
              type="search"
              className="llm-inline-search"
              placeholder="Filter docs…"
              aria-label="Filter candidate documents"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            />
          ) : undefined
        }
      >
        {filteredDocs.length === 0 ? (
          <p className="cf-muted llm-empty-text">
            {docs.length === 0 ? "No candidate documents" : "No matching documents"}
          </p>
        ) : (
          <div className="llm-rerank-doc-list">
            {filteredDocs.map((doc) => (
              <CandidateDocRow key={doc.index} doc={doc} />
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
