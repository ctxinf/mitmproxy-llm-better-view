// Client tool badge extracted from User-Agent (substring before "/").
// Structured as a dedicated component so automatic client-specific icons can be added later.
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
  if (!name) return null;

  return (
    <span className="cf-client-badge" title={userAgent || `Client: ${name}`}>
      {name}
    </span>
  );
}
