import { useEffect, useRef, useState, type FocusEvent, type FormEvent } from "react";
import { api } from "../api";
import { serviceOrigin } from "../basePath";
import { formatDateTime } from "../grouping";
import { copyText, notify } from "../hooks";
import type { Route, Settings, SystemInfo } from "../types";
import { Switch } from "./Switch";
import { HostIconSettings } from "./HostIconSettings";
import type { HostIcons } from "../hostIcons";
import { formatBuildTime } from "./VersionBadge";
import { InfoHint } from "./InfoHint";
import { SummarySettings } from "./SummarySettings";
import type { SummaryVisibility } from "../summarySettings";

type Scheme = "https" | "http";

interface RouteRow {
  id: string;
  savedName: string | null;
  savedUpstream: string;
  savedEnabled: boolean;
  name: string;
  scheme: Scheme;
  host: string;
  enabled: boolean;
  error?: string;
}

let nextRowId = 1;
function makeRowId() {
  return `route-row-${nextRowId++}`;
}

function splitUpstream(upstream: string): { scheme: Scheme; host: string } {
  const trimmed = upstream.trim();
  if (/^http:\/\//i.test(trimmed)) {
    return { scheme: "http", host: trimmed.slice(7) };
  }
  if (/^https:\/\//i.test(trimmed)) {
    return { scheme: "https", host: trimmed.slice(8) };
  }
  return { scheme: "https", host: trimmed };
}

