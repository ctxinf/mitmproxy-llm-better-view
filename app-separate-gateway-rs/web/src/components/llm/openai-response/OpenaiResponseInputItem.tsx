import { hashId } from "@/utils/id/hashId";
import type { OpenaiResponseTool } from "@/types/openai-response/response-request";
import { BetterDetails } from "../shared/BetterDetails";
import { ImageBlock } from "../shared/ImageBlock";
import { MessageItem } from "../shared/MessageItem";
import { roleMessageType, type MessageType } from "../shared/MessageSection";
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
  item: unknown,
  index: number,
  prefix: string,
): string {
  const rec = record(item);
  if (typeof rec.id === "string" && rec.id.length > 0) return rec.id;
  if (typeof rec.call_id === "string" && rec.call_id.length > 0) {
    return `${rec.call_id}-${String(rec.type ?? "item")}`;
  }
  return `${prefix}-${index}-${hashId(stringifyField(item))}`;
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

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown> : {};
}

const messageRoles = new Set(["system", "developer", "user", "assistant", "tool"]);
const textTypes = new Set(["input_text", "output_text", "summary_text", "reasoning_text", "text"]);

function ContentPart({ part, hideFormatBar = false }: { part: unknown; hideFormatBar?: boolean }) {
  const data = record(part);
  const type = typeof data.type === "string" ? data.type : "";
  if (typeof part === "string") return <SmartViewer text={part} hideFormatBar={hideFormatBar} />;
  if (textTypes.has(type) && typeof data.text === "string") {
    return (
      <>
        <SmartViewer text={data.text} hideFormatBar={hideFormatBar} />
        {Array.isArray(data.annotations) && data.annotations.length > 0 && (
          <BetterDetails title="Annotations"><SmartViewer text={stringifyField(data.annotations)} hideFormatBar /></BetterDetails>
        )}
      </>
    );
  }
  if (type === "refusal" && typeof data.refusal === "string") {
    return <div className="cf-banner cf-banner--error"><strong>Refusal: </strong>{data.refusal}</div>;
  }
  if (type === "input_image" && typeof data.image_url === "string") {
    return <ImageBlock url={data.image_url} />;
  }
  if (type === "input_file" || type === "input_image" || type === "input_audio") {
    const entries = Object.entries(data).filter(([key]) => key !== "type");
    if (entries.length > 0) {
      return (
        <div className="llm-tool-args">
          {entries.map(([key, value]) => (
            <div key={key} className="llm-tool-arg">
              <div className="llm-tool-arg__key">{key}</div>
              <div className="llm-tool-arg__val llm-tool-arg__scalar cf-mono">
                {key === "file_data" && typeof value === "string"
                  ? `Embedded file (${value.length.toLocaleString()} characters; see View Raw)`
                  : stringifyField(value)}
              </div>
            </div>
          ))}
        </div>
      );
    }
  }
  // Preserve unknown or malformed parts instead of silently losing their content.
  return <SmartViewer text={stringifyField(part)} hideFormatBar={hideFormatBar} />;
}

function partBadge(part: unknown): { type: string; label: string } {
  const rawType = record(part).type;
  const type = typeof rawType === "string" ? rawType : typeof part === "string" ? "text" : "unknown";
  return {
    type: type === "input_image" ? "image" : type === "reasoning_text" || type === "summary_text" ? "thinking" : textTypes.has(type) ? "text" : "default",
    label: type.toUpperCase(),
  };
}

function ContentParts({ content, id, index, storagePrefix }: {
  content: unknown; id: string; index: number; storagePrefix: string;
}) {
  const list = Array.isArray(content) ? content : content === undefined || content === null ? [] : [content];
  if (list.length === 0) return <p className="cf-muted llm-empty-text">Empty content</p>;
  if (list.length === 1) return <ContentPart part={list[0]} />;
  return <>{list.map((part, idx) => {
    const badge = partBadge(part);
    return (
      <SubMessageItem key={idx} id={`${id}-content-${idx}`} index={`${index}-${idx + 1}`}
        badgeType={badge.type} badgeText={badge.label} storagePrefix={storagePrefix}>
        <ContentPart part={part} />
      </SubMessageItem>
    );
  })}</>;
}

function ReasoningParts({ content, label }: { content: unknown; label: string }) {
  const list = Array.isArray(content) ? content : content === undefined || content === null ? [] : [content];
  if (list.length === 0) return null;
  return (
    <>
      <div className="llm-meta-note">{label}</div>
      {list.map((part, idx) => <ContentPart key={idx} part={part} hideFormatBar />)}
    </>
  );
}

