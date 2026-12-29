import { useEffect, useRef, useState } from "react";
import { DEFAULT_SUMMARY_VISIBILITY, SUMMARY_FIELD_DEFS, summaryPart, type SummaryVisibility } from "../summarySettings";
import { InfoHint } from "./InfoHint";
import { SummaryChip } from "./SummaryChip";

type Props = {
  visibility: SummaryVisibility;
  onChange: (next: SummaryVisibility) => void;
};

export function SummarySettings({ visibility, onChange }: Props) {
  const [open, setOpen] = useState(false);
  const count = SUMMARY_FIELD_DEFS.filter(({ id }) => visibility[id]).length;
  return (
    <>
      <div className="cf-kv-flat__row">
        <span className="cf-kv-flat__label cf-setting-info-label">
          Summary fields <InfoHint label="Summary fields" text={`Default: All ${SUMMARY_FIELD_DEFS.length} summary fields enabled.`} />
        </span>
        <span className="cf-kv-flat__value">
          <button type="button" className="cf-btn cf-btn--ghost cf-btn--sm" onClick={() => setOpen(true)}>
            Configure ({count}/{SUMMARY_FIELD_DEFS.length}) ›
          </button>
        </span>
      </div>
      {open && <SummaryDialog visibility={visibility} onChange={onChange} onClose={() => setOpen(false)} />}
    </>
  );
}

function SummaryDialog({ visibility, onChange, onClose }: Props & { onClose: () => void }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = dialogRef.current;
    dialog?.showModal();
    return () => { dialog?.close(); };
  }, []);
  return (
    <dialog
      ref={dialogRef}
      className="cf-modal cf-modal--wide cf-summary-settings-dialog"
      aria-labelledby="summary-settings-title"
      onCancel={e => { e.preventDefault(); onClose(); }}
      onClick={e => { if (e.target === dialogRef.current) onClose(); }}
    >
      <div className="cf-modal__head">
        <h3 id="summary-settings-title">Summary fields</h3>
        <button type="button" className="cf-btn cf-btn--ghost cf-btn--xs" onClick={onClose} aria-label="Close summary fields">✕</button>
      </div>
      <div className="cf-modal__body cf-summary-settings-body">
        <p className="cf-muted">Choose which chips appear in the inspector.</p>
        <div className="cf-summary-settings-grid" role="group" aria-label="Summary fields">
          {SUMMARY_FIELD_DEFS.map(field => (
            <label key={field.id} className="cf-summary-settings-option">
              <input
                type="checkbox"
                aria-label={field.label}
                checked={visibility[field.id]}
                onChange={e => onChange({ ...visibility, [field.id]: e.currentTarget.checked })}
              />
              <SummaryChip part={summaryPart(field.id, field.example)} />
            </label>
          ))}
        </div>
        <div className="cf-summary-settings-footer">
          <button type="button" className="cf-btn cf-btn--ghost cf-btn--sm" onClick={() => onChange(DEFAULT_SUMMARY_VISIBILITY)}>Reset</button>
          <button type="button" className="cf-btn cf-btn--primary cf-btn--sm" onClick={onClose}>Done</button>
        </div>
      </div>
    </dialog>
  );
}
