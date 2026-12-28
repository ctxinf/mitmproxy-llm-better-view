import { hashId } from "@/utils/id/hashId";
import type {
  OpenaiResponseCustomToolCallItem,
  OpenaiResponseCustomToolCallOutputItem,
  OpenaiResponseFunctionCallItem,
  OpenaiResponseFunctionCallOutputItem,
  OpenaiResponseInputItem,
  OpenaiResponseMessageContentItem,
  OpenaiResponseMessageItem,
  OpenaiResponseReasoningItem,
  OpenaiResponseTool,
} from "@/types/openai-response/response-request";
import { ImageBlock } from "../shared/ImageBlock";
import { MessageItem } from "../shared/MessageItem";
import { stringifyField } from "../shared/OtherFieldsTable";
import { SmartViewer } from "../shared/SmartViewer";
import { SubMessageItem } from "../shared/SubMessageItem";
import { ToolArgs } from "../shared/ToolArgs";
import { ToolItem } from "../shared/ToolItem";

function scrollToDomId(id: string | null) {
  if (!id) return;
  document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "center" });
}

export function getResponsesItemId(
  item: OpenaiResponseInputItem,
  index: number,
  prefix: string,
): string {
  const rec = item as Record<string, unknown>;
  if (typeof rec.id === "string" && rec.id.length > 0) return rec.id;
  if (typeof rec.call_id === "string" && rec.call_id.length > 0) {
    return `${rec.call_id}-${item.type}`;
  }
  return `${prefix}-${index}-${hashId(JSON.stringify(item))}`;
}

export function getResponsesToolId(tool: OpenaiResponseTool, index: number): string {
  const rec = tool as Record<string, unknown>;
  if (tool.type === "function" && typeof rec.name === "string" && rec.name.length > 0) {
    return `openai-response-tool-${rec.name}`;
  }
  return `openai-response-tool-${index}-${hashId(JSON.stringify(tool))}`;
}

export function OpenaiResponseToolCard({
  id,
  tool,
  index,
}: {
  id: string;
  tool: OpenaiResponseTool;
  index: number;
}) {
  const rec = tool as Record<string, unknown>;
  if (tool.type === "function") {
    return (
      <ToolItem
        id={id}
        name={String(rec.name ?? `function_${index}`)}
        description={typeof rec.description === "string" ? rec.description : undefined}
        params={rec.parameters}
        index={index}
        standard="openai-response"
        badgeText={rec.strict ? "strict" : undefined}
      />
    );
  }
  return (
    <ToolItem
      id={id}
      name={String(rec.name ?? tool.type)}
      description={typeof rec.description === "string" ? rec.description : undefined}
      params={rec.format ?? rec}
      index={index}
      standard="openai-response"
      badgeText={tool.type}
    />
  );
}

