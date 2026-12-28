import { useEffect, useState } from "react";
import { useLocalStorageState } from "../../../hooks";
import { useBulkCollapse } from "./CollapsibleSection";
import { SmartViewer } from "./SmartViewer";
import { ToolParameters } from "./ToolParameters";

// Spacious tool definition card matching original ToolItem.vue & screenshot2.png.
export function ToolItem({
  id,
  name,
  description,
  params,
  index,
  standard,
  badgeText,
}: {
  id?: string;
  name: string;
  description?: string;
  params?: unknown;
  index: number;
  standard: string;
  badgeText?: string;
}) {
  const storageKey = `llmv:tool:${standard}:${id ?? name}`;
  const [open, setOpen] = useLocalStorageState<boolean>(storageKey, false);
  const [showRaw, setShowRaw] = useState(false);
  const bulk = useBulkCollapse();

  useEffect(() => {
    if (!bulk) return;
    setOpen(bulk.action === "expand");
  }, [bulk, setOpen]);

  return (
    <div className="llm-tool-card">
      <div className="llm-tool-card__head" onClick={() => setOpen((o) => !o)}>
        <span className={`cf-chevron ${open ? "" : "is-collapsed"}`}>▾</span>
        <span className="llm-tool-index">#{index + 1}</span>
        <code className="llm-tool-name">{name}</code>
        {badgeText && <span className="cf-chip">{badgeText}</span>}
        {description && (
          <span className="llm-tool-card__preview">{description}</span>
        )}
        {open && (
          <button
            type="button"
            className={`llm-micro-btn llm-tool-raw-btn ${showRaw ? "is-active" : ""}`}
            onClick={(e) => {
              e.stopPropagation();
              setShowRaw((r) => !r);
            }}
          >
            View Raw
          </button>
        )}
      </div>

      {open && (
        <div className="llm-tool-card__body">
          {showRaw ? (
            <SmartViewer
              text={JSON.stringify({ name, description, params }, null, 2)}
              defaultExpanded
            />
          ) : (
            <>
              {description && (
                <div className="llm-tool-card__desc">
                  <div className="llm-sub-label">DESCRIPTION</div>
                  <SmartViewer text={description} hideFormatBar />
                </div>
              )}
              {params !== undefined && (
                <div className="llm-tool-card__params">
                  <div className="llm-sub-label">PARAMETERS</div>
                  <ToolParameters schema={params} />
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
