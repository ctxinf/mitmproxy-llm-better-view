import { useEffect, useRef, useState } from "react";
import {
  DEFAULT_SUMMARY_VISIBILITY,
  defaultSummaryFieldEnabled,
  sizeSummaryPart,
  priceSummaryPart,
  SUMMARY_FIELD_DEFS,
  summaryPart,
  type SummaryFieldId,
  type SummaryVisibility,
} from "../summarySettings";
import { InfoHint } from "./InfoHint";
import { ProviderIcon } from "./ProviderIcon";
import { SummaryChip } from "./SummaryChip";

type Props = {
  visibility: SummaryVisibility;
  onChange: (next: SummaryVisibility) => void;
};

// Positional order matching FlowInspector's summary bar:
// model -> effort -> stream -> tokens -> price -> request counts -> response counts/status -> sse -> size -> api_key (right-aligned)
const INSPECTOR_FIELD_ORDER: SummaryFieldId[] = [
  "model",
  "effort",
  "stream",
  "tokens",
  "price",
  "messages",
  "inputs",
  "contents",
  "tools",
  "choices",
  "outputs",
  "blocks",
  "candidates",
  "finish",
  "status",
  "stop_reason",
  "sse_events",
  "size",
  "api_key",
];

const FIELD_MAP = new Map(SUMMARY_FIELD_DEFS.map((field) => [field.id, field]));
const disabledFields = SUMMARY_FIELD_DEFS.filter(field => !defaultSummaryFieldEnabled(field.id));

export function SummarySettings({ visibility, onChange }: Props) {
  const [open, setOpen] = useState(false);
  const count = SUMMARY_FIELD_DEFS.filter(({ id }) => visibility[id]).length;
  return (
    <>
      <div className="cf-kv-flat__row">
        <span className="cf-kv-flat__label cf-setting-info-label">
          Inspector summary chips
          <InfoHint
            label="Inspector summary chips"
            description="Choose which metadata chips (model, effort, stream flag, tokens with cache hit %, message/tool counts, finish status, SSE events, request/response body sizes, reported price, masked API key) appear in the flow inspector header bar."
            defaultValue={`${SUMMARY_FIELD_DEFS.length - disabledFields.length}/${SUMMARY_FIELD_DEFS.length} fields enabled (${disabledFields.map(field => field.label).join(", ")} off)`}
          />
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

  const renderToggleChip = (id: SummaryFieldId) => {
    const field = FIELD_MAP.get(id)!;
    const checked = visibility[id];
    const isKey = id === "api_key";
    return (
      <label
        key={id}
        className={`cf-summary-chip-toggle ${checked ? "is-on" : "is-off"} ${isKey ? "cf-summary-key" : ""}`}
        title={checked ? `Click to hide ${field.label}` : `Click to show ${field.label}`}
      >
        <input
          type="checkbox"
          className="cf-sr-only"
          aria-label={field.label}
          checked={checked}
          onChange={(e) => onChange({ ...visibility, [id]: e.currentTarget.checked })}
        />
        <SummaryChip
          part={
            field.id === "tokens"
              ? summaryPart(field.id, field.example, {
                  text: "(68%)",
                  title: "Cache hit rate: 68%",
                  tone: "good",
                })
              : field.id === "size"
                ? sizeSummaryPart(12698, 3277)
                : field.id === "price"
                  ? priceSummaryPart(0.001234)
                  : summaryPart(field.id, field.example)
          }
        />
      </label>
    );
  };

  return (
    <dialog
      ref={dialogRef}
      className="cf-modal cf-summary-settings-dialog"
      aria-labelledby="summary-settings-title"
      onCancel={e => { e.preventDefault(); onClose(); }}
      onClick={e => { if (e.target === dialogRef.current) onClose(); }}
    >
      <div className="cf-modal__head">
        <h3 id="summary-settings-title">Inspector summary chips</h3>
        <button type="button" className="cf-btn cf-btn--ghost cf-btn--xs" onClick={onClose} aria-label="Close summary fields">✕</button>
      </div>
      <div className="cf-modal__body cf-summary-settings-body">
        <p className="cf-muted">Click any chip directly to show or hide it in the inspector header.</p>

        <div className="cf-summary-preview-inspector" role="group" aria-label="Summary fields">
          <div className="cf-inspector__head cf-summary-preview-head">
            <div className="cf-inspector__title-row" aria-hidden="true">
              <span className="cf-inspector__host-icon">
                <ProviderIcon standard="openai" size={16} />
              </span>
              <div className="cf-inspector__endpoint">
                <span className="cf-method cf-method--lg">POST</span>
                <span className="cf-inspector__path">https://openrouter.ai/api/v1/chat/completions</span>
              </div>
              <span className="cf-tabular cf-inspector__dur">2.42s</span>
              <span className="cf-status-pill is-good">200</span>
              <div className="cf-inspector__title-actions">
                <span className="cf-protocol-card cf-summary-preview-del">
                  <span className="cf-caret">▾</span>
                  <ProviderIcon standard="openai" size={13} />
                  <span>OpenAI Chat</span>
                </span>
                <span className="cf-icon-btn cf-icon-btn--xs cf-summary-preview-del">
                  <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor">
                    <circle cx="8" cy="3.5" r="1.25" />
                    <circle cx="8" cy="8" r="1.25" />
                    <circle cx="8" cy="12.5" r="1.25" />
                  </svg>
                </span>
              </div>
            </div>

            <div className="cf-inspector__summary">
              <span className="cf-tabular cf-inspector__ts" aria-hidden="true">2026-12-29 20:06:26</span>
              <span className="cf-inspector__sep" aria-hidden="true" />
              {INSPECTOR_FIELD_ORDER.map(renderToggleChip)}
            </div>
          </div>
        </div>

        <div className="cf-summary-settings-footer">
          <button type="button" className="cf-btn cf-btn--ghost cf-btn--sm" onClick={() => onChange(DEFAULT_SUMMARY_VISIBILITY)}>Reset</button>
          <button type="button" className="cf-btn cf-btn--primary cf-btn--sm" onClick={onClose}>Done</button>
        </div>
      </div>
    </dialog>
  );
}
