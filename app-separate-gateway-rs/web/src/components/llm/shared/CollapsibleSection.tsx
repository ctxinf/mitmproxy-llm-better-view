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
  children,
}: {
  title: string;
  count?: number;
  defaultOpen?: boolean;
  storageKey?: string;
  variant?: "default" | "system" | "tools" | "error";
  enableBulkActions?: boolean;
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
        {typeof count === "number" && <span className="cf-count">{count}</span>}
        <div className="llm-section__spacer" />
        {enableBulkActions && (
          <div
            className="llm-section__bulk"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              className="cf-btn cf-btn--ghost cf-btn--xs"
              onClick={() => triggerBulk("expand")}
            >
              Expand all
            </button>
            <button
              type="button"
              className="cf-btn cf-btn--ghost cf-btn--xs"
              onClick={() => triggerBulk("collapse")}
            >
              Collapse all
            </button>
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
