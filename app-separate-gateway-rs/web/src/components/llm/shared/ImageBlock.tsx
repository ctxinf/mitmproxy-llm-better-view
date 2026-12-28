import { useState } from "react";

// Inline image preview with click-to-toggle full size.
export function ImageBlock({ url }: { url: string }) {
  const [expanded, setExpanded] = useState(false);

  return (
    <div className="llm-image-block">
      <img
        src={url}
        alt="Captured payload media"
        className={`llm-image-block__img ${expanded ? "is-expanded" : ""}`}
        onClick={() => setExpanded((e) => !e)}
      />
    </div>
  );
}
