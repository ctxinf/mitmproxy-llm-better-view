import type {
  OpenaiResponse,
  OpenaiResponseOutputItem,
  OpenaiResponseSSEWrapper,
} from "@/types/openai-response/response-response";
import {
  isOpenaiResponse,
  isOpenaiResponseSSEWrapper,
} from "@/types/openai-response/response-response";
import { BetterDetails } from "../shared/BetterDetails";
import { CollapsibleSection } from "../shared/CollapsibleSection";
import { LabelValueRow } from "../shared/LabelValueRow";
import { OtherFieldsTable, stringifyField } from "../shared/OtherFieldsTable";
import { SmartViewer } from "../shared/SmartViewer";
import { OpenaiTokenUsage } from "../openai/OpenaiTokenUsage";
import { getResponsesItemId, OpenaiResponseItemCard } from "./OpenaiResponseInputItem";

const HIGHLIGHTED_KEYS = new Set([
  "id",
  "object",
  "created_at",
  "status",
  "background",
  "completed_at",
  "error",
  "model",
  "instructions",
  "output",
  "tools",
  "tool_choice",
  "parallel_tool_calls",
  "reasoning",
  "text",
  "usage",
  "temperature",
  "top_p",
  "frequency_penalty",
  "presence_penalty",
  "max_output_tokens",
  "max_tool_calls",
  "prompt_cache_key",
  "prompt_cache_retention",
  "previous_response_id",
  "service_tier",
  "store",
  "truncation",
  "user",
  "include",
  "safety_identifier",
]);

export function OpenaiResponsesResponseView({
  data,
}: {
  data: OpenaiResponse | OpenaiResponseSSEWrapper | unknown;
}) {
  const response = isOpenaiResponseSSEWrapper(data)
    ? data.response
    : isOpenaiResponse(data)
      ? data
      : null;
  const sseMeta = isOpenaiResponseSSEWrapper(data) ? data.meta ?? null : null;

  if (!response) {
    return (
      <div className="llm-view">
        <div className="cf-banner cf-banner--warn">Invalid OpenAI Responses API payload.</div>
        <SmartViewer text={JSON.stringify(data, null, 2)} />
      </div>
    );
  }

  const outputItems: OpenaiResponseOutputItem[] = Array.isArray(response.output)
    ? response.output
    : [];

  return (
    <div className="llm-view">
      {response.error !== null && response.error !== undefined && (
        <CollapsibleSection
          title="Error"
          defaultOpen
          storageKey="oai-resp-res-error"
          variant="error"
        >
          <SmartViewer text={stringifyField(response.error)} />
        </CollapsibleSection>
      )}

      <CollapsibleSection title="Basic Info" defaultOpen storageKey="oai-resp-res-basic">
        <LabelValueRow label="ID" value={response.id} />
        <LabelValueRow label="Object" value={response.object} />
        <LabelValueRow label="Status" value={response.status} />
        <LabelValueRow label="Model" value={response.model} />
        <LabelValueRow label="Service Tier" value={response.service_tier} />
        <LabelValueRow label="Previous Response ID" value={response.previous_response_id} />
        <LabelValueRow label="Prompt Cache Key" value={response.prompt_cache_key} />
        <LabelValueRow label="Temperature" value={response.temperature} />
        <LabelValueRow label="Top P" value={response.top_p} />
        <LabelValueRow label="Max Output Tokens" value={response.max_output_tokens} />
        {sseMeta && (
          <>
            <div className="llm-sub-label">SSE Meta</div>
            <LabelValueRow label="Event Count" value={sseMeta.event_count} />
            <LabelValueRow label="Parse Errors" value={sseMeta.parse_error_count} />
            <LabelValueRow
              label="Unknown Event Types"
              value={sseMeta.unknown_event_types?.length ? sseMeta.unknown_event_types.join(", ") : undefined}
            />
          </>
        )}
        <OtherFieldsTable
          record={response as unknown as Record<string, unknown>}
          excludedKeys={HIGHLIGHTED_KEYS}
        />
      </CollapsibleSection>

      {response.usage && (
        <CollapsibleSection title="Token Usage" defaultOpen storageKey="oai-resp-res-usage">
          <OpenaiTokenUsage usage={response.usage as unknown as Record<string, unknown>} />
        </CollapsibleSection>
      )}

      <CollapsibleSection
        title="Output"
        count={outputItems.length}
        defaultOpen
        storageKey="oai-resp-res-output"
        enableBulkActions
      >
        {outputItems.length === 0 ? (
          <p className="cf-muted llm-empty-text">No output items</p>
        ) : (
          outputItems.map((item, idx) => {
            const id = getResponsesItemId(item, idx, "openai-response-output");
            return (
              <OpenaiResponseItemCard
                key={id}
                id={id}
                item={item}
                index={idx + 1}
                response
                storagePrefix="openai-response-output"
                storageSubPrefix="openai-response-output-sub"
              />
            );
          })
        )}
      </CollapsibleSection>

      <BetterDetails title="Full Response">
        <SmartViewer text={JSON.stringify(data, null, 2)} />
      </BetterDetails>
    </div>
  );
}
