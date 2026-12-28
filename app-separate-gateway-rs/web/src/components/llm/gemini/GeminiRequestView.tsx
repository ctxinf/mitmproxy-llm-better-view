import type { GeminiRequest } from "@/types/gemini/request";
import { BetterDetails } from "../shared/BetterDetails";
import { CollapsibleSection } from "../shared/CollapsibleSection";
import { LabelValueRow } from "../shared/LabelValueRow";
import { MessageItem } from "../shared/MessageItem";
import { OtherFieldsTable } from "../shared/OtherFieldsTable";
import { SmartViewer } from "../shared/SmartViewer";
import { ToolItem } from "../shared/ToolItem";
import { GeminiPartView } from "./GeminiPartView";

const HIGHLIGHTED_KEYS = new Set([
  "contents",
  "tools",
  "systemInstruction",
  "generationConfig",
  "toolConfig",
  "safetySettings",
  "cachedContent",
]);

export function GeminiRequestView({
  data,
}: {
  data: GeminiRequest;
  path?: string;
}) {
  const contents = data.contents ?? [];
  const tools = data.tools ?? [];
  const gen = data.generationConfig;

  const toolConfigDisplay = (() => {
    const fc = data.toolConfig?.functionCallingConfig;
    if (!fc) return undefined;
    if (fc.allowedFunctionNames?.length) {
      return `${fc.mode} (${fc.allowedFunctionNames.join(", ")})`;
    }
    return fc.mode;
  })();

  const systemText = data.systemInstruction?.parts
    ?.filter((p): p is { text: string } => "text" in p && typeof p.text === "string")
    .map((p) => p.text)
    .join("\n");

  const totalToolDecls = tools.reduce((sum, t) => sum + (t.functionDeclarations?.length ?? 0), 0);

  return (
    <div className="llm-view">
      <CollapsibleSection title="Parameters" defaultOpen storageKey="gemini-req-params">
        <LabelValueRow label="Temperature" value={gen?.temperature} />
        <LabelValueRow label="Top P" value={gen?.topP} />
        <LabelValueRow label="Top K" value={gen?.topK} />
        <LabelValueRow label="Max Output Tokens" value={gen?.maxOutputTokens} />
        <LabelValueRow label="Candidate Count" value={gen?.candidateCount} />
        <LabelValueRow label="Response MimeType" value={gen?.responseMimeType} />
        <LabelValueRow label="Presence Penalty" value={gen?.presencePenalty} />
        <LabelValueRow label="Frequency Penalty" value={gen?.frequencyPenalty} />
        <LabelValueRow label="Tool Config" value={toolConfigDisplay} />
        <LabelValueRow label="Cached Content" value={data.cachedContent} />
        <OtherFieldsTable
          record={data as unknown as Record<string, unknown>}
          excludedKeys={HIGHLIGHTED_KEYS}
        />
      </CollapsibleSection>

      {data.safetySettings && data.safetySettings.length > 0 && (
        <CollapsibleSection
          title="Safety Settings"
          count={data.safetySettings.length}
          defaultOpen={false}
          storageKey="gemini-req-safety"
        >
          <div className="llm-safety-list">
            {data.safetySettings.map((s, idx) => (
              <div key={idx} className="llm-safety-row">
                <span className="cf-mono">{s.category}</span>
                <span className="cf-status-pill is-good">{s.threshold}</span>
              </div>
            ))}
          </div>
        </CollapsibleSection>
      )}

      {systemText && (
        <CollapsibleSection
          title="System Instruction"
          defaultOpen
          storageKey="gemini-req-system"
          variant="system"
        >
          <SmartViewer text={systemText} />
        </CollapsibleSection>
      )}

      <CollapsibleSection
        title="Contents"
        count={contents.length}
        defaultOpen
        storageKey="gemini-req-contents"
        enableBulkActions
      >
        {contents.length === 0 ? (
          <p className="cf-muted llm-empty-text">No contents</p>
        ) : (
          contents.map((content, idx) => (
            <MessageItem
              key={idx}
              role={content.role ?? "user"}
              index={String(idx + 1)}
              count={content.parts?.length ?? 0}
              dataForRaw={content}
              storagePrefix="gemini-msg"
            >
              <div className="llm-msg-flow">
                {(content.parts ?? []).map((part, pIdx) => (
                  <GeminiPartView key={pIdx} part={part} index={pIdx} />
                ))}
              </div>
            </MessageItem>
          ))
        )}
      </CollapsibleSection>

      {totalToolDecls > 0 && (
        <CollapsibleSection
          title="Tools"
          count={totalToolDecls}
          defaultOpen={false}
          storageKey="gemini-req-tools"
          variant="tools"
          enableBulkActions
        >
          {tools.flatMap((tool, tIdx) =>
            (tool.functionDeclarations ?? []).map((fn, fIdx) => (
              <ToolItem
                key={`${tIdx}-${fIdx}-${fn.name}`}
                name={fn.name}
                description={fn.description}
                params={fn.parameters}
                index={fIdx}
                standard="gemini"
              />
            )),
          )}
        </CollapsibleSection>
      )}

      <BetterDetails title="Full Request">
        <SmartViewer text={JSON.stringify(data, null, 2)} />
      </BetterDetails>
    </div>
  );
}
