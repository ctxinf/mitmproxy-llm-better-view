import { useEffect, useMemo, useState, type RefObject } from "react";

interface NavEntry {
  index: string;
  el: HTMLElement;
}

type PageSlot = { kind: "item"; pos: number; label: string } | { kind: "gap"; key: string };

function buildWindowedSlots(entries: NavEntry[], curPos: number): PageSlot[] {
  const n = entries.length;
  if (n <= 20) {
    return entries.map((e, i) => ({ kind: "item", pos: i, label: `#${e.index}` }));
  }

  const keep = new Set<number>();
  keep.add(0);
  keep.add(n - 1);
  for (let d = -5; d <= 5; d++) {
    const p = curPos + d;
    if (p >= 0 && p < n) keep.add(p);
  }

  const sorted = [...keep].sort((a, b) => a - b);
  const slots: PageSlot[] = [];
  for (let i = 0; i < sorted.length; i++) {
    const pos = sorted[i];
    if (i > 0 && pos - sorted[i - 1] > 1) {
      slots.push({ kind: "gap", key: `gap-${sorted[i - 1]}-${pos}` });
    }
    slots.push({ kind: "item", pos, label: `#${entries[pos].index}` });
  }
  return slots;
}

export function FloatingMessageNav({ watchKey, contentRef, scrollRef }: {
  watchKey: string;
  contentRef: RefObject<HTMLDivElement | null>;
  scrollRef?: RefObject<HTMLDivElement | null>;
}) {
  const [visible, setVisible] = useState(false);
  const [entries, setEntries] = useState<NavEntry[]>([]);
  const [curPos, setCurPos] = useState(0);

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

  const slots = useMemo(() => buildWindowedSlots(entries, curPos), [entries, curPos]);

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
      <div className="cf-float-nav__list">
        {slots.map((slot) =>
          slot.kind === "gap" ? (
            <span key={slot.key} className="cf-float-nav__gap" aria-hidden="true">
              ···
            </span>
          ) : (
            <button
              key={slot.pos}
              type="button"
              className={`cf-float-nav__item ${slot.pos === curPos ? "is-active" : ""}`}
              onClick={() =>
                entries[slot.pos]?.el.scrollIntoView({ behavior: "smooth", block: "start" })
              }
            >
              {slot.label}
            </button>
          ),
        )}
      </div>
    </nav>
  );
}