// Replicates OpenaiResponseInputItem.vue for both request input[] and response output[].
export function OpenaiResponseItemCard({
  id,
  item,
  index,
  storagePrefix = "openai-response-input",
  storageSubPrefix = "openai-response-input-sub",
}: {
  id: string;
  item: OpenaiResponseInputItem;
  index: number;
  storagePrefix?: string;
  storageSubPrefix?: string;
}) {
  const isMsg = item.type === "message";
  const isReasoning = item.type === "reasoning";
  const isFnCall = item.type === "function_call";
  const isFnOut = item.type === "function_call_output";
  const isCustomCall = item.type === "custom_tool_call";
  const isCustomOut = item.type === "custom_tool_call_output";

  const role = isMsg
    ? (item as OpenaiResponseMessageItem).role
    : isReasoning || isFnCall || isCustomCall
      ? "assistant"
      : isFnOut || isCustomOut
        ? "tool"
        : "system";

  const callId =
    "call_id" in item && typeof item.call_id === "string" ? item.call_id : null;
  const callHash = callId ? hashId(callId) : null;
  const callAnchorId = callHash ? `openai-response-call-${callHash}` : null;
  const outputAnchorId = callHash ? `openai-response-output-${callHash}` : null;

  const containerId =
    isFnCall || isCustomCall
      ? callAnchorId ?? `openai-response-item-${id}`
      : isFnOut || isCustomOut
        ? outputAnchorId ?? `openai-response-item-${id}`
        : `openai-response-item-${id}`;

  const renderMessageContent = (msg: OpenaiResponseMessageItem) => {
    const content = msg.content;
    const list: OpenaiResponseMessageContentItem[] =
      typeof content === "string"
        ? [{ type: "input_text", text: content }]
        : Array.isArray(content)
          ? content
          : [];

    if (list.length === 0) {
      return <p className="cf-muted llm-empty-text">Empty message content</p>;
    }

    return (
      <>
        {list.map((part, idx) => {
          if (part.type === "input_image" && typeof part.image_url === "string") {
            return (
              <SubMessageItem
                key={idx}
                id={`${id}-content-${idx}`}
                index={`${index}-${idx + 1}`}
                badgeType="image"
                badgeText="INPUT_IMAGE"
                storagePrefix={storageSubPrefix}
              >
                <ImageBlock url={part.image_url} />
              </SubMessageItem>
            );
          }

          const text =
            part.type === "input_text" ||
            part.type === "output_text" ||
            part.type === "summary_text"
              ? String(part.text ?? "")
              : stringifyField(part);

          return (
            <SubMessageItem
              key={idx}
              id={`${id}-content-${idx}`}
              index={`${index}-${idx + 1}`}
              badgeType={part.type === "input_file" ? "system" : "text"}
              badgeText={part.type.toUpperCase()}
              storagePrefix={storageSubPrefix}
            >
              <SmartViewer text={text} />
            </SubMessageItem>
          );
        })}
        {msg.phase && (
          <div className="llm-meta-note">
            phase: <code className="cf-code">{msg.phase}</code>
          </div>
        )}
      </>
    );
  };

  return (
    <div id={containerId}>
      <MessageItem
        id={id}
        role={role}
        index={String(index)}
        dataForRaw={item}
        storagePrefix={storagePrefix}
      >
        <div className="llm-msg-flow">
          {isMsg && renderMessageContent(item as OpenaiResponseMessageItem)}

          {isReasoning && (() => {
            const r = item as OpenaiResponseReasoningItem;
            const summaries = r.summary ?? [];
            return (
              <>
                {summaries.map((s, idx) => (
                  <SubMessageItem
                    key={`summary-${idx}`}
                    id={`${id}-summary-${idx}`}
                    index={`${index}-${idx + 1}`}
                    badgeType="thinking"
                    badgeText="SUMMARY"
                    storagePrefix={storageSubPrefix}
                  >
                    <SmartViewer text={s.text} />
                  </SubMessageItem>
                ))}
                {r.content !== null && r.content !== undefined && (
                  <SubMessageItem
                    id={`${id}-content`}
                    index={`${index}-${summaries.length + 1}`}
                    badgeType="thinking"
                    badgeText="CONTENT"
                    storagePrefix={storageSubPrefix}
                  >
                    <SmartViewer text={stringifyField(r.content)} />
                  </SubMessageItem>
                )}
                {typeof r.encrypted_content === "string" && r.encrypted_content.length > 0 && (
                  <div className="llm-meta-note">Encrypted reasoning content is hidden</div>
                )}
              </>
            );
          })()}

          {isFnCall && (() => {
            const fn = item as OpenaiResponseFunctionCallItem;
            return (
              <>
                <div className="llm-call-header">
                  <span className="llm-call-badge">FUNCTION_CALL</span>
                  <code className="llm-call-name">{fn.name}</code>
                  {callId && outputAnchorId && (
                    <button
                      type="button"
                      className="llm-call-link"
                      title="Jump to function_call_output"
                      onClick={() => scrollToDomId(outputAnchorId)}
                    >
                      {callId}
                    </button>
                  )}
                </div>
                <ToolArgs args={fn.arguments} />
              </>
            );
          })()}

          {isFnOut && (() => {
            const out = item as OpenaiResponseFunctionCallOutputItem;
            return (
              <>
                <div className="llm-call-header">
                  <span className="llm-call-badge is-output">FUNCTION_OUTPUT</span>
                  {callId && callAnchorId && (
                    <button
                      type="button"
                      className="llm-call-link"
                      title="Jump to function_call"
                      onClick={() => scrollToDomId(callAnchorId)}
                    >
                      {callId}
                    </button>
                  )}
                </div>
                <SmartViewer text={stringifyField(out.output)} />
              </>
            );
          })()}

          {isCustomCall && (() => {
            const cc = item as OpenaiResponseCustomToolCallItem;
            return (
              <>
                <div className="llm-call-header">
                  <span className="llm-call-badge">CUSTOM_TOOL_CALL</span>
                  <code className="llm-call-name">{cc.name}</code>
                  {cc.status && <span className="cf-status-pill is-good">{cc.status}</span>}
                  {callId && outputAnchorId && (
                    <button
                      type="button"
                      className="llm-call-link"
                      onClick={() => scrollToDomId(outputAnchorId)}
                    >
                      {callId}
                    </button>
                  )}
                </div>
                <ToolArgs args={cc.input} />
              </>
            );
          })()}

          {isCustomOut && (() => {
            const co = item as OpenaiResponseCustomToolCallOutputItem;
            return (
              <>
                <div className="llm-call-header">
                  <span className="llm-call-badge is-output">CUSTOM_TOOL_OUTPUT</span>
                  {callId && callAnchorId && (
                    <button
                      type="button"
                      className="llm-call-link"
                      onClick={() => scrollToDomId(callAnchorId)}
                    >
                      {callId}
                    </button>
                  )}
                </div>
                <SmartViewer text={stringifyField(co.output)} />
              </>
            );
          })()}

          {!isMsg && !isReasoning && !isFnCall && !isFnOut && !isCustomCall && !isCustomOut && (
            <SmartViewer text={stringifyField(item)} />
          )}
        </div>
      </MessageItem>
    </div>
  );
}
