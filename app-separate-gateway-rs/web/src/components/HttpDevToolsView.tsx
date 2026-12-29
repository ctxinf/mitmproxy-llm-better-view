import { useEffect, useMemo, useRef, useState } from "react";
import { formatDateTime } from "../grouping";
import { copyText } from "../hooks";
import type { Detail, Route, Standard } from "../types";
import { labels } from "../types";
import { buildRouteMapping, flowStatusClass } from "./FlowListPane";
import { ScrollJumpButtons } from "./ScrollJumpButtons";

import { flowHref, type HttpSubTab } from "../navigation";

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;
}

function tryPrettyJson(text: string): { formatted: string; isJson: boolean } {
  const trimmed = text.trim();
  if (!trimmed || (!trimmed.startsWith("{") && !trimmed.startsWith("["))) {
    return { formatted: text, isJson: false };
  }
  try {
    return { formatted: JSON.stringify(JSON.parse(trimmed), null, 2), isJson: true };
  } catch {
    return { formatted: text, isJson: false };
  }
}

function DevToolsSection({
  title,
  count,
  defaultOpen = true,
  children,
}: {
  title: string;
  count?: number;
  defaultOpen?: boolean;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="dt-section">
      <button
        type="button"
        className="dt-section__head"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <span className={`cf-chevron ${open ? "" : "is-collapsed"}`}>▾</span>
        <span className="dt-section__title">{title}</span>
        {typeof count === "number" && <span className="dt-section__count">({count})</span>}
      </button>
      {open && <div className="dt-section__body">{children}</div>}
    </div>
  );
}

const SKIP_CURL_HEADERS = new Set([
  "host",
  "content-length",
  "accept-encoding",
  "connection",
  "transfer-encoding",
]);

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

function shellDoubleQuoteWithEnv(value: string): string {
  // Escape \, ", ` while keeping $API_KEY unescaped so the shell expands it.
  const escaped = value
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/`/g, "\\`")
    .replace(/\$(?!API_KEY\b)/g, "\\$");
  return `"${escaped}"`;
}

function isApiKeyHeader(lowerName: string): boolean {
  return (
    lowerName === "authorization" ||
    lowerName === "proxy-authorization" ||
    lowerName === "x-api-key" ||
    lowerName === "api-key" ||
    lowerName === "apikey" ||
    lowerName === "x-goog-api-key" ||
    lowerName.includes("api-key") ||
    lowerName.includes("api_key") ||
    lowerName.endsWith("-token")
  );
}

function buildCurlCommand(flow: Detail, url: string): { command: string; hasApiKeyPlaceholder: boolean } {
  const parts: string[] = [`curl -X ${flow.method.toUpperCase()} ${shellQuote(url)}`];
  let hasApiKeyPlaceholder = false;

  for (const [key, val] of flow.request_headers) {
    const lower = key.toLowerCase();
    if (SKIP_CURL_HEADERS.has(lower)) continue;

    if (val === "[redacted]") {
      if (isApiKeyHeader(lower)) {
        hasApiKeyPlaceholder = true;
        const replaced =
          lower === "authorization" || lower === "proxy-authorization"
            ? "Bearer $API_KEY"
            : "$API_KEY";
        parts.push(`  -H ${shellDoubleQuoteWithEnv(`${key}: ${replaced}`)}`);
      }
      // Skip non-API-key redacted headers (e.g. x-session-id, cookie) instead of injecting $API_KEY.
      continue;
    }

    parts.push(`  -H ${shellQuote(`${key}: ${val}`)}`);
  }
  if (flow.request_body) {
    parts.push(`  --data-raw ${shellQuote(flow.request_body)}`);
  }
  return { command: parts.join(" \\\n"), hasApiKeyPlaceholder };
}

