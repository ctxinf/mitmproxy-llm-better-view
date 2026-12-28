import type {
  OpenaiResponseInputItem,
  OpenaiResponseRequest,
} from "@/types/openai-response/response-request";
import { BetterDetails } from "../shared/BetterDetails";
import { CollapsibleSection } from "../shared/CollapsibleSection";
import { LabelValueRow } from "../shared/LabelValueRow";
import { OtherFieldsTable } from "../shared/OtherFieldsTable";
import { SmartViewer } from "../shared/SmartViewer";
import {
  getResponsesItemId,
  getResponsesToolId,
  OpenaiResponseItemCard,
  OpenaiResponseToolCard,
} from "./OpenaiResponseInputItem";

const HIGHLIGHTED_KEYS = new Set([
  "model",
  "instructions",
  "input",
  "tools",
  "tool_choice",
  "parallel_tool_calls",
  "reasoning",
  "text",
  "stream",
  "store",
  "include",
  "temperature",
  "top_p",
  "max_output_tokens",
  "max_tool_calls",
  "prompt_cache_key",
]);

export function OpenaiResponsesRequestView({ data }: { data: OpenaiResponseRequest }) {
  const inputItems: OpenaiResponseInputItem[] =
    typeof data.input === "string"
      ? [{ type: "message", role: "user", content: [{ type: "input_text", text: data.input }] }]
      : Array.isArray(data.input)
        ? data.input
        : data.input && typeof data.input === "object" && "type" in data.input
          ? [data.input as OpenaiResponseInputItem]
          : [];

  const tools = data.tools ?? [];
  const hasInstructions =
    typeof data.instructions === "string" && data.instructions.trim().length > 0;

  const toolChoice = (() => {
    const tc = data.tool_choice;
    if (!tc) return undefined;
    if (typeof tc === "string") return tc;
    if (typeof tc.name === "string") return `${tc.type}: ${tc.name}`;
    return tc.type;
  })();

  const reasoningDisplay = data.reasoning
    ? [
        data.reasoning.effort ? `effort=${data.reasoning.effort}` : null,
        data.reasoning.summary ? `summary=${data.reasoning.summary}` : null,
      ]
        .filter(Boolean)
        .join(", ") || "configured"
    : undefined;

  const textDisplay = data.text
    ? data.text.verbosity
      ? `verbosity=${data.text.verbosity}`
      : "configured"
    : undefined;

  return (
    <div className="llm-view">
      <CollapsibleSection title="Parameters" defaultOpen storageKey="oai-resp-req-params">
        <LabelValueRow label="Tool Choice" value={toolChoice} />
        <LabelValueRow label="Reasoning" value={reasoningDisplay} />
        <LabelValueRow label="Text" value={textDisplay} />
        <LabelValueRow label="Temperature" value={data.temperature} />
        <LabelValueRow label="Top P" value={data.top_p} />
        <LabelValueRow label="Max Output Tokens" value={data.max_output_tokens} />
        <LabelValueRow label="Max Tool Calls" value={data.max_tool_calls} />
        <LabelValueRow
          label="Parallel Tool Calls"
          value={data.parallel_tool_calls !== undefined ? String(data.parallel_tool_calls) : undefined}
        />
        <LabelValueRow
          label="Store"
          value={data.store !== undefined ? String(data.store) : undefined}
        />
        <LabelValueRow
          label="Include"
          value={data.include?.length ? data.include.join(", ") : undefined}
        />
        <LabelValueRow label="Prompt Cache Key" value={data.prompt_cache_key} />
        <OtherFieldsTable
          record={data as unknown as Record<string, unknown>}
          excludedKeys={HIGHLIGHTED_KEYS}
        />
      </CollapsibleSection>

      {hasInstructions && (
        <CollapsibleSection
          title="Instructions"
          defaultOpen
          storageKey="oai-resp-req-instructions"
          variant="system"
        >
          <SmartViewer text={String(data.instructions)} />
        </CollapsibleSection>
      )}

      <CollapsibleSection
        title="Input"
        count={inputItems.length}
        defaultOpen
        storageKey="oai-resp-req-input"
        enableBulkActions
      >
        {inputItems.length === 0 ? (
          <p className="cf-muted llm-empty-text">No input items</p>
        ) : (
          inputItems.map((item, idx) => {
            const id = getResponsesItemId(item, idx, "openai-response-input");
            return (
              <OpenaiResponseItemCard
                key={id}
                id={id}
                item={item}
                index={idx + 1}
              />
            );
          })
        )}
      </CollapsibleSection>

      {tools.length > 0 && (
        <CollapsibleSection
          title="Tools"
          count={tools.length}
          defaultOpen={false}
          storageKey="oai-resp-req-tools"
          variant="tools"
          enableBulkActions
        >
          {tools.map((tool, idx) => {
            const id = getResponsesToolId(tool, idx);
            return <OpenaiResponseToolCard key={id} id={id} tool={tool} index={idx} />;
          })}
        </CollapsibleSection>
      )}

      <BetterDetails title="Full Request">
        <SmartViewer text={JSON.stringify(data, null, 2)} />
      </BetterDetails>
    </div>
  );
}
