import { useEffect, useMemo, useRef, useState } from "react";
import { formatDateTime } from "../grouping";
import { parseContent, extractReportedPrice } from "../protocol";
import type { Detail, Route, Standard } from "../types";
import { labels } from "../types";
import { buildRouteMapping, flowStatusClass } from "./FlowListPane";
import { FloatingMessageNav } from "./FloatingMessageNav";
import { ScrollJumpButtons } from "./ScrollJumpButtons";
import { HttpDevToolsView } from "./HttpDevToolsView";
import { ProviderIcon } from "./ProviderIcon";
import type { HostIcons } from "../hostIcons";
import { LlmVisualizer } from "./llm/LlmVisualizer";
import { SummaryChip } from "./SummaryChip";
import { DEFAULT_SUMMARY_VISIBILITY, summaryPart, sizeSummaryPart, priceSummaryPart, visibleSummaryParts, type SummaryPart, type SummaryVisibility } from "../summarySettings";

import { flowHref, type HttpSubTab, type InspectorTab } from "../navigation";

function asRecord(v: unknown): Record<string, unknown> | null {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

function asNonEmptyString(v: unknown): string {
  return typeof v === "string" && v.trim().length > 0 ? v.trim() : "";
}

function asNum(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) ? v : 0;
}

export function extractEffort(req: Record<string, unknown> | null): string {
  if (!req) return "";
  const inner = asRecord(req.request) ?? req;
  const reasoning = asRecord(inner.reasoning) ?? asRecord(req.reasoning);
  const outputConfig = asRecord(inner.output_config) ?? asRecord(req.output_config);
  const thinking = asRecord(inner.thinking) ?? asRecord(req.thinking);
  const genConfig = asRecord(inner.generationConfig);
  const thinkingConfig = asRecord(genConfig?.thinkingConfig) ?? asRecord(inner.thinkingConfig);

  const direct =
    asNonEmptyString(inner.effort) ||
    asNonEmptyString(req.effort) ||
    asNonEmptyString(inner.reasoning_effort) ||
    asNonEmptyString(req.reasoning_effort) ||
    asNonEmptyString(reasoning?.effort) ||
    asNonEmptyString(outputConfig?.effort) ||
    asNonEmptyString(thinking?.effort) ||
    asNonEmptyString(thinkingConfig?.effort);
  if (direct) return direct;

  const geminiLevel = asNonEmptyString(thinkingConfig?.thinkingLevel);
  if (geminiLevel) return geminiLevel.toLowerCase();

  return "";
}

function tokenSummaryPart(total: number, cached: number, inputTotal: number): SummaryPart {
  if (cached > 0 && inputTotal > 0) {
    const pct = Math.min(100, Math.round((cached / inputTotal) * 100));
    return summaryPart("tokens", total.toLocaleString(), {
      text: `(${pct}%)`,
      title: `Cache hit rate: ${pct}%`,
      tone: "good",
    });
  }
  return summaryPart("tokens", total.toLocaleString());
}

