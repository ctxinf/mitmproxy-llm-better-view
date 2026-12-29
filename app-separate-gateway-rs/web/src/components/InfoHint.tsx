import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import "./InfoHint.css";

/** A small setting description + default-value hint: mouse hover, keyboard focus, or tap. */
export function InfoHint({
  label,
  text,
  description,
  defaultValue,
}: {
  label: string;
  text?: string;
  description?: string;
  defaultValue?: string;
}) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const tooltip = useRef<HTMLSpanElement>(null);
  const closeTimer = useRef<number | undefined>(undefined);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [point, setPoint] = useState({ left: 0, top: 0 });
  const visible = !dismissed && (hovered || focused || pinned);

  function cancelClose() {
    window.clearTimeout(closeTimer.current);
  }

  function enter() {
    cancelClose();
    setHovered(true);
    setDismissed(false);
  }

  function leave() {
    cancelClose();
    // Leave enough time to move from the trigger onto the tooltip itself.
    closeTimer.current = window.setTimeout(() => setHovered(false), 120);
  }

  function dismiss() {
    setPinned(false);
    setDismissed(true);
  }

  useEffect(() => () => window.clearTimeout(closeTimer.current), []);

  useLayoutEffect(() => {
    if (!visible) return;
    function place() {
      if (!trigger.current || !tooltip.current) return;
      const anchor = trigger.current.getBoundingClientRect();
      const box = tooltip.current.getBoundingClientRect();
      const left = Math.max(8, Math.min(anchor.left, window.innerWidth - box.width - 8));
      const below = anchor.bottom + 4;
      const above = anchor.top - box.height - 4;
      const top = below + box.height <= window.innerHeight - 8 ? below : Math.max(8, above);
      setPoint({ left, top });
    }
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [visible, text, description, defaultValue]);

  useEffect(() => {
    if (!visible) return;
    function outside(event: PointerEvent) {
      const target = event.target;
      if (!(target instanceof Node) || trigger.current?.contains(target) || tooltip.current?.contains(target)) return;
      setPinned(false);
      setDismissed(true);
    }
    function escape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setPinned(false);
        setDismissed(true);
      }
    }
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [visible]);

  return (
    <>
      <button
        ref={trigger}
        type="button"
        className="cf-info-hint"
        aria-label={`Default value for ${label}`}
        aria-describedby={id}
        aria-expanded={visible}
        onPointerEnter={(event) => { if (event.pointerType !== "touch") enter(); }}
        onPointerLeave={(event) => { if (event.pointerType !== "touch") leave(); }}
        onFocus={() => { setFocused(true); setDismissed(false); }}
        onBlur={() => { setFocused(false); setPinned(false); }}
        onClick={() => {
          if (pinned) dismiss();
          else { setPinned(true); setDismissed(false); }
        }}
      >
        <span className="cf-info-hint__mark" aria-hidden="true">i</span>
      </button>
      {createPortal(
        <span
          ref={tooltip}
          id={id}
          role="tooltip"
          hidden={!visible}
          className="cf-info-tooltip"
          style={point}
          onPointerEnter={(event) => { if (event.pointerType !== "touch") enter(); }}
          onPointerLeave={(event) => { if (event.pointerType !== "touch") leave(); }}
        >
          {description && <span className="cf-info-tooltip__desc">{description}</span>}
          {defaultValue !== undefined ? (
            <span className="cf-info-tooltip__default">
              <span className="cf-info-tooltip__default-label">Default:</span>
              <code className="cf-info-tooltip__default-val">{defaultValue}</code>
            </span>
          ) : (
            text
          )}
        </span>,
        document.body,
      )}
    </>
  );
}
