import { useEffect, useMemo, useRef, useState } from "react";
import { formatDateTime } from "../grouping";
import { parseContent } from "../protocol";
import type { Detail, Route, Standard } from "../types";
import { labels } from "../types";
import { buildRouteMapping, flowStatusClass } from "./FlowListPane";
import { FloatingMessageNav } from "./FloatingMessageNav";
import { HttpDevToolsView } from "./HttpDevToolsView";
import { ProviderIcon } from "./ProviderIcon";
import type { HostIcons } from "../hostIcons";
import { LlmVisualizer } from "./llm/LlmVisualizer";

import { flowHref, type HttpSubTab, type InspectorTab } from "../navigation";

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;
}

export type SummaryPart = { label: string; value: string | number };

export function extractSummary(
  standard: Standard,
  reqData: unknown,
  resData: unknown,
  sseEvents: number,
  fallbackModel: string,
) {
  const req = reqData && typeof reqData === "object" ? (reqData as Record<string, unknown>) : null;
  const res = resData && typeof resData === "object" ? (resData as Record<string, unknown>) : null;

  const meta = res?.meta && typeof res.meta === "object" ? res.meta as Record<string, unknown> : null;
  const eventCount = sseEvents || (typeof meta?.event_count === "number" ? meta.event_count : 0);
  const model =
    (typeof req?.model === "string" && req.model) ||
    (typeof res?.model === "string" && res.model) ||
    fallbackModel;

  const reqParts: SummaryPart[] = [];
  const resParts: SummaryPart[] = [];

  if (standard === "openai") {
    if (req) {
      const msgs = Array.isArray(req.messages) ? req.messages.length : 0;
      const tools = Array.isArray(req.tools) ? req.tools.length : 0;
      reqParts.push({ label: "Messages", value: msgs });
      if (tools > 0) reqParts.push({ label: "Tools", value: tools });
      reqParts.push({ label: "Stream", value: req.stream ? "true" : "false" });
    }
    if (res) {
      const choices = Array.isArray(res.choices) ? res.choices : [];
      const usage = res.usage as Record<string, unknown> | undefined;
      const tokens = typeof usage?.total_tokens === "number" ? usage.total_tokens : 0;
      const finish = [
        ...new Set(
          choices
            .map((c) => (c as Record<string, unknown>)?.finish_reason)
            .filter((x): x is string => typeof x === "string" && x.length > 0),
        ),
      ].join(", ");
      resParts.push({ label: "Choices", value: choices.length });
      if (tokens > 0) resParts.push({ label: "Tokens", value: tokens.toLocaleString() });
      if (finish) resParts.push({ label: "Finish", value: finish });
      if (eventCount > 0) resParts.push({ label: "SSE events", value: eventCount });
    }
  } else if (standard === "openai-response") {
    if (req) {
      const input = req.input;
      const count = Array.isArray(input) ? input.length : input ? 1 : 0;
      const tools = Array.isArray(req.tools) ? req.tools.length : 0;
      reqParts.push({ label: "Inputs", value: count });
      if (tools > 0) reqParts.push({ label: "Tools", value: tools });
      reqParts.push({ label: "Stream", value: req.stream ? "true" : "false" });
    }
    if (res) {
      const target = (res.response && typeof res.response === "object"
        ? res.response
        : res) as Record<string, unknown>;
      const output = Array.isArray(target.output) ? target.output.length : 0;
      const usage = target.usage as Record<string, unknown> | undefined;
      const tokens = typeof usage?.total_tokens === "number" ? usage.total_tokens : 0;
      const status = typeof target.status === "string" ? target.status : "";
      if (output > 0) resParts.push({ label: "Outputs", value: output });
      if (tokens > 0) resParts.push({ label: "Tokens", value: tokens.toLocaleString() });
      if (status) resParts.push({ label: "Status", value: status });
      if (eventCount > 0) resParts.push({ label: "SSE events", value: eventCount });
    }
  } else if (standard === "claude") {
    if (req) {
      const msgs = Array.isArray(req.messages) ? req.messages.length : 0;
      const tools = Array.isArray(req.tools) ? req.tools.length : 0;
      reqParts.push({ label: "Messages", value: msgs });
      if (tools > 0) reqParts.push({ label: "Tools", value: tools });
      reqParts.push({ label: "Stream", value: req.stream ? "true" : "false" });
    }
    if (res) {
      const content = Array.isArray(res.content) ? res.content.length : 0;
      const usage = res.usage as Record<string, unknown> | undefined;
      const total =
        (typeof usage?.input_tokens === "number" ? usage.input_tokens : 0) +
        (typeof usage?.output_tokens === "number" ? usage.output_tokens : 0);
      const stop = typeof res.stop_reason === "string" ? res.stop_reason : "";
      if (content > 0) resParts.push({ label: "Blocks", value: content });
      if (total > 0) resParts.push({ label: "Tokens", value: total.toLocaleString() });
      if (stop) resParts.push({ label: "Stop reason", value: stop });
      if (eventCount > 0) resParts.push({ label: "SSE events", value: eventCount });
    }
  } else if (standard === "gemini") {
    if (req) {
      const inner = (req.request && typeof req.request === "object"
        ? req.request
        : req) as Record<string, unknown>;
      const contents = Array.isArray(inner.contents) ? inner.contents.length : 0;
      const tools = Array.isArray(inner.tools) ? inner.tools.length : 0;
      reqParts.push({ label: "Contents", value: contents });
      if (tools > 0) reqParts.push({ label: "Tools", value: tools });
    }
    if (res) {
      const inner = (res.response && typeof res.response === "object"
        ? res.response
        : res) as Record<string, unknown>;
      const candidates = Array.isArray(inner.candidates) ? inner.candidates : [];
      const usage = inner.usageMetadata as Record<string, unknown> | undefined;
      const total = typeof usage?.totalTokenCount === "number" ? usage.totalTokenCount : 0;
      const finish = [
        ...new Set(
          candidates
            .map((c) => (c as Record<string, unknown>)?.finishReason)
            .filter((x): x is string => typeof x === "string" && x.length > 0),
        ),
      ].join(", ");
      resParts.push({ label: "Candidates", value: candidates.length });
      if (total > 0) resParts.push({ label: "Tokens", value: total.toLocaleString() });
      if (finish) resParts.push({ label: "Finish", value: finish });
      if (eventCount > 0) resParts.push({ label: "SSE events", value: eventCount });
    }
  }

  return { model, reqParts, resParts };
}

