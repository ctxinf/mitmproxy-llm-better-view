import { createContext, useContext, useState, type ReactNode } from "react";
import { useLocalStorageState } from "../../../hooks";

export interface BulkCollapseSignal {
  action: "expand" | "collapse";
  version: number;
}

const BulkCollapseContext = createContext<BulkCollapseSignal | null>(null);

export function useBulkCollapse() {
  return useContext(BulkCollapseContext);
}

// Collapsible section with localStorage state persistence and optional bulk expand/collapse.
export function CollapsibleSection({
  title,
  count,
  defaultOpen = true,
  storageKey,
  variant = "default",
  enableBulkActions = false,
  compactBulkActions = false,
  headerActions,
  visibleCount,
  children,
}: {
  title: string;
  count?: number;
  defaultOpen?: boolean;
  storageKey?: string;
  variant?: "default" | "system" | "tools" | "error";
  enableBulkActions?: boolean;
  compactBulkActions?: boolean;
  headerActions?: ReactNode;
  visibleCount?: number;
  children: ReactNode;
}) {
  const key = storageKey ? `llmv:section:${storageKey}` : `llmv:section:${title}`;
  const [open, setOpen] = useLocalStorageState<boolean>(key, defaultOpen);
  const [bulkSignal, setBulkSignal] = useState<BulkCollapseSignal | null>(null);

  const triggerBulk = (action: "expand" | "collapse") => {
    setOpen(true);
    setBulkSignal((prev) => ({ action, version: (prev?.version ?? 0) + 1 }));
  };

  return (
    <section className={`llm-section llm-section--${variant}`} data-nav-section={title}>
      <div className="llm-section__head" onClick={() => setOpen((prev) => !prev)}>
        <span className={`cf-chevron ${open ? "" : "is-collapsed"}`}>▾</span>
        <h3 className="llm-section__title">{title}</h3>
        {typeof count === "number" && (
          <span className="cf-count" title={visibleCount !== undefined && visibleCount !== count ? `${visibleCount} of ${count} visible` : undefined}>
            {visibleCount !== undefined && visibleCount !== count ? `${visibleCount}/${count}` : count}
          </span>
        )}
        <div className="llm-section__spacer" />
        {(enableBulkActions || headerActions) && (
          <div
            className="llm-section__bulk"
            onClick={(e) => e.stopPropagation()}
          >
            {enableBulkActions && (["expand", "collapse"] as const).map(action => (
              <button
                key={action}
                type="button"
                className={compactBulkActions ? "cf-icon-btn cf-icon-btn--xs llm-section__icon" : "cf-btn cf-btn--ghost cf-btn--xs"}
                title={action === "expand" ? "Expand all" : "Collapse all"}
                aria-label={action === "expand" ? "Expand all" : "Collapse all"}
                onClick={() => triggerBulk(action)}
              >
                {compactBulkActions ? (
                  <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                    <path d={action === "expand" ? "m5 5 3-3 3 3m-6 6 3 3 3-3" : "m5 2 3 3 3-3m-6 12 3-3 3 3"}
                      stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                    <path d="M3 8h10" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
                  </svg>
                ) : action === "expand" ? "Expand all" : "Collapse all"}
              </button>
            ))}
            {headerActions}
          </div>
        )}
      </div>

      {open && (
        <BulkCollapseContext.Provider value={bulkSignal}>
          <div className="llm-section__body">{children}</div>
        </BulkCollapseContext.Provider>
      )}
    </section>
  );
}
