import type { Part } from "@/types/gemini/request";
import { ImageBlock } from "../shared/ImageBlock";
import { RoleBadge } from "../shared/RoleBadge";
import { SmartViewer } from "../shared/SmartViewer";
import { ToolArgs } from "../shared/ToolArgs";

// Renders a single Gemini Part (text, thought, inlineData, fileData, functionCall, functionResponse, executableCode, codeExecutionResult).
export function GeminiPartView({ part, index }: { part: Part; index: number }) {
  const rec = part as unknown as Record<string, unknown>;
  const isThought = rec.thought === true;

  if ("text" in part && typeof part.text === "string") {
    return (
      <div className="llm-res-block">
        <div className="llm-res-block__head">
          <RoleBadge role={isThought ? "thinking" : "assistant"} label={isThought ? "THOUGHT" : "TEXT"} />
          <span className="llm-msg__index">#{index + 1}</span>
        </div>
        {isThought ? (
          <div className="llm-reasoning-box">
            <SmartViewer text={part.text} />
          </div>
        ) : (
          <SmartViewer text={part.text} />
        )}
      </div>
    );
  }

  if ("inlineData" in part && part.inlineData) {
    const url = `data:${part.inlineData.mimeType};base64,${part.inlineData.data}`;
    return (
      <div className="llm-res-block">
        <div className="llm-res-block__head">
          <RoleBadge role="image" label="MEDIA" />
          <span className="llm-msg__index">#{index + 1}</span>
          <span className="cf-chip cf-chip--mono">{part.inlineData.mimeType}</span>
        </div>
        <ImageBlock url={url} />
      </div>
    );
  }

  if ("fileData" in part && part.fileData) {
    return (
      <div className="llm-res-block">
        <div className="llm-res-block__head">
          <RoleBadge role="system" label="FILE" />
          <span className="llm-msg__index">#{index + 1}</span>
          <span className="cf-chip cf-chip--mono">{part.fileData.mimeType}</span>
        </div>
        <code className="cf-code">{part.fileData.fileUri}</code>
      </div>
    );
  }

  if ("functionCall" in part && part.functionCall) {
    return (
      <div className="llm-res-block">
        <div className="llm-res-block__head">
          <RoleBadge role="tool" label="TOOL" />
          <span className="llm-msg__index">#{index + 1}</span>
          <code className="llm-call-name">{part.functionCall.name}</code>
        </div>
        <ToolArgs args={part.functionCall.args} />
      </div>
    );
  }

  if ("functionResponse" in part && part.functionResponse) {
    return (
      <div className="llm-res-block">
        <div className="llm-res-block__head">
          <RoleBadge role="tool" label="RESP" />
          <span className="llm-msg__index">#{index + 1}</span>
          <code className="llm-call-name">{part.functionResponse.name}</code>
        </div>
        <SmartViewer text={JSON.stringify(part.functionResponse.response, null, 2)} />
      </div>
    );
  }

  if ("executableCode" in part && part.executableCode) {
    return (
      <div className="llm-res-block">
        <div className="llm-res-block__head">
          <RoleBadge role="default" label="CODE" />
          <span className="llm-msg__index">#{index + 1}</span>
          <span className="cf-chip cf-chip--mono">{part.executableCode.language}</span>
        </div>
        <SmartViewer text={part.executableCode.code} />
      </div>
    );
  }

  if ("codeExecutionResult" in part && part.codeExecutionResult) {
    return (
      <div className="llm-res-block">
        <div className="llm-res-block__head">
          <RoleBadge role="default" label="RESULT" />
          <span className="llm-msg__index">#{index + 1}</span>
          <span className="cf-chip">{part.codeExecutionResult.outcome}</span>
        </div>
        <SmartViewer text={part.codeExecutionResult.output ?? ""} />
      </div>
    );
  }

  return (
    <div className="llm-res-block">
      <div className="llm-res-block__head">
        <RoleBadge role="default" label="PART" />
        <span className="llm-msg__index">#{index + 1}</span>
      </div>
      <SmartViewer text={JSON.stringify(part, null, 2)} />
    </div>
  );
}
