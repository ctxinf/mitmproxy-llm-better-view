import { useState, type ReactNode } from "react";

// Lightweight collapsible disclosure panel. Use minimal=true for reasoning blocks (borderless native details + left accent).
export function BetterDetails({
  title,
  defaultOpen = false,
  minimal = false,
  children,
}: {
  title: string;
  defaultOpen?: boolean;
  minimal?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);

  if (minimal) {
    return (
      <details className="llm-reasoning-details" open={defaultOpen}>
        <summary className="llm-reasoning-details__summary">{title}</summary>
        <div className="llm-reasoning-details__body">{children}</div>
      </details>
    );
  }

  return (
    <div className="llm-details">
      <button
        type="button"
        className="llm-details__summary"
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
      >
        <span className={`cf-chevron ${open ? "" : "is-collapsed"}`}>▾</span>
        <span>{title}</span>
      </button>
      {open && <div className="llm-details__body">{children}</div>}
    </div>
  );
}