const PROTOCOL_OPTIONS: { value: Standard; desc: string }[] = [
  { value: "openai", desc: "OpenAI / compatible Chat Completions (/chat/completions)" },
  { value: "openai-response", desc: "OpenAI Responses API (/v1/responses)" },
  { value: "claude", desc: "Anthropic Claude Messages API (/v1/messages)" },
  { value: "gemini", desc: "Google Gemini generateContent / streamGenerateContent" },
  { value: "other", desc: "Generic HTTP / JSON / text payload" },
];

export function FlowInspector({
  flow,
  routeMap,
  showFloatNav = true,
  activeTab, httpSubTab, onTabChange, proxyPrefix, hostIcons,
  onDelete,
}: {
  flow: Detail;
  routeMap: Map<string, Route>;
  showFloatNav?: boolean;
  activeTab: InspectorTab;
  httpSubTab: HttpSubTab;
  onTabChange: (tab: InspectorTab, subTab?: HttpSubTab) => void;
  proxyPrefix: string;
  hostIcons?: HostIcons;
  onDelete: (id: string) => void;
}) {

  const contentRef = useRef<HTMLDivElement>(null);
  const [overrideStandard, setOverrideStandard] = useState<Standard | "">("");
  const [protocolModalOpen, setProtocolModalOpen] = useState(false);

  const effectiveStandard: Standard = overrideStandard || flow.standard;
  const isResSse = flow.content_type.toLowerCase().includes("text/event-stream");
  const mapping = buildRouteMapping(flow, routeMap, proxyPrefix);

  const sseEventCount = useMemo(() => {
    if (!isResSse || !flow.response_body) return 0;
    return flow.response_body
      .split(/\r?\n\r?\n/)
      .filter((chunk) => chunk.split(/\r?\n/).some((line) => line.startsWith("data:")))
      .length;
  }, [isResSse, flow.response_body]);

  const parsedReq = useMemo(
    () =>
      flow.request_body
        ? parseContent(effectiveStandard, flow.request_body, "request", false)
        : { data: null, error: null },
    [effectiveStandard, flow.request_body],
  );

  const parsedRes = useMemo(
    () =>
      flow.response_body
        ? parseContent(effectiveStandard, flow.response_body, "response", isResSse)
        : { data: null, error: null },
    [effectiveStandard, flow.response_body, isResSse],
  );

  const summary = useMemo(
    () =>
      extractSummary(
        effectiveStandard,
        parsedReq.data,
        parsedRes.data,
        sseEventCount,
        flow.model,
      ),
    [effectiveStandard, parsedReq.data, parsedRes.data, sseEventCount, flow.model],
  );

  const durationLabel = (() => {
    if (!flow.finished) return flow.state;
    const ms = Math.max(0, flow.finished - flow.started);
    return ms < 1000 ? `${ms}ms` : `${(ms / 1000).toFixed(2)}s`;
  })();

  useEffect(() => {
    if (!protocolModalOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setProtocolModalOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [protocolModalOpen]);

  const isTruncated =
    (activeTab === "request" && flow.req_truncated) ||
    (activeTab === "response" && flow.res_truncated);

  return (
    <section className="cf-inspector">
      {/* Merged compact 2-line header:
          Line 1: [status] [protocol icon] POST <full endpoint/path> [duration] ... [delete]
          Line 2: <timestamp> (no left margin)   <model & req/res summary>   <masked apikey> */}
      <div className="cf-inspector__head">
        <div className="cf-inspector__title-row">
          <span className={`cf-status-pill ${flowStatusClass(flow)}`}>
            {flow.status ?? "…"}
          </span>

          <button
            type="button"
            className={`cf-protocol-trigger ${overrideStandard ? "is-overridden" : ""}`}
            title={`Protocol: ${labels[effectiveStandard]}${overrideStandard ? " (manual override)" : " (auto)"} — Click to switch`}
            onClick={() => setProtocolModalOpen(true)}
          >
            <ProviderIcon standard={effectiveStandard} size={16} host={flow.host} hostIcons={hostIcons} />
          </button>

          <div className="cf-inspector__endpoint" title={mapping.summary}>
            <span className="cf-method cf-method--lg">{flow.method}</span>
            <span className="cf-inspector__path">{mapping.remoteUrl}</span>
          </div>

          <span className="cf-tabular cf-inspector__dur">{durationLabel}</span>

          <button
            type="button"
            className="cf-icon-btn cf-icon-btn--xs cf-icon-btn--danger cf-inspector__del"
            title="Delete flow"
            onClick={() => {
              if (window.confirm("Delete this captured flow from SQLite?")) {
                onDelete(flow.id);
              }
            }}
          >
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <path
                d="M3.5 4.5h9m-7.5 0 .6 8a1 1 0 0 0 1 .92h2.8a1 1 0 0 0 1-.92l.6-8M6.25 4.5V3.25a.75.75 0 0 1 .75-.75h2a.75.75 0 0 1 .75.75V4.5"
                stroke="currentColor"
                strokeWidth="1.35"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>
        </div>

        <div className="cf-inspector__summary">
          <span className="cf-tabular cf-inspector__ts">
            {formatDateTime(flow.started)}
          </span>

          {[
            ...(summary.model ? [{ label: "Model", value: summary.model }] : []),
            ...summary.reqParts,
            ...summary.resParts,
          ].map(part => (
            <span key={part.label} className="cf-summary-field">
              <span className="cf-summary-field__label">{part.label}</span>
              <span className={`cf-summary-field__value ${part.label === "Model" ? "cf-mono" : "cf-tabular"}`} title={String(part.value)}>{part.value}</span>
            </span>
          ))}

          {flow.key_mask && (
            <span className="cf-summary-field cf-summary-key" title="Masked API key">
              <span className="cf-summary-field__label">API key</span>
              <span className="cf-summary-field__value cf-mono">{flow.key_mask}</span>
            </span>
          )}
        </div>
      </div>

      {/* Tab Bar: Request | Response on left, HTTP (DevTools) on right; sizes live in HTTP sub-tabs */}
      <div className="cf-inspector__bar">
        <div className="cf-direction-tabs" role="tablist" aria-label="Inspector view">
          <a
            href={flowHref(flow.id, "request")}
            role="tab"
            className={`cf-direction-tab ${activeTab === "request" ? "is-active" : ""}`}
            aria-selected={activeTab === "request"}
            onClick={e => { if (!e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey) { e.preventDefault(); onTabChange("request"); } }}
          >
            Request
          </a>

          <a
            href={flowHref(flow.id, "response")}
            role="tab"
            className={`cf-direction-tab ${activeTab === "response" ? "is-active" : ""}`}
            aria-selected={activeTab === "response"}
            onClick={e => { if (!e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey) { e.preventDefault(); onTabChange("response"); } }}
          >
            Response
          </a>

          <a
            href={flowHref(flow.id, "http")}
            role="tab"
            className={`cf-direction-tab cf-direction-tab--right ${activeTab === "http" ? "is-active" : ""}`}
            aria-selected={activeTab === "http"}
            onClick={e => { if (!e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey) { e.preventDefault(); onTabChange("http"); } }}
          >
            HTTP
          </a>
        </div>
      </div>

      {activeTab !== "http" && (isTruncated || flow.error) && (
        <div className="cf-inspector__banners">
          {isTruncated && (
            <div className="cf-banner cf-banner--warn">
              Capture limit reached; displayed payload may be incomplete.
            </div>
          )}
          {flow.error && <div className="cf-banner cf-banner--error">{flow.error}</div>}
        </div>
      )}

      <div className={`cf-inspector__body ${activeTab === "http" ? "is-devtools" : ""}`}>
        {activeTab === "http" ? (
          <HttpDevToolsView
            flow={flow}
            proxyPrefix={proxyPrefix}
            subTab={httpSubTab}
            onSubTabChange={next => onTabChange("http", next)}
            effectiveStandard={effectiveStandard}
            routeMap={routeMap}
            sseEventCount={sseEventCount}
          />
        ) : (
          <div className="cf-visual-stage">
            <div className="cf-visual-content" ref={contentRef}>
              <LlmVisualizer
              standard={effectiveStandard}
              direction={activeTab}
              body={activeTab === "request" ? flow.request_body : flow.response_body}
              isSse={activeTab === "response" && isResSse}
              sseEvents={sseEventCount}
              path={flow.path}
              onSelectStandard={(next) => setOverrideStandard(next)}
              />
            </div>
            {showFloatNav && (
              <FloatingMessageNav contentRef={contentRef} watchKey={`${flow.id}:${activeTab}:${effectiveStandard}`} />
            )}
          </div>
        )}
      </div>

      {/* Protocol Switch Modal triggered by clicking the ProviderIcon */}
      {protocolModalOpen && (
        <div
          className="cf-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Switch protocol renderer"
          onClick={() => setProtocolModalOpen(false)}
        >
          <div className="cf-modal" onClick={(e) => e.stopPropagation()}>
            <div className="cf-modal__head">
              <h3>Protocol Renderer</h3>
              <button
                type="button"
                className="cf-icon-btn cf-icon-btn--xs"
                aria-label="Close"
                onClick={() => setProtocolModalOpen(false)}
              >
                ✕
              </button>
            </div>
            <div className="cf-modal__body">
              <button
                type="button"
                className={`cf-protocol-option ${overrideStandard === "" ? "is-active" : ""}`}
                onClick={() => {
                  setOverrideStandard("");
                  setProtocolModalOpen(false);
                }}
              >
                <ProviderIcon standard={flow.standard} size={16} />
                <div className="cf-protocol-option__text">
                  <div className="cf-protocol-option__title">
                    Auto ({labels[flow.standard]})
                  </div>
                  <div className="cf-protocol-option__desc">
                    Use gateway auto-detected protocol
                  </div>
                </div>
              </button>

              {PROTOCOL_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  className={`cf-protocol-option ${overrideStandard === opt.value ? "is-active" : ""}`}
                  onClick={() => {
                    setOverrideStandard(opt.value);
                    setProtocolModalOpen(false);
                  }}
                >
                  <ProviderIcon standard={opt.value} size={16} />
                  <div className="cf-protocol-option__text">
                    <div className="cf-protocol-option__title">{labels[opt.value]}</div>
                    <div className="cf-protocol-option__desc">{opt.desc}</div>
                  </div>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
