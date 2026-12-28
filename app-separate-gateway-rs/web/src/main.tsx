import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import "./theme";
import "./style.css";
import { api, ApiError } from "./api";
import { groupFlows } from "./grouping";
import { notify, useLocalStorageState } from "./hooks";
import {
  DEFAULT_DISPLAY_LAYOUT,
  type Detail,
  type DisplayLayout,
  type Facets,
  type FlowList,
  type GroupMode,
  type Route,
  type Session,
  type Settings,
  type StandardFilter,
} from "./types";
import { FlowInspector } from "./components/FlowInspector";
import { FlowListPane } from "./components/FlowListPane";
import { LoginView } from "./components/LoginView";
import { SettingsView } from "./components/SettingsView";
import { ToastContainer } from "./components/ToastContainer";
import { TopToolbar } from "./components/TopToolbar";
import { VersionBadge } from "./components/VersionBadge";

const PAGE_SIZE = 100;
const EMPTY_FACETS: Facets = { hosts: [], models: [], keys: [], standards: [] };
const MIN_SPLIT_WIDTH = 240;
const MAX_SPLIT_RATIO = 0.65;

function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [bootError, setBootError] = useState("");
  const [page, setPage] = useState<"flows" | "settings">("flows");
  const [settingsTarget, setSettingsTarget] = useState<string | null>(null);
  const [live, setLive] = useState(true);
  const [pollSeconds, setPollSeconds] = useLocalStorageState<number>("llmv:v2:pollSeconds", 5);

  const [data, setData] = useState<FlowList>({ items: [], total: 0 });
  const [facets, setFacets] = useState<Facets>(EMPTY_FACETS);
  const [routes, setRoutes] = useState<Route[]>([]);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [selectedId, setSelectedId] = useState("");
  const [error, setError] = useState("");
  const [refreshing, setRefreshing] = useState(false);

  const [host, setHost] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [model, setModel] = useState("");
  const [standard, setStandard] = useState<StandardFilter>("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [offset, setOffset] = useState(0);
  const [gapMinutes, setGapMinutes] = useState(30);

  const [groupMode, setGroupMode] = useLocalStorageState<GroupMode>("llmv:v2:groupMode", "none");
  const [displayLayout, setDisplayLayout] = useLocalStorageState<DisplayLayout>(
    "llmv:v7:displayLayout",
    DEFAULT_DISPLAY_LAYOUT,
  );
  const [showFloatNav, setShowFloatNav] = useLocalStorageState<boolean>("llmv:showFloatNav", true);
  const [listCollapsed, setListCollapsed] = useLocalStorageState("llmv:listCollapsed", false);
  const [splitWidth, setSplitWidth] = useLocalStorageState("llmv:splitWidth", 360);

  const splitRef = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState(false);

  const resetDisplay = useCallback(() => {
    setGroupMode("none");
    setDisplayLayout(DEFAULT_DISPLAY_LAYOUT);
  }, [setGroupMode, setDisplayLayout]);

  const refreshSession = useCallback(() => {
    setBootError("");
    api<Session>("/session")
      .then(setSession)
      .catch((err) => setBootError(err instanceof Error ? err.message : String(err)));
  }, []);

  useEffect(() => {
    refreshSession();
  }, [refreshSession]);

  const handleLogout = async () => {
    await api("/logout", { method: "POST" });
    setPage("flows");
    refreshSession();
  };

  const query = useMemo(() => {
    const q = new URLSearchParams({
      limit: String(PAGE_SIZE),
      offset: String(offset),
    });
    if (host) q.set("host", host);
    if (apiKey) q.set("key", apiKey);
    if (model) q.set("model", model);
    if (standard) q.set("standard", standard);
    if (from) q.set("from", String(new Date(from).getTime()));
    if (to) q.set("to", String(new Date(to).getTime()));
    return q.toString();
  }, [host, apiKey, model, standard, from, to, offset]);

  const reportError = useCallback(
    (err: unknown) => {
      if (err instanceof ApiError && err.status === 401) {
        refreshSession();
      } else {
        setError(err instanceof Error ? err.message : String(err));
      }
    },
    [refreshSession],
  );

  const listBusy = useRef(false);
  const loadFlows = useCallback(async () => {
    if (!session?.authenticated || listBusy.current) return;
    listBusy.current = true;
    setRefreshing(true);
    try {
      const [flows, fs, settings, routeList] = await Promise.all([
        api<FlowList>(`/flows?${query}`),
        api<Facets>("/facets"),
        api<Settings>("/settings"),
        api<Route[]>("/routes"),
      ]);
      setData(flows);
      setFacets(fs);
      setGapMinutes(settings.gap_minutes);
      setRoutes(routeList);
      setError("");
    } catch (err) {
      reportError(err);
    } finally {
      listBusy.current = false;
      setRefreshing(false);
    }
  }, [session?.authenticated, query, reportError]);

  const pollMs = Math.max(1000, Math.min(60000, pollSeconds * 1000));

  useEffect(() => {
    if (!session?.authenticated || page !== "flows") return;
    loadFlows();
    if (!live) return;
    const timer = window.setInterval(loadFlows, pollMs);
    return () => window.clearInterval(timer);
  }, [session?.authenticated, page, loadFlows, live, pollMs]);

  useEffect(() => {
    if (!session?.authenticated || !selectedId) return;
    let disposed = false;
    let busy = false;
    const loadDetail = async () => {
      if (busy) return;
      busy = true;
      try {
        const result = await api<Detail>(`/flows/${selectedId}`);
        if (!disposed) setDetail(result);
      } catch (err) {
        if (!disposed) reportError(err);
      } finally {
        busy = false;
      }
    };
    loadDetail();
    if (!live || (detail && detail.state !== "pending")) {
      return () => {
        disposed = true;
      };
    }
    const timer = window.setInterval(loadDetail, pollMs);
    return () => {
      disposed = true;
      window.clearInterval(timer);
    };
  }, [session?.authenticated, selectedId, live, pollMs, reportError, detail?.state]);

  useEffect(() => {
    if (!dragging) return;
    const onMove = (e: PointerEvent) => {
      const container = splitRef.current;
      if (!container) return;
      const rect = container.getBoundingClientRect();
      const maxWidth = Math.max(MIN_SPLIT_WIDTH, Math.floor(rect.width * MAX_SPLIT_RATIO));
      const next = Math.min(maxWidth, Math.max(MIN_SPLIT_WIDTH, Math.round(e.clientX - rect.left)));
      setSplitWidth(next);
    };
    const onUp = () => setDragging(false);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    };
  }, [dragging, setSplitWidth]);

  const routeMap = useMemo(() => {
    const map = new Map<string, Route>();
    for (const r of routes) map.set(r.name, r);
    return map;
  }, [routes]);

  const timeGroup = groupMode === "time";
  const sessionGroup = groupMode === "session";

  const groups = useMemo(
    () => groupFlows(data.items, timeGroup, sessionGroup, gapMinutes),
    [data.items, timeGroup, sessionGroup, gapMinutes],
  );

  const hasAnyFilter = Boolean(host || apiKey || model || standard || from || to);

  const applyFilter = <T,>(setter: (v: T) => void) => (v: T) => {
    setter(v);
    setOffset(0);
  };

  const clearFilters = () => {
    setHost("");
    setModel("");
    setApiKey("");
    setStandard("");
    setFrom("");
    setTo("");
    setOffset(0);
  };

  const handleDelete = async (id: string) => {
    try {
      await api(`/flows/${id}`, { method: "DELETE" });
      notify("Flow deleted");
      if (selectedId === id) {
        setSelectedId("");
        setDetail(null);
      }
      loadFlows();
    } catch (err) {
      reportError(err);
    }
  };

  if (!session) {
    return (
      <div className="cf-login-shell">
        <div className="cf-boot-state">{bootError || "Connecting to gateway…"}</div>
      </div>
    );
  }

  if (!session.authenticated) {
    return (
      <div className="cf-app">
        <LoginView needsSetup={session.needs_setup} onAuthenticated={refreshSession} />
        <VersionBadge server={session.server} />
        <ToastContainer />
      </div>
    );
  }

  return (
    <div className="cf-app">
      <TopToolbar
        page={page}
        onPageChange={(next) => {
          setSettingsTarget(null);
          setPage(next);
        }}
        onOpenRoutes={() => {
          setSettingsTarget("settings-routes");
          setPage("settings");
        }}
        listCollapsed={listCollapsed}
        refreshing={refreshing}
        live={live}
        pollSeconds={pollSeconds}
        routeCount={routes.length}
        onLiveChange={setLive}
        onRefresh={loadFlows}
      />

      {page === "flows" ? (
        <main className="cf-workspace">
          {error && (
            <div className="cf-workspace__error">
              <div className="cf-banner cf-banner--error">{error}</div>
            </div>
          )}

          <div className="cf-split" ref={splitRef}>
            <FlowListPane
              groups={groups}
              total={data.total}
              offset={offset}
              pageSize={PAGE_SIZE}
              itemCount={data.items.length}
              selectedId={selectedId}
              facets={facets}
              standard={standard}
              onStandardChange={applyFilter(setStandard)}
              host={host}
              onHostChange={applyFilter(setHost)}
              model={model}
              onModelChange={applyFilter(setModel)}
              apiKey={apiKey}
              onApiKeyChange={applyFilter(setApiKey)}
              from={from}
              onFromChange={applyFilter(setFrom)}
              to={to}
              onToChange={applyFilter(setTo)}
              hasAnyFilter={hasAnyFilter}
              onClearFilters={clearFilters}
              groupMode={groupMode}
              onGroupModeChange={setGroupMode}
              gapMinutes={gapMinutes}
              displayLayout={displayLayout}
              onDisplayLayoutChange={setDisplayLayout}
              onResetDisplay={resetDisplay}
              collapsed={listCollapsed}
              onToggleCollapsed={() => setListCollapsed((c) => !c)}
              width={splitWidth}
              routeMap={routeMap}
              onSelect={(id) => {
                setSelectedId(id);
                setDetail(null);
              }}
              onOffsetChange={setOffset}
            />

            {!listCollapsed && (
              <div
                role="separator"
                aria-orientation="vertical"
                aria-label="Resize list panel"
                title="Drag to resize"
                className={`cf-splitter ${dragging ? "is-dragging" : ""}`}
                onPointerDown={(e) => {
                  e.preventDefault();
                  setDragging(true);
                }}
              >
                <span className="cf-splitter__grip" aria-hidden="true">
                  <svg width="8" height="16" viewBox="0 0 8 16" fill="currentColor">
                    <circle cx="2.5" cy="3.5" r="1" />
                    <circle cx="5.5" cy="3.5" r="1" />
                    <circle cx="2.5" cy="8" r="1" />
                    <circle cx="5.5" cy="8" r="1" />
                    <circle cx="2.5" cy="12.5" r="1" />
                    <circle cx="5.5" cy="12.5" r="1" />
                  </svg>
                </span>
              </div>
            )}

            <div className="cf-detail-pane">
              {detail ? (
                <FlowInspector
                  key={detail.id}
                  flow={detail}
                  routeMap={routeMap}
                  showFloatNav={showFloatNav}
                  onDelete={handleDelete}
                />
              ) : (
                <div className="cf-empty cf-empty--pane">
                  <p className="cf-empty__title">
                    {selectedId ? "Loading trace…" : "Select a request"}
                  </p>
                  <p className="cf-empty__desc">
                    {selectedId
                      ? "Fetching captured request and response payloads."
                      : "Choose any flow from the list to inspect prompts, tool calls, reasoning, token usage, and HTTP details."}
                  </p>
                </div>
              )}
            </div>
          </div>
        </main>
      ) : (
        <SettingsView
          authEnabled={session.auth_enabled}
          pollSeconds={pollSeconds}
          onPollSecondsChange={setPollSeconds}
          showFloatNav={showFloatNav}
          onShowFloatNavChange={setShowFloatNav}
          targetSection={settingsTarget}
          onTargetHandled={() => setSettingsTarget(null)}
          onSaved={() => {
            refreshSession();
            loadFlows();
          }}
          onLogout={handleLogout}
        />
      )}

      <VersionBadge server={session.server} />
      <ToastContainer />
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
