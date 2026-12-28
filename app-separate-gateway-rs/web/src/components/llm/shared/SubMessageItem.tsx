import { useEffect, type ReactNode } from "react";
import { useSessionStorageState } from "../../../hooks";
import { useBulkCollapse } from "./CollapsibleSection";
import { RoleBadge } from "./RoleBadge";

// Collapsible sub-message block (TEXT, THINKING, IMAGE, TOOL_USE, TOOL_RESULT, etc.).
export function SubMessageItem({
  id,
  index,
  badgeType,
  badgeText,
  storagePrefix = "submsg",
  headerExtra,
  defaultOpen = true,
  children,
}: {
  id: string;
  index: string;
  badgeType: string;
  badgeText: string;
  storagePrefix?: string;
  headerExtra?: ReactNode;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useSessionStorageState<boolean>(
    `llmv:${storagePrefix}:${id}`,
    defaultOpen,
  );
  const bulk = useBulkCollapse();

  useEffect(() => {
    if (!bulk) return;
    setOpen(bulk.action === "expand");
  }, [bulk, setOpen]);

  return (
    <div className={`llm-submsg llm-submsg--${badgeType}`}>
      <div className="llm-submsg__head" onClick={() => setOpen((o) => !o)}>
        <span className={`cf-chevron ${open ? "" : "is-collapsed"}`}>▾</span>
        <RoleBadge role={badgeType} label={badgeText} />
        <span className="llm-submsg__index">#{index}</span>
        {headerExtra && (
          <div className="llm-submsg__extra" onClick={(e) => e.stopPropagation()}>
            {headerExtra}
          </div>
        )}
      </div>
      {open && <div className="llm-submsg__body">{children}</div>}
    </div>
  );
}
