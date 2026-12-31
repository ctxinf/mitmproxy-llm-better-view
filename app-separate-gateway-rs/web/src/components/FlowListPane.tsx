import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  DisplayFieldId,
  DisplayLayout,
  Facets,
  Flow,
  GroupMode,
  NonTargetApiMode,
  Route,
  Standard,
  StandardFilter,
} from "../types";
import { labels } from "../types";
import { paginationSlots } from "../pagination";
import { PAGE_SIZE_OPTIONS } from "../pageSize";
import { serviceOrigin } from "../basePath";
import type { TimeGroup } from "../grouping";
import { formatAdaptiveTimestamp, formatDateTime, relativeTime } from "../grouping";
import { useLocalStorageState } from "../hooks";
import { ClientBadge } from "./ClientBadge";
import { ProviderIcon } from "./ProviderIcon";
import { getItemCountField } from "./llm/registry";
import type { HostIcons } from "../hostIcons";
import { RoleBadge } from "./llm/shared/RoleBadge";
import { applyMultiSelectClick, pruneSelection } from "../multiSelect";

function GroupChevron({ collapsed }: { collapsed: boolean }) {
  return (
    <svg className={`cf-group-chevron ${collapsed ? "is-collapsed" : ""}`}
      width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="m6 4.5 4 3.5-4 3.5" stroke="currentColor" strokeWidth="2"
        strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

type DisplayLine = "line1" | "line2";
type DropTarget = { line: DisplayLine; before: DisplayFieldId | null };

function fieldDropTarget(zone: HTMLElement, line: DisplayLine, y: number, dragged: DisplayFieldId): DropTarget {
  const rows = zone.querySelectorAll<HTMLElement>("[data-display-field]");
  for (const row of rows) {
    const field = row.dataset.displayField as DisplayFieldId;
    if (field === dragged) continue;
    const rect = row.getBoundingClientRect();
    if (y < rect.top + rect.height / 2) return { line, before: field };
  }
  return { line, before: null };
}

type TimePreset = "all" | "15m" | "1h" | "24h" | "3d" | "7d" | "30d" | "range";

const TIME_PRESETS: { id: TimePreset; label: string; minutes: number | null }[] = [
  { id: "all", label: "All", minutes: null },
  { id: "15m", label: "15m", minutes: 15 },
  { id: "1h", label: "1h", minutes: 60 },
  { id: "24h", label: "24h", minutes: 1440 },
  { id: "3d", label: "3d", minutes: 1440 * 3 },
  { id: "7d", label: "7d", minutes: 1440 * 7 },
  { id: "30d", label: "30d", minutes: 1440 * 30 },
];

const FIELD_LABELS: Record<DisplayFieldId, string> = {
  time: "Timestamp",
  icon: "Provider icon",
  client: "Client tool",
  host: "Host",
  model: "Model name",
  key: "Masked API key",
  method: "Method",
  path: "Path",
  message_count: "Message count",
  finish_reason: "Finish reason",
  ago: "Relative time (ago)",
  preview: "Message preview",
};

function toLocalInputValue(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function formatDuration(flow: Flow): string {
  if (!flow.finished) return flow.state === "pending" ? "…" : flow.state;
  const ms = Math.max(0, flow.finished - flow.started);
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

export function flowStatusClass(flow: Flow): string {
  if (flow.error || (flow.status !== null && flow.status >= 400)) return "is-bad";
  if (flow.status !== null && flow.status >= 300) return "is-warn";
  if (flow.state === "pending") return "is-pending";
  if (flow.status !== null && flow.status < 300) return "is-good";
  return "";
}

export function buildRouteMapping(flow: Flow, routeMap: Map<string, Route>, proxyPrefix: string = "/proxy") {
  const origin = serviceOrigin();
  const route = routeMap.get(flow.route);
  let suffix = flow.path;
  let remoteUrl = `https://${flow.host}${flow.path}`;

  if (route?.upstream) {
    try {
      const u = new URL(route.upstream);
      const basePath = u.pathname.replace(/\/$/, "");
      if (basePath && flow.path.startsWith(basePath)) {
        suffix = flow.path.slice(basePath.length) || "/";
      }
      remoteUrl = `${u.origin}${flow.path}`;
    } catch {
      remoteUrl = `${route.upstream.replace(/\/$/, "")}${flow.path}`;
    }
  }

  const localUrl = `${origin}${proxyPrefix}/${flow.route}${suffix.startsWith("/") ? suffix : `/${suffix}`}`;
  const summary = `${flow.method} ${localUrl}  =>  ${remoteUrl}`;
  return { localUrl, remoteUrl, summary };
}

function SidebarToggleIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <rect
        x="1.75"
        y="2.5"
        width="12.5"
        height="11"
        rx="1.75"
        stroke="currentColor"
        strokeWidth="1.35"
      />
      <path d="M5.75 2.5v11" stroke="currentColor" strokeWidth="1.35" />
    </svg>
  );
}

function FilterFunnelIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M2.25 3.25h11.5L9.5 8.2v3.7l-3 1.35V8.2L2.25 3.25Z"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function SortTimeIcon({ order }: { order: "desc" | "asc" }) {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      {order === "desc" ? (
        <>
          <path
            d="M2.5 4h7M2.5 8h5M2.5 12h3"
            stroke="currentColor"
            strokeWidth="1.35"
            strokeLinecap="round"
          />
          <path
            d="M12 3.5v9m0 0-2-2m2 2 2-2"
            stroke="currentColor"
            strokeWidth="1.35"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      ) : (
        <>
          <path
            d="M2.5 4h3M2.5 8h5M2.5 12h7"
            stroke="currentColor"
            strokeWidth="1.35"
            strokeLinecap="round"
          />
          <path
            d="M12 12.5v-9m0 0-2 2m2-2 2 2"
            stroke="currentColor"
            strokeWidth="1.35"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      )}
    </svg>
  );
}

function DisplayOptionsIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M2.5 4h11M2.5 8h11M2.5 12h11"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
      />
      <circle cx="5.5" cy="4" r="1.4" fill="var(--cf-surface)" stroke="currentColor" strokeWidth="1.2" />
      <circle cx="10.5" cy="8" r="1.4" fill="var(--cf-surface)" stroke="currentColor" strokeWidth="1.2" />
      <circle cx="7" cy="12" r="1.4" fill="var(--cf-surface)" stroke="currentColor" strokeWidth="1.2" />
    </svg>
  );
}

function DragHandleIcon() {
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

function MultiSelectIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <rect x="2" y="2.5" width="4.5" height="4.5" rx="1" stroke="currentColor" strokeWidth="1.25" />
      <path d="M3.1 4.8l1 1 1.6-1.7" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M8.5 4.75h5.5" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
      <rect x="2" y="9" width="4.5" height="4.5" rx="1" stroke="currentColor" strokeWidth="1.25" />
      <path d="M8.5 11.25h5.5" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
    </svg>
  );
}

function TrashIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M3.5 4.5h9m-7.5 0 .6 8a1 1 0 0 0 1 .92h2.8a1 1 0 0 0 1-.92l.6-8M6.25 4.5V3.25a.75.75 0 0 1 .75-.75h2a.75.75 0 0 1 .75.75V4.5"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function FlowListPane({
  groups,
  total,
  offset,
  pageSize,
  itemCount,
  selectedId,
  facets,
  standard,
  onStandardChange,
  host,
  onHostChange,
  model,
  onModelChange,
  apiKey,
  onApiKeyChange,
  from,
  onFromChange,
  to,
  onToChange,
  hasAnyFilter,
  onClearFilters,
  groupMode,
  onGroupModeChange,
  nonTargetApiMode = "none",
  onNonTargetApiModeChange,
  stripedRows = false,
  onStripedRowsChange,
  gapMinutes,
  displayLayout,
  onDisplayLayoutChange,
  onResetDisplay,
  collapsed: paneCollapsed,
  onToggleCollapsed,
  width,
  routeMap,
  proxyPrefix,
  hostIcons,
  onSelect,
  onBatchDelete,
  onOffsetChange,
  onPageSizeChange,
}: {
  groups: TimeGroup[];
  total: number;
  offset: number;
  pageSize: number;
  itemCount: number;
  selectedId: string;
  facets: Facets;
  standard: StandardFilter;
  onStandardChange: (v: StandardFilter) => void;
  host: string;
  onHostChange: (v: string) => void;
  model: string;
  onModelChange: (v: string) => void;
  apiKey: string;
  onApiKeyChange: (v: string) => void;
  from: string;
  onFromChange: (v: string) => void;
  to: string;
  onToChange: (v: string) => void;
  hasAnyFilter: boolean;
  onClearFilters: () => void;
  groupMode: GroupMode;
  onGroupModeChange: (v: GroupMode) => void;
  nonTargetApiMode?: NonTargetApiMode;
  onNonTargetApiModeChange?: (v: NonTargetApiMode) => void;
  stripedRows?: boolean;
  onStripedRowsChange?: (v: boolean) => void;
  gapMinutes: number;
  displayLayout: DisplayLayout;
  onDisplayLayoutChange: (next: DisplayLayout) => void;
  onResetDisplay: () => void;
  collapsed: boolean;
  onToggleCollapsed: () => void;
  width: number;
  routeMap: Map<string, Route>;
  proxyPrefix: string;
  hostIcons?: HostIcons;
  onSelect: (id: string) => void;
  onBatchDelete?: (ids: string[]) => Promise<void> | void;
  onOffsetChange: (offset: number) => void;
  onPageSizeChange: (value: number) => void;
}) {
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const [ascGroups, setAscGroups] = useState<Set<string>>(() => new Set());
  const [filterOpen, setFilterOpen] = useLocalStorageState<boolean>("llmv:filterOpen", false);
  const [activePreset, setActivePreset] = useState<TimePreset>("all");
  const [displayOpen, setDisplayOpen] = useState(false);
  const [multiSelectMode, setMultiSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [anchorId, setAnchorId] = useState<string | null>(null);
  const [batchDeleting, setBatchDeleting] = useState(false);
  const selectAllRef = useRef<HTMLInputElement>(null);
  const [draggedField, setDraggedField] = useState<DisplayFieldId | null>(null);
  const [dropTarget, setDropTarget] = useState<DropTarget | null>(null);
  const draggedRef = useRef<DisplayFieldId | null>(null);
  const clearDrag = useCallback(() => {
    draggedRef.current = null;
    setDraggedField(null);
    setDropTarget(null);
  }, []);
  const displayRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!displayOpen) return;
    const onDown = (e: MouseEvent) => {
      if (displayRef.current && !displayRef.current.contains(e.target as Node)) {
        clearDrag();
        setDisplayOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (draggedRef.current) clearDrag();
        else setDisplayOpen(false);
      }
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [displayOpen, clearDrag]);

  useEffect(() => {
    if (!displayOpen || paneCollapsed) clearDrag();
  }, [displayOpen, paneCollapsed, clearDrag]);

  useEffect(() => {
    if (paneCollapsed && multiSelectMode) {
      setMultiSelectMode(false);
      setSelectedIds(new Set());
      setAnchorId(null);
    }
  }, [paneCollapsed, multiSelectMode]);

  useEffect(() => {
    if (!multiSelectMode || displayOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setMultiSelectMode(false);
        setSelectedIds(new Set());
        setAnchorId(null);
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [multiSelectMode, displayOpen]);

  const timeGroup = groupMode === "time";

  const renderedFlowIds = useMemo(() => {
    const ids: string[] = [];
    for (const group of groups) {
      const timeKey = `time:${group.id}`;
      const timeCollapsed = timeGroup && collapsed.has(timeKey);
      if (timeCollapsed) continue;
      const timeAsc = ascGroups.has(timeKey);
      const orderedSessions =
        timeGroup && timeAsc
          ? [...group.sessions].sort(
              (a, b) => (a.items[0]?.started ?? 0) - (b.items[0]?.started ?? 0),
            )
          : group.sessions;
      for (const session of orderedSessions) {
        const sessionKey = `${group.id}:${session.id}`;
        if (collapsed.has(sessionKey)) continue;
        const sessionAsc = ascGroups.has(sessionKey);
        const orderedItems = sessionAsc
          ? [...session.items].sort((a, b) => a.started - b.started)
          : session.items;
        for (const flow of orderedItems) {
          ids.push(flow.id);
        }
      }
    }
    return ids;
  }, [groups, timeGroup, collapsed, ascGroups]);

  useEffect(() => {
    setSelectedIds((prev) => pruneSelection(prev, renderedFlowIds));
  }, [renderedFlowIds]);

  const selectedCount = selectedIds.size;
  const allSelected = renderedFlowIds.length > 0 && selectedCount === renderedFlowIds.length;
  const someSelected = selectedCount > 0 && !allSelected;

  useEffect(() => {
    if (selectAllRef.current) {
      selectAllRef.current.indeterminate = someSelected;
    }
  }, [someSelected]);

  const toggleMultiSelectMode = () => {
    setMultiSelectMode((prev) => {
      if (prev) {
        setSelectedIds(new Set());
        setAnchorId(null);
      }
      return !prev;
    });
  };

  const handleRowMultiSelect = (flowId: string, shiftKey: boolean) => {
    if (shiftKey) {
      window.getSelection()?.removeAllRanges();
    }
    const result = applyMultiSelectClick({
      selected: selectedIds,
      orderedIds: renderedFlowIds,
      anchorId,
      targetId: flowId,
      shiftKey,
    });
    setSelectedIds(result.selected);
    setAnchorId(result.anchorId);
  };

  const toggleSelectAll = () => {
    if (allSelected) {
      setSelectedIds(new Set());
      setAnchorId(null);
    } else {
      setSelectedIds(new Set(renderedFlowIds));
      setAnchorId(renderedFlowIds[0] ?? null);
    }
  };

  const handleBatchDeleteClick = async () => {
    if (!onBatchDelete || selectedIds.size === 0 || batchDeleting) return;
    const ids = [...selectedIds];
    if (
      !window.confirm(
        `Delete ${ids.length} selected ${ids.length === 1 ? "flow" : "flows"} from SQLite?`,
      )
    ) {
      return;
    }
    setBatchDeleting(true);
    try {
      await onBatchDelete(ids);
      setSelectedIds(new Set());
      setAnchorId(null);
    } finally {
      setBatchDeleting(false);
    }
  };

  const toggleGroup = (key: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const toggleGroupSort = (key: string) => {
    setAscGroups((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const applyPreset = (preset: TimePreset, minutes: number | null) => {
    setActivePreset(preset);
    if (minutes === null) {
      onFromChange("");
      onToChange("");
      return;
    }
    onFromChange(toLocalInputValue(new Date(Date.now() - minutes * 60_000)));
    onToChange("");
  };

  const toggleField = (id: DisplayFieldId, checked: boolean) => {
    onDisplayLayoutChange({
      ...displayLayout,
      enabled: { ...displayLayout.enabled, [id]: checked },
    });
  };

  const moveField = (
    field: DisplayFieldId,
    targetLine: "line1" | "line2",
    beforeField?: DisplayFieldId,
  ) => {
    const nextLine1 = displayLayout.line1.filter((f) => f !== field);
    const nextLine2 = displayLayout.line2.filter((f) => f !== field);
    const targetArr = targetLine === "line1" ? nextLine1 : nextLine2;
    if (beforeField && targetArr.includes(beforeField)) {
      const idx = targetArr.indexOf(beforeField);
      targetArr.splice(idx, 0, field);
    } else {
      targetArr.push(field);
    }
    onDisplayLayoutChange({
      ...displayLayout,
      line1: nextLine1,
      line2: nextLine2,
    });
  };

  const countOf = (id: Standard) => facets.standards.find(([k]) => k === id)?.[1] ?? 0;
  const openaiTotal = countOf("openai") + countOf("openai-response");
  const totalStandards = facets.standards.reduce((sum, [, c]) => sum + c, 0);

  const renderFieldNode = (
    field: DisplayFieldId,
    flow: Flow,
    mapping: ReturnType<typeof buildRouteMapping>,
  ): React.ReactNode => {
    if (!displayLayout.enabled[field]) return null;
    switch (field) {
      case "time":
        return (
          <span
            key="time"
            className="cf-flow-row__timestamp cf-tabular"
            title={formatDateTime(flow.started)}
          >
            {formatAdaptiveTimestamp(flow.started)}
          </span>
        );
      case "icon":
        return (
          <span key="icon" className="cf-flow-row__icon" title={mapping.summary}>
            <ProviderIcon standard={flow.standard} size={14} host={flow.host} hostIcons={hostIcons} />
          </span>
        );
      case "client":
        return flow.client?.trim() ? <ClientBadge key="client" client={flow.client} /> :
          <span key="client" className="cf-client-icon cf-client-icon--empty" aria-hidden="true" />;
      case "host":
        return flow.host ? (
          <span key="host" className="cf-flow-row__host-primary" title={flow.host}>
            {flow.host}
          </span>
        ) : null;
      case "model":
        return flow.model ? (
          <span key="model" className="cf-flow-row__model" title={flow.model}>
            {flow.model}
          </span>
        ) : null;
      case "key":
        return flow.key_mask ? (
          <span key="key" className="cf-chip cf-chip--mono cf-flow-row__key" title={`API key: ${flow.key_mask}`}>
            {flow.key_mask}
          </span>
        ) : null;
      case "method":
        return <span key="method" className="cf-method" title={flow.method}>{flow.method}</span>;
      case "path":
        return (
          <span key="path" className="cf-flow-row__path" title={mapping.summary}>
            {flow.path.split("?", 1)[0]}
          </span>
        );
      case "message_count": {
        const count = flow.message_count;
        if (count == null) return null;
        const source = getItemCountField(flow.standard);
        const title = `Message count: ${count} ${count === 1 ? "item" : "items"} in request.${source}${source === "input" ? " (single string = 1)" : ""}; not conversation turns`;
        return (
          <span key="message_count" className="cf-client-badge cf-flow-row__message-count" title={title} aria-label={title}>
            {count}
          </span>
        );
      }
      case "finish_reason":
        return flow.finish_reason ? (
          <span
            key="finish_reason"
            className="cf-chip cf-chip--mono cf-flow-row__finish"
            title={`Finish reason: ${flow.finish_reason}`}
          >
            {flow.finish_reason}
          </span>
        ) : null;
      case "ago":
        return (
          <span
            key="ago"
            className="cf-flow-row__ago cf-tabular"
            title={formatDateTime(flow.started)}
          >
            {relativeTime(flow.started)}
          </span>
        );
      case "preview":
        return flow.preview_text ? (
          <span key="preview" className="cf-flow-row__preview-inline" title={flow.preview_text}>
            <RoleBadge role={flow.preview_role || "message"} />
            <span className="cf-preview-text">{flow.preview_text}</span>
          </span>
        ) : null;
    }
  };

  if (paneCollapsed) {
    return (
      <div className="cf-list-pane cf-list-pane--collapsed">
        <div className="cf-list-header cf-list-header--collapsed">
          <button
            type="button"
            className="cf-icon-btn cf-icon-btn--xs"
            title="Expand list panel"
            aria-label="Expand list panel"
            onClick={onToggleCollapsed}
          >
            <SidebarToggleIcon />
          </button>
        </div>

        <div className={`cf-flow-scroll ${multiSelectMode ? "is-multi-select" : ""}`}>
          {groups.flatMap((g) =>
            g.sessions.flatMap((s) =>
              s.items.map((flow) => {
                const mapping = buildRouteMapping(flow, routeMap, proxyPrefix);
                return (
                  <button
                    key={flow.id}
                    type="button"
                    className={`cf-flow-rail-item ${flow.id === selectedId ? "is-selected" : ""} ${flowStatusClass(flow)} ${
                      nonTargetApiMode === "dim" && flow.standard === "other" ? "is-non-target-dimmed" : ""
                    }`}
                    title={`${mapping.summary}\n${flow.host} · ${flow.model || ""} · ${flow.status ?? "…"} · ${formatDuration(flow)}`}
                    onClick={() => onSelect(flow.id)}
                  >
                    <ProviderIcon standard={flow.standard} size={15} host={flow.host} hostIcons={hostIcons} />
                  </button>
                );
              }),
            ),
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="cf-list-pane" style={{ width: `${width}px` }}>
      {/* List Header: Title + Filter toggle + Display customizer + Collapse button */}
      <div className="cf-list-header">
        <div className="cf-list-header__left">
          <span className="cf-list-header__title">List</span>
          <span className="cf-count">{total}</span>
        </div>

        <div className="cf-list-header__right">
          {onBatchDelete && (
            <button
              type="button"
              className={`cf-icon-btn cf-icon-btn--xs ${multiSelectMode ? "is-active" : ""}`}
              title={multiSelectMode ? "Exit multi-select" : "Multi-select flows"}
              aria-label="Toggle multi-select"
              aria-pressed={multiSelectMode}
              onClick={toggleMultiSelectMode}
            >
              <MultiSelectIcon />
            </button>
          )}

          <button
            type="button"
            className={`cf-icon-btn cf-icon-btn--xs cf-filter-toggle ${
              filterOpen ? "is-active" : ""
            } ${hasAnyFilter ? "has-filter" : ""}`}
            title={filterOpen ? "Hide filters" : "Show filters"}
            aria-label="Toggle filters"
            aria-expanded={filterOpen}
            onClick={() => setFilterOpen((o) => !o)}
          >
            <FilterFunnelIcon />
          </button>

          <div className="cf-popover-anchor" ref={displayRef}>
            <button
              type="button"
              className={`cf-icon-btn cf-icon-btn--xs cf-display-trigger ${displayOpen ? "is-active" : ""}`}
              title="Display options"
              aria-label="Display options"
              aria-expanded={displayOpen}
              onClick={() => setDisplayOpen((o) => !o)}
            >
              <DisplayOptionsIcon />
              <span className="cf-caret" aria-hidden="true">▾</span>
            </button>

            {displayOpen && (
              <div
                className="cf-popover cf-popover--right cf-popover--display"
                role="dialog"
                aria-label="Display options"
              >
                <div className="cf-popover__top">
                  <span className="cf-popover__heading">List fields</span>
                  <button
                    type="button"
                    className="cf-btn cf-btn--ghost cf-btn--xs"
                    onClick={() => { clearDrag(); onResetDisplay(); }}
                  >
                    Reset
                  </button>
                </div>

                {/* Line 1 & Line 2 draggable zones */}
                {(
                  [
                    ["line1", "Line 1"],
                    ["line2", "Line 2"],
                  ] as const
                ).map(([lineKey, lineTitle]) => {
                  const fields = displayLayout[lineKey];
                  return (
                    <div
                      key={lineKey}
                      data-display-line={lineKey}
                      className={`cf-drop-zone ${dropTarget?.line === lineKey ? "is-over" : ""} ${dropTarget?.line === lineKey && !dropTarget.before ? "is-insert-end" : ""}`}
                      onDragOver={(e) => {
                        const field = draggedRef.current;
                        if (!field) return;
                        e.preventDefault();
                        e.dataTransfer.dropEffect = "move";
                        const target = fieldDropTarget(e.currentTarget, lineKey, e.clientY, field);
                        setDropTarget(prev => prev?.line === target.line && prev.before === target.before ? prev : target);
                      }}
                      onDragLeave={(e) => {
                        // Moving between descendants is not leaving the drop zone.
                        const zone = e.currentTarget;
                        if (e.relatedTarget instanceof Node && zone.contains(e.relatedTarget)) return;
                        const bounds = zone.getBoundingClientRect();
                        if (e.clientX >= bounds.left && e.clientX <= bounds.right &&
                            e.clientY >= bounds.top && e.clientY <= bounds.bottom) return;
                        setDropTarget(prev => prev?.line === lineKey ? null : prev);
                      }}
                      onDrop={(e) => {
                        const field = draggedRef.current;
                        if (!field) return;
                        e.preventDefault();
                        const target = fieldDropTarget(e.currentTarget, lineKey, e.clientY, field);
                        moveField(field, target.line, target.before ?? undefined);
                        clearDrag();
                      }}
                    >
                      <div className="cf-line-divider">
                        <span>{lineTitle}</span>
                      </div>

                      {fields.length === 0 && (
                        <div className="cf-drop-placeholder">Drag fields here</div>
                      )}

                      {fields.map((fieldId) => (
                        <div
                          key={fieldId}
                          draggable
                          data-display-field={fieldId}
                          className={`cf-drag-row ${draggedField === fieldId ? "is-dragging" : ""} ${dropTarget?.line === lineKey && dropTarget.before === fieldId ? "is-insert-before" : ""}`}
                          onDragStart={(e) => {
                            draggedRef.current = fieldId;
                            setDraggedField(fieldId);
                            e.dataTransfer.effectAllowed = "move";
                            e.dataTransfer.setData("text/plain", fieldId);
                          }}
                          onDragEnd={clearDrag}
                        >
                          <span className="cf-drag-handle" title="Drag to reorder or move line">
                            <DragHandleIcon />
                          </span>
                          <label className="cf-drag-row__label">
                            <input
                              type="checkbox"
                              checked={displayLayout.enabled[fieldId]}
                              onChange={(e) => toggleField(fieldId, e.target.checked)}
                            />
                            <span>{FIELD_LABELS[fieldId]}</span>
                          </label>
                        </div>
                      ))}
                    </div>
                  );
                })}

                <div className="cf-popover__divider" />

                {/* Group by placed BELOW List fields */}
                <div className="cf-popover__section">
                  <div className="cf-popover__heading">Group by</div>
                  <div
                    className="cf-segmented cf-segmented--full"
                    role="tablist"
                    aria-label="Group flows by"
                  >
                    {(
                      [
                        ["none", "None"],
                        ["time", "Time"],
                        ["session", "Session"],
                      ] as const
                    ).map(([val, label]) => (
                      <button
                        key={val}
                        type="button"
                        role="tab"
                        aria-selected={groupMode === val}
                        className={`cf-segmented__btn ${groupMode === val ? "is-active" : ""}`}
                        onClick={() => onGroupModeChange(val)}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  {groupMode === "time" && (
                    <div className="cf-popover__hint">Window gap: {gapMinutes}m</div>
                  )}
                </div>

                {onNonTargetApiModeChange && (
                  <>
                    <div className="cf-popover__divider" />

                    <div className="cf-popover__section">
                      <div className="cf-popover__heading">Non-LLM requests</div>
                      <div
                        className="cf-segmented cf-segmented--full"
                        role="tablist"
                        aria-label="Non-LLM requests display"
                      >
                        {(
                          [
                            ["none", "None"],
                            ["dim", "Dim"],
                            ["hide", "Hide"],
                          ] as const
                        ).map(([val, label]) => (
                          <button
                            key={val}
                            type="button"
                            role="tab"
                            aria-selected={nonTargetApiMode === val}
                            className={`cf-segmented__btn ${nonTargetApiMode === val ? "is-active" : ""}`}
                            onClick={() => onNonTargetApiModeChange(val)}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>
                  </>
                )}

                {onStripedRowsChange && (
                  <>
                    <div className="cf-popover__divider" />

                    <div className="cf-popover__section">
                      <div className="cf-popover__heading">Striped rows</div>
                      <div
                        className="cf-segmented cf-segmented--full"
                        role="tablist"
                        aria-label="Striped row background"
                      >
                        {(
                          [
                            [false, "Off"],
                            [true, "On"],
                          ] as const
                        ).map(([val, label]) => (
                          <button
                            key={label}
                            type="button"
                            role="tab"
                            aria-selected={stripedRows === val}
                            className={`cf-segmented__btn ${stripedRows === val ? "is-active" : ""}`}
                            onClick={() => onStripedRowsChange(val)}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>
                  </>
                )}
              </div>
            )}
          </div>

          <button
            type="button"
            className="cf-icon-btn cf-icon-btn--xs"
            title="Collapse list panel"
            aria-label="Collapse list panel"
            onClick={onToggleCollapsed}
          >
            <SidebarToggleIcon />
          </button>
        </div>
      </div>

      {/* Multi-select action bar */}
      {multiSelectMode && (
        <div className="cf-list-select-bar" role="region" aria-label="Multi-select actions">
          <label className="cf-list-select-bar__all">
            <input
              ref={selectAllRef}
              type="checkbox"
              checked={allSelected}
              disabled={renderedFlowIds.length === 0 || batchDeleting}
              aria-label="Select all visible flows"
              onChange={toggleSelectAll}
            />
            <span className="cf-tabular">
              {selectedCount > 0 ? `${selectedCount} selected` : "Select all"}
            </span>
          </label>

          <div className="cf-list-select-bar__actions">
            {selectedCount > 0 ? (
              <>
                <button
                  type="button"
                  className="cf-btn cf-btn--ghost cf-btn--xs"
                  disabled={batchDeleting}
                  onClick={() => {
                    setSelectedIds(new Set());
                    setAnchorId(null);
                  }}
                >
                  Clear
                </button>
                <button
                  type="button"
                  className="cf-btn cf-btn--danger cf-btn--xs"
                  disabled={batchDeleting}
                  onClick={() => void handleBatchDeleteClick()}
                >
                  <TrashIcon />
                  <span>{batchDeleting ? "Deleting…" : `Delete (${selectedCount})`}</span>
                </button>
              </>
            ) : (
              <span className="cf-list-select-bar__hint">Shift+click for range</span>
            )}
          </div>
        </div>
      )}

      {/* Collapsible Query / Filter Panel (collapsed by default) */}
      {filterOpen && (
        <div className="cf-list-filters">
          <div className="cf-list-filters__grid">
            <select
              className={`cf-select cf-select--full ${standard ? "is-filtered" : ""}`}
              aria-label="API protocol"
              value={standard}
              onChange={(e) => onStandardChange(e.target.value as StandardFilter)}
            >
              <option value="">All APIs ({totalStandards})</option>
              <option value="openai-family">OpenAI ({openaiTotal})</option>
              <option value="openai">└ Chat Completions ({countOf("openai")})</option>
              <option value="openai-response">
                └ Responses API ({countOf("openai-response")})
              </option>
              <option value="openai-embedding">
                {labels["openai-embedding"]} ({countOf("openai-embedding")})
              </option>
              <option value="claude">
                {labels.claude} ({countOf("claude")})
              </option>
              <option value="gemini">
                {labels.gemini} ({countOf("gemini")})
              </option>
              <option value="rerank">
                {labels.rerank} ({countOf("rerank")})
              </option>
              <option value="systemone">
                {labels.systemone} ({countOf("systemone")})
              </option>
              <option value="other">
                {labels.other} ({countOf("other")})
              </option>
            </select>

            <select
              className={`cf-select cf-select--full ${host ? "is-filtered" : ""}`}
              aria-label="Host"
              value={host}
              onChange={(e) => onHostChange(e.target.value)}
            >
              <option value="">All hosts</option>
              {facets.hosts.map((h) => (
                <option key={h} value={h}>
                  {h}
                </option>
              ))}
            </select>

            <select
              className={`cf-select cf-select--full ${model ? "is-filtered" : ""}`}
              aria-label="Model"
              value={model}
              onChange={(e) => onModelChange(e.target.value)}
            >
              <option value="">All models</option>
              {facets.models.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>

            <select
              className={`cf-select cf-select--full ${apiKey ? "is-filtered" : ""}`}
              aria-label="API key"
              value={apiKey}
              onChange={(e) => onApiKeyChange(e.target.value)}
            >
              <option value="">All keys</option>
              {facets.keys.map(([id, mask]) => (
                <option key={id} value={id}>
                  {mask}
                </option>
              ))}
            </select>
          </div>

          <div className="cf-list-filters__time">
            <div className="cf-segmented cf-segmented--wrap" role="group" aria-label="Time range">
              {TIME_PRESETS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className={`cf-segmented__btn ${activePreset === p.id ? "is-active" : ""}`}
                  onClick={() => applyPreset(p.id, p.minutes)}
                >
                  {p.label}
                </button>
              ))}
              <button
                type="button"
                className={`cf-segmented__btn ${activePreset === "range" ? "is-active" : ""}`}
                onClick={() => setActivePreset((cur) => (cur === "range" ? "all" : "range"))}
              >
                Range
              </button>
            </div>

            {hasAnyFilter && (
              <button
                type="button"
                className="cf-btn cf-btn--ghost cf-btn--xs"
                onClick={() => {
                  setActivePreset("all");
                  onClearFilters();
                }}
              >
                Reset
              </button>
            )}
          </div>

          {activePreset === "range" && (
            <div className="cf-list-filters__range">
              <input
                className="cf-input cf-input--xs"
                type="datetime-local"
                aria-label="From time"
                value={from}
                onChange={(e) => onFromChange(e.target.value)}
              />
              <span className="cf-muted">–</span>
              <input
                className="cf-input cf-input--xs"
                type="datetime-local"
                aria-label="To time"
                value={to}
                onChange={(e) => onToChange(e.target.value)}
              />
            </div>
          )}
        </div>
      )}

      <div className={`cf-flow-scroll ${multiSelectMode ? "is-multi-select" : ""}`}>
        {(() => {
          let visibleRowIdx = 0;
          return groups.map((group) => {
          const timeKey = `time:${group.id}`;
          const timeCollapsed = timeGroup && collapsed.has(timeKey);
          const timeAsc = ascGroups.has(timeKey);
          const orderedSessions =
            timeGroup && timeAsc
              ? [...group.sessions].sort(
                  (a, b) => (a.items[0]?.started ?? 0) - (b.items[0]?.started ?? 0),
                )
              : group.sessions;

          return (
            <div
              key={group.id}
              className={timeGroup ? "cf-flow-group" : "cf-flow-group-flat"}
            >
              {timeGroup && (
                <div className="cf-group-row">
                  <button type="button" className="cf-group-toggle" aria-expanded={!timeCollapsed}
                    onClick={() => toggleGroup(timeKey)}>
                    <GroupChevron collapsed={timeCollapsed} />
                    <span className="cf-group-row__title">{relativeTime(group.started)}</span>
                    <span
                      className="cf-group-count cf-tabular"
                      title={`count: ${group.items.length}`}
                    >
                      {group.items.length}
                    </span>
                  </button>
                  {group.items.length > 1 && (
                    <button
                      type="button"
                      className={`cf-icon-btn cf-icon-btn--xs cf-group-sort-btn ${timeAsc ? "is-active" : ""}`}
                      title={
                        timeAsc
                          ? "Order: Oldest first (click for Newest first)"
                          : "Order: Newest first (click for Oldest first)"
                      }
                      aria-label="Toggle group sort order"
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleGroupSort(timeKey);
                      }}
                    >
                      <SortTimeIcon order={timeAsc ? "asc" : "desc"} />
                    </button>
                  )}
                </div>
              )}

              {!timeCollapsed &&
                orderedSessions.map((session) => {
                  const sessionKey = `${group.id}:${session.id}`;
                  const sessionCollapsed = collapsed.has(sessionKey);
                  const sessionAsc = ascGroups.has(sessionKey);
                  const orderedItems = sessionAsc
                    ? [...session.items].sort((a, b) => a.started - b.started)
                    : session.items;

                  return (
                    <div
                      key={session.id}
                      className={
                        groupMode === "session"
                          ? session.label
                            ? "cf-flow-session-group is-labeled"
                            : "cf-flow-session-group is-ungrouped"
                          : "cf-flow-session-flat"
                      }
                    >
                      {session.label && (
                        <div className="cf-session-row">
                          <button type="button" className="cf-group-toggle" aria-expanded={!sessionCollapsed}
                            onClick={() => toggleGroup(sessionKey)}>
                            <GroupChevron collapsed={sessionCollapsed} />
                            <span className="cf-session-row__title" title={session.tooltip}>{session.label}</span>
                            <span
                              className="cf-group-count cf-tabular"
                              title={`count: ${session.items.length}`}
                            >
                              {session.items.length}
                            </span>
                          </button>
                          {session.items.length > 1 && (
                            <button
                              type="button"
                              className={`cf-icon-btn cf-icon-btn--xs cf-group-sort-btn ${
                                sessionAsc ? "is-active" : ""
                              }`}
                              title={
                                sessionAsc
                                  ? "Order: Oldest first (click for Newest first)"
                                  : "Order: Newest first (click for Oldest first)"
                              }
                              aria-label="Toggle session sort order"
                              onClick={(e) => {
                                e.stopPropagation();
                                toggleGroupSort(sessionKey);
                              }}
                            >
                              <SortTimeIcon order={sessionAsc ? "asc" : "desc"} />
                            </button>
                          )}
                        </div>
                      )}

                      {!sessionCollapsed &&
                        orderedItems.map((flow) => {
                          const stripeClass = stripedRows
                            ? visibleRowIdx++ % 2 === 0
                              ? "is-stripe-odd"
                              : "is-stripe-even"
                            : "";
                          const mapping = buildRouteMapping(flow, routeMap, proxyPrefix);
                          const line1Nodes = displayLayout.line1
                            .map((f) => renderFieldNode(f, flow, mapping))
                            .filter(Boolean);
                          const line2Nodes = displayLayout.line2
                            .map((f) => renderFieldNode(f, flow, mapping))
                            .filter(Boolean);

                          const isChecked = multiSelectMode && selectedIds.has(flow.id);

                          return (
                            <button
                              key={flow.id}
                              type="button"
                              data-flow-id={flow.id}
                              className={`cf-flow-row ${line2Nodes.length > 0 ? "has-line2" : ""} ${
                                flow.id === selectedId ? "is-selected" : ""
                              } ${isChecked ? "is-checked" : ""} ${
                                nonTargetApiMode === "dim" && flow.standard === "other"
                                  ? "is-non-target-dimmed"
                                  : ""
                              } ${stripeClass}`}
                              onClick={(e) => {
                                if (multiSelectMode) {
                                  e.preventDefault();
                                  handleRowMultiSelect(flow.id, e.shiftKey);
                                } else {
                                  onSelect(flow.id);
                                }
                              }}
                            >
                              <div className="cf-flow-row__top">
                                {multiSelectMode && (
                                  <span className="cf-flow-row__check" aria-hidden="true">
                                    <input
                                      type="checkbox"
                                      tabIndex={-1}
                                      checked={isChecked}
                                      readOnly
                                    />
                                  </span>
                                )}
                                <span className="cf-flow-row__labels">
                                  {line1Nodes.length > 0 ? (
                                    line1Nodes
                                  ) : (
                                    <span
                                      className="cf-flow-row__host-primary"
                                      title={mapping.summary}
                                    >
                                      {flow.host || "Request"}
                                    </span>
                                  )}
                                </span>

                                <span className="cf-flow-row__tail">
                                  <span className="cf-flow-row__latency">
                                    {formatDuration(flow)}
                                  </span>
                                  <span className={`cf-status-pill ${flowStatusClass(flow)}`}>
                                    {flow.status ?? "…"}
                                  </span>
                                </span>
                              </div>

                              {line2Nodes.length > 0 && (
                                <div className="cf-flow-row__line2">{line2Nodes}</div>
                              )}
                            </button>
                          );
                        })}
                    </div>
                  );
                })}
            </div>
          );
        });
        })()}

        {!itemCount && (
          <div className="cf-empty">
            <p className="cf-empty__title">No captured traffic</p>
            <p className="cf-empty__desc">
              Configure a reverse proxy route in Settings and point your SDK base URL to it.
            </p>
          </div>
        )}
      </div>

      <footer className="cf-list-footer">
        <div className="cf-list-footer__summary">
          <span className="cf-tabular">
            {itemCount ? offset + 1 : 0}–{itemCount ? Math.min(offset + itemCount, total) : 0} / {total}
          </span>
        </div>
        {total > pageSize && (
          <nav className="cf-pager" aria-label="Flow pages">
            {paginationSlots(Math.ceil(total / pageSize), Math.floor(offset / pageSize) + 1).map(slot =>
              typeof slot === "number" ? (
                <button
                  key={slot}
                  type="button"
                  className={`cf-page-number ${slot === Math.floor(offset / pageSize) + 1 ? "is-current" : ""}`}
                  aria-label={`Page ${slot}`}
                  aria-current={slot === Math.floor(offset / pageSize) + 1 ? "page" : undefined}
                  onClick={() => onOffsetChange((slot - 1) * pageSize)}
                >{slot}</button>
              ) : <span key={`gap-${slot.gapAfter}`} className="cf-page-gap" aria-hidden="true">…</span>,
            )}
          </nav>
        )}
        <label className="cf-page-size">
          <span>Rows</span>
          <select
            className="cf-input cf-input--xs"
            aria-label="Rows per page"
            value={pageSize}
            onChange={e => onPageSizeChange(Number(e.target.value))}
          >
            {PAGE_SIZE_OPTIONS.map(size => <option key={size} value={size}>{size}</option>)}
          </select>
        </label>
      </footer>
    </div>
  );
}
