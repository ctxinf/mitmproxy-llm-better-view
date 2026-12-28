import { hashId } from "@/utils/id/hashId";
import type { ClaudeMessage, ClaudeRequest, ContentBlock } from "@/types/claude/claude-request";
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

function ClaudeMessageView({ message, index }: { message: ClaudeMessage; index: number }) {
  const content = message.content;
  const msgHash =
    typeof content === "string"
      ? hashId(`${index}-${message.role}-${content.length}`)
      : Array.isArray(content)
        ? hashId(`${index}-${message.role}-blocks-${content.length}`)
        : hashId(`${index}-${message.role}-empty`);

  const blocks: (Exclude<ContentBlock, string> & { _id: string })[] =
    typeof content === "string"
      ? [{ type: "text", text: content, _id: "content-0" }]
      : Array.isArray(content)
        ? content.map((block, idx) => {
            if (typeof block === "string") {
              return { type: "text" as const, text: block, _id: `content-${idx}` };
            }
            const rec = block as unknown as Record<string, unknown>;
            return {
              ...block,
              _id: String(rec.id ?? rec.tool_use_id ?? `content-${idx}`),
            };
          })
        : [];

  return (
    <MessageItem
      id={msgHash}
      role={message.role}
      index={String(index)}
      count={blocks.length}
      dataForRaw={message}
      storagePrefix="claude-msg"
    >
      <div className="llm-msg-flow">
        {blocks.length === 0 && <p className="cf-muted llm-empty-text">No content</p>}

        {blocks.map((block, subIdx) => {
          if (block.type === "thinking") {
            return (
              <SubMessageItem
                key={block._id}
                id={`${msgHash}-${block._id}`}
                index={`${index}-${subIdx + 1}`}
                badgeType="thinking"
                badgeText="THINKING"
                storagePrefix="claude-sub"
              >
                <div className="llm-reasoning-box">
                  <SmartViewer text={block.thinking} />
                </div>
              </SubMessageItem>
            );
          }

          if (block.type === "text") {
            return (
              <SubMessageItem
                key={block._id}
                id={`${msgHash}-${block._id}`}
                index={`${index}-${subIdx + 1}`}
                badgeType="text"
                badgeText="TEXT"
                storagePrefix="claude-sub"
              >
                <SmartViewer text={block.text} />
              </SubMessageItem>
            );
          }

          if (block.type === "image") {
            return (
              <SubMessageItem
                key={block._id}
                id={`${msgHash}-${block._id}`}
                index={`${index}-${subIdx + 1}`}
                badgeType="image"
                badgeText="IMAGE"
                storagePrefix="claude-sub"
              >
                <ImageBlock url={`data:${block.source.media_type};base64,${block.source.data}`} />
              </SubMessageItem>
            );
          }

          if (block.type === "tool_use") {
            const useAnchor = `claude-tool-use-${hashId(block.id)}`;
            const resAnchor = `claude-tool-result-${hashId(block.id)}`;
            return (
              <div key={block._id} id={useAnchor}>
                <SubMessageItem
                  id={`${msgHash}-${block._id}`}
                  index={`${index}-${subIdx + 1}`}
                  badgeType="tool"
                  badgeText="TOOL_USE"
                  storagePrefix="claude-sub"
                  headerExtra={
                    <div className="llm-inline-meta">
                      <code className="llm-call-name">{block.name}</code>
                      <button
                        type="button"
                        className="llm-call-link"
                        title="Jump to tool_result"
                        onClick={() => scrollToDomId(resAnchor)}
                      >
                        {block.id}
                      </button>
                    </div>
                  }
                >
                  <ToolArgs args={block.input} />
                </SubMessageItem>
              </div>
            );
          }

          if (block.type === "tool_result") {
            const useAnchor = `claude-tool-use-${hashId(block.tool_use_id)}`;
            const resAnchor = `claude-tool-result-${hashId(block.tool_use_id)}`;
            return (
              <div key={block._id} id={resAnchor}>
                <SubMessageItem
                  id={`${msgHash}-${block._id}`}
                  index={`${index}-${subIdx + 1}`}
                  badgeType="tool"
                  badgeText="TOOL_RESULT"
                  storagePrefix="claude-sub"
                  headerExtra={
                    <button
                      type="button"
                      className="llm-call-link"
                      title="Jump to tool_use"
                      onClick={() => scrollToDomId(useAnchor)}
                    >
                      {block.tool_use_id}
                    </button>
                  }
                >
                  {typeof block.content === "string" ? (
                    <SmartViewer text={block.content} />
                  ) : Array.isArray(block.content) ? (
                    <div className="llm-msg-flow">
                      {block.content.map((part, i) =>
                        part.type === "text" ? (
                          <SmartViewer key={i} text={part.text} />
                        ) : (
                          <span key={i} className="cf-chip">
                            [{part.type}]
                          </span>
                        ),
                      )}
                    </div>
                  ) : null}
                </SubMessageItem>
              </div>
            );
          }

          const fallbackBlock = block as unknown as Record<string, unknown>;
          return (
            <SubMessageItem
              key={String(fallbackBlock._id ?? subIdx)}
              id={`${msgHash}-${String(fallbackBlock._id ?? subIdx)}`}
              index={`${index}-${subIdx + 1}`}
              badgeType="default"
              badgeText={String(fallbackBlock.type ?? "BLOCK")}
              storagePrefix="claude-sub"
            >
              <SmartViewer text={JSON.stringify(block, null, 2)} />
            </SubMessageItem>
          );
        })}
      </div>
    </MessageItem>
  );
}

