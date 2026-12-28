import { hashId } from "@/utils/id/hashId";
import type {
  AssistantMessage,
  ImageContentItem,
  MessageContent,
  OpenaiChatMessage,
  OpenaiChatRequest,
  TextContentItem,
} from "@/types/openai/chat-request";
import type { ToolCall } from "@/types/openai/common";
import { BetterDetails } from "../shared/BetterDetails";
import { CollapsibleSection } from "../shared/CollapsibleSection";
import { ImageBlock } from "../shared/ImageBlock";
import { LabelValueRow } from "../shared/LabelValueRow";
import { MessageItem } from "../shared/MessageItem";
import { OtherFieldsTable } from "../shared/OtherFieldsTable";
import { SmartViewer } from "../shared/SmartViewer";
import { SubMessageItem } from "../shared/SubMessageItem";
import { ToolArgs } from "../shared/ToolArgs";
import { ToolItem } from "../shared/ToolItem";

function scrollToDomId(id: string) {
  document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "center" });
}

export function OpenaiToolCallsList({ toolCalls }: { toolCalls: ToolCall[] }) {
  if (!toolCalls.length) return null;
  return (
    <div className="llm-call-list">
      {toolCalls.map((tc, idx) => {
        const callAnchor = tc.id ? `openai-tool-call-${hashId(tc.id)}` : undefined;
        const resultAnchor = tc.id ? `openai-tool-result-${hashId(tc.id)}` : undefined;
        return (
          <div key={tc.id || idx} id={callAnchor} className="llm-call-card">
            <div className="llm-call-header">
              <span className="llm-call-badge">TOOL_CALL</span>
              <span className="llm-msg__index">#{idx + 1}</span>
              <code className="llm-call-name">{tc.function?.name ?? "unknown"}</code>
              {tc.id && resultAnchor && (
                <button
                  type="button"
                  className="llm-call-link"
                  title="Jump to tool result"
                  onClick={() => scrollToDomId(resultAnchor)}
                >
                  {tc.id}
                </button>
              )}
            </div>
            <ToolArgs args={tc.function?.arguments} />
          </div>
        );
      })}
    </div>
  );
}

function OpenaiMessageView({ message, index }: { message: OpenaiChatMessage; index: number }) {
  const content = message.content as MessageContent;
  const msgHash =
    typeof content === "string"
      ? hashId(`${index}-${message.role}-${content.length}`)
      : Array.isArray(content)
        ? hashId(`${index}-${message.role}-parts-${content.length}`)
        : hashId(`${index}-${message.role}-empty`);

  const items =
    typeof content === "string"
      ? [{ type: "text" as const, text: content, id: "content-0" }]
      : Array.isArray(content)
        ? content.map((part, idx) => {
            if (part.type === "text") {
              return { type: "text" as const, text: (part as TextContentItem).text, id: `content-${idx}` };
            }
            if (part.type === "image_url") {
              return {
                type: "image" as const,
                url: (part as ImageContentItem).image_url.url,
                id: `content-${idx}`,
              };
            }
            return { type: "raw" as const, text: JSON.stringify(part, null, 2), id: `content-${idx}` };
          })
        : [];

  const toolCalls =
    message.role === "assistant" ? ((message as AssistantMessage).tool_calls ?? []) : [];

  const toolCallId =
    message.role === "tool" && "tool_call_id" in message
      ? String((message as { tool_call_id?: string }).tool_call_id ?? "")
      : "";

  const resultAnchor = toolCallId ? `openai-tool-result-${hashId(toolCallId)}` : undefined;
  const callAnchor = toolCallId ? `openai-tool-call-${hashId(toolCallId)}` : undefined;

  const rawMsg = message as unknown as Record<string, unknown>;
  const reasoning = (() => {
    const direct = rawMsg.reasoning_content ?? rawMsg.reasoning;
    if (typeof direct === "string" && direct.length > 0) return direct;
    if (Array.isArray(rawMsg.reasoning_details)) {
      const parts = rawMsg.reasoning_details
        .map((item) => {
          if (typeof item === "string") return item;
          if (item && typeof item === "object") {
            const rec = item as Record<string, unknown>;
            if (typeof rec.text === "string") return rec.text;
            if (typeof rec.summary === "string") return rec.summary;
          }
          return "";
        })
        .filter(Boolean);
      if (parts.length > 0) return parts.join("\n\n");
    }
    return "";
  })();

  return (
    <div id={resultAnchor}>
      <MessageItem
        id={toolCallId || msgHash}
        role={message.role}
        index={String(index)}
        count={items.length + toolCalls.length}
        dataForRaw={message}
        storagePrefix="openai-msg"
        headerExtra={
          toolCallId && callAnchor ? (
            <button
              type="button"
              className="llm-call-link"
              title="Jump to assistant tool_call"
              onClick={(e) => {
                e.stopPropagation();
                scrollToDomId(callAnchor);
              }}
            >
              {toolCallId}
            </button>
          ) : undefined
        }
      >
        <div className="llm-msg-flow">
          {typeof reasoning === "string" && reasoning.length > 0 && (
            <BetterDetails title="reasoning" minimal>
              <SmartViewer text={reasoning} hideFormatBar />
            </BetterDetails>
          )}

          {items.length === 1 ? (
            items[0].type === "text" ? (
              items[0].text ? <SmartViewer text={items[0].text} /> : null
            ) : items[0].type === "image" ? (
              <ImageBlock url={items[0].url} />
            ) : (
              <SmartViewer text={items[0].text} />
            )
          ) : items.length > 1 ? (
            items.map((item, subIdx) => (
              <SubMessageItem
                key={item.id}
                id={`${msgHash}-${item.id}`}
                index={`${index}-${subIdx + 1}`}
                badgeType={item.type === "image" ? "image" : "text"}
                badgeText={item.type === "image" ? "IMAGE" : "TEXT"}
                storagePrefix="openai-sub"
              >
                {item.type === "text" ? (
                  <SmartViewer text={item.text} />
                ) : item.type === "image" ? (
                  <ImageBlock url={item.url} />
                ) : (
                  <SmartViewer text={item.text} />
                )}
              </SubMessageItem>
            ))
          ) : null}

          <OpenaiToolCallsList toolCalls={toolCalls} />
        </div>
      </MessageItem>
    </div>
  );
}

