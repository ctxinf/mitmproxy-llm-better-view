import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import "./theme";
import "./style.css";
import { api, ApiError } from "./api";
import { groupFlows } from "./grouping";
import { copyText, notify, useLocalStorageState } from "./hooks";
import {
  DEFAULT_DISPLAY_LAYOUT,
  type Detail,
  type DisplayLayout,
  type Facets,
  type FlowList,
  type GroupMode,
  type NonTargetApiMode,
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

import { flowHref, readLocation } from "./navigation";
import { EMPTY_HOST_ICONS, type HostIcons } from "./hostIcons";
import { migrateDisplayLayout } from "./displayLayout";
import { DEFAULT_SUMMARY_VISIBILITY, normalizeSummaryVisibility, type SummaryVisibility } from "./summarySettings";

import { DEFAULT_PAGE_SIZE, clampPageOffset, normalizePageSize } from "./pageSize";
import { serviceOrigin, servicePath } from "./basePath";

const EMPTY_FACETS: Facets = { hosts: [], models: [], keys: [], standards: [] };
const MIN_SPLIT_WIDTH = 240;
const MAX_SPLIT_RATIO = 0.65;

function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [bootError, setBootError] = useState("");
  const [location, setLocation] = useState(() => readLocation(window.location));
  const { page, selectedId, tab } = location;
  const navigate = useCallback((path: string) => {
    if (window.location.pathname + window.location.hash !== path) window.history.pushState(null, "", path);
    setLocation(readLocation(window.location));
  }, []);
  useEffect(() => {
    const update = () => setLocation(readLocation(window.location));
    window.addEventListener("popstate", update);
    return () => window.removeEventListener("popstate", update);
  }, []);
  const [settingsTarget, setSettingsTarget] = useState<string | null>(location.routesTarget);
  useEffect(() => setSettingsTarget(location.routesTarget), [location]);
  const [live, setLive] = useState(true);
  const [pollSeconds, setPollSeconds] = useLocalStorageState<number>("llmv:v2:pollSeconds", 5);

  const [data, setData] = useState<FlowList>({ items: [], total: 0 });
  const [facets, setFacets] = useState<Facets>(EMPTY_FACETS);
  const [routes, setRoutes] = useState<Route[]>([]);
  const [hostIcons, setHostIcons] = useState<HostIcons>(EMPTY_HOST_ICONS);
  const hostIconRevision = useRef(0);
  const applyHostIcons = useCallback((next: HostIcons) => {
    hostIconRevision.current += 1;
    setHostIcons(next);
  }, []);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [detailError, setDetailError] = useState<{id:string; message:string} | null>(null);
  const [globalCount, setGlobalCount] = useState<number | null>(null);
  const [proxyPrefix, setProxyPrefix] = useState("/proxy");
  const [showBrand, setShowBrand] = useLocalStorageState("llmv:showBrand", true);
  const [error, setError] = useState("");
  const [refreshing, setRefreshing] = useState(false);

  const [host, setHost] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [model, setModel] = useState("");
  const [standard, setStandard] = useState<StandardFilter>("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [offset, setOffset] = useState(0);
  const [savedPageSize, setSavedPageSize] = useLocalStorageState<number>("llmv:v1:pageSize", DEFAULT_PAGE_SIZE);
  const pageSize = normalizePageSize(savedPageSize);
  const changePageSize = (next: number) => {
    setSavedPageSize(normalizePageSize(next));
    setOffset(0);
  };
  const [gapMinutes, setGapMinutes] = useState(30);

  const [groupMode, setGroupMode] = useLocalStorageState<GroupMode>("llmv:v2:groupMode", "none");
  const [nonTargetApiMode, setNonTargetApiMode] = useLocalStorageState<NonTargetApiMode>(
    "llmv:v1:nonTargetApiMode",
    "none",
  );
  const [stripedRows, setStripedRows] = useLocalStorageState<boolean>("llmv:v1:stripedRows", false);
  const [savedDisplayLayout, setDisplayLayout] = useLocalStorageState<DisplayLayout>(
    "llmv:v7:displayLayout",
    DEFAULT_DISPLAY_LAYOUT,
  );
  const displayLayout = useMemo(() => migrateDisplayLayout(savedDisplayLayout), [savedDisplayLayout]);
  const [savedSummaryVisibility, setSummaryVisibility] = useLocalStorageState<SummaryVisibility>(
    "llmv:v3:summaryVisibility",
    DEFAULT_SUMMARY_VISIBILITY,
  );
  const summaryVisibility = useMemo(
    () => normalizeSummaryVisibility(savedSummaryVisibility),
    [savedSummaryVisibility],
  );
  const [showFloatNav, setShowFloatNav] = useLocalStorageState<boolean>("llmv:showFloatNav", true);
  const [listCollapsed, setListCollapsed] = useLocalStorageState("llmv:listCollapsed", false);
  const [splitWidth, setSplitWidth] = useLocalStorageState("llmv:splitWidth", 360);

  const splitRef = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState(false);

  const changeNonTargetApiMode = useCallback(
    (next: NonTargetApiMode) => {
      if (next === "hide" || nonTargetApiMode === "hide") setOffset(0);
      setNonTargetApiMode(next);
    },
    [nonTargetApiMode, setNonTargetApiMode],
  );

  const resetDisplay = useCallback(() => {
    setGroupMode("none");
    if (nonTargetApiMode === "hide") setOffset(0);
    setNonTargetApiMode("none");
    setStripedRows(false);
    setDisplayLayout(DEFAULT_DISPLAY_LAYOUT);
  }, [setGroupMode, nonTargetApiMode, setNonTargetApiMode, setStripedRows, setDisplayLayout]);

  const refreshSession = useCallback(() => {
    setBootError("");
    api<Session>("/session")
      .then(setSession)
      .catch((err) => setBootError(err instanceof Error ? err.message : String(err)));
  }, []);

  useEffect(() => {
    refreshSession();
  }, [refreshSession]);

  // Host icons are separate from the hot polling path; only refresh on login,
  // navigation back to the app, or explicit settings edits.
  useEffect(() => {
    if (!session?.authenticated) {
      applyHostIcons(EMPTY_HOST_ICONS);
      return;
    }
    let disposed = false;
    const load = () => {
      const revision = ++hostIconRevision.current;
      return api<HostIcons>("/host-icons").then(icons => {
        if (!disposed && revision === hostIconRevision.current) setHostIcons(icons);
      }).catch(() => { /* preserve fallback icons when read is unavailable */ });
    };
    void load();
    const onVisibility = () => { if (document.visibilityState === "visible") void load(); };
    document.addEventListener("visibilitychange", onVisibility);
    return () => { disposed = true; document.removeEventListener("visibilitychange", onVisibility); };
  }, [session?.authenticated, applyHostIcons]);

  const handleLogout = async () => {
    await api("/logout", { method: "POST" });
    navigate(servicePath("/"));
    refreshSession();
  };

  const query = useMemo(() => {
    const q = new URLSearchParams({
      limit: String(pageSize),
      offset: String(offset),
    });
    if (host) q.set("host", host);
    if (apiKey) q.set("key", apiKey);
    if (model) q.set("model", model);
    if (standard) q.set("standard", standard);
    if (nonTargetApiMode === "hide" && standard !== "other") q.set("exclude_other", "true");
    if (from) q.set("from", String(new Date(from).getTime()));
    if (to) q.set("to", String(new Date(to).getTime()));
    return q.toString();
  }, [host, apiKey, model, standard, nonTargetApiMode, from, to, offset, pageSize]);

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

  const listRequest = useRef<{query: string; controller: AbortController} | null>(null);
  const loadFlows = useCallback(async () => {
    if (!session?.authenticated || listRequest.current?.query === query) return;
    listRequest.current?.controller.abort();
    const request = {query, controller: new AbortController()};
    listRequest.current = request;
    const options = {signal: request.controller.signal};
    setRefreshing(true);
    try {
      const [flows, fs, settings, routeList] = await Promise.all([
        api<FlowList>(`/flows?${query}`, options),
        api<Facets>("/facets", options),
        api<Settings>("/settings", options),
        api<Route[]>("/routes", options),
      ]);
      if (listRequest.current !== request) return;
      const validOffset = clampPageOffset(offset, flows.total, pageSize);
      if (offset !== validOffset) {
        setOffset(validOffset);
        return;
      }
      setData(flows);
      setFacets(fs);
      setGlobalCount(fs.standards.reduce((n, [, count]) => n + count, 0));
      setProxyPrefix(settings.proxy_prefix);
      setGapMinutes(settings.gap_minutes);
      setRoutes(routeList);
      setError("");
    } catch (err) {
      if (listRequest.current === request && !request.controller.signal.aborted) reportError(err);
    } finally {
      if (listRequest.current === request) {
        listRequest.current = null;
        setRefreshing(false);
      }
    }
  }, [session?.authenticated, query, offset, pageSize, reportError]);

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
    setDetailError(null);
    let disposed = false;
    let busy = false;
    const loadDetail = async () => {
      if (busy) return;
      busy = true;
      try {
        const result = await api<Detail>(`/flows/${selectedId}`);
        if (!disposed) { setDetail(result); setDetailError(null); }
      } catch (err) {
        if (!disposed) {
          if (err instanceof ApiError && err.status === 401) reportError(err);
          else setDetailError({id: selectedId, message: err instanceof ApiError && err.status === 404 ? "This request no longer exists." : String(err)});
        }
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

  const visibleItems = useMemo(
    () =>
      nonTargetApiMode === "hide" && standard !== "other"
        ? data.items.filter((item) => item.standard !== "other")
        : data.items,
    [data.items, nonTargetApiMode, standard],
  );

  const groups = useMemo(
    () => groupFlows(visibleItems, timeGroup, sessionGroup, gapMinutes),
    [visibleItems, timeGroup, sessionGroup, gapMinutes],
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
        navigate(servicePath("/"));
        setDetail(null);
      }
      loadFlows();
    } catch (err) {
      reportError(err);
    }
  };

  const handleBatchDelete = async (ids: string[]) => {
    if (!ids.length) return;
    try {
      const res = await api<{ deleted: number }>("/flows/batch-delete", {
        method: "POST",
        body: JSON.stringify({ ids }),
      });
      notify(`Deleted ${res.deleted} ${res.deleted === 1 ? "flow" : "flows"}`);
      if (selectedId && ids.includes(selectedId)) {
        navigate(servicePath("/"));
        setDetail(null);
      }
      await loadFlows();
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
        showBrand={showBrand}
        onPageChange={(next) => {
          setSettingsTarget(null);
          navigate(servicePath(next === "settings" ? "/settings" : "/"));
        }}
        onOpenRoutes={() => {
          setSettingsTarget("settings-routes");
          navigate(servicePath("/settings#settings-routes"));
        }}
        listCollapsed={listCollapsed}
        refreshing={refreshing}
        live={live}
        pollSeconds={pollSeconds}
        routes={routes}
        proxyPrefix={proxyPrefix}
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
              proxyPrefix={proxyPrefix}
              hostIcons={hostIcons}
              total={Math.max(0, data.total - (data.items.length - visibleItems.length))}
              offset={offset}
              pageSize={pageSize}
              onPageSizeChange={changePageSize}
              itemCount={visibleItems.length}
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
              nonTargetApiMode={nonTargetApiMode}
              onNonTargetApiModeChange={changeNonTargetApiMode}
              stripedRows={stripedRows}
              onStripedRowsChange={setStripedRows}
              gapMinutes={gapMinutes}
              displayLayout={displayLayout}
              onDisplayLayoutChange={setDisplayLayout}
              onResetDisplay={resetDisplay}
              collapsed={listCollapsed}
              onToggleCollapsed={() => setListCollapsed((c) => !c)}
              width={splitWidth}
              routeMap={routeMap}
              onSelect={(id) => {
                navigate(flowHref(id));
              }}
              onBatchDelete={handleBatchDelete}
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
              {detail && detail.id === selectedId && detailError?.id !== selectedId ? (
                <FlowInspector
                  key={detail.id}
                  flow={detail}
                  activeTab={tab}
                  httpSubTab={location.httpSubTab}
                  onTabChange={(next, subTab) => navigate(flowHref(selectedId, next, subTab))}
                  proxyPrefix={proxyPrefix}
                  hostIcons={hostIcons}
                  summaryVisibility={summaryVisibility}
                  routeMap={routeMap}
                  showFloatNav={showFloatNav}
                  onDelete={handleDelete}
                />
              ) : !selectedId && globalCount === 0 ? (
                <section className="cf-empty cf-empty--pane">
                  {routes.length ? <>
                    <h2>Routes</h2>
                    <table className="cf-empty-routes">
                      <thead><tr><th>Gateway base URL</th><th>Upstream</th><th>Status</th></tr></thead>
                      <tbody>{routes.map(route => {
                        const url = `${serviceOrigin()}${proxyPrefix}/${route.name}`;
                        return <tr key={route.name}>
                          <td><button type="button" className="cf-empty-route-url" title="Copy base URL"
                            onClick={() => copyText(url, "Base URL copied")}><code>{url}</code></button></td>
                          <td><code>{route.upstream}</code></td>
                          <td>{route.enabled ? "Enabled" : "Disabled"}</td>
                        </tr>;
                      })}</tbody>
                    </table>
                  </> : <>
                    <h2>No routes yet</h2>
                    <a href={servicePath("/settings#settings-routes")} onClick={e => { if (!e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey) { e.preventDefault(); navigate(servicePath("/settings#settings-routes")); } }}>Configure your first route</a>
                  </>}
                </section>
              ) : (
                <div className="cf-empty cf-empty--pane">
                  <p className="cf-empty__title">
                    {detailError?.id === selectedId ? "Request unavailable" : selectedId ? "Loading trace…" : "Select a request"}
                  </p>
                  <p className="cf-empty__desc">
                    {detailError?.id === selectedId ? detailError.message : selectedId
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
          summaryVisibility={summaryVisibility}
          onSummaryVisibilityChange={setSummaryVisibility}
          showBrand={showBrand}
          onShowBrandChange={setShowBrand}
          hostIcons={hostIcons}
          onHostIconsChange={applyHostIcons}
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