const HIGHLIGHTED_KEYS = new Set([
  "model",
  "messages",
  "tools",
  "system",
  "temperature",
  "top_p",
  "top_k",
  "max_tokens",
  "thinking",
  "tool_choice",
  "stop_sequences",
  "stream",
]);

export function ClaudeRequestView({ data }: { data: ClaudeRequest }) {
  const messages = data.messages ?? [];
  const tools = data.tools ?? [];
  const systemMessages = !data.system
    ? []
    : typeof data.system === "string"
      ? [{ type: "text" as const, text: data.system }]
      : data.system;

  const thinkingConfig = !data.thinking
    ? undefined
    : data.thinking.type === "disabled"
      ? "disabled"
      : `enabled (budget: ${data.thinking.budget_tokens ?? "auto"} tokens)`;

  const toolChoice = !data.tool_choice
    ? undefined
    : data.tool_choice.type === "tool"
      ? `tool: ${data.tool_choice.name}`
      : data.tool_choice.type;

  const stopSequences = data.stop_sequences?.length
    ? data.stop_sequences.join(", ")
    : undefined;

  return (
    <div className="llm-view">
      <CollapsibleSection title="Parameters" defaultOpen storageKey="claude-req-params">
        <LabelValueRow label="Temperature" value={data.temperature} />
        <LabelValueRow label="Top P" value={data.top_p} />
        <LabelValueRow label="Top K" value={data.top_k} />
        <LabelValueRow label="Max Tokens" value={data.max_tokens} />
        <LabelValueRow label="Thinking" value={thinkingConfig} />
        <LabelValueRow label="Tool Choice" value={toolChoice} />
        <LabelValueRow label="Stop Sequences" value={stopSequences} />
        <OtherFieldsTable
          record={data as unknown as Record<string, unknown>}
          excludedKeys={HIGHLIGHTED_KEYS}
        />
      </CollapsibleSection>

      {systemMessages.length > 0 && (
        <CollapsibleSection
          title="System Messages"
          count={systemMessages.length}
          defaultOpen
          storageKey="claude-req-system"
          variant="system"
        >
          <div className="llm-msg-flow">
            {systemMessages.map((msg, idx) => {
              const cache = "cache_control" in msg && msg.cache_control;
              return (
                <SubMessageItem
                  key={idx}
                  id={`claude-sys-${idx}-${hashId(msg.text.slice(0, 64))}`}
                  index={String(idx + 1)}
                  badgeType="system"
                  badgeText="SYSTEM"
                  storagePrefix="claude-sys"
                  headerExtra={
                    cache ? <span className="cf-chip">cache: {cache.type}</span> : undefined
                  }
                >
                  <SmartViewer text={msg.text} />
                </SubMessageItem>
              );
            })}
          </div>
        </CollapsibleSection>
      )}

      <CollapsibleSection
        title="Messages"
        count={messages.length}
        defaultOpen
        storageKey="claude-req-messages"
        enableBulkActions
      >
        {messages.length === 0 ? (
          <p className="cf-muted llm-empty-text">No messages</p>
        ) : (
          messages.map((msg, idx) => (
            <ClaudeMessageView key={idx} message={msg} index={idx + 1} />
          ))
        )}
      </CollapsibleSection>

      {tools.length > 0 && (
        <CollapsibleSection
          title="Tools"
          count={tools.length}
          defaultOpen={false}
          storageKey="claude-req-tools"
          variant="tools"
          enableBulkActions
        >
          {tools.map((tool, idx) => (
            <ToolItem
              key={tool.name || idx}
              name={tool.name}
              description={tool.description}
              params={tool.input_schema}
              index={idx}
              standard="claude"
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