const HIGHLIGHTED_KEYS = new Set([
  "model",
  "messages",
  "tools",
  "temperature",
  "top_p",
  "max_tokens",
  "max_completion_tokens",
  "tool_choice",
  "response_format",
  "seed",
  "stop",
  "frequency_penalty",
  "presence_penalty",
  "stream",
]);

export function OpenaiChatRequestView({ data }: { data: OpenaiChatRequest }) {
  const messages = data.messages ?? [];
  const tools = data.tools ?? [];

  const toolChoice = (() => {
    const tc = data.tool_choice;
    if (!tc) return undefined;
    if (typeof tc === "string") return tc;
    if (tc.type === "function") return `function: ${tc.function.name}`;
    return String(tc.type);
  })();

  const responseFormat = (() => {
    const rf = data.response_format;
    if (!rf) return undefined;
    if (typeof rf === "string") return rf;
    if (rf.type === "json_schema") return `json_schema: ${rf.json_schema.name}`;
    return rf.type;
  })();

  const stopValue = Array.isArray(data.stop) ? data.stop.join(", ") : data.stop;
  const maxCompletion = (data as unknown as Record<string, unknown>).max_completion_tokens as
    | number
    | undefined;

  return (
    <div className="llm-view">
      <CollapsibleSection title="Parameters" defaultOpen storageKey="openai-req-params">
        <LabelValueRow label="Temperature" value={data.temperature} />
        <LabelValueRow label="Top P" value={data.top_p} />
        <LabelValueRow label="Max Tokens" value={data.max_tokens} />
        <LabelValueRow label="Max Completion Tokens" value={maxCompletion} />
        <LabelValueRow label="Tool Choice" value={toolChoice} />
        <LabelValueRow label="Response Format" value={responseFormat} />
        <LabelValueRow label="Seed" value={data.seed} />
        <LabelValueRow label="Stop" value={stopValue} />
        <LabelValueRow label="Frequency Penalty" value={data.frequency_penalty} />
        <LabelValueRow label="Presence Penalty" value={data.presence_penalty} />
        <OtherFieldsTable
          record={data as unknown as Record<string, unknown>}
          excludedKeys={HIGHLIGHTED_KEYS}
        />
      </CollapsibleSection>

      <CollapsibleSection
        title="Messages"
        count={messages.length}
        defaultOpen
        storageKey="openai-req-messages"
        enableBulkActions
      >
        {messages.length === 0 ? (
          <p className="cf-muted llm-empty-text">No messages</p>
        ) : (
          messages.map((msg, idx) => (
            <OpenaiMessageView key={idx} message={msg} index={idx + 1} />
          ))
        )}
      </CollapsibleSection>

      {tools.length > 0 && (
        <CollapsibleSection
          title="Tools"
          count={tools.length}
          defaultOpen={false}
          storageKey="openai-req-tools"
          variant="tools"
          enableBulkActions
        >
          {tools.map((tool, idx) => (
            <ToolItem
              key={tool.function?.name || idx}
              name={tool.function?.name ?? `tool_${idx}`}
              description={tool.function?.description}
              params={tool.function?.parameters}
              index={idx}
              standard="openai"
            />
          ))}
        </CollapsibleSection>
      )}

      <BetterDetails title="Full Request">
        <SmartViewer text={JSON.stringify(data, null, 2)} />
      </BetterDetails>
    </div>
  );
}
