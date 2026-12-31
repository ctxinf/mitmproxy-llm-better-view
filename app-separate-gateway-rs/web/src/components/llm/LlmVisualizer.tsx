import { Component, useMemo, type ReactNode } from "react";
import { parseContent } from "../../protocol";
import type { Standard } from "../../types";
import { labels } from "../../types";
import { ProviderIcon } from "../ProviderIcon";
import { FORCE_RENDER_STANDARDS, getProtocolPlugin } from "./registry";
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
  pairedRequestData,
  isSse,
  sseEvents,
  path,
  onSelectStandard,
}: {
  standard: Standard;
  direction: "request" | "response";
  body: string;
  pairedRequestData?: unknown;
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
            {FORCE_RENDER_STANDARDS.map((std) => (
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

  const plugin = getProtocolPlugin(standard);
  if (!plugin) {
    return (
      <div className="llm-view">
        <SmartViewer text={body} defaultExpanded />
      </div>
    );
  }

  const renderTypedView = () => {
    const ctx = { path, sseEvents, requestData: pairedRequestData };
    return direction === "request"
      ? plugin.renderRequest(parsed.data, ctx)
      : plugin.renderResponse(parsed.data, ctx);
  };

  return (
    <VisualizerErrorBoundary key={`${standard}:${direction}:${body.length}`} fallbackText={body}>
      <div className="llm-provider-theme" data-llm-standard={standard}>
        {renderTypedView()}
      </div>
    </VisualizerErrorBoundary>
  );
}
