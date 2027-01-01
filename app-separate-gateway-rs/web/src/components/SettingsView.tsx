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
import {
  CLEANUP_PRESETS,
  parseCleanupRange,
  presetToInputRange,
  type CleanupPreset,
} from "../cleanupRange";
import { moveItemById } from "../routeOrder";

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

function SettingFieldLabel({
  id,
  label,
  description,
  defaultValue,
}: {
  id: string;
  label: string;
  description: string;
  defaultValue: string;
}) {
  return (
    <span className="cf-kv-flat__label cf-setting-info-label">
      <label htmlFor={id}>{label}</label>
      <InfoHint label={label} description={description} defaultValue={defaultValue} />
    </span>
  );
}

function RouteDragHandleIcon() {
  return (
    <svg width="10" height="12" viewBox="0 0 10 12" fill="currentColor" aria-hidden="true">
      <circle cx="3" cy="2.5" r="1" />
      <circle cx="7" cy="2.5" r="1" />
      <circle cx="3" cy="6" r="1" />
      <circle cx="7" cy="6" r="1" />
      <circle cx="3" cy="9.5" r="1" />
      <circle cx="7" cy="9.5" r="1" />
    </svg>
  );
}

function routeDropBefore(listEl: HTMLElement, y: number, draggedId: string): string | null {
  const rowEls = listEl.querySelectorAll<HTMLElement>("[data-route-row-id]");
  for (const el of rowEls) {
    const id = el.dataset.routeRowId;
    if (!id || id === draggedId) continue;
    const rect = el.getBoundingClientRect();
    if (y < rect.top + rect.height / 2) return id;
  }
  return null;
}

function GitHubIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M12 .5C5.65.5.5 5.65.5 12c0 5.08 3.29 9.39 7.86 10.91.58.11.79-.25.79-.56 0-.28-.01-1.02-.02-2-3.2.7-3.88-1.54-3.88-1.54-.52-1.33-1.28-1.69-1.28-1.69-1.05-.71.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.77 2.7 1.26 3.36.96.1-.75.4-1.26.73-1.55-2.55-.29-5.24-1.28-5.24-5.69 0-1.26.45-2.29 1.19-3.1-.12-.29-.52-1.46.11-3.05 0 0 .97-.31 3.18 1.18a11.1 11.1 0 0 1 5.79 0c2.21-1.49 3.18-1.18 3.18-1.18.63 1.59.23 2.76.11 3.05.74.81 1.19 1.84 1.19 3.1 0 4.42-2.69 5.39-5.26 5.68.41.36.78 1.07.78 2.15 0 1.55-.01 2.8-.01 3.18 0 .31.21.67.8.56A11.51 11.51 0 0 0 23.5 12C23.5 5.65 18.35.5 12 .5Z" />
    </svg>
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
  const [dragArmedRowId, setDragArmedRowId] = useState<string | null>(null);
  const [draggedRowId, setDraggedRowId] = useState<string | null>(null);
  const [dropBeforeRowId, setDropBeforeRowId] = useState<string | null | undefined>(undefined);
  const draggedRowRef = useRef<string | null>(null);
  const [cleanupPreset, setCleanupPreset] = useState<CleanupPreset>("older_7d");
  const [cleanupRange, setCleanupRange] = useState(() => presetToInputRange("older_7d"));
  const [cleanupCount, setCleanupCount] = useState<number | null>(null);
  const [cleanupCounting, setCleanupCounting] = useState(false);
  const [cleanupDeleting, setCleanupDeleting] = useState(false);
  const [cleanupError, setCleanupError] = useState("");
  const [cleanupRevision, setCleanupRevision] = useState(0);
  const hostInputRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const pendingFocusId = useRef<string | null>(null);

  const origin = serviceOrigin();
  const proxyPrefix = settings?.proxy_prefix ?? "/proxy";
  const proxyPrefixInput = proxyPrefixDraft ?? proxyPrefix;
  const parsedCleanup = parseCleanupRange(cleanupRange.from, cleanupRange.to);

  useEffect(() => {
    if (parsedCleanup.error) {
      setCleanupCount(null);
      setCleanupCounting(false);
      return;
    }
    const controller = new AbortController();
    const params = new URLSearchParams();
    if (parsedCleanup.fromMs !== null) params.set("from", String(parsedCleanup.fromMs));
    if (parsedCleanup.toMs !== null) params.set("to", String(parsedCleanup.toMs));
    const qs = params.toString();
    setCleanupCounting(true);
    setCleanupError("");
    api<{ count: number }>(`/flows/cleanup-count${qs ? `?${qs}` : ""}`, {
      signal: controller.signal,
    })
      .then((res) => {
        if (!controller.signal.aborted) {
          setCleanupCount(res.count);
        }
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          setCleanupCount(null);
          setCleanupError(err instanceof Error ? err.message : String(err));
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setCleanupCounting(false);
        }
      });
    return () => controller.abort();
  }, [parsedCleanup.fromMs, parsedCleanup.toMs, parsedCleanup.error, cleanupRevision]);

  const applyCleanupPreset = (preset: Exclude<CleanupPreset, "custom">) => {
    setCleanupPreset(preset);
    setCleanupRange(presetToInputRange(preset));
    setCleanupError("");
  };

  const handleCleanupDelete = async () => {
    if (
      parsedCleanup.error ||
      cleanupCount === null ||
      cleanupCount === 0 ||
      cleanupCounting ||
      cleanupDeleting
    ) {
      return;
    }
    if (
      !window.confirm(
        `Delete ${cleanupCount.toLocaleString()} ${cleanupCount === 1 ? "flow" : "flows"} matching the selected time range? This cannot be undone.`,
      )
    ) {
      return;
    }
    setCleanupDeleting(true);
    setCleanupError("");
    try {
      const res = await api<{ deleted: number }>("/flows/cleanup", {
        method: "POST",
        body: JSON.stringify({
          from: parsedCleanup.fromMs,
          to: parsedCleanup.toMs,
        }),
      });
      notify(`Deleted ${res.deleted.toLocaleString()} ${res.deleted === 1 ? "flow" : "flows"}`);
      setCleanupRevision((r) => r + 1);
      onSaved();
      await refresh(false);
    } catch (err) {
      setCleanupError(err instanceof Error ? err.message : String(err));
    } finally {
      setCleanupDeleting(false);
    }
  };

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
        const orderedNames = rows
          .map((item) => (item.id === row.id ? name : item.savedName))
          .filter((n): n is string => Boolean(n));
        if (orderedNames.length > 1) {
          await api("/routes/reorder", {
            method: "PUT",
            body: JSON.stringify({ names: orderedNames }),
          });
        }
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

  function clearRouteDrag() {
    draggedRowRef.current = null;
    setDragArmedRowId(null);
    setDraggedRowId(null);
    setDropBeforeRowId(undefined);
  }

  async function handleDropRoute(beforeId: string | null) {
    const draggedId = draggedRowRef.current;
    clearRouteDrag();
    if (!draggedId || beforeId === draggedId) return;

    const previousRows = rows;
    const nextRows = moveItemById(previousRows, draggedId, beforeId);
    const sameOrder = nextRows.every((r, idx) => r.id === previousRows[idx]?.id);
    if (sameOrder) return;

    setRows(nextRows);
    const savedNames = nextRows
      .map((r) => r.savedName)
      .filter((n): n is string => Boolean(n));
    if (savedNames.length < 2) return;

    setError("");
    try {
      await api("/routes/reorder", {
        method: "PUT",
        body: JSON.stringify({ names: savedNames }),
      });
      onSaved();
      notify("Route order saved");
    } catch (err) {
      setRows(previousRows);
      setError(err instanceof Error ? err.message : String(err));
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

          <div
            className={`cf-rp-list ${dropBeforeRowId === null ? "is-insert-end" : ""}`}
            onDragOver={(e) => {
              const draggedId = draggedRowRef.current;
              if (!draggedId) return;
              e.preventDefault();
              e.dataTransfer.dropEffect = "move";
              const beforeId = routeDropBefore(e.currentTarget, e.clientY, draggedId);
              setDropBeforeRowId((prev) => (prev === beforeId ? prev : beforeId));
            }}
            onDragLeave={(e) => {
              const listEl = e.currentTarget;
              if (e.relatedTarget instanceof Node && listEl.contains(e.relatedTarget)) return;
              const bounds = listEl.getBoundingClientRect();
              if (
                e.clientX >= bounds.left &&
                e.clientX <= bounds.right &&
                e.clientY >= bounds.top &&
                e.clientY <= bounds.bottom
              ) {
                return;
              }
              setDropBeforeRowId(undefined);
            }}
            onDrop={(e) => {
              const draggedId = draggedRowRef.current;
              if (!draggedId) return;
              e.preventDefault();
              const beforeId = routeDropBefore(e.currentTarget, e.clientY, draggedId);
              void handleDropRoute(beforeId);
            }}
          >
            {rows.map((row) => {
              const dirty = isRowDirty(row);
              const busy = savingRowId === row.id;
              const canSave = dirty && row.name.trim() !== "" && row.host.trim() !== "";
              const isSaved = row.savedName !== null;
              const baseUrl = `${origin}${proxyPrefix}/${row.savedName ?? row.name.trim()}`;
              const canDrag = rows.length > 1 && !busy;

              return (
                <div
                  key={row.id}
                  data-route-row-id={row.id}
                  draggable={canDrag && dragArmedRowId === row.id}
                  className={`cf-rp-row ${draggedRowId === row.id ? "is-dragging" : ""} ${
                    dropBeforeRowId === row.id ? "is-insert-before" : ""
                  }`}
                  onDragStart={(e) => {
                    if (!canDrag) {
                      e.preventDefault();
                      return;
                    }
                    draggedRowRef.current = row.id;
                    setDraggedRowId(row.id);
                    e.dataTransfer.effectAllowed = "move";
                    e.dataTransfer.setData("text/plain", row.id);
                  }}
                  onDragEnd={clearRouteDrag}
                  onBlur={(e) => handleRowBlur(row, e)}
                >
                  <div className="cf-rp-row__controls">
                    <span
                      className={`cf-rp-drag-handle ${canDrag ? "" : "is-disabled"}`}
                      title={canDrag ? "Drag to reorder route" : undefined}
                      aria-hidden="true"
                      onMouseDown={() => {
                        if (canDrag) setDragArmedRowId(row.id);
                      }}
                      onMouseUp={() => setDragArmedRowId(null)}
                    >
                      <RouteDragHandleIcon />
                    </span>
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
              <div className="cf-kv-flat cf-kv-flat--form">
                <div className="cf-kv-flat__row">
                  <SettingFieldLabel
                    id="capture-limit"
                    label="Capture limit per direction (MiB)"
                    description="Maximum payload size stored in SQLite for each request body and each response body. Larger bodies are truncated; set to 0 to record metadata only."
                    defaultValue="8 MiB per direction"
                  />
                  <span className="cf-kv-flat__value">
                    <input
                      id="capture-limit"
                      className="cf-input cf-settings-input"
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
                  </span>
                </div>

                <div className="cf-kv-flat__row">
                  <SettingFieldLabel
                    id="max-request-size"
                    label="Max request body size (MiB)"
                    description="Maximum incoming HTTP request payload size accepted by the reverse proxy. Requests larger than this limit are rejected."
                    defaultValue="32 MiB"
                  />
                  <span className="cf-kv-flat__value">
                    <input
                      id="max-request-size"
                      className="cf-input cf-settings-input"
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
                  </span>
                </div>

                <div className="cf-kv-flat__row">
                  <SettingFieldLabel
                    id="time-group-gap"
                    label="Time group gap (minutes)"
                    description="Idle gap threshold used when grouping flows by Time in the list panel. Requests separated by more than this gap start a new group."
                    defaultValue="30 minutes"
                  />
                  <span className="cf-kv-flat__value">
                    <input
                      id="time-group-gap"
                      className="cf-input cf-settings-input"
                      type="number"
                      min="1"
                      max="10080"
                      value={settings.gap_minutes}
                      onChange={(e) =>
                        setSettings({ ...settings, gap_minutes: Number(e.target.value) })
                      }
                    />
                  </span>
                </div>

                <div className="cf-kv-flat__row">
                  <SettingFieldLabel
                    id="polling-interval"
                    label="Live polling interval (seconds)"
                    description="How often the web UI polls the gateway for new flows and pending request updates while Live mode is enabled."
                    defaultValue="5 seconds"
                  />
                  <span className="cf-kv-flat__value">
                    <select
                      id="polling-interval"
                      className="cf-select cf-settings-input"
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
                  </span>
                </div>

                <div className="cf-kv-flat__row">
                  <span className="cf-kv-flat__label cf-setting-info-label">
                    Require admin password
                    <InfoHint
                      label="Require admin password"
                      description="Require signing in with the admin password before viewing captured traffic or editing gateway settings. First launch with --no-auth explicitly opts out."
                      defaultValue="Enabled"
                    />
                  </span>
                  <span className="cf-kv-flat__value">
                    <div className={`cf-switch-card cf-settings-input ${settings.auth_enabled ? "is-on" : ""}`}>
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
                  </span>
                </div>

                <div className="cf-kv-flat__row">
                  <SettingFieldLabel
                    id="new-admin-password"
                    label="New admin password"
                    description="Set a new password for the admin UI. Leave blank to keep the current password unchanged."
                    defaultValue="blank"
                  />
                  <span className="cf-kv-flat__value">
                    <input
                      id="new-admin-password"
                      className="cf-input cf-settings-input"
                      type="password"
                      autoComplete="new-password"
                      placeholder="Leave blank to retain current"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                    />
                  </span>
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
                Top bar logo &amp; title
                <InfoHint
                  label="Top bar logo & title"
                  description="Show the LLM Better View logo and title in the top-left toolbar. When disabled, a compact Home icon is shown instead."
                  defaultValue="Enabled"
                />
              </span>
              <span className="cf-kv-flat__value">
                <Switch
                  checked={showBrand}
                  label={showBrand ? "Enabled" : "Disabled"}
                  ariaLabel="Show top bar logo and title"
                  onChange={onShowBrandChange}
                />
              </span>
            </div>
            <div className="cf-kv-flat__row">
              <span className="cf-kv-flat__label cf-setting-info-label">
                Floating message jump bar
                <InfoHint
                  label="Floating message jump bar"
                  description="Show a floating quick-jump navigation rail on the right side of the inspector to jump directly to System, Messages, and Tools."
                  defaultValue="Enabled"
                />
              </span>
              <span className="cf-kv-flat__value">
                <Switch
                  checked={showFloatNav}
                  label={showFloatNav ? "Enabled" : "Disabled"}
                  ariaLabel="Floating message jump bar"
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
            {info.performance && (() => {
              const p = info.performance;
              const s = p.storage;
              const ms = (us: number) => `${(us / 1000).toFixed(1)} ms`;
              const rows = [
                ["Writer queue", `${s.queue_slots_used.toLocaleString()} / ${s.queue_slots_limit.toLocaleString()} (${s.writer_active_commands.toLocaleString()} writing)`],
                ["Capture buffer", `${formatBytes(s.capture_buffer_bytes)} / ${formatBytes(s.capture_buffer_limit)}`],
                ["Request memory", `${formatBytes(p.request_memory_bytes)} / ${formatBytes(p.request_memory_limit)}`],
                ["Inspection buffer", `${formatBytes(p.inspect_memory_bytes)} / ${formatBytes(p.inspect_memory_limit)}`],
                ["Queue wait (avg / max)", `${ms(s.queue_wait_avg_us)} / ${ms(s.queue_wait_max_us)}`],
                ["Write batch (avg / max)", `${ms(s.write_avg_us)} / ${ms(s.write_max_us)}`],
                ["First response (avg / max)", `${ms(s.first_response_avg_us)} / ${ms(s.first_response_max_us)}`],
                ["Dropped captures / bytes", `${s.dropped_flows.toLocaleString()} / ${formatBytes(s.dropped_capture_bytes)}`],
                ["Write errors", s.write_errors.toLocaleString()],
                ["Request memory rejections", s.request_rejected.toLocaleString()],
                ["Metadata inspection skips", s.finish_scan_skipped.toLocaleString()],
              ];
              return <details>
                <summary>Capture performance</summary>
                <div className="cf-kv-flat">
                  {rows.map(([label, value]) => <div className="cf-kv-flat__row" key={label}>
                    <span className="cf-kv-flat__label">{label}</span>
                    <span className="cf-kv-flat__value cf-tabular">{value}</span>
                  </div>)}
                  <div className="cf-kv-flat__row">
                    <span className="cf-muted">Counters since server start</span>
                    <button type="button" className="cf-btn cf-btn--ghost cf-btn--xs"
                      onClick={() => refresh(false).catch((e) => setError(e instanceof Error ? e.message : String(e)))}>
                      Refresh
                    </button>
                  </div>
                </div>
              </details>;
            })()}
          </section>
        )}

        {/* Data Cleanup */}
        <section
          id="settings-cleanup"
          className={`cf-card cf-settings-block ${highlightedSection === "settings-cleanup" ? "is-targeted" : ""}`}
        >
          <div className="cf-card__head">
            <h2>Data Cleanup</h2>
            <p className="cf-muted">
              Delete captured flows within a selected time range. Pending requests are preserved.
            </p>
          </div>

          <div className="cf-cleanup-block">
            <div className="cf-cleanup-row">
              <span className="cf-kv-flat__label">Quick range</span>
              <div className="cf-cleanup-presets" role="group" aria-label="Quick cleanup time range">
                {CLEANUP_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    className={`cf-btn cf-btn--xs ${
                      cleanupPreset === preset.id ? "cf-btn--primary" : ""
                    }`}
                    disabled={cleanupDeleting}
                    onClick={() => applyCleanupPreset(preset.id)}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="cf-cleanup-row">
              <span className="cf-kv-flat__label">Time range</span>
              <div className="cf-cleanup-inputs">
                <input
                  type="datetime-local"
                  className="cf-input cf-input--xs"
                  aria-label="Cleanup from time"
                  value={cleanupRange.from}
                  disabled={cleanupDeleting}
                  onChange={(e) => {
                    setCleanupPreset("custom");
                    setCleanupRange((prev) => ({ ...prev, from: e.target.value }));
                  }}
                />
                <span className="cf-muted">–</span>
                <input
                  type="datetime-local"
                  className="cf-input cf-input--xs"
                  aria-label="Cleanup to time"
                  value={cleanupRange.to}
                  disabled={cleanupDeleting}
                  onChange={(e) => {
                    setCleanupPreset("custom");
                    setCleanupRange((prev) => ({ ...prev, to: e.target.value }));
                  }}
                />
              </div>
            </div>

            {(parsedCleanup.error || cleanupError) && (
              <p className="cf-rp-row__status is-error" role="alert">
                {parsedCleanup.error || cleanupError}
              </p>
            )}

            <div className="cf-cleanup-footer">
              <span className="cf-cleanup-summary cf-tabular" data-cleanup-count>
                {parsedCleanup.error ? (
                  "Invalid time range"
                ) : cleanupCounting ? (
                  "Counting matching flows…"
                ) : cleanupCount !== null ? (
                  <>
                    <strong>{cleanupCount.toLocaleString()}</strong>{" "}
                    {cleanupCount === 1 ? "flow" : "flows"} in range
                  </>
                ) : (
                  "—"
                )}
              </span>

              <button
                type="button"
                className="cf-btn cf-btn--danger cf-btn--sm"
                disabled={
                  Boolean(parsedCleanup.error) ||
                  cleanupCounting ||
                  cleanupDeleting ||
                  cleanupCount === null ||
                  cleanupCount === 0
                }
                onClick={() => void handleCleanupDelete()}
              >
                {cleanupDeleting
                  ? "Deleting…"
                  : cleanupCount !== null && cleanupCount > 0
                    ? `Delete ${cleanupCount.toLocaleString()} ${cleanupCount === 1 ? "flow" : "flows"}`
                    : "Delete"}
              </button>
            </div>
          </div>
        </section>

        <footer className="cf-settings-repository">
          <a
            className="cf-card cf-repo-card"
            href="https://github.com/ctxinf/mitmproxy-llm-better-view"
            target="_blank"
            rel="noopener noreferrer"
          >
            <span className="cf-repo-card__icon">
              <GitHubIcon />
            </span>
            <span className="cf-repo-card__content">
              <span className="cf-repo-card__title">ctxinf/mitmproxy-llm-better-view</span>
              <span className="cf-repo-card__desc">
                Open-source repository, documentation, releases, and issue tracker on GitHub
              </span>
            </span>
            <span className="cf-repo-card__arrow" aria-hidden="true">↗</span>
          </a>
        </footer>
      </div>
    </main>
  );
}
