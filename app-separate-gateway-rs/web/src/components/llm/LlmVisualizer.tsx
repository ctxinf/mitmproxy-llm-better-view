import { Component, useMemo, type ReactNode } from "react";
import type { ClaudeRequest } from "@/types/claude/claude-request";
import type { ClaudeResponse } from "@/types/claude/claude-response";
import type { GeminiRequest } from "@/types/gemini/request";
import type { GeminiResponse } from "@/types/gemini/response";
import type { OpenaiChatRequest } from "@/types/openai/chat-request";
import type { OpenaiChatResponse } from "@/types/openai/chat-response";
import type { OpenaiResponseRequest } from "@/types/openai-response/response-request";
import { parseContent } from "../../protocol";
import type { Standard } from "../../types";
import { labels } from "../../types";
import { ProviderIcon } from "../ProviderIcon";
import { ClaudeRequestView } from "./claude/ClaudeRequestView";
import { ClaudeResponseView } from "./claude/ClaudeResponseView";
import { GeminiRequestView } from "./gemini/GeminiRequestView";
import { GeminiResponseView } from "./gemini/GeminiResponseView";
import { OpenaiChatRequestView } from "./openai/OpenaiChatRequestView";
import { OpenaiChatResponseView } from "./openai/OpenaiChatResponseView";
import { OpenaiResponsesRequestView } from "./openai-response/OpenaiResponsesRequestView";
import { OpenaiResponsesResponseView } from "./openai-response/OpenaiResponsesResponseView";
import { SmartViewer } from "./shared/SmartViewer";

class VisualizerErrorBoundary extends Component<
  { children: ReactNode; fallbackText: string },
  { error: Error | null }
> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  render() {
    if (this.state.error) {
      return (
        <div className="llm-view">
          <div className="cf-banner cf-banner--error">
            Visualizer render error: {this.state.error.message}
          </div>
          <SmartViewer text={this.props.fallbackText} />
        </div>
      );
    }
    return this.props.children;
  }
}

// Replicates ViewDashboardProxy.vue: parses via shared transfer services and dispatches to provider-specific views.
export function LlmVisualizer({
  standard,
  direction,
  body,
  isSse,
  sseEvents,
  path,
  onSelectStandard,
}: {
  standard: Standard;
  direction: "request" | "response";
  body: string;
  isSse: boolean;
  sseEvents: number;
  path: string;
  onSelectStandard: (next: Standard) => void;
}) {
  const parsed = useMemo(
    () => parseContent(standard, body, direction, isSse),
    [standard, body, direction, isSse],
  );

  if (!body) {
    return (
      <div className="cf-empty">
        <p className="cf-empty__title">No captured body</p>
        <p className="cf-empty__desc">
          The payload was empty or the capture limit is set to 0.
        </p>
      </div>
    );
  }

  if (standard === "other") {
    const pretty =
      typeof parsed.data === "string" ? parsed.data : JSON.stringify(parsed.data, null, 2);
    return (
      <div className="cf-other-stage">
        <div className="cf-other-bar">
          <span>Unrecognized protocol. Force-render with an LLM visualizer:</span>
          <div className="cf-other-actions">
            {(["openai", "openai-response", "claude", "gemini"] as const).map((std) => (
              <button
                key={std}
                type="button"
                className="cf-btn cf-btn--ghost cf-btn--sm"
                onClick={() => onSelectStandard(std)}
              >
                <ProviderIcon standard={std} size={13} />
                {labels[std]}
              </button>
            ))}
          </div>
        </div>
        <SmartViewer text={pretty} defaultExpanded />
      </div>
    );
  }

  if (parsed.error || !parsed.data || typeof parsed.data !== "object") {
    return (
      <div className="llm-view">
        {parsed.error && <div className="cf-banner cf-banner--warn">{parsed.error}</div>}
        <SmartViewer text={body} defaultExpanded />
      </div>
    );
  }

  const renderTypedView = () => {
    if (standard === "openai") {
      return direction === "request" ? (
        <OpenaiChatRequestView data={parsed.data as OpenaiChatRequest} />
      ) : (
        <OpenaiChatResponseView
          data={parsed.data as OpenaiChatResponse}
          sseEvents={sseEvents}
        />
      );
    }

    if (standard === "openai-response") {
      return direction === "request" ? (
        <OpenaiResponsesRequestView data={parsed.data as OpenaiResponseRequest} />
      ) : (
        <OpenaiResponsesResponseView data={parsed.data} />
      );
    }

    if (standard === "claude") {
      return direction === "request" ? (
        <ClaudeRequestView data={parsed.data as ClaudeRequest} />
      ) : (
        <ClaudeResponseView data={parsed.data as ClaudeResponse} sseEvents={sseEvents} />
      );
    }

    return direction === "request" ? (
      <GeminiRequestView data={parsed.data as GeminiRequest} path={path} />
    ) : (
      <GeminiResponseView data={parsed.data as GeminiResponse} sseEvents={sseEvents} />
    );
  };

  return (
    <VisualizerErrorBoundary key={`${standard}:${direction}:${body.length}`} fallbackText={body}>
      <div className="llm-provider-theme" data-llm-standard={standard}>
        {renderTypedView()}
      </div>
    </VisualizerErrorBoundary>
  );
}
