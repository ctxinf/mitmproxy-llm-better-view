import React, { useEffect, useState, useCallback, useMemo } from "react";
import { createRoot } from "react-dom/client";
import { api, ApiError } from "./api";
import type {
  Flow,
  Detail,
  Facets,
  FlowList,
  Session,
  Settings,
  Standard,
} from "./types";
import { labels } from "./types";
import { DetailView, Icon } from "./DetailView";
import { SettingsView } from "./SettingsView";
import { groupFlows, relativeTime } from "./grouping";
import "./style.css";

const pageSize = 100;
const emptyFacets: Facets = { hosts: [], models: [], keys: [], standards: [] };
function useStored(key: string, initial: boolean) {
  const [value, setValue] = useState(() => {
    try {
      return (
        JSON.parse(
          localStorage.getItem("llmv:" + key) ?? JSON.stringify(initial),
        ) === true
      );
    } catch {
      return initial;
    }
  });
  return [
    value,
    (v: boolean) => {
      setValue(v);
      localStorage.setItem("llmv:" + key, JSON.stringify(v));
    },
  ] as const;
}
function Login({ done }: { done: () => void }) {
  const [password, setPassword] = useState(""),
    [error, setError] = useState("");
  return (
    <div className="login">
      <div className="panel">
        <h2>LLM Better View</h2>
        <p className="muted">Enter the admin password.</p>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              await api("/login", {
                method: "POST",
                body: JSON.stringify({ password }),
              });
              done();
            } catch (e) {
              setError((e as Error).message);
            }
          }}
        >
          <input
            autoFocus
            type="password"
            autoComplete="current-password"
            placeholder="Admin password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          <button className="primary">Sign in</button>
        </form>
        {error && <p className="error">{error}</p>}
      </div>
    </div>
  );
}
function App() {
  const [session, setSession] = useState<Session | null>(null),
    [page, setPage] = useState<"flows" | "settings">("flows"),
    [error, setError] = useState("");
  const refreshSession = useCallback(() => {
    api<Session>("/session")
      .then(setSession)
      .catch((e) => setError(e.message));
  }, []);
  useEffect(refreshSession, [refreshSession]);
  if (!session) return <div className="login">{error || "Loading…"}</div>;
  if (!session.authenticated) return <Login done={refreshSession} />;
  return (
    <div className="app">
      <header>
        <div className="brand">
          <span className="logo">◈</span> LLM Better View <small>Proxy</small>
        </div>
        <nav>
          <button
            className={page === "flows" ? "active" : ""}
            onClick={() => setPage("flows")}
          >
            Flows
          </button>
          <button
            className={page === "settings" ? "active" : ""}
            onClick={() => setPage("settings")}
          >
            Options
          </button>
        </nav>
        <div className="right">
          <span className="live-dot" /> Local service{" "}
          {session.auth_enabled && (
            <button
              onClick={async () => {
                await api("/logout", { method: "POST" });
                refreshSession();
              }}
            >
              Sign out
            </button>
          )}
        </div>
      </header>
      {page === "flows" ? (
        <Flows unauthorized={refreshSession} />
      ) : (
        <SettingsView onSaved={refreshSession} />
      )}
    </div>
  );
}
function Flows({ unauthorized }: { unauthorized: () => void }) {
  const [data, setData] = useState<FlowList>({ items: [], total: 0 }),
    [facets, setFacets] = useState(emptyFacets),
    [detail, setDetail] = useState<Detail | null>(null),
    [selected, setSelected] = useState(""),
    [error, setError] = useState("");
  const [host, setHost] = useState(""),
    [key, setKey] = useState(""),
    [model, setModel] = useState(""),
    [standard, setStandard] = useState<Standard | "openai-family" | "">(""),
    [from, setFrom] = useState(""),
    [to, setTo] = useState(""),
    [offset, setOffset] = useState(0),
    [gap, setGap] = useState(30),
    [live, setLive] = useState(true);
  const [timeGroup, setTimeGroup] = useStored("timeGroup", false),
    [sessionGroup, setSessionGroup] = useStored("sessionGroup", true),
    [showIcon, setShowIcon] = useStored("showIcon", true),
    [showModel, setShowModel] = useStored("showModel", true),
    [showKey, setShowKey] = useStored("showKey", false);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const query = useMemo(() => {
    let q = new URLSearchParams({
      limit: String(pageSize),
      offset: String(offset),
    });
    for (const [k, v] of Object.entries({ host, key, model, standard })) {
      if (v) q.set(k, v);
    }
    if (from) q.set("from", String(new Date(from).getTime()));
    if (to) q.set("to", String(new Date(to).getTime()));
    return q.toString();
  }, [host, key, model, standard, from, to, offset]);
  const select = (id: string) => {
    setSelected(id);
    setDetail(null);
  };
  const report = useCallback(
    (e: unknown) => {
      if (e instanceof ApiError && e.status === 401) unauthorized();
      else setError((e as Error).message);
    },
    [unauthorized],
  );
  useEffect(() => {
    let disposed = false,
      running = false;
    const refresh = async () => {
      if (running) return;
      running = true;
      try {
        const [flows, fs, s] = await Promise.all([
          api<FlowList>("/flows?" + query),
          api<Facets>("/facets"),
          api<Settings>("/settings"),
        ]);
        if (!disposed) {
          setData(flows);
          setFacets(fs);
          setGap(s.gap_minutes);
          setError("");
        }
      } catch (e) {
        if (!disposed) report(e);
      } finally {
        running = false;
      }
    };
    refresh();
    const timer = live ? setInterval(refresh, 3000) : undefined;
    return () => {
      disposed = true;
      clearInterval(timer);
    };
  }, [query, live, report]);
  useEffect(() => {
    if (!selected) return;
    let disposed = false,
      running = false;
    const load = async () => {
      if (running) return;
      running = true;
      try {
        const d = await api<Detail>("/flows/" + selected);
        if (!disposed) setDetail(d);
      } catch (e) {
        if (!disposed) report(e);
      } finally {
        running = false;
      }
    };
    load();
    const timer =
      live && (!detail || detail.state === "pending")
        ? setInterval(load, 3000)
        : undefined;
    return () => {
      disposed = true;
      clearInterval(timer);
    };
  }, [selected, live, report, detail?.state]);
  const groups = useMemo(
    () => groupFlows(data.items, timeGroup, sessionGroup, gap),
    [data.items, timeGroup, sessionGroup, gap],
  );
  function filter(fn: (v: string) => void, v: string) {
    fn(v);
    setOffset(0);
  }
  function toggle(id: string) {
    setCollapsed((old) => {
      const n = new Set(old);
      n.has(id) ? n.delete(id) : n.add(id);
      return n;
    });
  }
  const range = (s: number) => (s >= 0 ? s : 0);
  const count = (id: Standard) =>
    facets.standards.find((x) => x[0] === id)?.[1] ?? 0;
  const categories: (Standard | "openai-family")[] = [
    "openai-family",
    "claude",
    "gemini",
    "other",
  ];
  return (
    <main className="flow-page">
      <aside className="sidebar">
        <h4>API tree</h4>
        <button
          className={"tree-button " + (!standard ? "selected" : "")}
          onClick={() => filter((v) => setStandard(v as Standard | ""), "")}
        >
          All flows <b>{facets.standards.reduce((s, x) => s + x[1], 0)}</b>
        </button>
        {categories.map((k) =>
          k === "openai-family" ? (
            <div key={k}>
              <button
                className={
                  "tree-button tree-label " +
                  (standard === "openai-family" ? "selected" : "")
                }
                onClick={() => {
                  setStandard("openai-family");
                  setOffset(0);
                }}
              >
                <Icon standard="openai" /> OpenAI{" "}
                <b>{count("openai") + count("openai-response")}</b>
              </button>
              {(["openai", "openai-response"] as const).map((s) => (
                <button
                  key={s}
                  className={
                    "tree-button child " + (s === standard ? "selected" : "")
                  }
                  onClick={() => filter((v) => setStandard(v as Standard), s)}
                >
                  {s === "openai" ? "Chat completions" : "Responses"}{" "}
                  <b>{count(s)}</b>
                </button>
              ))}
            </div>
          ) : (
            <button
              key={k}
              className={"tree-button " + (k === standard ? "selected" : "")}
              onClick={() => filter((v) => setStandard(v as Standard), k)}
            >
              <Icon standard={k} />
              {labels[k]}
              <b>{count(k)}</b>
            </button>
          ),
        )}
        <h4>Display</h4>
        {[
          [showIcon, setShowIcon, "API icon"],
          [showModel, setShowModel, "Model"],
          [showKey, setShowKey, "Masked API key"],
          [timeGroup, setTimeGroup, "Time groups"],
          [sessionGroup, setSessionGroup, "Conversation groups"],
          [live, setLive, "Live refresh"],
        ].map(([value, set, label]) => (
          <label key={String(label)} className="check">
            <input
              type="checkbox"
              checked={Boolean(value)}
              onChange={(e) => (set as (v: boolean) => void)(e.target.checked)}
            />
            {String(label)}
          </label>
        ))}
        <p className="muted smalltext">
          Gap: {gap} min. Affinity hints are not proof of a conversation.
        </p>
      </aside>
      <section className="workspace">
        <div className="filters">
          <select
            aria-label="Host"
            value={host}
            onChange={(e) => filter(setHost, e.target.value)}
          >
            <option value="">All hosts</option>
            {facets.hosts.map((v) => (
              <option key={v}>{v}</option>
            ))}
          </select>
          <select
            aria-label="Model"
            value={model}
            onChange={(e) => filter(setModel, e.target.value)}
          >
            <option value="">All models</option>
            {facets.models.map((v) => (
              <option key={v}>{v}</option>
            ))}
          </select>
          <select
            aria-label="API key"
            value={key}
            onChange={(e) => filter(setKey, e.target.value)}
          >
            <option value="">All API keys</option>
            {facets.keys.map(([id, mask]) => (
              <option key={id} value={id}>
                {mask}
              </option>
            ))}
          </select>
          <label>
            From{" "}
            <input
              type="datetime-local"
              value={from}
              onChange={(e) => filter(setFrom, e.target.value)}
            />
          </label>
          <label>
            To{" "}
            <input
              type="datetime-local"
              value={to}
              onChange={(e) => filter(setTo, e.target.value)}
            />
          </label>
          <button
            onClick={() => {
              setHost("");
              setModel("");
              setKey("");
              setStandard("");
              setFrom("");
              setTo("");
              setOffset(0);
            }}
          >
            Clear
          </button>
        </div>
        {error && <div className="notice error">{error}</div>}
        <div className="split">
          <div className="list-pane">
            <div className="list-header">
              <span>Time</span>
              <span>Method / Request</span>
              <span>Status</span>
            </div>
            <div className="flow-list">
              {groups.map((g) => (
                <React.Fragment key={g.id}>
                  {timeGroup && (
                    <button
                      className="group-title"
                      onClick={() => toggle("time:" + g.id)}
                    >
                      {collapsed.has("time:" + g.id) ? "▸" : "▾"}{" "}
                      {relativeTime(g.started)}{" "}
                      <span>{g.items.length} flows</span>
                    </button>
                  )}
                  {(!timeGroup || !collapsed.has("time:" + g.id)) &&
                    g.sessions.map((s) => (
                      <React.Fragment key={s.id}>
                        {s.label && (
                          <button
                            className="session-title"
                            onClick={() => toggle(g.id + ":" + s.id)}
                          >
                            {collapsed.has(g.id + ":" + s.id) ? "▸" : "▾"}{" "}
                            {s.label} <span>{s.items.length}</span>
                          </button>
                        )}
                        {!collapsed.has(g.id + ":" + s.id) &&
                          s.items.map((f) => (
                            <button
                              className={
                                "flow-row " +
                                (f.id === selected ? "selected" : "")
                              }
                              key={f.id}
                              onClick={() => select(f.id)}
                            >
                              <span
                                className="flow-time"
                                title={new Date(f.started).toLocaleString()}
                              >
                                {relativeTime(f.started)}
                              </span>
                              <span className="request-cell">
                                <span className="flow-target">
                                  {showIcon && <Icon standard={f.standard} />}{" "}
                                  <span className="method">{f.method}</span>{" "}
                                  <span className="host">{f.host}</span>
                                  <span className="path">{f.path}</span>
                                </span>
                                <span className="row-meta">
                                  {showModel && f.model && (
                                    <span>{f.model}</span>
                                  )}
                                  {showKey && f.key_mask && (
                                    <span>{f.key_mask}</span>
                                  )}
                                  <span>
                                    {f.finished
                                      ? (
                                          (f.finished - f.started) /
                                          1000
                                        ).toFixed(2) + "s"
                                      : f.state}
                                  </span>
                                </span>
                              </span>
                              <span
                                className={
                                  "status " +
                                  (f.status && f.status >= 400
                                    ? "bad"
                                    : f.state === "complete"
                                      ? "good"
                                      : "")
                                }
                              >
                                {f.status ?? "…"}
                              </span>
                            </button>
                          ))}
                      </React.Fragment>
                    ))}
                </React.Fragment>
              ))}
              {!data.items.length && (
                <div className="empty">
                  No captured flows. Add a reverse proxy route in Options and
                  point your agent at it.
                </div>
              )}
            </div>
            <footer>
              <span>
                {data.total ? offset + 1 : 0}–
                {Math.min(offset + data.items.length, data.total)} of{" "}
                {data.total}
              </span>
              <button
                disabled={offset === 0}
                onClick={() => setOffset(range(offset - pageSize))}
              >
                ‹ Prev
              </button>
              <button
                disabled={offset + pageSize >= data.total}
                onClick={() => setOffset(offset + pageSize)}
              >
                Next ›
              </button>
            </footer>
          </div>
          <div className="detail-pane">
            {detail ? (
              <DetailView key={detail.id} flow={detail} />
            ) : (
              <div className="empty">
                {selected
                  ? "Loading flow…"
                  : "Select a request to inspect its contents."}
              </div>
            )}
          </div>
        </div>
      </section>
    </main>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
