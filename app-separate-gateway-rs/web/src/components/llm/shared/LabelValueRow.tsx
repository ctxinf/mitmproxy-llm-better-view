// Compact metadata key-value row; omits null/undefined/empty values.
export function LabelValueRow({
  label,
  value,
  mono = true,
}: {
  label: string;
  value: string | number | boolean | null | undefined;
  mono?: boolean;
}) {
  if (value === null || value === undefined || value === "") return null;
  return (
    <div className="llm-kv-row">
      <span className="llm-kv-row__label">{label}</span>
      <span className={`llm-kv-row__value ${mono ? "cf-mono" : ""}`}>{String(value)}</span>
    </div>
  );
}
