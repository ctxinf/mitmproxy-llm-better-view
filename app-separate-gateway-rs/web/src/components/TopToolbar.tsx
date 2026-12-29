import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import { useTheme, type ThemeMode } from "../theme";
import { serviceOrigin, servicePath } from "../basePath";
import { copyText } from "../hooks";
import type { Route } from "../types";

function ThemeIcon({ mode }: { mode: ThemeMode }) {
  if (mode === "light") {
    return (
      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <circle cx="8" cy="8" r="3" stroke="currentColor" strokeWidth="1.35" />
        <path
          d="M8 1.75v1.5M8 12.75v1.5M1.75 8h1.5M12.75 8h1.5M3.6 3.6l1.05 1.05M11.35 11.35l1.05 1.05M12.4 3.6l-1.05 1.05M4.65 11.35 3.6 12.4"
          stroke="currentColor"
          strokeWidth="1.35"
          strokeLinecap="round"
        />
      </svg>
    );
  }
  if (mode === "dark") {
    return (
      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <path
          d="M13.2 9.9A5.5 5.5 0 0 1 6.1 2.8a5.5 5.5 0 1 0 7.1 7.1Z"
          stroke="currentColor"
          strokeWidth="1.35"
          strokeLinejoin="round"
        />
      </svg>
    );
  }
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <circle cx="8" cy="8" r="5.5" stroke="currentColor" strokeWidth="1.35" />
      <path d="M8 2.5a5.5 5.5 0 0 1 0 11V2.5Z" fill="currentColor" />
    </svg>
  );
}

