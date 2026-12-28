import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Marked } from "marked";
import { detectContentFormat, type ContentFormat } from "@/utils/format/formatContent";
import {
  escapeHtmlLiteral,
  unknownTagLiteralExtensions,
} from "@/utils/format/markdownUnknownTagExtension";
import { hashId } from "@/utils/id/hashId";
import { copyText, useSessionStorageState } from "../../../hooks";
import { useMessageHeaderSlot } from "./MessageItem";

const markdownParser = new Marked({
  gfm: true,
  breaks: true,
  renderer: {
    html(token) {
      return escapeHtmlLiteral(token.text);
    },
  },
  extensions: unknownTagLiteralExtensions,
});

function formatJsonText(text: string): string {
  try {
    return JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    return text;
  }
}

// Replicates original SmartViewer.vue:
// - Merges MD|JSON|XML|RAW switcher into parent MessageItem header when inside one (zero double border)
// - Floating hover icon buttons for Expand, Wrap, Copy (top-right of content body)
// - Scroll-height detection using min(50vh, 400px) threshold
export function SmartViewer({
  text,
  defaultExpanded = false,
  hideFormatBar = false,
}: {
  text: string;
  defaultExpanded?: boolean;
  hideFormatBar?: boolean;
}) {
  const viewerId = useId();
  const headerSlot = useMessageHeaderSlot();
  const scrollRef = useRef<HTMLDivElement>(null);

  const detected = useMemo<ContentFormat>(() => detectContentFormat(text), [text]);
  const [manualFormat, setManualFormat] = useState<ContentFormat | null>(null);
  const format: ContentFormat = manualFormat ?? detected;
  const [wrap, setWrap] = useState(true);
  const [copied, setCopied] = useState(false);
  const [needsExpansion, setNeedsExpansion] = useState(false);

  const storageKey = useMemo(
    () => `llmv:smart-expand:${hashId(`${text.length}:${text.slice(0, 64)}`)}`,
    [text],
  );
  const [expanded, setExpanded] = useSessionStorageState<boolean>(storageKey, defaultExpanded);

  // Claim parent MessageItem header slot if available so format tabs sit in the message header
  const [useHeaderSlot, setUseHeaderSlot] = useState(false);
  useLayoutEffect(() => {
    if (hideFormatBar || !headerSlot?.slotEl) {
      setUseHeaderSlot(false);
      return;
    }
    if (!headerSlot.claimedBy.current || headerSlot.claimedBy.current === viewerId) {
      headerSlot.claimedBy.current = viewerId;
      setUseHeaderSlot(true);
    }
    return () => {
      if (headerSlot.claimedBy.current === viewerId) {
        headerSlot.claimedBy.current = null;
      }
    };
  }, [headerSlot, viewerId, hideFormatBar]);

  const renderedHtml = useMemo(() => {
    if (format !== "markdown") return "";
    try {
      return markdownParser.parse(text) as string;
    } catch {
      return escapeHtmlLiteral(text);
    }
  }, [format, text]);

  const formattedJson = useMemo(
    () => (format === "json" ? formatJsonText(text) : ""),
    [format, text],
  );

  // Measure real scrollHeight against min(50vh, 400px) just like original SmartViewer.vue
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const measure = () => {
      const threshold = Math.min(window.innerHeight * 0.5, 400);
      setNeedsExpansion(el.scrollHeight > threshold + 12);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [text, format, wrap]);

  const handleCopy = () => {
    copyText(text);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1200);
  };

  const toggleFormat = (fmt: ContentFormat) => {
    if (manualFormat === fmt) {
      setManualFormat(null);
    } else if (manualFormat === null && detected === fmt) {
      setManualFormat("text");
    } else {
      setManualFormat(fmt);
    }
  };

  const formatButtons = (
    <div className="llm-format-tabs" role="group" aria-label="Content format">
      {(["markdown", "json", "xml"] as const).map((fmt) => (
        <button
          key={fmt}
          type="button"
          className={`llm-format-tab ${format === fmt ? "is-active" : ""}`}
          title={
            format === fmt
              ? `Click to cancel ${fmt.toUpperCase()} view`
              : `Render as ${fmt.toUpperCase()}`
          }
          onClick={() => toggleFormat(fmt)}
        >
          {fmt === "markdown" ? "MD" : fmt.toUpperCase()}
        </button>
      ))}
    </div>
  );

  const inScrollMode = needsExpansion && !expanded;

  return (
    <div className={`llm-smart-viewer ${useHeaderSlot || hideFormatBar ? "is-flat" : ""}`}>
      {!hideFormatBar &&
        (useHeaderSlot && headerSlot?.slotEl
          ? createPortal(formatButtons, headerSlot.slotEl)
          : <div className="llm-smart-viewer__bar">{formatButtons}</div>)}

      <div className="llm-smart-viewer__body">
        {/* Original SmartViewer floating hover icon buttons: Expand, Wrap, Copy */}
        <div className="llm-floating-actions">
          {needsExpansion && (
            <button
              type="button"
              className={`llm-float-btn ${expanded ? "is-active" : ""}`}
              title={expanded ? "Collapse view" : "Expand full height"}
              aria-label={expanded ? "Collapse view" : "Expand full height"}
              onClick={() => setExpanded((e) => !e)}
            >
              {expanded ? (
                <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                  <path
                    d="M5 10.5 8 7.5l3 3M5 5.5 8 2.5l3 3"
                    stroke="currentColor"
                    strokeWidth="1.4"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              ) : (
                <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                  <path
                    d="M5 5.5 8 8.5l3-3M5 10.5 8 13.5l3-3"
                    stroke="currentColor"
                    strokeWidth="1.4"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              )}
            </button>
          )}

          {format !== "markdown" && (
            <button
              type="button"
              className={`llm-float-btn ${!wrap ? "is-active" : ""}`}
              title={wrap ? "Disable line wrap" : "Enable line wrap"}
              aria-label="Toggle line wrap"
              onClick={() => setWrap((w) => !w)}
            >
              <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <path
                  d="M2.5 4h11M2.5 8h8.5a2 2 0 1 1 0 4H8.5m0 0 1.75-1.75M8.5 12l1.75 1.75M2.5 12h3"
                  stroke="currentColor"
                  strokeWidth="1.35"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </button>
          )}

          <button
            type="button"
            className={`llm-float-btn ${copied ? "is-active" : ""}`}
            title={copied ? "Copied" : "Copy content"}
            aria-label="Copy content"
            onClick={handleCopy}
          >
            {copied ? (
              <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <path
                  d="M3.5 8.5 6.5 11.5 12.5 4.5"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            ) : (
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
            )}
          </button>
        </div>

        <div
          ref={scrollRef}
          className={`llm-smart-viewer__content ${inScrollMode ? "is-scroll-mode" : ""}`}
        >
          {format === "markdown" ? (
            <div
              className="llm-prose"
              dangerouslySetInnerHTML={{ __html: renderedHtml }}
            />
          ) : format === "json" ? (
            <pre className={`llm-code-pre ${wrap ? "is-wrap" : ""}`}>{formattedJson}</pre>
          ) : (
            <pre className={`llm-code-pre ${wrap ? "is-wrap" : ""}`}>{text}</pre>
          )}
        </div>
      </div>
    </div>
  );
}
