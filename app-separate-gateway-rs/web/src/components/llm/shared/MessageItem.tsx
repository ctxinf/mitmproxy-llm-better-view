import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type MutableRefObject,
  type ReactNode,
} from "react";
import { hashId } from "@/utils/id/hashId";
import { copyText, useSessionStorageState } from "../../../hooks";
import { useBulkCollapse } from "./CollapsibleSection";
import { RoleBadge } from "./RoleBadge";
import { SmartViewer } from "./SmartViewer";

interface MessageHeaderSlot {
  slotEl: HTMLDivElement | null;
  claimedBy: MutableRefObject<string | null>;
}

const MessageHeaderSlotContext = createContext<MessageHeaderSlot | null>(null);

export function useMessageHeaderSlot() {
  return useContext(MessageHeaderSlotContext);
}

// Collapsible message item matching original MessageItem.vue:
// #index before role badge, flat left-accent border, merged format slot in header, icon copy button.
export function MessageItem({
  id,
  role,
  index,
  count,
  dataForRaw,
  storagePrefix = "msg",
  headerExtra,
  defaultOpen = true,
  children,
}: {
  id?: string;
  role: string;
  index: string;
  count?: number;
  dataForRaw?: unknown;
  storagePrefix?: string;
  headerExtra?: ReactNode;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  const stableId = id || `${storagePrefix}-${index}-${hashId(`${role}-${index}-${count ?? 0}`)}`;
  const [open, setOpen] = useSessionStorageState<boolean>(
    `llmv:${storagePrefix}:${stableId}`,
    defaultOpen,
  );
  const [showRaw, setShowRaw] = useState(false);
  const [slotEl, setSlotEl] = useState<HTMLDivElement | null>(null);
  const claimedBy = useRef<string | null>(null);
  const bulk = useBulkCollapse();

  useEffect(() => {
    if (!bulk) return;
    setOpen(bulk.action === "expand");
  }, [bulk, setOpen]);

  const roleKey = role.toLowerCase();
  const borderRole =
    roleKey === "system" || roleKey === "developer"
      ? "system"
      : roleKey === "user"
        ? "user"
        : roleKey === "assistant" || roleKey === "model"
          ? "assistant"
          : roleKey === "tool" || roleKey === "function"
            ? "tool"
            : "default";

  const rawJson = dataForRaw !== undefined ? JSON.stringify(dataForRaw, null, 2) : "";

  return (
    <MessageHeaderSlotContext.Provider value={{ slotEl, claimedBy }}>
      <article className={`llm-msg llm-msg--${borderRole}`} data-nav-msg={index}>
        <div className="llm-msg__head" onClick={() => setOpen((o) => !o)}>
          <span className={`cf-chevron ${open ? "" : "is-collapsed"}`}>▾</span>
          <span className="llm-msg__index">#{index}</span>
          <RoleBadge role={role} />
          {typeof count === "number" && count > 0 && (
            <span className="llm-msg__count">{count}</span>
          )}
          {headerExtra}

          <div className="llm-section__spacer" />

          <div
            className="llm-msg__actions"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Portal target for primary SmartViewer format tabs (MD|JSON|XML); hidden when View Raw is active */}
            {!showRaw && <div ref={setSlotEl} className="llm-msg__format-slot" />}

            {dataForRaw !== undefined && (
              <button
                type="button"
                className={`llm-micro-btn ${showRaw ? "is-active" : ""}`}
                onClick={() => {
                  setOpen(true);
                  setShowRaw((r) => !r);
                }}
              >
                View Raw
              </button>
            )}
            {dataForRaw !== undefined && (
              <button
                type="button"
                className="llm-icon-action"
                title="Copy message JSON"
                aria-label="Copy message JSON"
                onClick={() => copyText(rawJson)}
              >
                <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                  <rect
                    x="5.25"
                    y="5.25"
                    width="8.5"
                    height="8.5"
                    rx="1.5"
                    stroke="currentColor"
                    strokeWidth="1.35"
                  />
                  <path
                    d="M10.75 5.25V3.5a1.25 1.25 0 0 0-1.25-1.25H3.5A1.25 1.25 0 0 0 2.25 3.5v6a1.25 1.25 0 0 0 1.25 1.25h1.75"
                    stroke="currentColor"
                    strokeWidth="1.35"
                  />
                </svg>
              </button>
            )}
          </div>
        </div>

        {open && (
          <div className="llm-msg__body">
            {showRaw ? <SmartViewer text={rawJson} defaultExpanded hideFormatBar /> : children}
          </div>
        )}
      </article>
    </MessageHeaderSlotContext.Provider>
  );
}
