import type { ClaudeResponse, ResponseContentBlock } from "@/types/claude/claude-response";
import { BetterDetails } from "../shared/BetterDetails";
import { CollapsibleSection } from "../shared/CollapsibleSection";
import { LabelValueRow } from "../shared/LabelValueRow";
import { OtherFieldsTable } from "../shared/OtherFieldsTable";
import { RoleBadge } from "../shared/RoleBadge";
import { SmartViewer } from "../shared/SmartViewer";
import { ToolArgs } from "../shared/ToolArgs";

function stopReasonClass(reason: string | null | undefined): string {
  switch (reason) {
    case "end_turn":
      return "is-good";
    case "max_tokens":
      return "is-warn";
    case "tool_use":
      return "is-info";
    case "stop_sequence":
      return "is-bad";
    default:
      return "";
  }
}

function ClaudeResponseBlockCard({
  block,
  index,
}: {
  block: ResponseContentBlock;
  index: number;
}) {
  if (block.type === "thinking") {
    return (
      <div className="llm-res-block">
        <div className="llm-res-block__head">
          <RoleBadge role="thinking" label="THINK" />
          <span className="llm-msg__index">#{index + 1}</span>
        </div>
        <div className="llm-reasoning-box">
          <SmartViewer text={block.thinking} />
        </div>
      </div>
    );
  }

  if (block.type === "text") {
    return (
      <div className="llm-res-block">
        <div className="llm-res-block__head">
          <RoleBadge role="assistant" label="TEXT" />
          <span className="llm-msg__index">#{index + 1}</span>
        </div>
        <SmartViewer text={block.text} />
        {block.citations && block.citations.length > 0 && (
          <div className="llm-meta-note">
            Citations ({block.citations.length}):{" "}
            {block.citations
              .map((c) => `[${c.start}-${c.end}] ${c.document?.type ?? ""}`)
              .join(", ")}
          </div>
        )}
      </div>
    );
  }

  if (block.type === "tool_use") {
    return (
      <div className="llm-res-block">
        <div className="llm-res-block__head">
          <RoleBadge role="tool" label="TOOL_USE" />
          <span className="llm-msg__index">#{index + 1}</span>
          <code className="llm-call-name">{block.name}</code>
          <span className="cf-mono cf-muted">{block.id}</span>
        </div>
        <ToolArgs args={block.input} />
      </div>
    );
  }

  return (
    <div className="llm-res-block">
      <div className="llm-res-block__head">
        <RoleBadge role="default" label={String((block as Record<string, unknown>).type ?? "BLOCK")} />
        <span className="llm-msg__index">#{index + 1}</span>
      </div>
      <SmartViewer text={JSON.stringify(block, null, 2)} />
    </div>
  );
}

const HIGHLIGHTED_KEYS = new Set([
  "id",
  "type",
  "role",
  "model",
  "content",
  "stop_reason",
  "stop_sequence",
  "usage",
  "error",
]);

export function ClaudeResponseView({
  data,
}: {
  data: ClaudeResponse;
  sseEvents?: number;
}) {
  const blocks = data.content ?? [];
  const totalTokens = data.usage
    ? (data.usage.input_tokens ?? 0) + (data.usage.output_tokens ?? 0)
    : 0;

  return (
    <div className="llm-view">
      {data.error && (
        <CollapsibleSection title="Error" defaultOpen storageKey="claude-res-error" variant="error">
          <div className="cf-banner cf-banner--error">
            <strong>{data.error.type}:</strong> {data.error.message}
          </div>
        </CollapsibleSection>
      )}

      <CollapsibleSection title="Basic Info" defaultOpen storageKey="claude-res-basic">
        <LabelValueRow label="ID" value={data.id} />
        <LabelValueRow label="Type" value={data.type} />
        <LabelValueRow label="Role" value={data.role} />
        <LabelValueRow label="Model" value={data.model} />
        <LabelValueRow label="Stop Reason" value={data.stop_reason} />
        <LabelValueRow label="Stop Sequence" value={data.stop_sequence} />
        <OtherFieldsTable
          record={data as unknown as Record<string, unknown>}
          excludedKeys={HIGHLIGHTED_KEYS}
        />
      </CollapsibleSection>

      {data.usage && (
        <CollapsibleSection title="Token Usage" defaultOpen storageKey="claude-res-usage">
          <div className="llm-usage-grid">
            <div className="llm-usage-stat">
              <span className="llm-usage-stat__label">Input Tokens</span>
              <span className="llm-usage-stat__val">
                {(data.usage.input_tokens ?? 0).toLocaleString()}
              </span>
            </div>
            <div className="llm-usage-stat">
              <span className="llm-usage-stat__label">Output Tokens</span>
              <span className="llm-usage-stat__val">
                {(data.usage.output_tokens ?? 0).toLocaleString()}
              </span>
            </div>
            <div className="llm-usage-stat llm-usage-stat--accent">
              <span className="llm-usage-stat__label">Total Tokens</span>
              <span className="llm-usage-stat__val">{totalTokens.toLocaleString()}</span>
            </div>
            {data.usage.cache_creation_input_tokens !== undefined &&
              data.usage.cache_creation_input_tokens > 0 && (
                <div className="llm-usage-stat">
                  <span className="llm-usage-stat__label">Cache Creation</span>
                  <span className="llm-usage-stat__val">
                    {data.usage.cache_creation_input_tokens.toLocaleString()}
                  </span>
                </div>
              )}
            {data.usage.cache_read_input_tokens !== undefined &&
              data.usage.cache_read_input_tokens > 0 && (
                <div className="llm-usage-stat">
                  <span className="llm-usage-stat__label">Cache Read</span>
                  <span className="llm-usage-stat__val">
                    {data.usage.cache_read_input_tokens.toLocaleString()}
                  </span>
                </div>
              )}
          </div>
        </CollapsibleSection>
      )}

      <CollapsibleSection
        title="Content Blocks"
        count={blocks.length}
        defaultOpen
        storageKey="claude-res-content"
      >
        {blocks.length === 0 ? (
          <p className="cf-muted llm-empty-text">No content blocks</p>
        ) : (
          <div className="llm-msg-flow">
            {blocks.map((block, idx) => (
              <ClaudeResponseBlockCard key={idx} block={block} index={idx} />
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