export function TopToolbar({
  page,
  onPageChange,
  onOpenRoutes,
  listCollapsed,
  showBrand,
  refreshing,
  live,
  pollSeconds,
  routes,
  proxyPrefix,
  onLiveChange,
  onRefresh,
}: {
  page: "flows" | "settings";
  onPageChange: (p: "flows" | "settings") => void;
  onOpenRoutes: () => void;
  listCollapsed: boolean;
  showBrand: boolean;
  refreshing: boolean;
  live: boolean;
  pollSeconds: number;
  routes: Route[];
  proxyPrefix: string;
  onLiveChange: (v: boolean) => void;
  onRefresh: () => void;
}) {
  const { mode, setMode } = useTheme();
  const [themeOpen, setThemeOpen] = useState(false);
  const themeRef = useRef<HTMLDivElement>(null);

  const [routesHovered, setRoutesHovered] = useState(false);
  const [routesPinned, setRoutesPinned] = useState(false);
  const routesRef = useRef<HTMLDivElement>(null);
  const routesCloseTimer = useRef<number | undefined>(undefined);
  const routesOpen = routesHovered || routesPinned;

  const enterRoutes = () => {
    window.clearTimeout(routesCloseTimer.current);
    setRoutesHovered(true);
  };

  const leaveRoutes = () => {
    window.clearTimeout(routesCloseTimer.current);
    routesCloseTimer.current = window.setTimeout(() => setRoutesHovered(false), 140);
  };

  useEffect(() => () => window.clearTimeout(routesCloseTimer.current), []);

  useEffect(() => {
    if (!routesOpen) return;
    const onDown = (e: MouseEvent) => {
      if (routesRef.current && !routesRef.current.contains(e.target as Node)) {
        setRoutesPinned(false);
        setRoutesHovered(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setRoutesPinned(false);
        setRoutesHovered(false);
      }
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [routesOpen]);

  const origin = serviceOrigin();

  useEffect(() => {
    if (!themeOpen) return;
    const onDown = (e: MouseEvent) => {
      if (themeRef.current && !themeRef.current.contains(e.target as Node)) {
        setThemeOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setThemeOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [themeOpen]);

  return (
    <header className="cf-toolbar">
      <div className="cf-toolbar__left">
        <a
          href={servicePath("/")}
          className="cf-brand-btn"
          style={{ textDecoration: "none" }}
          title="Home"
          aria-label="Home"
          onClick={(e: ReactMouseEvent<HTMLAnchorElement>) => {
            if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
            e.preventDefault();
            onPageChange("flows");
          }}
        >
          {showBrand ? (
            <>
              <img
                src={servicePath(listCollapsed ? "/favicon.png" : "/logo.png")}
                alt=""
                className="cf-brand-logo"
              />
              {!listCollapsed && (
                <>
                  <span className="cf-brand__title">LLM Better View</span>
                  <span className="cf-brand__tag">Gateway</span>
                </>
              )}
            </>
          ) : (
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <path d="M2 7.3 8 2l6 5.3v6.2H9.8V9.8H6.2v3.7H2V7.3Z" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
            </svg>
          )}
        </a>
      </div>

      <div className="cf-toolbar__right">
        {page === "flows" && (
          <>
            <button
              type="button"
              className="cf-icon-btn"
              title="Refresh now"
              aria-label="Refresh now"
              disabled={refreshing}
              onClick={onRefresh}
            >
              <svg
                width="14"
                height="14"
                viewBox="0 0 16 16"
                fill="none"
                className={refreshing ? "is-spinning" : ""}
                aria-hidden="true"
              >
                <path
                  d="M13.25 8a5.25 5.25 0 1 1-1.38-3.55M13.25 2.75v2.75H10.5"
                  stroke="currentColor"
                  strokeWidth="1.4"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </button>

            <button
              type="button"
              className={`cf-live-pill ${live ? "is-live" : ""}`}
              aria-pressed={live}
              title={`Toggle automatic polling every ${pollSeconds}s (configurable in Settings)`}
              onClick={() => onLiveChange(!live)}
            >
              <span className="cf-live-dot" aria-hidden="true" />
              <span>{live ? "Live" : "Paused"}</span>
            </button>

            <div
              className="cf-popover-anchor"
              ref={routesRef}
              onMouseEnter={enterRoutes}
              onMouseLeave={leaveRoutes}
            >
              <button
                type="button"
                className={`cf-routes-pill cf-tabular ${routesPinned ? "is-pinned" : ""}`}
                title={routesPinned ? "Click to unpin routes menu" : "Hover to preview routes, click to pin"}
                aria-expanded={routesOpen}
                aria-haspopup="dialog"
                onClick={() => {
                  window.clearTimeout(routesCloseTimer.current);
                  setRoutesPinned((p) => {
                    const next = !p;
                    if (!next) setRoutesHovered(false);
                    return next;
                  });
                }}
              >
                <span>{routes.length} Routes</span>
                <span className="cf-caret" aria-hidden="true">▾</span>
              </button>

              {routesOpen && (
                <div
                  className="cf-popover cf-popover--right cf-popover--routes"
                  role="dialog"
                  aria-label="Reverse proxy routes"
                >
                  <div className="cf-routes-popover__layout">
                    <div className="cf-routes-popover__main">
                      {routes.length === 0 ? (
                        <div className="cf-routes-popover__empty">No routes configured yet.</div>
                      ) : (
                        <div className="cf-routes-popover__list">
                          {routes.map((route, idx) => {
                            const baseUrl = `${origin}${proxyPrefix}/${route.name}`;
                            return (
                              <div
                                key={route.name}
                                className={`cf-routes-popover__item ${route.enabled ? "" : "is-disabled"}`}
                              >
                                <div className="cf-routes-popover__item-head">
                                  <span className="cf-routes-popover__index cf-tabular">{idx + 1}.</span>
                                  <span
                                    className={`cf-routes-dot ${route.enabled ? "is-enabled" : "is-disabled"}`}
                                    aria-hidden="true"
                                  />
                                  <span className="cf-routes-popover__name">{route.name}</span>
                                  {!route.enabled && (
                                    <span className="cf-routes-popover__status">Disabled</span>
                                  )}
                                </div>
                                <div className="cf-routes-popover__endpoints">
                                  <button
                                    type="button"
                                    className="cf-routes-endpoint-card"
                                    title="Click to copy local endpoint"
                                    onClick={() => copyText(baseUrl, "Base URL copied")}
                                  >
                                    <code>{baseUrl}</code>
                                  </button>
                                  <div className="cf-routes-popover__target-row">
                                    <svg
                                      className="cf-routes-popover__l-arrow"
                                      width="14"
                                      height="14"
                                      viewBox="0 0 14 14"
                                      fill="none"
                                      aria-hidden="true"
                                    >
                                      <path
                                        d="M3 1.5v7h8.5m0 0-2.5-2.5m2.5 2.5L9 11"
                                        stroke="currentColor"
                                        strokeWidth="1.3"
                                        strokeLinecap="round"
                                        strokeLinejoin="round"
                                      />
                                    </svg>
                                    <button
                                      type="button"
                                      className="cf-routes-endpoint-card"
                                      title="Click to copy target endpoint"
                                      onClick={() => copyText(route.upstream, "Upstream URL copied")}
                                    >
                                      <code>{route.upstream}</code>
                                    </button>
                                  </div>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    <div className="cf-routes-popover__aside">
                      <a
                        href={servicePath("/settings#settings-routes")}
                        className="cf-icon-btn cf-icon-btn--xs"
                        title="Manage routes in Settings"
                        aria-label="Manage routes in Settings"
                        style={{ textDecoration: "none" }}
                        onClick={(e) => {
                          if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
                          e.preventDefault();
                          setRoutesPinned(false);
                          setRoutesHovered(false);
                          onOpenRoutes();
                        }}
                      >
                        <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                          <path
                            d="M6.5 3.5H3.75A1.25 1.25 0 0 0 2.5 4.75v7.5A1.25 1.25 0 0 0 3.75 13.5h7.5a1.25 1.25 0 0 0 1.25-1.25V9.5M9.5 2.5h4v4M13.5 2.5 7.5 8.5"
                            stroke="currentColor"
                            strokeWidth="1.35"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          />
                        </svg>
                      </a>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </>
        )}

        <div className="cf-popover-anchor" ref={themeRef}>
          <button
            type="button"
            className="cf-icon-btn"
            title={`Theme: ${mode}`}
            aria-label="Color theme"
            aria-expanded={themeOpen}
            onClick={() => setThemeOpen((o) => !o)}
          >
            <ThemeIcon mode={mode} />
          </button>

          {themeOpen && (
            <div className="cf-popover cf-popover--right cf-popover--sm" role="menu">
              {(
                [
                  ["light", "Light"],
                  ["system", "Auto"],
                  ["dark", "Dark"],
                ] as const
              ).map(([val, label]) => (
                <button
                  key={val}
                  type="button"
                  className={`cf-popover__item ${mode === val ? "is-active" : ""}`}
                  onClick={() => {
                    setMode(val);
                    setThemeOpen(false);
                  }}
                >
                  <span className="cf-popover__label">
                    <ThemeIcon mode={val} />
                    {label}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>

        <a
          href={servicePath(page === "settings" ? "/" : "/settings")}
          className={`cf-icon-btn ${page === "settings" ? "is-active" : ""}`}
          title={page === "settings" ? "Back to traffic" : "Settings"}
          aria-label={page === "settings" ? "Back to traffic" : "Settings"}
          style={{ textDecoration: "none" }}
          onClick={(e) => {
            if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
            e.preventDefault();
            onPageChange(page === "settings" ? "flows" : "settings");
          }}
        >
          <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path
              d="M6.7 2.2h2.6l.35 1.55a4.6 4.6 0 0 1 1.15.66l1.5-.48 1.3 2.25-1.15 1.07c.05.24.08.5.08.75s-.03.51-.08.75l1.15 1.07-1.3 2.25-1.5-.48a4.6 4.6 0 0 1-1.15.66l-.35 1.55H6.7l-.35-1.55a4.6 4.6 0 0 1-1.15-.66l-1.5.48-1.3-2.25 1.15-1.07A4.8 4.8 0 0 1 3.47 8c0-.25.03-.51.08-.75L2.4 6.18l1.3-2.25 1.5.48c.35-.27.74-.5 1.15-.66L6.7 2.2Z"
              stroke="currentColor"
              strokeWidth="1.25"
              strokeLinejoin="round"
            />
            <circle cx="8" cy="8" r="1.9" stroke="currentColor" strokeWidth="1.25" />
          </svg>
        </a>
      </div>
    </header>
  );
}
