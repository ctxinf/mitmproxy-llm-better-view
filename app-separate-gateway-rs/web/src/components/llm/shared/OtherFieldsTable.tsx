export function stringifyField(value: unknown): string {
  if (value === null) return "null";
  if (value === undefined) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

function isSimpleScalar(value: unknown): boolean {
  return (
    value === null ||
    typeof value === "number" ||
    typeof value === "boolean" ||
    (typeof value === "string" && !value.includes("\n") && value.length <= 160)
  );
}

// Simple, clean display of extra fields without SmartViewer toolbars (prevents field loss).
export function OtherFieldsTable({
  record,
  excludedKeys,
}: {
  record: Record<string, unknown>;
  excludedKeys: Set<string>;
}) {
  const rows = Object.entries(record).filter(
    ([key, value]) => !excludedKeys.has(key) && value !== undefined,
  );

  if (rows.length === 0) return null;

  return (
    <div className="llm-other-list">
      {rows.map(([key, value]) => (
        <div key={key} className="llm-kv-row">
          <span className="llm-kv-row__label">{key}</span>
          {isSimpleScalar(value) ? (
            <span className="llm-kv-row__value cf-mono">{stringifyField(value)}</span>
          ) : (
            <pre className="llm-simple-pre">{stringifyField(value)}</pre>
          )}
        </div>
      ))}
    </div>
  );
}