function CopyCurlMenu({
  flow,
  localUrl,
  remoteUrl,
}: {
  flow: Detail;
  localUrl: string;
  remoteUrl: string;
}) {
  const [open, setOpen] = useState(false);
  const [modal, setModal] = useState<{
    title: string;
    command: string;
    hasApiKeyPlaceholder: boolean;
  } | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const preRef = useRef<HTMLPreElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  useEffect(() => {
    if (!modal) return;
    if (preRef.current) preRef.current.scrollTop = 0;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setModal(null);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [modal]);

  const handleCopy = (label: string, targetUrl: string) => {
    const { command, hasApiKeyPlaceholder } = buildCurlCommand(flow, targetUrl);
    copyText(
      command,
      hasApiKeyPlaceholder
        ? `${label} copied — set $API_KEY before running`
        : `${label} copied`,
    );
    setModal({ title: label, command, hasApiKeyPlaceholder });
    setOpen(false);
  };

  return (
    <>
      <div className="cf-popover-anchor" ref={ref}>
        <button
          type="button"
          className="cf-btn cf-btn--ghost cf-btn--xs"
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
        >
          <span>Copy cURL</span>
          <span className="cf-caret" aria-hidden="true">▾</span>
        </button>

        {open && (
          <div className="cf-popover cf-popover--right" role="menu">
            <button
              type="button"
              className="cf-popover__item"
              onClick={() => handleCopy("Gateway cURL", localUrl)}
            >
              Copy as Gateway cURL
            </button>
            <button
              type="button"
              className="cf-popover__item"
              onClick={() => handleCopy("Upstream cURL", remoteUrl)}
            >
              Copy as Upstream cURL
            </button>
          </div>
        )}
      </div>

      {modal && (
        <div
          className="cf-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={modal.title}
          onClick={() => setModal(null)}
        >
          <div className="cf-modal cf-modal--wide" onClick={(e) => e.stopPropagation()}>
            <div className="cf-modal__head">
              <h3>{modal.title}</h3>
              <button
                type="button"
                className="cf-icon-btn cf-icon-btn--xs"
                aria-label="Close"
                onClick={() => setModal(null)}
              >
                ✕
              </button>
            </div>

            <div className="cf-modal__body cf-curl-modal">
              <div className="cf-curl-env">
                <span className="cf-curl-env__label">
                  Set your API key first (credentials were redacted in storage):
                </span>
                <div className="cf-curl-env__box">
                  <code className="cf-mono">export API_KEY=</code>
                  <button
                    type="button"
                    className="cf-btn cf-btn--ghost cf-btn--xs"
                    onClick={() => copyText("export API_KEY=", "export API_KEY= copied")}
                  >
                    Copy
                  </button>
                </div>
              </div>

              <div className="cf-curl-cmd">
                <div className="cf-curl-cmd__head">
                  <span className="cf-muted">Command (copied to clipboard)</span>
                  <button
                    type="button"
                    className="cf-btn cf-btn--ghost cf-btn--xs"
                    onClick={() => copyText(modal.command, `${modal.title} copied`)}
                  >
                    Copy cURL
                  </button>
                </div>
                <pre ref={preRef} className="cf-curl-pre">
                  {modal.command}
                </pre>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

function DevToolsPayload({
  body,
  truncated,
  emptyLabel,
  extraRight,
}: {
  body: string;
  truncated: boolean;
  emptyLabel: string;
  extraRight?: React.ReactNode;
}) {
  const [pretty, setPretty] = useState(true);
  const [wrap, setWrap] = useState(true);

  const { formatted, isJson } = useMemo(() => tryPrettyJson(body), [body]);
  const display = pretty && isJson ? formatted : body;

  if (!body && !extraRight) {
    return <div className="dt-empty">{emptyLabel}</div>;
  }

  return (
    <div className="dt-payload">
      <div className="dt-payload__bar">
        {body && isJson && (
          <div className="cf-segmented" role="group" aria-label="Payload format">
            <button
              type="button"
              className={`cf-segmented__btn ${pretty ? "is-active" : ""}`}
              onClick={() => setPretty(true)}
            >
              Pretty
            </button>
            <button
              type="button"
              className={`cf-segmented__btn ${!pretty ? "is-active" : ""}`}
              onClick={() => setPretty(false)}
            >
              Raw
            </button>
          </div>
        )}
        {body && (
          <label className="cf-toggle-inline">
            <input type="checkbox" checked={wrap} onChange={(e) => setWrap(e.target.checked)} />
            <span>Wrap</span>
          </label>
        )}
        {truncated && <span className="dt-warn-inline">Truncated at capture limit</span>}
        <div className="dt-payload__right">
          {body && (
            <button
              type="button"
              className="cf-btn cf-btn--ghost cf-btn--xs"
              title={truncated ? "Copy captured body (truncated)" : "Copy raw captured body"}
              onClick={() => copyText(body, truncated ? "Captured body copied (truncated)" : "Body copied")}
            >
              Copy body
            </button>
          )}
          {extraRight}
        </div>
      </div>
      {body ? (
        <pre className={`dt-code ${wrap ? "" : "is-nowrap"}`}>{display}</pre>
      ) : (
        <div className="dt-empty">{emptyLabel}</div>
      )}
    </div>
  );
}

export function HttpDevToolsView({
  flow,
  effectiveStandard,
  routeMap,
  sseEventCount, proxyPrefix, subTab, onSubTabChange,
}: {
  flow: Detail;
  effectiveStandard: Standard;
  routeMap: Map<string, Route>;
  sseEventCount: number;
  proxyPrefix: string;
  subTab: HttpSubTab;
  onSubTabChange: (tab: HttpSubTab) => void;
}) {
  const mapping = buildRouteMapping(flow, routeMap, proxyPrefix);
  const stageRef = useRef<HTMLDivElement>(null);

  const durationMs =
    flow.finished !== null ? Math.max(0, flow.finished - flow.started) : null;
  const durationText =
    durationMs === null
      ? flow.state === "pending"
        ? "In progress…"
        : flow.state
      : durationMs < 1000
        ? `${durationMs} ms`
        : `${(durationMs / 1000).toFixed(3)} s (${durationMs} ms)`;

  const throughput =
    durationMs && durationMs > 0 && flow.res_bytes > 0
      ? `${((flow.res_bytes / 1024) / (durationMs / 1000)).toFixed(1)} KiB/s`
      : "—";

  const statusCls = flowStatusClass(flow);

  return (
    <div className="dt-root">
      <div className="dt-subtabs" role="tablist" aria-label="HTTP inspection tabs">
        {(
          [
            ["headers", "Headers", null],
            ["request", "Request", formatBytes(flow.req_bytes)],
            ["response", "Response", formatBytes(flow.res_bytes)],
            ["timing", "Timing", null],
          ] as const
        ).map(([id, label, badge]) => (
          <a
            key={id}
            href={flowHref(flow.id, "http", id)}
            role="tab"
            aria-selected={subTab === id}
            className={`dt-subtab ${subTab === id ? "is-active" : ""}`}
            onClick={e => { if (!e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey) { e.preventDefault(); onSubTabChange(id); } }}
          >
            <span>{label}</span>
            {badge && <span className="cf-count">{badge}</span>}
          </a>
        ))}
      </div>

      <div className="dt-stage" ref={stageRef}>
        <div className="dt-body">
        {subTab === "headers" && (
          <div className="dt-headers">
            <DevToolsSection title="General" defaultOpen>
              <dl className="dt-kv-list">
                <div className="dt-kv-row">
                  <dt>Request URL</dt>
                  <dd className="cf-mono">{mapping.localUrl}</dd>
                </div>
                <div className="dt-kv-row">
                  <dt>Upstream URL</dt>
                  <dd className="cf-mono">{mapping.remoteUrl}</dd>
                </div>
                <div className="dt-kv-row">
                  <dt>Request Method</dt>
                  <dd className="cf-mono">{flow.method}</dd>
                </div>
                <div className="dt-kv-row">
                  <dt>Status Code</dt>
                  <dd className="dt-status-val">
                    <span className={`dt-status-dot ${statusCls}`} aria-hidden="true" />
                    <span className="cf-mono">{flow.status ?? "Pending"}</span>
                    <span className="cf-muted">({flow.state})</span>
                  </dd>
                </div>
                <div className="dt-kv-row">
                  <dt>Remote Host</dt>
                  <dd className="cf-mono">{flow.host}</dd>
                </div>
                <div className="dt-kv-row">
                  <dt>Gateway Route</dt>
                  <dd className="cf-mono">{flow.route}</dd>
                </div>
                <div className="dt-kv-row">
                  <dt>Protocol</dt>
                  <dd>{labels[effectiveStandard]}</dd>
                </div>
                {flow.content_type && (
                  <div className="dt-kv-row">
                    <dt>Content-Type</dt>
                    <dd className="cf-mono">{flow.content_type}</dd>
                  </div>
                )}
                <div className="dt-kv-row">
                  <dt>Payload Size</dt>
                  <dd className="cf-mono">
                    Req {formatBytes(flow.req_bytes)} / Res {formatBytes(flow.res_bytes)}
                  </dd>
                </div>
                {flow.error && (
                  <div className="dt-kv-row">
                    <dt>Error</dt>
                    <dd className="dt-error-text">{flow.error}</dd>
                  </div>
                )}
              </dl>
            </DevToolsSection>

            <DevToolsSection
              title="Request Headers"
              count={flow.request_headers.length}
              defaultOpen
            >
              {flow.request_headers.length ? (
                <dl className="dt-kv-list">
                  {flow.request_headers.map(([k, v], idx) => (
                    <div key={`${k}-${idx}`} className="dt-kv-row">
                      <dt className="cf-mono">{k}</dt>
                      <dd className="cf-mono">{v}</dd>
                    </div>
                  ))}
                </dl>
              ) : (
                <div className="dt-empty">No request headers captured.</div>
              )}
            </DevToolsSection>

            <DevToolsSection
              title="Response Headers"
              count={flow.response_headers.length}
              defaultOpen
            >
              {flow.response_headers.length ? (
                <dl className="dt-kv-list">
                  {flow.response_headers.map(([k, v], idx) => (
                    <div key={`${k}-${idx}`} className="dt-kv-row">
                      <dt className="cf-mono">{k}</dt>
                      <dd className="cf-mono">{v}</dd>
                    </div>
                  ))}
                </dl>
              ) : (
                <div className="dt-empty">No response headers captured.</div>
              )}
            </DevToolsSection>
          </div>
        )}

        {subTab === "request" && (
          <DevToolsPayload
            body={flow.request_body}
            truncated={flow.req_truncated}
            emptyLabel="No request payload captured."
            extraRight={
              <CopyCurlMenu
                flow={flow}
                localUrl={mapping.localUrl}
                remoteUrl={mapping.remoteUrl}
              />
            }
          />
        )}

        {subTab === "response" && (
          <DevToolsPayload
            body={flow.response_body}
            truncated={flow.res_truncated}
            emptyLabel="No response payload captured."
          />
        )}

        {subTab === "timing" && (
          <div className="dt-timing">
            <div className="dt-timing__summary">
              <span className="dt-timing__label">Total Duration</span>
              <div className="dt-timing__track">
                <div
                  className={`dt-timing__bar ${statusCls}`}
                  style={{ width: durationMs !== null ? "100%" : "45%" }}
                />
              </div>
              <span className="cf-mono cf-tabular dt-timing__val">{durationText}</span>
            </div>

            <dl className="dt-kv-list dt-timing__meta">
              <div className="dt-kv-row">
                <dt>Started</dt>
                <dd className="cf-mono">
                  {formatDateTime(flow.started)} ({new Date(flow.started).toISOString()})
                </dd>
              </div>
              <div className="dt-kv-row">
                <dt>Finished</dt>
                <dd className="cf-mono">
                  {flow.finished
                    ? `${formatDateTime(flow.finished)} (${new Date(flow.finished).toISOString()})`
                    : "—"}
                </dd>
              </div>
              <div className="dt-kv-row">
                <dt>State</dt>
                <dd className="cf-mono">{flow.state}</dd>
              </div>
              <div className="dt-kv-row">
                <dt>Request Size</dt>
                <dd className="cf-mono">
                  {formatBytes(flow.req_bytes)}
                  {flow.req_truncated ? " (capture truncated)" : ""}
                </dd>
              </div>
              <div className="dt-kv-row">
                <dt>Response Size</dt>
                <dd className="cf-mono">
                  {formatBytes(flow.res_bytes)}
                  {flow.res_truncated ? " (capture truncated)" : ""}
                </dd>
              </div>
              <div className="dt-kv-row">
                <dt>Avg Throughput</dt>
                <dd className="cf-mono">{throughput}</dd>
              </div>
              {sseEventCount > 0 && (
                <div className="dt-kv-row">
                  <dt>SSE Events</dt>
                  <dd className="cf-mono">{sseEventCount}</dd>
                </div>
              )}
            </dl>
          </div>
        )}
        </div>
        <div className="cf-inspector-gutter">
          <div className="cf-inspector-gutter__mid" />
          <div className="cf-inspector-gutter__bottom">
            <ScrollJumpButtons scrollRef={stageRef} watchKey={`${flow.id}:http:${subTab}`} />
          </div>
        </div>
      </div>
    </div>
  );
}
