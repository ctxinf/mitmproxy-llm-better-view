import { useState, useMemo } from "react";
import type { Detail, Standard } from "./types";
import { labels } from "./types";
import { parseContent } from "./protocol";

export function Icon({ standard }: { standard: Standard }) {
  const name = standard === "openai-response" ? "openai" : standard;
  return name === "other" ? (
    <span className="generic-icon">↔</span>
  ) : (
    <img className="provider-icon" src={"/icons/" + name + ".svg"} alt="" />
  );
}
function copy(text: string) {
  navigator.clipboard?.writeText(text).catch(() => {});
}
function asText(value: unknown) {
  return typeof value === "string"
    ? value
    : (JSON.stringify(value, null, 2) ?? "");
}
function Tree({
  value,
  name,
  depth = 0,
}: {
  value: unknown;
  name?: string;
  depth?: number;
}) {
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value);
    return (
      <details className="tree" open={depth < 2}>
        <summary>
          {name && <b>{name} </b>}
          {Array.isArray(value)
            ? "[" + entries.length + "]"
            : "{" + entries.length + "}"}
        </summary>
        <div className="tree-indent">
          {entries.map(([k, v]) => (
            <Tree key={k} name={k} value={v} depth={depth + 1} />
          ))}
        </div>
      </details>
    );
  }
  return (
    <div className="tree-leaf">
      <span>{name && <b>{name}: </b>}</span>
      <span className={"value " + typeof value}>
        {typeof value === "string" ? value : JSON.stringify(value)}
      </span>
    </div>
  );
}
function Block({ name, value }: { name: string; value: unknown }) {
  const text = asText(value);
  return (
    <details className="message" open>
      <summary>
        {name}
        <button
          className="small"
          onClick={(e) => {
            e.preventDefault();
            copy(text);
          }}
        >
          Copy
        </button>
      </summary>
      {typeof value === "string" ? (
        <pre className="text-content">{value}</pre>
      ) : (
        <Tree value={value} />
      )}
    </details>
  );
}
function Message({ item, index }: { item: unknown; index: number }) {
  const object =
    item && typeof item === "object" ? (item as Record<string, unknown>) : null;
  const role = String(object?.role ?? object?.type ?? "item");
  return (
    <details className={"message message-" + role} open>
      <summary>
        <span className="role">{role}</span>{" "}
        {object?.id ? String(object.id) : "#" + (index + 1)}
        <button
          className="small"
          onClick={(e) => {
            e.preventDefault();
            copy(asText(item));
          }}
        >
          Copy
        </button>
      </summary>
      <div>
        {object ? (
          Object.entries(object).map(([k, v]) => (
            <Tree key={k} name={k} value={v} />
          ))
        ) : (
          <Tree value={item} />
        )}
      </div>
    </details>
  );
}
function Structured({ value }: { value: unknown }) {
  if (!value || typeof value !== "object" || Array.isArray(value))
    return <Tree value={value} />;
  const object = value as Record<string, unknown>;
  if (object.response && typeof object.response === "object" && object.meta) {
    const { response, meta, ...rest } = object;
    return (
      <>
        <Block name="SSE metadata" value={meta} />
        <Structured value={response} />
        {Object.keys(rest).length > 0 && (
          <Block name="Additional fields" value={rest} />
        )}
      </>
    );
  }
  // Important fields get their own section, and all remaining fields stay visible.
  const prominent = [
    "instructions",
    "system",
    "systemInstruction",
    "messages",
    "input",
    "contents",
    "output",
    "choices",
    "candidates",
    "content",
    "tools",
    "tool_calls",
    "usage",
    "status",
    "error",
  ];
  const basic = Object.fromEntries(
    Object.entries(object).filter(([k]) => !prominent.includes(k)),
  );
  return (
    <>
      {Object.keys(basic).length > 0 && <Block name="Metadata" value={basic} />}
      {prominent
        .filter((key) => Object.hasOwn(object, key))
        .map((key) =>
          Array.isArray(object[key]) ? (
            <section key={key} className="block">
              <h4>
                {key}{" "}
                <span className="muted">
                  {(object[key] as unknown[]).length} items
                </span>
              </h4>
              {(object[key] as unknown[]).map((item, i) => (
                <Message key={i} item={item} index={i} />
              ))}
            </section>
          ) : (
            <Block key={key} name={key} value={object[key]} />
          ),
        )}
    </>
  );
}
function Headers({ rows }: { rows: [string, string][] }) {
  return (
    <table className="headers">
      <tbody>
        {rows.map(([k, v], i) => (
          <tr key={i}>
            <th>{k}</th>
            <td>{v}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
export function DetailView({ flow }: { flow: Detail }) {
  const [kind, setKind] = useState<"request" | "response">("request"),
    [view, setView] = useState<"pretty" | "raw" | "headers">("pretty");
  const [override, setOverride] = useState<Standard | "">("");
  const standard = override || flow.standard,
    text = kind === "request" ? flow.request_body : flow.response_body;
  const events =
    kind === "response" && flow.content_type.includes("text/event-stream")
      ? text
          .split(/\r?\n\r?\n/)
          .filter((v) =>
            v.split(/\r?\n/).some((line) => line.startsWith("data:")),
          ).length
      : 0;
  const result = useMemo(
    () =>
      parseContent(
        standard,
        text,
        kind,
        flow.content_type.includes("text/event-stream"),
      ),
    [standard, text, kind, flow.content_type],
  );
  const truncated =
    kind === "request" ? flow.req_truncated : flow.res_truncated;
  return (
    <section className="details">
      <div className="detail-title">
        <Icon standard={flow.standard} />
        <div>
          <strong>
            {flow.method} {flow.path}
          </strong>
          <br />
          <span className="muted">
            {flow.host} • {flow.model || labels[flow.standard]} •{" "}
            {new Date(flow.started).toLocaleString()}
          </span>
        </div>
      </div>
      <div className="tabs">
        <button
          className={kind === "request" ? "active" : ""}
          onClick={() => setKind("request")}
        >
          Request
        </button>
        <button
          className={kind === "response" ? "active" : ""}
          onClick={() => setKind("response")}
        >
          Response {flow.status ?? "…"}
        </button>
      </div>
      <div className="detail-toolbar">
        <div className="segmented">
          {(["pretty", "raw", "headers"] as const).map((v) => (
            <button
              key={v}
              className={view === v ? "active" : ""}
              onClick={() => setView(v)}
            >
              {v}
            </button>
          ))}
        </div>
        <select
          value={override}
          onChange={(e) => setOverride(e.target.value as Standard | "")}
        >
          <option value="">Auto ({labels[flow.standard]})</option>
          {Object.entries(labels).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
        <button
          onClick={() =>
            copy(
              view === "headers"
                ? asText(
                    kind === "request"
                      ? flow.request_headers
                      : flow.response_headers,
                  )
                : text,
            )
          }
        >
          Copy
        </button>
        <a
          className="download"
          href={"/_admin/flows/" + flow.id + "/body/" + kind}
          download={kind + ".bin"}
        >
          Download
        </a>
      </div>
      {events > 0 && (
        <div className="notice">
          {events} SSE events captured{" "}
          {flow.state === "pending" ? "(streaming)" : ""}
        </div>
      )}
      {truncated && (
        <div className="notice">
          Capture limit reached; displayed data may be incomplete. Forwarding is
          not truncated.
        </div>
      )}
      {flow.error && <div className="notice error">{flow.error}</div>}
      <div className="detail-scroll">
        {view === "headers" ? (
          <Headers
            rows={
              kind === "request" ? flow.request_headers : flow.response_headers
            }
          />
        ) : view === "raw" ? (
          <pre className="raw">{text || "No captured body"}</pre>
        ) : (
          <>
            {result.error && <div className="notice">{result.error}</div>}
            {text ? (
              <Structured value={result.data} />
            ) : (
              <p className="muted">No captured body.</p>
            )}
          </>
        )}
      </div>
    </section>
  );
}
