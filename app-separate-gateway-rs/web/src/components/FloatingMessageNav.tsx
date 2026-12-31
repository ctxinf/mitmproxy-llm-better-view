import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";

interface NavEntry {
  index: string;
  el: HTMLElement;
}

export function FloatingMessageNav({ watchKey, contentRef, scrollRef }: {
  watchKey: string;
  contentRef: RefObject<HTMLDivElement | null>;
  scrollRef?: RefObject<HTMLDivElement | null>;
}) {
  const [visible, setVisible] = useState(false);
  const [entries, setEntries] = useState<NavEntry[]>([]);
  const [curPos, setCurPos] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const collect = () => {
      const stage = contentRef.current;
      if (!stage) {
        setEntries([]);
        return;
      }
      const nodes = Array.from(stage.querySelectorAll<HTMLElement>("[data-nav-msg]"));
      const next = nodes.map(el => ({ index: el.dataset.navMsg || "", el }));
      setEntries(prev => prev.length === next.length &&
        prev.every((entry, i) => entry.el === next[i].el && entry.index === next[i].index)
        ? prev : next);
    };

    collect();
    const stage = contentRef.current;
    if (!stage) return;
    const mo = new MutationObserver(collect);
    mo.observe(stage, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-nav-msg"] });
    return () => mo.disconnect();
  }, [watchKey, contentRef]);

  useEffect(() => {
    const scroller = scrollRef?.current ?? contentRef.current;
    if (!scroller) {
      setVisible(false);
      return;
    }

    const onScroll = () => {
      const scrolled = scroller.scrollTop > 180 || window.scrollY > 180;
      setVisible(scrolled);
      if (entries.length === 0) return;
      const anchorY = Math.max(scroller.getBoundingClientRect().top, 0) + 80;
      let best = 0;
      for (let i = 0; i < entries.length; i++) {
        const rect = entries[i].el.getBoundingClientRect();
        if (rect.top <= anchorY) {
          best = i;
        } else {
          break;
        }
      }
      setCurPos(best);
    };

    onScroll();
    scroller.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      scroller.removeEventListener("scroll", onScroll);
      window.removeEventListener("scroll", onScroll);
    };
  }, [entries, contentRef, scrollRef, watchKey]);

  // Keep the current message in view without scrolling the inspector itself.
  // Users can independently scroll the complete index to jump to distant messages.
  useLayoutEffect(() => {
    const list = listRef.current;
    const active = list?.querySelector<HTMLElement>(".is-active");
    if (!list || !active) return;
    const reveal = () => {
      const bounds = list.getBoundingClientRect();
      const item = active.getBoundingClientRect();
      const margin = Math.min(item.height * 2, bounds.height * 0.2);
      if (item.top < bounds.top + margin || item.bottom > bounds.bottom - margin) {
        list.scrollTop += item.top - bounds.top - (bounds.height - item.height) / 2;
      }
    };
    reveal();
    const ro = new ResizeObserver(reveal);
    ro.observe(list);
    return () => ro.disconnect();
  }, [curPos, entries, watchKey]);

  const labelWidth = useMemo(
    () => entries.reduce((width, e) => Math.max(width, e.index.length + 1), 2),
    [entries],
  );

  if (entries.length < 2) return null;

  const scrollToMessagesTop = () => {
    const sec =
      contentRef.current?.querySelector<HTMLElement>('[data-nav-section="Messages"]') ||
      contentRef.current?.querySelector<HTMLElement>('[data-nav-section="Contents"]') ||
      contentRef.current?.querySelector<HTMLElement>('[data-nav-section="Input"]') ||
      contentRef.current?.querySelector<HTMLElement>('[data-nav-section="Output"]') ||
      entries[0]?.el;
    sec?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  return (
    <nav className={`cf-float-nav ${visible ? "" : "is-inactive"}`}
      aria-label="Message quick jump"
      style={{ width: `max(24px, calc(${labelWidth}ch + 6px))` }}>
      <button
        type="button"
        className="cf-float-nav__head"
        title={`Messages (${entries.length}) · Jump to section top`}
        aria-label={`Jump to Messages section (${entries.length})`}
        onClick={scrollToMessagesTop}
      >
        <span aria-hidden="true">↑</span>
      </button>
      <div className="cf-float-nav__list" ref={listRef}>
        {entries.map((entry, pos) => (
          <button
            key={pos}
            type="button"
            className={`cf-float-nav__item ${pos === curPos ? "is-active" : ""}`}
            aria-current={pos === curPos ? "true" : undefined}
            onClick={() => entry.el.scrollIntoView({ behavior: "smooth", block: "start" })}
          >
            #{entry.index}
          </button>
        ))}
      </div>
    </nav>
  );
}
