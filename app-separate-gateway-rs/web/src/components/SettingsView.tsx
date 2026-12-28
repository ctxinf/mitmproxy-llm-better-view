import { useEffect, useState, type FormEvent } from "react";
import { api } from "../api";
import { formatDateTime } from "../grouping";
import { copyText, notify } from "../hooks";
import type { Route, Settings, SystemInfo } from "../types";
import { Switch } from "./Switch";

const emptyRoute: Route = { name: "", upstream: "https://", enabled: true };

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GiB`;
}

function formatRemaining(ms: number): string {
  if (ms <= 0) return "Expired";
  const totalSec = Math.floor(ms / 1000);
  const days = Math.floor(totalSec / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (days > 0) return `${days}d ${hours}h ${mins}m`;
  if (hours > 0) return `${hours}h ${mins}m ${secs}s`;
  if (mins > 0) return `${mins}m ${secs}s`;
  return `${secs}s`;
}

function LogoutIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M6 2.5H3.75A1.25 1.25 0 0 0 2.5 3.75v8.5A1.25 1.25 0 0 0 3.75 13.5H6M10.5 11l3-3-3-3M13.5 8H6"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function SettingsView({
  authEnabled,
  pollSeconds,
  onPollSecondsChange,
  showFloatNav,
  onShowFloatNavChange,
  onSaved,
  onLogout,
}: {
  authEnabled: boolean;
  pollSeconds: number;
  onPollSecondsChange: (sec: number) => void;
  showFloatNav: boolean;
  onShowFloatNavChange: (v: boolean) => void;
  onSaved: () => void;
  onLogout: () => void;
}) {
  const [routes, setRoutes] = useState<Route[]>([]);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [info, setInfo] = useState<SystemInfo | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [draft, setDraft] = useState<Route>(emptyRoute);
  const [password, setPassword] = useState("");
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  const origin = typeof window !== "undefined" ? window.location.origin : "";

  const refresh = async () => {
    const [r, s, sys] = await Promise.all([
      api<Route[]>("/routes"),
      api<Settings>("/settings"),
      api<SystemInfo>("/info"),
    ]);
    setRoutes(r);
    setSettings(s);
    setInfo(sys);
    setNowMs(Date.now());
  };

  useEffect(() => {
    refresh().catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, []);

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  async function runAction(fn: () => Promise<unknown>, message: string) {
    setError("");
    setSaving(true);
    try {
      await fn();
      onSaved();
      await refresh();
      notify(message);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  function handleRouteSubmit(e: FormEvent) {
    e.preventDefault();
    const payload = { ...draft };
    runAction(async () => {
      await api("/routes", { method: "PUT", body: JSON.stringify(payload) });
      setDraft(emptyRoute);
      setEditing(false);
    }, editing ? "Route updated" : "Route added");
  }

  function handleToggleRoute(route: Route, enabled: boolean) {
    runAction(
      () =>
        api("/routes", {
          method: "PUT",
          body: JSON.stringify({ ...route, enabled }),
        }),
      enabled ? `Route "${route.name}" enabled` : `Route "${route.name}" disabled`,
    );
  }

  function handleSettingsSubmit(e: FormEvent) {
    e.preventDefault();
    if (!settings) return;
    if (
      !settings.auth_enabled &&
      !window.confirm(
        "Disable admin login? Anyone who can reach this listener can view captured traffic and edit routes.",
      )
    ) {
      return;
    }
    const payload = {
      ...settings,
      ...(password ? { password } : {}),
    };
    runAction(async () => {
      await api("/settings", { method: "PUT", body: JSON.stringify(payload) });
      setPassword("");
    }, "Settings saved");
  }

  function handleRefreshSession() {
    runAction(() => api("/session/refresh", { method: "POST" }), "Session refreshed");
  }

  const totalDbBytes = info ? info.db_bytes + info.wal_bytes : 0;

  return (
    <main className="cf-settings-page">
      <div className="cf-settings-container">
        <header className="cf-page-head">
          <h1
            className="cf-settings-title"
            title="Persisted to SQLite and applied immediately without restarting the gateway."
          >
            Settings
          </h1>
        </header>

        {error && (
          <div className="cf-banner cf-banner--error" role="alert">
            {error}
          </div>
        )}

        <section className="cf-card">
          <div className="cf-card__head">
            <h2>Reverse Proxy Routes</h2>
            <p className="cf-muted">
              Map a local gateway route to a fixed upstream HTTPS/HTTP endpoint, then point your SDK
              base URL to the local path.
            </p>
          </div>

          <div className="cf-table-wrap">
            <table className="cf-table">
              <thead>
                <tr>
                  <th style={{ width: "84px" }}>Status</th>
                  <th>Route</th>
                  <th>Upstream</th>
                  <th>Client Base URL</th>
                  <th className="cf-align-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {routes.map((r) => (
                  <tr key={r.name} className={r.enabled ? "is-row-enabled" : "is-row-disabled"}>
                    <td>
                      <Switch
                        checked={r.enabled}
                        disabled={saving}
                        ariaLabel={`Toggle route ${r.name}`}
                        onChange={(next) => handleToggleRoute(r, next)}
                      />
                    </td>
                    <td className="cf-strong">{r.name}</td>
                    <td className="cf-mono cf-wrap">{r.upstream}</td>
                    <td className="cf-wrap">
                      <div className="cf-copy-cell">
                        <code className="cf-code">
                          {origin}/proxy/{r.name}
                        </code>
                        <button
                          type="button"
                          className="cf-btn cf-btn--ghost cf-btn--xs"
                          onClick={() => copyText(`${origin}/proxy/${r.name}`, "Base URL copied")}
                        >
                          Copy
                        </button>
                      </div>
                    </td>
                    <td className="cf-align-right cf-nowrap">
                      <button
                        type="button"
                        className="cf-btn cf-btn--ghost cf-btn--xs"
                        onClick={() => {
                          setDraft(r);
                          setEditing(true);
                        }}
                      >
                        Edit
                      </button>{" "}
                      <button
                        type="button"
                        className="cf-btn cf-btn--ghost cf-btn--xs cf-btn--danger-text"
                        onClick={() => {
                          if (
                            window.confirm(
                              `Remove route "${r.name}"? Existing flow history will be preserved.`,
                            )
                          ) {
                            runAction(
                              () =>
                                api(`/routes/${encodeURIComponent(r.name)}`, {
                                  method: "DELETE",
                                }),
                              "Route removed",
                            );
                          }
                        }}
                      >
                        Remove
                      </button>
                    </td>
                  </tr>
                ))}
                {!routes.length && (
                  <tr>
                    <td colSpan={5} className="cf-muted cf-table-empty">
                      No routes configured yet. Add one below to start capturing traffic.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          <form className="cf-route-form" onSubmit={handleRouteSubmit}>
            <div className="cf-route-form__switch">
              <Switch
                checked={draft.enabled}
                label={draft.enabled ? "Enabled" : "Disabled"}
                onChange={(enabled) => setDraft({ ...draft, enabled })}
              />
            </div>

            <label className="cf-field">
              <span>Route name</span>
              <input
                className="cf-input"
                required
                disabled={editing}
                pattern="[a-zA-Z0-9_-]+"
                placeholder="openai"
                value={draft.name}
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
              />
            </label>

            <label className="cf-field cf-field--grow">
              <span>Upstream URL</span>
              <input
                className="cf-input"
                required
                type="url"
                placeholder="https://api.openai.com"
                value={draft.upstream}
                onChange={(e) => setDraft({ ...draft, upstream: e.target.value })}
              />
            </label>

            <div className="cf-route-form__actions">
              <button type="submit" className="cf-btn cf-btn--primary" disabled={saving}>
                {editing ? "Save route" : "Add route"}
              </button>
              {editing && (
                <button
                  type="button"
                  className="cf-btn cf-btn--ghost"
                  onClick={() => {
                    setDraft(emptyRoute);
                    setEditing(false);
                  }}
                >
                  Cancel
                </button>
              )}
            </div>
          </form>

          <p className="cf-card__footnote">
            Example: upstream <code className="cf-code">https://api.openai.com</code> → SDK base URL{" "}
            <code className="cf-code">{origin}/proxy/openai/v1</code>. Routes operate independently
            of UI login; restrict network exposure appropriately.
          </p>
        </section>

        {settings && (
          <section className="cf-card">
            <div className="cf-card__head">
              <h2>Capture, Polling &amp; Access Policy</h2>
              <p className="cf-muted">
                Control payload retention limits, UI polling frequency, and admin authentication.
              </p>
            </div>

            <form className="cf-settings-form" onSubmit={handleSettingsSubmit}>
              <div className="cf-settings-grid">
                <label className="cf-field">
                  <span>Capture limit per direction (MiB)</span>
                  <input
                    className="cf-input"
                    type="number"
                    min="0"
                    max="64"
                    step="1"
                    value={settings.capture_bytes / 1048576}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        capture_bytes: Number(e.target.value) * 1048576,
                      })
                    }
                  />
                </label>

                <label className="cf-field">
                  <span>Max request body size (MiB)</span>
                  <input
                    className="cf-input"
                    type="number"
                    min="1"
                    max="128"
                    step="1"
                    value={settings.max_request_bytes / 1048576}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        max_request_bytes: Number(e.target.value) * 1048576,
                      })
                    }
                  />
                </label>

                <label className="cf-field">
                  <span>Time group gap (minutes)</span>
                  <input
                    className="cf-input"
                    type="number"
                    min="1"
                    max="10080"
                    value={settings.gap_minutes}
                    onChange={(e) =>
                      setSettings({ ...settings, gap_minutes: Number(e.target.value) })
                    }
                  />
                </label>

                <label className="cf-field">
                  <span>Live polling interval (seconds)</span>
                  <select
                    className="cf-select cf-select--full"
                    value={pollSeconds}
                    onChange={(e) => onPollSecondsChange(Number(e.target.value))}
                  >
                    <option value={1}>1s</option>
                    <option value={2}>2s</option>
                    <option value={3}>3s</option>
                    <option value={5}>5s (default)</option>
                    <option value={10}>10s</option>
                    <option value={30}>30s</option>
                  </select>
                </label>

                <div className="cf-field cf-switch-field cf-field--span2">
                  <span>Require admin password</span>
                  <div className={`cf-switch-card ${settings.auth_enabled ? "is-on" : ""}`}>
                    <Switch
                      checked={settings.auth_enabled}
                      label={
                        settings.auth_enabled
                          ? "Enabled (password required)"
                          : "Disabled (open access)"
                      }
                      onChange={(auth_enabled) => setSettings({ ...settings, auth_enabled })}
                    />
                  </div>
                </div>

                <label className="cf-field cf-field--span2">
                  <span>New admin password (leave blank to retain current)</span>
                  <input
                    className="cf-input"
                    type="password"
                    autoComplete="new-password"
                    placeholder="••••••••"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                  />
                </label>
              </div>

              <div className="cf-form-footer">
                <button type="submit" className="cf-btn cf-btn--primary" disabled={saving}>
                  Save settings
                </button>
              </div>
            </form>

            <p className="cf-card__footnote">
              Authorization headers are redacted; captured bodies may still contain sensitive
              prompts or tool output. SQLite is not encrypted. Set capture limit to 0 to store
              metadata only.
            </p>
          </section>
        )}

        {/* Display Preferences */}
        <section className="cf-card">
          <div className="cf-card__head">
            <h2>Display</h2>
          </div>

          <div className="cf-kv-flat">
            <div className="cf-kv-flat__row">
              <span className="cf-kv-flat__label">Floating message navigator</span>
              <span className="cf-kv-flat__value">
                <Switch
                  checked={showFloatNav}
                  label={showFloatNav ? "Enabled" : "Disabled"}
                  onChange={onShowFloatNavChange}
                />
              </span>
            </div>
          </div>
        </section>

        {/* Session & Logout (flat label-value rows) */}
        <section className="cf-card">
          <div className="cf-card__head cf-card__head--row">
            <h2>Session</h2>
            {authEnabled && (
              <div className="cf-session-actions">
                <button
                  type="button"
                  className="cf-btn cf-btn--ghost cf-btn--sm"
                  disabled={saving}
                  onClick={handleRefreshSession}
                >
                  Refresh
                </button>
                <button
                  type="button"
                  className="cf-btn cf-btn--sm cf-btn--danger-text"
                  onClick={onLogout}
                >
                  <LogoutIcon />
                  <span>Sign out</span>
                </button>
              </div>
            )}
          </div>

          {authEnabled && info?.session ? (
            <div className="cf-kv-flat">
              <div className="cf-kv-flat__row">
                <span className="cf-kv-flat__label">Logged in</span>
                <span className="cf-kv-flat__value cf-tabular">
                  {formatDateTime(info.session.created_at)}
                </span>
              </div>
              <div className="cf-kv-flat__row">
                <span className="cf-kv-flat__label">Session remaining</span>
                <span className="cf-kv-flat__value cf-tabular">
                  {formatRemaining(info.session.expires_at - nowMs)}
                </span>
              </div>
              <div className="cf-kv-flat__row">
                <span className="cf-kv-flat__label">Last refreshed</span>
                <span className="cf-kv-flat__value cf-tabular">
                  {formatDateTime(info.session.refreshed_at)}
                </span>
              </div>
            </div>
          ) : (
            <p className="cf-muted cf-session-note">
              {authEnabled
                ? "Session details unavailable."
                : "Admin authentication is currently disabled (no active login session)."}
            </p>
          )}
        </section>

        {/* Read-only Database Info at the bottom (flat label-value rows) */}
        {info && (
          <section className="cf-card">
            <div className="cf-card__head">
              <h2>Database</h2>
            </div>

            <div className="cf-kv-flat">
              <div className="cf-kv-flat__row">
                <span className="cf-kv-flat__label">SQLite location</span>
                <span className="cf-kv-flat__value cf-copy-cell">
                  <span className="cf-mono cf-wrap">{info.db_path}</span>
                  <button
                    type="button"
                    className="cf-btn cf-btn--ghost cf-btn--xs"
                    onClick={() => copyText(info.db_path, "Database path copied")}
                  >
                    Copy
                  </button>
                </span>
              </div>
              <div className="cf-kv-flat__row">
                <span className="cf-kv-flat__label">Database size</span>
                <span className="cf-kv-flat__value cf-tabular">
                  {formatBytes(totalDbBytes)}
                  {info.wal_bytes > 0 && (
                    <span className="cf-muted">
                      {" "}
                      (main {formatBytes(info.db_bytes)} + WAL {formatBytes(info.wal_bytes)})
                    </span>
                  )}
                </span>
              </div>
              <div className="cf-kv-flat__row">
                <span className="cf-kv-flat__label">Captured flows</span>
                <span className="cf-kv-flat__value cf-tabular">
                  {info.flow_count.toLocaleString()}
                </span>
              </div>
            </div>
          </section>
        )}
      </div>
    </main>
  );
}