function buildUpstream(scheme: Scheme, host: string): string {
  const cleaned = host.trim().replace(/^https?:\/\//i, "");
  return `${scheme}://${cleaned}`;
}

function routeToRow(route: Route): RouteRow {
  const { scheme, host } = splitUpstream(route.upstream);
  return {
    id: makeRowId(),
    savedName: route.name,
    savedUpstream: route.upstream,
    savedEnabled: route.enabled,
    name: route.name,
    scheme,
    host,
    enabled: route.enabled,
  };
}

function createEmptyRow(): RouteRow {
  return {
    id: makeRowId(),
    savedName: null,
    savedUpstream: "",
    savedEnabled: true,
    name: "",
    scheme: "https",
    host: "",
    enabled: true,
  };
}

function isRowDirty(row: RouteRow): boolean {
  if (row.savedName === null) {
    return row.name.trim() !== "" || row.host.trim() !== "";
  }
  return (
    row.name.trim() !== row.savedName ||
    buildUpstream(row.scheme, row.host) !== row.savedUpstream ||
    row.enabled !== row.savedEnabled
  );
}

function validateRow(row: RouteRow, allRows: RouteRow[]): string | null {
  const name = row.name.trim();
  const host = row.host.trim();
  if (!name) return "Route name is required.";
  if (name.length > 64 || !/^[a-zA-Z0-9_-]+$/.test(name)) {
    return "Route name must be 1–64 ASCII letters, numbers, - or _.";
  }
  if (
    allRows.some(
      (other) => other.id !== row.id && (other.name.trim() === name || other.savedName === name),
    )
  ) {
    return `Route "${name}" already exists.`;
  }
  if (!host) return "Destination host is required.";
  try {
    const u = new URL(buildUpstream(row.scheme, host));
    if (!u.hostname || u.username || u.password || u.search || u.hash) {
      return "Enter host[:port][/path] without credentials, query or fragment.";
    }
  } catch {
    return "Invalid destination host.";
  }
  return null;
}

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

function validateProxyPrefix(prefix: string): string | null {
  if (prefix.length > 256 || !/^\/[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*$/.test(prefix)) {
    return "Use a leading slash and one or more path segments (letters, numbers, hyphens or underscores), with no trailing slash. Maximum 256 characters.";
  }
  if (["_admin", "api", "assets", "icons", "settings", "flows"].includes(prefix.split("/")[1].toLowerCase())) {
    return "This prefix is reserved by the gateway's own UI or API.";
  }
  return null;
}

function CopyRouteUrl({ url, kind }: { url: string; kind: "upstream" | "base" }) {
  const label = kind === "upstream" ? "upstream URL" : "client base URL";
  return (
    <button
      type="button"
      className="cf-rp-url"
      title={`Click to copy ${label}`}
      aria-label={`Copy ${label}: ${url}`}
      onClick={() => copyText(url, kind === "upstream" ? "Upstream URL copied" : "Base URL copied")}
    >
      <code>{url.replace(/\/+$/, "")}/**</code>
    </button>
  );
}

function SettingFieldLabel({ id, label, hint }: { id: string; label: string; hint: string }) {
  return (
    <span className="cf-setting-info-label">
      <label htmlFor={id}>{label}</label>
      <InfoHint label={label} text={hint} />
    </span>
  );
}

export function SettingsView({
  authEnabled,
  pollSeconds,
  onPollSecondsChange,
  showFloatNav,
  onShowFloatNavChange,
  showBrand,
  onShowBrandChange,
  hostIcons,
  onHostIconsChange,
  summaryVisibility,
  onSummaryVisibilityChange,
  targetSection,
  onTargetHandled,
  onSaved,
  onLogout,
}: {
  authEnabled: boolean;
  pollSeconds: number;
  onPollSecondsChange: (sec: number) => void;
  showFloatNav: boolean;
  onShowFloatNavChange: (v: boolean) => void;
  showBrand: boolean;
  onShowBrandChange: (v: boolean) => void;
  hostIcons: HostIcons;
  onHostIconsChange: (icons: HostIcons) => void;
  summaryVisibility: SummaryVisibility;
  onSummaryVisibilityChange: (next: SummaryVisibility) => void;
  targetSection?: string | null;
  onTargetHandled?: () => void;
  onSaved: () => void;
  onLogout: () => void;
}) {
  const [rows, setRows] = useState<RouteRow[]>([]);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [proxyPrefixDraft, setProxyPrefixDraft] = useState<string | null>(null);
  const [proxyPrefixError, setProxyPrefixError] = useState("");
  const [info, setInfo] = useState<SystemInfo | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [highlightedSection, setHighlightedSection] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [savingRowId, setSavingRowId] = useState<string | null>(null);
  const hostInputRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const pendingFocusId = useRef<string | null>(null);

  const origin = serviceOrigin();
  const proxyPrefix = settings?.proxy_prefix ?? "/proxy";
  const proxyPrefixInput = proxyPrefixDraft ?? proxyPrefix;

  const refresh = async (includeRoutes = true) => {
    if (includeRoutes) {
      const [r, s, sys] = await Promise.all([
        api<Route[]>("/routes"),
        api<Settings>("/settings"),
        api<SystemInfo>("/info"),
      ]);
      setRows(r.length ? r.map(routeToRow) : [createEmptyRow()]);
      setSettings(s);
      setInfo(sys);
      setNowMs(Date.now());
    } else {
      const [s, sys] = await Promise.all([
        api<Settings>("/settings"),
        api<SystemInfo>("/info"),
      ]);
      setSettings(s);
      setInfo(sys);
      setNowMs(Date.now());
    }
  };

  useEffect(() => {
    refresh(true)
      .catch((e) => setError(e instanceof Error ? e.message : String(e)))
      .finally(() => setLoaded(true));
  }, []);

  useEffect(() => {
    if (pendingFocusId.current) {
      const el = hostInputRefs.current[pendingFocusId.current];
      if (el) {
        el.focus();
        pendingFocusId.current = null;
      }
    }
  }, [rows]);

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!targetSection || !loaded) return;
    let clearTimer: number | undefined;
    const raf = window.requestAnimationFrame(() => {
      const el = document.getElementById(targetSection);
      if (el) {
        el.scrollIntoView({ behavior: "smooth", block: "start" });
        setHighlightedSection(targetSection);
        clearTimer = window.setTimeout(() => setHighlightedSection(null), 1600);
      }
      onTargetHandled?.();
    });
    return () => {
      window.cancelAnimationFrame(raf);
      if (clearTimer !== undefined) window.clearTimeout(clearTimer);
    };
  }, [targetSection, loaded, onTargetHandled]);

  function updateRow(id: string, patch: Partial<RouteRow>) {
    setRows((prev) => prev.map((row) => (row.id === id ? { ...row, ...patch } : row)));
  }

  async function commitRow(row: RouteRow, toastMessage?: string) {
    const validationError = validateRow(row, rows);
    if (validationError) {
      updateRow(row.id, { error: validationError });
      return;
    }

    const name = row.name.trim();
    const upstream = buildUpstream(row.scheme, row.host);
    const payload: Route = { name, upstream, enabled: row.enabled };
    const isNew = row.savedName === null;
    const renamedFrom = row.savedName && row.savedName !== name ? row.savedName : null;

    setError("");
    setSavingRowId(row.id);
    try {
      await api("/routes", { method: "PUT", body: JSON.stringify(payload) });
      if (renamedFrom) {
        await api(`/routes/${encodeURIComponent(renamedFrom)}`, { method: "DELETE" });
      }
      const { scheme, host } = splitUpstream(upstream);
      updateRow(row.id, {
        savedName: name,
        savedUpstream: upstream,
        savedEnabled: row.enabled,
        name,
        scheme,
        host,
        error: undefined,
      });
      onSaved();
      notify(toastMessage ?? (isNew ? `Route "${name}" added` : `Route "${name}" saved`));
    } catch (err) {
      updateRow(row.id, { error: err instanceof Error ? err.message : String(err) });
    } finally {
      setSavingRowId(null);
    }
  }

  function handleToggleRow(row: RouteRow, enabled: boolean) {
    const updated: RouteRow = { ...row, enabled, error: undefined };
    updateRow(row.id, { enabled, error: undefined });
    if (row.savedName !== null || (row.name.trim() && row.host.trim())) {
      void commitRow(
        updated,
        enabled ? `Route "${updated.name.trim()}" enabled` : `Route "${updated.name.trim()}" disabled`,
      );
    }
  }

  function handleSchemeChange(row: RouteRow, scheme: Scheme) {
    const updated: RouteRow = { ...row, scheme, error: undefined };
    updateRow(row.id, { scheme, error: undefined });
    if (row.savedName !== null || (row.name.trim() && row.host.trim())) {
      void commitRow(updated);
    }
  }

  function handleHostChange(row: RouteRow, raw: string) {
    if (/^http:\/\//i.test(raw)) {
      updateRow(row.id, { scheme: "http", host: raw.slice(7), error: undefined });
    } else if (/^https:\/\//i.test(raw)) {
      updateRow(row.id, { scheme: "https", host: raw.slice(8), error: undefined });
    } else {
      updateRow(row.id, { host: raw, error: undefined });
    }
  }

  function handleRowBlur(row: RouteRow, e: FocusEvent<HTMLDivElement>) {
    if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
    if (!isRowDirty(row)) return;
    if (row.savedName === null && (!row.name.trim() || !row.host.trim())) return;
    void commitRow(row);
  }

  function handleRowKeyDown(row: RouteRow, key: string) {
    if (key === "Enter") {
      void commitRow(row);
    } else if (key === "Escape" && row.savedName !== null) {
      const { scheme, host } = splitUpstream(row.savedUpstream);
      updateRow(row.id, {
        name: row.savedName,
        scheme,
        host,
        enabled: row.savedEnabled,
        error: undefined,
      });
    }
  }

  function handleAddRow() {
    const fresh = createEmptyRow();
    pendingFocusId.current = fresh.id;
    setRows((prev) => [...prev, fresh]);
  }

  async function handleRemoveRow(row: RouteRow) {
    if (row.savedName === null) {
      setRows((prev) => prev.filter((item) => item.id !== row.id));
      return;
    }
    if (
      !window.confirm(
        `Remove route "${row.savedName}"? Existing flow history will be preserved.`,
      )
    ) {
      return;
    }
    setError("");
    setSavingRowId(row.id);
    try {
      await api(`/routes/${encodeURIComponent(row.savedName)}`, { method: "DELETE" });
      setRows((prev) => prev.filter((item) => item.id !== row.id));
      onSaved();
      notify(`Route "${row.savedName}" removed`);
    } catch (err) {
      updateRow(row.id, { error: err instanceof Error ? err.message : String(err) });
    } finally {
      setSavingRowId(null);
    }
  }

  async function runAction(fn: () => Promise<unknown>, message: string) {
    setError("");
    setSaving(true);
    try {
      await fn();
      onSaved();
      await refresh(false);
      notify(message);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  async function handleProxyPrefixSubmit(e: FormEvent) {
    e.preventDefault();
    if (!settings || saving) return;
    const prefix = proxyPrefixInput.trim();
    const validationError = validateProxyPrefix(prefix);
    if (validationError) {
      setProxyPrefixError(validationError);
      return;
    }

    setProxyPrefixError("");
    setSaving(true);
    try {
      // Save only the prefix, without persisting edits in the other settings form.
      const current = await api<Settings>("/settings");
      await api("/settings", {
        method: "PUT",
        body: JSON.stringify({ ...current, proxy_prefix: prefix }),
      });
      setSettings((previous) => previous && { ...previous, proxy_prefix: prefix });
      setProxyPrefixDraft(null);
      onSaved();
      notify("Proxy prefix saved");
    } catch (err) {
      setProxyPrefixError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  function handleSettingsSubmit(e: FormEvent) {
    e.preventDefault();
    if (!settings || saving) return;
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
      const current = await api<Settings>("/settings");
      await api("/settings", {
        method: "PUT",
        body: JSON.stringify({ ...payload, proxy_prefix: current.proxy_prefix ?? proxyPrefix }),
      });
      setPassword("");
    }, "Settings saved");
  }

  function handleRefreshSession() {
    runAction(() => api("/session/refresh", { method: "POST" }), "Session refreshed");
  }

  const totalDbBytes = info ? info.db_bytes + info.wal_bytes : 0;
  const hasActiveRoute = rows.some((r) => r.savedName !== null && r.enabled);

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

        {info && (
          <section
            id="settings-basic"
            className={`cf-card cf-settings-block ${highlightedSection === "settings-basic" ? "is-targeted" : ""}`}
          >
            <div className="cf-card__head">
              <h2>Basic Info</h2>
            </div>

            <div className="cf-kv-flat">
              <div className="cf-kv-flat__row">
                <span className="cf-kv-flat__label">Server version</span>
                <span className="cf-kv-flat__value cf-mono">
                  v{info.server.version}
                  {info.server.build_hash && (
                    <span className="cf-muted">
                      {" "}
                      ({info.server.build_hash}
                      {info.server.build_time ? ` · ${formatBuildTime(info.server.build_time)}` : ""})
                    </span>
                  )}
                </span>
              </div>
              <div className="cf-kv-flat__row">
                <span className="cf-kv-flat__label">Listen address</span>
                <span className="cf-kv-flat__value cf-mono">{info.listen}</span>
              </div>
              <div className="cf-kv-flat__row">
                <span className="cf-kv-flat__label">Startup arguments</span>
                <span className="cf-kv-flat__value cf-copy-cell">
                  <span className="cf-mono cf-wrap">{info.startup_args.join(" ")}</span>
                  <button
                    type="button"
                    className="cf-btn cf-btn--ghost cf-btn--xs"
                    onClick={() =>
                      copyText(info.startup_args.join(" "), "Startup arguments copied")
                    }
                  >
                    Copy
                  </button>
                </span>
              </div>
            </div>
          </section>
        )}

        <section
          id="settings-routes"
          className={`cf-card cf-rp-card cf-settings-block ${hasActiveRoute ? "is-active" : ""} ${highlightedSection === "settings-routes" ? "is-targeted" : ""}`}
        >
          <div className="cf-card__head">
            <h2>Reverse Proxy</h2>
            <p className="cf-muted">Requests are forwarded to a preconfigured destination.</p>
          </div>

          {settings && (
            <form className="cf-rp-prefix" onSubmit={handleProxyPrefixSubmit}>
              <div className="cf-rp-prefix__controls">
                <label className="cf-rp-text" htmlFor="proxy-prefix">Proxy path prefix</label>
                <input
                  id="proxy-prefix"
                  className="cf-rp-host cf-mono"
                  value={proxyPrefixInput}
                  placeholder="/proxy"
                  autoComplete="off"
                  spellCheck={false}
                  disabled={saving}
                  aria-invalid={!!proxyPrefixError}
                  aria-describedby="proxy-prefix-help"
                  onChange={(e) => {
                    setProxyPrefixDraft(e.target.value);
                    setProxyPrefixError("");
                  }}
                />
                <button
                  type="submit"
                  className="cf-btn cf-btn--primary cf-btn--xs"
                  disabled={saving || proxyPrefixInput.trim() === proxyPrefix}
                >
                  Save prefix
                </button>
              </div>
              <p id="proxy-prefix-help" className="cf-muted cf-rp-prefix__help">
                Default: <code>/proxy</code>, after the gateway deployment base path. Changing it updates every route URL immediately.
              </p>
              {proxyPrefixError && (
                <p className="cf-rp-row__status is-error" role="alert">{proxyPrefixError}</p>
              )}
            </form>
          )}

          <div className="cf-rp-list">
            {rows.map((row) => {
              const dirty = isRowDirty(row);
              const busy = savingRowId === row.id;
              const canSave = dirty && row.name.trim() !== "" && row.host.trim() !== "";
              const isSaved = row.savedName !== null;
              const baseUrl = `${origin}${proxyPrefix}/${row.savedName ?? row.name.trim()}`;

              return (
                <div
                  key={row.id}
                  className="cf-rp-row"
                  onBlur={(e) => handleRowBlur(row, e)}
                >
                  <div className="cf-rp-row__controls">
                    <input
                      type="checkbox"
                      className="cf-rp-check"
                      checked={row.enabled}
                      disabled={busy}
                      aria-label={`Enable route ${row.name || "new route"}`}
                      onChange={(e) => handleToggleRow(row, e.target.checked)}
                    />
                    <span className="cf-rp-text">Forward</span>
                    <select
                      className="cf-rp-scheme"
                      aria-label="Upstream protocol"
                      value={row.scheme}
                      disabled={busy}
                      onChange={(e) => handleSchemeChange(row, e.target.value as Scheme)}
                    >
                      <option value="https">https</option>
                      <option value="http">http</option>
                    </select>
                    <span className="cf-rp-text">traffic to</span>
                    <input
                      ref={(el) => {
                        hostInputRefs.current[row.id] = el;
                      }}
                      className="cf-rp-host"
                      aria-label="Destination host"
                      placeholder="api.openai.com"
                      value={row.host}
                      disabled={busy}
                      onChange={(e) => handleHostChange(row, e.target.value)}
                      onKeyDown={(e) => handleRowKeyDown(row, e.key)}
                    />
                    <span className="cf-rp-text">as</span>
                    <input
                      className="cf-rp-name"
                      aria-label="Route name"
                      placeholder="openai"
                      value={row.name}
                      disabled={busy}
                      onChange={(e) => updateRow(row.id, { name: e.target.value, error: undefined })}
                      onKeyDown={(e) => handleRowKeyDown(row, e.key)}
                    />
                    {canSave && (
                      <button
                        type="button"
                        className="cf-btn cf-btn--primary cf-btn--xs"
                        disabled={busy}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => void commitRow(row)}
                      >
                        Save
                      </button>
                    )}
                    <button
                      type="button"
                      className="cf-icon-btn cf-icon-btn--xs cf-icon-btn--danger"
                      title={isSaved ? `Remove route "${row.savedName}"` : "Remove row"}
                      aria-label={isSaved ? `Remove route ${row.savedName}` : "Remove row"}
                      disabled={busy}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => void handleRemoveRow(row)}
                    >
                      <svg
                        width="14"
                        height="14"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.9"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        aria-hidden="true"
                      >
                        <path d="M3 6h18" />
                        <path d="M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2" />
                        <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
                        <path d="M10 11v6" />
                        <path d="M14 11v6" />
                      </svg>
                    </button>
                  </div>

                  {row.error ? (
                    <div className="cf-rp-row__status is-error">{row.error}</div>
                  ) : isSaved ? (
                    <div className={`cf-rp-row__status cf-rp-row__status--urls ${row.enabled ? "is-active" : "is-disabled"}`}>
                      <CopyRouteUrl url={baseUrl} kind="base" />
                      <span aria-label="forwards to">=&gt;</span>
                      <CopyRouteUrl url={row.savedUpstream} kind="upstream" />
                      {!row.enabled && <span>(disabled)</span>}
                    </div>
                  ) : (
                    <div className="cf-rp-row__status is-disabled">
                      Enter destination host and route name, then press Enter to save.
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          <button type="button" className="cf-rp-add" onClick={handleAddRow}>
            <svg
              width="14"
              height="14"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              aria-hidden="true"
            >
              <rect x="1.5" y="1.5" width="13" height="13" rx="2.5" />
              <path d="M8 4.75v6.5M4.75 8h6.5" />
            </svg>
            <span>Add additional route</span>
          </button>
        </section>

        {settings && (
          <section
            id="settings-capture"
            className={`cf-card cf-settings-block ${highlightedSection === "settings-capture" ? "is-targeted" : ""}`}
          >
            <div className="cf-card__head">
              <h2>Capture, Polling &amp; Access Policy</h2>
              <p className="cf-muted">
                Control payload retention limits, UI polling frequency, and admin authentication.
              </p>
            </div>

            <form className="cf-settings-form" onSubmit={handleSettingsSubmit}>
              <div className="cf-settings-grid">
                <div className="cf-field">
                  <SettingFieldLabel id="capture-limit" label="Capture limit per direction (MiB)" hint="Default: 8 MiB per direction." />
                  <input
                    id="capture-limit"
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
                </div>

                <div className="cf-field">
                  <SettingFieldLabel id="max-request-size" label="Max request body size (MiB)" hint="Default: 32 MiB." />
                  <input
                    id="max-request-size"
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
                </div>

                <div className="cf-field">
                  <SettingFieldLabel id="time-group-gap" label="Time group gap (minutes)" hint="Default: 30 minutes." />
                  <input
                    id="time-group-gap"
                    className="cf-input"
                    type="number"
                    min="1"
                    max="10080"
                    value={settings.gap_minutes}
                    onChange={(e) =>
                      setSettings({ ...settings, gap_minutes: Number(e.target.value) })
                    }
                  />
                </div>

                <div className="cf-field">
                  <SettingFieldLabel id="polling-interval" label="Live polling interval (seconds)" hint="Default: 5 seconds." />
                  <select
                    id="polling-interval"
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
                </div>

                <div className="cf-field cf-switch-field cf-field--span2">
                  <span className="cf-setting-info-label">
                    Require admin password
                    <InfoHint label="Require admin password" text="Default: Enabled. First launch with --no-auth explicitly opts out." />
                  </span>
                  <div className={`cf-switch-card ${settings.auth_enabled ? "is-on" : ""}`}>
                    <Switch
                      checked={settings.auth_enabled}
                      label={
                        settings.auth_enabled
                          ? "Enabled (password required)"
                          : "Disabled (open access)"
                      }
                      ariaLabel="Require admin password"
                      onChange={(auth_enabled) => setSettings({ ...settings, auth_enabled })}
                    />
                  </div>
                </div>

                <div className="cf-field cf-field--span2">
                  <SettingFieldLabel id="new-admin-password" label="New admin password (leave blank to retain current)" hint="Default: blank. No preset password; blank keeps the current password." />
                  <input
                    id="new-admin-password"
                    className="cf-input"
                    type="password"
                    autoComplete="new-password"
                    placeholder="••••••••"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                  />
                </div>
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
        <section
          id="settings-display"
          className={`cf-card cf-settings-block ${highlightedSection === "settings-display" ? "is-targeted" : ""}`}
        >
          <div className="cf-card__head">
            <h2>Display</h2>
          </div>

          <div className="cf-kv-flat">
            <HostIconSettings routes={rows.flatMap(row => row.savedName && row.savedUpstream ? [{upstream: row.savedUpstream}] : [])}
              icons={hostIcons} onChange={onHostIconsChange} />
            <SummarySettings visibility={summaryVisibility} onChange={onSummaryVisibilityChange} />
            <div className="cf-kv-flat__row">
              <span className="cf-kv-flat__label cf-setting-info-label">
                Site icon and title
                <InfoHint label="Site icon and title" text="Default: Enabled." />
              </span>
              <span className="cf-kv-flat__value">
                <Switch
                  checked={showBrand}
                  label={showBrand ? "Enabled" : "Disabled"}
                  ariaLabel="Show site icon and title"
                  onChange={onShowBrandChange}
                />
              </span>
            </div>
            <div className="cf-kv-flat__row">
              <span className="cf-kv-flat__label cf-setting-info-label">
                Floating message navigator
                <InfoHint label="Floating message navigator" text="Default: Enabled." />
              </span>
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
        <section
          id="settings-session"
          className={`cf-card cf-settings-block ${highlightedSection === "settings-session" ? "is-targeted" : ""}`}
        >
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
          <section
            id="settings-database"
            className={`cf-card cf-settings-block ${highlightedSection === "settings-database" ? "is-targeted" : ""}`}
          >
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
        <footer className="cf-settings-repository">
          <a
            href="https://github.com/ctxinf/mitmproxy-llm-better-view"
            target="_blank"
            rel="noopener noreferrer"
          >
            GitHub · ctxinf/mitmproxy-llm-better-view
          </a>
        </footer>
      </div>
    </main>
  );
}
