import { useMemo, useState } from "react";
import { capturedRasterSrc, capturedImageReference } from "@/utils/format/capturedImage";

// Inline image preview with click-to-toggle full size.
export function ImageBlock({ url }: { url: string }) {
  const [expanded, setExpanded] = useState(false);
  const src = useMemo(() => capturedRasterSrc(url), [url]);
  if (!src) {
    return (
      <div className="llm-image-block llm-image-block--blocked">
        <span className="cf-muted">Image preview blocked</span>
        <code>{capturedImageReference(url)}</code>
      </div>
    );
  }

  return (
    <div className="llm-image-block">
      <img
        src={src}
        alt="Captured payload media"
        className={`llm-image-block__img ${expanded ? "is-expanded" : ""}`}
        onClick={() => setExpanded((e) => !e)}
      />
    </div>
  );
}