export function extractSummary(
  standard: Standard,
  reqData: unknown,
  resData: unknown,
  sseEvents: number,
  fallbackModel: string,
) {
  const req = asRecord(reqData);
  const res = asRecord(resData);

  const meta = asRecord(res?.meta);
  const eventCount = sseEvents || asNum(meta?.event_count);
  const model =
    (typeof req?.model === "string" && req.model) ||
    (typeof res?.model === "string" && res.model) ||
    fallbackModel;
  const effort = extractEffort(req);

  const reqParts: SummaryPart[] = [];
  const resParts: SummaryPart[] = [];

  if (effort) reqParts.push(summaryPart("effort", effort));

  if (standard === "openai") {
    if (req) {
      const msgs = Array.isArray(req.messages) ? req.messages.length : 0;
      const tools = Array.isArray(req.tools) ? req.tools.length : 0;
      reqParts.push(summaryPart("messages", msgs));
      if (tools > 0) reqParts.push(summaryPart("tools", tools));
      reqParts.push(summaryPart("stream", req.stream ? "true" : "false"));
    }
    if (res) {
      const choices = Array.isArray(res.choices) ? res.choices : [];
      const usage = asRecord(res.usage);
      const tokens = asNum(usage?.total_tokens);
      const promptDetails = asRecord(usage?.prompt_tokens_details);
      const cached =
        asNum(promptDetails?.cached_tokens) ||
        asNum(usage?.cached_tokens) ||
        asNum(usage?.prompt_cache_hit_tokens);
      const promptTokens = asNum(usage?.prompt_tokens);
      const finish = [
        ...new Set(
          choices
            .map((c) => (c as Record<string, unknown>)?.finish_reason)
            .filter((x): x is string => typeof x === "string" && x.length > 0),
        ),
      ].join(", ");
      resParts.push(summaryPart("choices", choices.length));
      if (tokens > 0) {
        resParts.push(tokenSummaryPart(tokens, cached, promptTokens));
      }
      if (finish) resParts.push(summaryPart("finish", finish));
      if (eventCount > 0) resParts.push(summaryPart("sse_events", eventCount));
    }
  } else if (standard === "openai-response") {
    if (req) {
      const input = req.input;
      const count = Array.isArray(input) ? input.length : input ? 1 : 0;
      const tools = Array.isArray(req.tools) ? req.tools.length : 0;
      reqParts.push(summaryPart("inputs", count));
      if (tools > 0) reqParts.push(summaryPart("tools", tools));
      reqParts.push(summaryPart("stream", req.stream ? "true" : "false"));
    }
    if (res) {
      const target = asRecord(res.response) ?? res;
      const output = Array.isArray(target.output) ? target.output.length : 0;
      const usage = asRecord(target.usage);
      const tokens = asNum(usage?.total_tokens);
      const inputDetails = asRecord(usage?.input_tokens_details) ?? asRecord(usage?.prompt_tokens_details);
      const cached = asNum(inputDetails?.cached_tokens) || asNum(usage?.cached_tokens);
      const inputTokens = asNum(usage?.input_tokens) || asNum(usage?.prompt_tokens);
      const status = typeof target.status === "string" ? target.status : "";
      if (output > 0) resParts.push(summaryPart("outputs", output));
      if (tokens > 0) {
        resParts.push(tokenSummaryPart(tokens, cached, inputTokens));
      }
      if (status) resParts.push(summaryPart("status", status));
      if (eventCount > 0) resParts.push(summaryPart("sse_events", eventCount));
    }
  } else if (standard === "claude") {
    if (req) {
      const msgs = Array.isArray(req.messages) ? req.messages.length : 0;
      const tools = Array.isArray(req.tools) ? req.tools.length : 0;
      reqParts.push(summaryPart("messages", msgs));
      if (tools > 0) reqParts.push(summaryPart("tools", tools));
      reqParts.push(summaryPart("stream", req.stream ? "true" : "false"));
    }
    if (res) {
      const content = Array.isArray(res.content) ? res.content.length : 0;
      const usage = asRecord(res.usage);
      const inputTokens = asNum(usage?.input_tokens);
      const cacheRead = asNum(usage?.cache_read_input_tokens);
      const cacheCreate = asNum(usage?.cache_creation_input_tokens);
      const outputTokens = asNum(usage?.output_tokens);
      const totalInput = inputTokens + cacheRead + cacheCreate;
      const total = totalInput + outputTokens;
      const stop = typeof res.stop_reason === "string" ? res.stop_reason : "";
      if (content > 0) resParts.push(summaryPart("blocks", content));
      if (total > 0) {
        resParts.push(tokenSummaryPart(total, cacheRead, totalInput));
      }
      if (stop) resParts.push(summaryPart("stop_reason", stop));
      if (eventCount > 0) resParts.push(summaryPart("sse_events", eventCount));
    }
  } else if (standard === "gemini") {
    if (req) {
      const inner = asRecord(req.request) ?? req;
      const contents = Array.isArray(inner.contents) ? inner.contents.length : 0;
      const tools = Array.isArray(inner.tools) ? inner.tools.length : 0;
      reqParts.push(summaryPart("contents", contents));
      if (tools > 0) reqParts.push(summaryPart("tools", tools));
    }
    if (res) {
      const inner = asRecord(res.response) ?? res;
      const candidates = Array.isArray(inner.candidates) ? inner.candidates : [];
      const usage = asRecord(inner.usageMetadata);
      const total = asNum(usage?.totalTokenCount);
      const cached = asNum(usage?.cachedContentTokenCount);
      const promptTokens = asNum(usage?.promptTokenCount);
      const finish = [
        ...new Set(
          candidates
            .map((c) => (c as Record<string, unknown>)?.finishReason)
            .filter((x): x is string => typeof x === "string" && x.length > 0),
        ),
      ].join(", ");
      resParts.push(summaryPart("candidates", candidates.length));
      if (total > 0) {
        resParts.push(tokenSummaryPart(total, cached, promptTokens));
      }
      if (finish) resParts.push(summaryPart("finish", finish));
      if (eventCount > 0) resParts.push(summaryPart("sse_events", eventCount));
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
  summaryVisibility = DEFAULT_SUMMARY_VISIBILITY,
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
  summaryVisibility?: SummaryVisibility;
  onDelete: (id: string) => void;
}) {

  const stageRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const [overrideStandard, setOverrideStandard] = useState<Standard | "">("");
  const [protocolModalOpen, setProtocolModalOpen] = useState(false);
  const [actionsMenuOpen, setActionsMenuOpen] = useState(false);
  const actionsMenuRef = useRef<HTMLDivElement>(null);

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

  useEffect(() => {
    if (!actionsMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (actionsMenuRef.current && !actionsMenuRef.current.contains(e.target as Node)) {
        setActionsMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setActionsMenuOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [actionsMenuOpen]);

  const isTruncated =
    (activeTab === "request" && flow.req_truncated) ||
    (activeTab === "response" && flow.res_truncated);

  const reportedPrice = useMemo(
    () => summaryVisibility.price
      ? extractReportedPrice(effectiveStandard, parsedRes.data, isResSse ? flow.response_body : undefined)
      : undefined,
    [summaryVisibility.price, effectiveStandard, parsedRes.data, isResSse, flow.response_body],
  );

  const orderedSummaryParts = useMemo(() => {
    const raw: SummaryPart[] = [
      ...(summary.model ? [summaryPart("model", summary.model)] : []),
      ...summary.reqParts,
      ...summary.resParts,
      sizeSummaryPart(flow.req_bytes, flow.res_bytes),
      ...(reportedPrice !== undefined ? [priceSummaryPart(reportedPrice)] : []),
      ...(flow.key_mask ? [summaryPart("api_key", flow.key_mask)] : []),
    ];
    const rank: Record<string, number> = {
      model: 1,
      effort: 2,
      stream: 3,
      tokens: 4,
      price: 4.5,
      messages: 5,
      inputs: 5,
      contents: 5,
      tools: 6,
      choices: 7,
      outputs: 7,
      blocks: 7,
      candidates: 7,
      finish: 8,
      status: 8,
      stop_reason: 8,
      sse_events: 9,
      size: 10,
      api_key: 11,
    };
    return [...raw].sort((a, b) => (rank[a.id] ?? 99) - (rank[b.id] ?? 99));
  }, [summary, flow.key_mask, flow.req_bytes, flow.res_bytes, reportedPrice]);

  return (
    <section className="cf-inspector">
      {/* Merged compact 2-line header:
          Line 1: [host icon] POST <full endpoint/path> [duration] [status] ... [▾ type-icon api-type] [⋮]
          Line 2: <timestamp> | <model> <effort> <stream> <tokens> ... <masked apikey> */}
      <div className="cf-inspector__head">
        <div className="cf-inspector__title-row">
          <span className="cf-inspector__host-icon" title={flow.host || labels[effectiveStandard]}>
            <ProviderIcon standard={effectiveStandard} size={16} host={flow.host} hostIcons={hostIcons} />
          </span>

          <div className="cf-inspector__endpoint" title={mapping.summary}>
            <span className="cf-method cf-method--lg">{flow.method}</span>
            <span className="cf-inspector__path">{mapping.remoteUrl}</span>
          </div>

          <span className="cf-tabular cf-inspector__dur">{durationLabel}</span>

          <span className={`cf-status-pill ${flowStatusClass(flow)}`}>
            {flow.status ?? "…"}
          </span>

          <div className="cf-inspector__title-actions">
            <button
              type="button"
              className={`cf-protocol-card ${overrideStandard ? "is-overridden" : ""}`}
              title={`Protocol: ${labels[effectiveStandard]}${overrideStandard ? " (manual override)" : " (auto)"} — Click to switch`}
              onClick={() => setProtocolModalOpen(true)}
            >
              <span className="cf-caret" aria-hidden="true">▾</span>
              <ProviderIcon standard={effectiveStandard} size={13} />
              <span>{labels[effectiveStandard]}</span>
            </button>

            <div className="cf-popover-anchor" ref={actionsMenuRef}>
              <button
                type="button"
                className={`cf-icon-btn cf-icon-btn--xs ${actionsMenuOpen ? "is-active" : ""}`}
                title="More actions"
                aria-label="More actions"
                aria-haspopup="menu"
                aria-expanded={actionsMenuOpen}
                onClick={() => setActionsMenuOpen((o) => !o)}
              >
                <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
                  <circle cx="8" cy="3.5" r="1.25" />
                  <circle cx="8" cy="8" r="1.25" />
                  <circle cx="8" cy="12.5" r="1.25" />
                </svg>
              </button>

              {actionsMenuOpen && (
                <div className="cf-popover cf-popover--right cf-popover--sm" role="menu">
                  <button
                    type="button"
                    role="menuitem"
                    className="cf-popover__item cf-popover__item--danger"
                    onClick={() => {
                      setActionsMenuOpen(false);
                      if (window.confirm("Delete this captured flow from SQLite?")) {
                        onDelete(flow.id);
                      }
                    }}
                  >
                    <span className="cf-popover__label">
                      <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                        <path
                          d="M3.5 4.5h9m-7.5 0 .6 8a1 1 0 0 0 1 .92h2.8a1 1 0 0 0 1-.92l.6-8M6.25 4.5V3.25a.75.75 0 0 1 .75-.75h2a.75.75 0 0 1 .75.75V4.5"
                          stroke="currentColor"
                          strokeWidth="1.35"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </svg>
                      <span>Delete flow</span>
                    </span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="cf-inspector__summary">
          <span className="cf-tabular cf-inspector__ts">
            {formatDateTime(flow.started)}
          </span>

          <span className="cf-inspector__sep" aria-hidden="true" />

          {visibleSummaryParts(orderedSummaryParts, summaryVisibility).map(part => (
            <SummaryChip key={part.id} part={part} />
          ))}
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
          <div className="cf-visual-stage" ref={stageRef}>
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
            <div className="cf-inspector-gutter">
              <div className="cf-inspector-gutter__mid">
                {showFloatNav && (
                  <FloatingMessageNav
                    contentRef={contentRef}
                    scrollRef={stageRef}
                    watchKey={`${flow.id}:${activeTab}:${effectiveStandard}`}
                  />
                )}
              </div>
              <div className="cf-inspector-gutter__bottom">
                <ScrollJumpButtons
                  scrollRef={stageRef}
                  watchKey={`${flow.id}:${activeTab}:${effectiveStandard}`}
                />
              </div>
            </div>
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
