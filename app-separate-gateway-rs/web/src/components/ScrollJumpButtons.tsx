import { useEffect, useState, type RefObject } from "react";
import { computeScrollJumpState } from "../scrollJump";

export function ScrollJumpButtons({
  scrollRef,
  watchKey,
}: {
  scrollRef: RefObject<HTMLDivElement | null>;
  watchKey: string;
}) {
  const [hasScroll, setHasScroll] = useState(false);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) {
      setHasScroll(false);
      setVisible(false);
      return;
    }

    const update = () => {
      const state = computeScrollJumpState(el.scrollTop, el.scrollHeight, el.clientHeight);
      setHasScroll(state.hasScroll);
      setVisible(state.showButtons);
    };

    update();
    el.addEventListener("scroll", update, { passive: true });

    const ro = new ResizeObserver(update);
    ro.observe(el);
    if (el.firstElementChild) {
      ro.observe(el.firstElementChild);
    }

    const mo = new MutationObserver(update);
    mo.observe(el, { childList: true, subtree: true, attributes: true });

    return () => {
      el.removeEventListener("scroll", update);
      ro.disconnect();
      mo.disconnect();
    };
  }, [scrollRef, watchKey]);

  if (!hasScroll) return null;

  const scrollToTop = () => {
    scrollRef.current?.scrollTo({ top: 0, behavior: "smooth" });
  };

  const scrollToBottom = () => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  };

  return (
    <div
      className={`cf-scroll-jump ${visible ? "is-visible" : ""}`}
      role="group"
      aria-label="Scroll to top or bottom"
      aria-hidden={!visible}
    >
      <button
        type="button"
        className="cf-scroll-jump__btn"
        title="Go to top"
        aria-label="Go to top"
        tabIndex={visible ? 0 : -1}
        onClick={scrollToTop}
      >
        <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path
            d="M3.5 3.25h9M8 13V5.5m0 0-3 3m3-3 3 3"
            stroke="currentColor"
            strokeWidth="1.45"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </button>
      <button
        type="button"
        className="cf-scroll-jump__btn"
        title="Go to bottom"
        aria-label="Go to bottom"
        tabIndex={visible ? 0 : -1}
        onClick={scrollToBottom}
      >
        <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path
            d="M3.5 12.75h9M8 3v7.5m0 0-3-3m3 3 3-3"
            stroke="currentColor"
            strokeWidth="1.45"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </button>
    </div>
  );
}
