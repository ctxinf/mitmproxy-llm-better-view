export function Switch({
  checked,
  onChange,
  disabled = false,
  label,
  ariaLabel,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  label?: string;
  ariaLabel?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel || label}
      disabled={disabled}
      className={`cf-switch ${checked ? "is-on" : ""}`}
      onClick={() => onChange(!checked)}
    >
      <span className="cf-switch__track" aria-hidden="true">
        <span className="cf-switch__thumb" />
      </span>
      {label && <span className="cf-switch__label">{label}</span>}
    </button>
  );
}
