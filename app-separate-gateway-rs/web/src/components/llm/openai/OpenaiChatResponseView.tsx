import { useState } from "react";
import type { Choice, OpenaiChatResponse } from "@/types/openai/chat-response";
import { BetterDetails } from "../shared/BetterDetails";
import { CollapsibleSection } from "../shared/CollapsibleSection";
import { LabelValueRow } from "../shared/LabelValueRow";
import { OtherFieldsTable } from "../shared/OtherFieldsTable";
import { SmartViewer } from "../shared/SmartViewer";
import { OpenaiToolCallsList } from "./OpenaiChatRequestView";
import { OpenaiTokenUsage } from "./OpenaiTokenUsage";

function finishBadgeClass(reason: string | null | undefined): string {
  const r = (reason ?? "").toLowerCase();
  if (r === "stop") return "is-good";
  if (r === "length") return "is-warn";
  if (r === "tool_calls") return "is-info";
  if (r === "content_filter") return "is-bad";
  return "";
}

function OpenaiChoiceCard({
  choice,
  showHeader,
}: {
  choice: Choice;
  showHeader: boolean;
}) {
  const [open, setOpen] = useState(true);
  const msg = choice.message as Record<string, unknown> | undefined;
  const content = typeof msg?.content === "string" ? msg.content : "";
  const reasoning =
    typeof msg?.reasoning === "string"
      ? msg.reasoning
      : typeof msg?.reasoning_content === "string"
        ? msg.reasoning_content
        : "";
  const refusal = typeof msg?.refusal === "string" ? msg.refusal : "";
  const toolCalls = choice.message?.tool_calls ?? [];

  return (
    <div className="llm-choice-card">
      {showHeader && (
        <div className="llm-choice-card__head" onClick={() => setOpen((o) => !o)}>
          <span className={`cf-chevron ${open ? "" : "is-collapsed"}`}>▾</span>
          <span className="cf-strong">Choice #{choice.index + 1}</span>
          {choice.finish_reason && (
            <span className={`cf-status-pill ${finishBadgeClass(choice.finish_reason)}`}>
              {choice.finish_reason}
            </span>
          )}
        </div>
      )}

      {open && (
        <div className="llm-choice-card__body">
          {refusal && (
            <div className="cf-banner cf-banner--error">
              <strong>Refusal:</strong> {refusal}
            </div>
          )}

          {reasoning && (
            <BetterDetails title="reasoning" defaultOpen minimal>
              <SmartViewer text={reasoning} hideFormatBar />
            </BetterDetails>
          )}

          {content && <SmartViewer text={content} />}

          <OpenaiToolCallsList toolCalls={toolCalls} />
        </div>
      )}
    </div>
  );
}

const HIGHLIGHTED_KEYS = new Set([
  "id",
  "object",
  "created",
  "model",
  "system_fingerprint",
  "choices",
  "usage",
]);

export function OpenaiChatResponseView({
  data,
}: {
  data: OpenaiChatResponse;
  sseEvents?: number;
}) {
  const choices = data.choices ?? [];

  return (
    <div className="llm-view">
      <CollapsibleSection title="Basic Info" defaultOpen storageKey="openai-res-basic">
        <LabelValueRow label="ID" value={data.id} />
        <LabelValueRow label="Object" value={data.object} />
        <LabelValueRow label="Model" value={data.model} />
        <LabelValueRow label="System Fingerprint" value={data.system_fingerprint} />
        <OtherFieldsTable
          record={data as unknown as Record<string, unknown>}
          excludedKeys={HIGHLIGHTED_KEYS}
        />
      </CollapsibleSection>

      {data.usage && (
        <CollapsibleSection title="Token Usage" defaultOpen storageKey="openai-res-usage">
          <OpenaiTokenUsage usage={data.usage as unknown as Record<string, unknown>} />
        </CollapsibleSection>
      )}

      <CollapsibleSection
        title="Choices"
        count={choices.length}
        defaultOpen
        storageKey="openai-res-choices"
      >
        {choices.length === 0 ? (
          <p className="cf-muted llm-empty-text">No choices</p>
        ) : (
          choices.map((choice) => (
            <OpenaiChoiceCard
              key={choice.index}
              choice={choice}
              showHeader={choices.length > 1}
            />
          ))
        )}
      </CollapsibleSection>

      <BetterDetails title="Full Response">
        <SmartViewer text={JSON.stringify(data, null, 2)} />
      </BetterDetails>
    </div>
  );
}
