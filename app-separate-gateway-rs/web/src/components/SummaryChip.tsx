import type { SummaryPart } from "../summarySettings";

/** The inspector and its display settings preview render exactly the same chip. */
export function SummaryChip({ part }: { part: SummaryPart }) {
  const isKey = part.id === "api_key";
  return (
    <span
      className={`cf-summary-field${isKey ? " cf-summary-key" : ""}`}
      data-summary-field={part.id}
      title={isKey ? "Masked API key" : undefined}
    >
      <span className="cf-summary-field__label">{part.label}</span>
      <span
        className={`cf-summary-field__value ${isKey || part.id === "model" ? "cf-mono" : "cf-tabular"}`}
        title={isKey ? undefined : part.title ?? String(part.value)}
      >
        {part.value}
        {part.sub && (
          <span
            className={`cf-summary-field__sub ${part.sub.tone ? `is-${part.sub.tone}` : ""}`}
            title={part.sub.title}
          >
            {" "}{part.sub.text}
          </span>
        )}
      </span>
    </span>
  );
}
