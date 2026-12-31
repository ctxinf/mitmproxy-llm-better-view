import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { CollapsibleSection } from "./CollapsibleSection";
import { useSessionStorageState } from "../../../hooks";
import { RoleBadge } from "./RoleBadge";

export interface MessageType {
  /** The visible badge label; normalized to a stable filter key. */
  label: string;
  role: string;
  call?: "call" | "output";
}

export function roleMessageType(role: string): MessageType {
  return { role, label: role };
}

function typeKey(type: MessageType) {
  return type.label.toLowerCase();
}

function TypeBadge({ type }: { type: MessageType }) {
  return type.call
    ? <span className={`llm-call-badge ${type.call === "output" ? "is-output" : ""}`}>{type.label.toUpperCase()}</span>
    : <RoleBadge role={type.role} label={type.label} />;
}

interface TypeCount {
  type: MessageType;
  key: string;
  count: number;
}

function TypeFilterDialog({ title, types, hidden, onToggle, onReset, onClose }: {
  title: string;
  types: TypeCount[];
  hidden: ReadonlySet<string>;
  onToggle: (key: string) => void;
  onReset: () => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => { dialog?.close(); };
  }, []);

  return (
    <dialog ref={ref} className="cf-modal llm-message-filter" aria-labelledby={titleId}
      onCancel={e => { e.preventDefault(); onClose(); }}
      onClick={e => { if (e.target === ref.current) onClose(); }}>
      <div className="cf-modal__head">
        <h3 id={titleId}>{title} · Filter message types</h3>
        <button type="button" className="cf-icon-btn cf-icon-btn--xs" aria-label="Close message filter" onClick={onClose}>✕</button>
      </div>
      <div className="cf-modal__body llm-message-filter__body">
        <div className="llm-message-filter__cards" role="group" aria-label="Message types">
          {types.map(({ type, key, count }) => {
            const enabled = !hidden.has(key);
            return (
              <button key={key} type="button" className={`llm-message-filter__card ${enabled ? "" : "is-off"}`}
                aria-pressed={enabled}
                title={`Click to ${enabled ? "hide" : "show"} ${type.label.toUpperCase()}`}
                onClick={() => onToggle(key)}>
                <TypeBadge type={type} />
                <span className="cf-tabular">[{count}]</span>
              </button>
            );
          })}
        </div>
        <div className="llm-message-filter__foot">
          <span className="cf-muted">Click a type to show or hide its messages.</span>
          <button type="button" className="cf-btn cf-btn--ghost cf-btn--xs" onClick={onReset}>Show all</button>
        </div>
      </div>
    </dialog>
  );
}

const EMPTY_HIDDEN_TYPES: string[] = [];

// Filter the presented top-level items, never the payload or the original indices.
// Session-local preferences survive inspector re-mounts while a stream is arriving.
export function MessageSection<T>({ title, storageKey, items, typeOf, renderItem, emptyText, variant }: {
  title: string;
  storageKey: string;
  items: readonly T[];
  typeOf: (item: T) => MessageType;
  renderItem: (item: T, index: number) => ReactNode;
  emptyText: string;
  variant?: "default" | "system";
}) {
  const [hiddenTypes, setHiddenTypes] = useSessionStorageState<string[]>(
    `llmv:message-filter:${storageKey}`, EMPTY_HIDDEN_TYPES,
  );
  const hidden = new Set(Array.isArray(hiddenTypes) ? hiddenTypes : EMPTY_HIDDEN_TYPES);
  const [dialogOpen, setDialogOpen] = useState(false);
  const entries = items.map((item, index) => ({ item, index, type: typeOf(item) }));
  const counts = new Map<string, TypeCount>();
  for (const { type } of entries) {
    const key = typeKey(type);
    const previous = counts.get(key);
    if (previous) previous.count++;
    else counts.set(key, { key, type, count: 1 });
  }
  const types = [...counts.values()];
  const visible = entries.filter(({ type }) => !hidden.has(typeKey(type)));
  const filtered = visible.length !== entries.length;
  const toggle = (key: string) => setHiddenTypes(previous => {
    const next = new Set(Array.isArray(previous) ? previous : EMPTY_HIDDEN_TYPES);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    return [...next];
  });

  return (
    <>
      <CollapsibleSection title={title} count={items.length} visibleCount={visible.length}
        storageKey={storageKey} defaultOpen variant={variant} enableBulkActions compactBulkActions
        headerActions={
          <button type="button"
            className={`cf-icon-btn cf-icon-btn--xs llm-section__icon llm-message-filter__trigger ${filtered ? "is-active" : ""}`}
            aria-label="Filter message types"
            aria-haspopup="dialog"
            aria-expanded={dialogOpen}
            title={filtered ? `Filter message types (${visible.length}/${items.length} visible)` : "Filter message types"}
            disabled={!items.length}
            onClick={() => setDialogOpen(true)}>
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <path d="M1.3 8c1.6-2.7 3.9-4.2 6.7-4.2S13.1 5.3 14.7 8C13.1 10.7 10.8 12.2 8 12.2S2.9 10.7 1.3 8Z" stroke="currentColor" strokeWidth="1.35" strokeLinejoin="round" />
              <circle cx="8" cy="8" r="2" stroke="currentColor" strokeWidth="1.35" />
            </svg>
          </button>
        }>
        {!visible.length
          ? <p className="cf-muted llm-empty-text">{items.length ? "All message types are hidden." : emptyText}</p>
          : visible.map(({ item, index }) => renderItem(item, index))}
      </CollapsibleSection>
      {dialogOpen && <TypeFilterDialog title={title} types={types} hidden={hidden}
        onToggle={toggle} onReset={() => setHiddenTypes(EMPTY_HIDDEN_TYPES)} onClose={() => setDialogOpen(false)} />}
    </>
  );
}
