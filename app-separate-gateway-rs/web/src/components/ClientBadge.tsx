import { useState } from "react";
import { clientIcon } from "../clientIcons";

export function parseClientName(value?: string): string {
  if (!value) return "";
  const trimmed = value.trim();
  if (!trimmed) return "";
  const slash = trimmed.indexOf("/");
  if (slash > 0) return trimmed.slice(0, slash).trim();
  return trimmed.split(/\s+/)[0] ?? "";
}

export function ClientBadge({
  client,
  userAgent,
}: {
  client?: string;
  userAgent?: string;
}) {
  const name = parseClientName(client || userAgent);
  const icon = clientIcon(name);
  const [failedSrc, setFailedSrc] = useState<string | undefined>();
  if (!name) return null;

  const title = `Client: ${icon?.label ?? name}${userAgent ? ` (${userAgent})` : ""}`;
  if (icon && failedSrc !== icon.src) {
    return (
      <span className="cf-client-icon" role="img" title={title} aria-label={icon.label}>
        <img src={icon.src} alt="" width={15} height={15} onError={() => setFailedSrc(icon.src)} />
      </span>
    );
  }
  // Unknown client, or unavailable image: keep the original text badge.
  return (
    <span className="cf-client-badge" title={title}>
      {name}
    </span>
  );
}