function getItemPresentation(item: unknown) {
  const data = record(item);
  const type = typeof data.type === "string" ? data.type : "";
  const isMsg = type === "message" || (data.type === undefined && typeof data.role === "string" && "content" in data);
  const isReasoning = type === "reasoning";
  const isCall = type === "function_call" || type === "custom_tool_call";
  const isOutput = type === "function_call_output" || type === "custom_tool_call_output";
  const role = isMsg
    ? typeof data.role === "string" && messageRoles.has(data.role) ? data.role : "message"
    : isReasoning ? "reasoning"
      : isCall ? "assistant"
        : isOutput ? "tool" : type || "unknown";
  return { type, isMsg, isReasoning, isCall, isOutput, role };
}

export function responsesMessageType(item: unknown): MessageType {
  const { type, isCall, isOutput, role } = getItemPresentation(item);
  if (isCall || isOutput) return { role, label: type, call: isCall ? "call" : "output" };
  return roleMessageType(role);
}

// Shared by request input[] (including EasyInputMessage without type) and output[].
export function OpenaiResponseItemCard({
  id,
  item,
  index,
  storagePrefix = "openai-response-input",
  storageSubPrefix = "openai-response-input-sub",
  response = false,
}: {
  id: string;
  item: unknown;
  index: number;
  storagePrefix?: string;
  storageSubPrefix?: string;
  response?: boolean;
}) {
  const data = record(item);
  const { type, isMsg, isReasoning, isCall, isOutput, role } = getItemPresentation(item);

  const callId = typeof data.call_id === "string" ? data.call_id : null;
  const callHash = callId ? hashId(callId) : null;
  const callAnchorId = callHash ? `openai-response-call-${callHash}` : null;
  const outputAnchorId = callHash ? `openai-response-output-${callHash}` : null;
  const containerId = (isCall ? callAnchorId : isOutput ? outputAnchorId : null) ?? `openai-response-item-${id}`;
  const targetAnchor = isCall ? outputAnchorId : callAnchorId;

  return (
    <div id={containerId}>
      <MessageItem id={id} role={role} index={String(index)} dataForRaw={item} storagePrefix={storagePrefix}>
        <div className="llm-msg-flow">
          {isMsg && (
            <>
              <ContentParts content={data.content} id={id} index={index} storagePrefix={storageSubPrefix} />
              {typeof data.phase === "string" && data.phase && (
                <div className="llm-meta-note">phase: <code className="cf-code">{data.phase}</code></div>
              )}
            </>
          )}
          {isReasoning && (
            <BetterDetails title="reasoning" defaultOpen={response} minimal>
              <ReasoningParts content={data.summary} label="Summary" />
              <ReasoningParts content={data.content} label="Content" />
              {typeof data.encrypted_content === "string" && data.encrypted_content.length > 0 &&
                <div className="llm-meta-note">Encrypted reasoning content is hidden (see View Raw)</div>}
              {(data.summary == null || Array.isArray(data.summary) && data.summary.length === 0) &&
               (data.content == null || Array.isArray(data.content) && data.content.length === 0) &&
               !data.encrypted_content && <p className="cf-muted llm-empty-text">No reasoning text</p>}
            </BetterDetails>
          )}
          {(isCall || isOutput) && (
            <>
              <div className="llm-call-header">
                <span className={`llm-call-badge ${isOutput ? "is-output" : ""}`}>{type.toUpperCase()}</span>
                {typeof data.name === "string" && <code className="llm-call-name">{data.name}</code>}
                {typeof data.status === "string" && <span className="cf-status-pill">{data.status}</span>}
                {callId && targetAnchor && (
                  <button type="button" className="llm-call-link" title={isCall ? "Jump to tool output" : "Jump to tool call"}
                    onClick={() => scrollToDomId(targetAnchor)}>{callId}</button>
                )}
              </div>
              {isCall
                ? <ToolArgs args={type === "function_call" ? data.arguments : data.input} />
                : <ContentParts content={data.output} id={id} index={index} storagePrefix={storageSubPrefix} />}
            </>
          )}
          {!isMsg && !isReasoning && !isCall && !isOutput && <SmartViewer text={stringifyField(item)} />}
        </div>
      </MessageItem>
    </div>
  );
}
