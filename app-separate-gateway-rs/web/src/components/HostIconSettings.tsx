import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import { notify } from "../hooks";
import { HOST_ICON_CATALOG } from "../hostIconCatalog";
import { InfoHint } from "./InfoHint";
import { configuredHosts, hostIconLabel, hostIconSrc, readUploadedIcon, type HostIcon, type HostIcons } from "../hostIcons";
import type { Route } from "../types";

function IconPreview({ icon, size = 22 }: { icon?: HostIcon | null; size?: number }) {
  const src = hostIconSrc(icon);
  return src
    ? <img className="cf-host-icon-preview" data-brand={icon?.kind === "builtin" ? icon.id : undefined} src={src} width={size} height={size} alt="" />
    : <span className="cf-host-icon-placeholder" aria-hidden="true" style={{width: size, height: size}}>–</span>;
}

export function HostIconSettings({ routes, icons, onChange }: {
  routes: Pick<Route, "upstream">[];
  icons: HostIcons;
  onChange: (icons: HostIcons) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <div className="cf-kv-flat__row">
        <span className="cf-kv-flat__label cf-setting-info-label">
          Upstream host icons
          <InfoHint
            label="Upstream host icons"
            description="Override the auto-detected API protocol icon with a built-in brand icon or custom image for specific upstream hosts in the flow list and inspector."
            defaultValue="No host overrides (protocol icon)"
          />
        </span>
        <span className="cf-kv-flat__value">
          <button type="button" className="cf-btn cf-btn--ghost cf-btn--sm" onClick={() => setOpen(true)}>
            Configure{Object.keys(icons).length > 0 ? ` (${Object.keys(icons).length})` : ""} ›
          </button>
        </span>
      </div>
      {open && <HostIconDialog routes={routes} initial={icons} onChange={onChange} onClose={() => setOpen(false)} />}
    </>
  );
}

function HostIconDialog({ routes, initial, onChange, onClose }: {
  routes: Pick<Route, "upstream">[];
  initial: HostIcons;
  onChange: (icons: HostIcons) => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [icons, setIcons] = useState(initial);
  const [host, setHost] = useState<string | null>(null);
  const [choice, setChoice] = useState<HostIcon | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [uploading, setUploading] = useState(false);

  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    let disposed = false;
    api<HostIcons>("/host-icons").then(config => {
      if (!disposed) {
        setIcons(config);
        onChange(config);
      }
    }).catch(err => {
      if (!disposed) setError(err instanceof Error ? err.message : String(err));
    }).finally(() => {
      if (!disposed) setLoading(false);
    });
    return () => { disposed = true; dialog?.close(); };
  }, [onChange]);

  const hosts = configuredHosts(icons, routes);
  const cannotClose = saving || uploading;
  const back = () => {
    if (cannotClose) return;
    setHost(null);
    setError("");
    setChoice(null);
  };

  const selectHost = (value: string) => {
    setHost(value);
    setChoice(Object.hasOwn(icons, value) ? icons[value] : null);
    setError("");
  };

  const upload = async (file: File | undefined) => {
    if (!file || saving) return;
    setUploading(true);
    setError("");
    try {
      setChoice(await readUploadedIcon(file));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const save = async () => {
    if (!host || loading || saving || uploading) return;
    setError("");
    setSaving(true);
    try {
      const path = `/host-icons/${encodeURIComponent(host)}`;
      if (choice) await api(path, { method: "PUT", body: JSON.stringify(choice) });
      else await api(path, { method: "DELETE" });
      const next = { ...icons };
      if (choice) next[host] = choice;
      else delete next[host];
      setIcons(next);
      onChange(next);
      notify(choice ? "Host icon saved" : "Host icon cleared");
      setHost(null);
      setChoice(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const selected = JSON.stringify(choice) === JSON.stringify(host && Object.hasOwn(icons, host) ? icons[host] : null);

  return (
    <dialog ref={ref} className="cf-modal cf-modal--wide cf-host-icons-dialog" aria-labelledby="host-icons-title"
      onCancel={e => { e.preventDefault(); if (host) back(); else if (!cannotClose) onClose(); }}
      onClick={e => { if (e.target === ref.current && !cannotClose) onClose(); }}>
      <div className="cf-modal__head">
        <h3 id="host-icons-title">{host ? "Choose host icon" : "Host icons"}</h3>
        <button type="button" className="cf-btn cf-btn--ghost cf-btn--xs" onClick={onClose} disabled={cannotClose} aria-label="Close host icons">✕</button>
      </div>
      <div className="cf-modal__body cf-host-icons-body">
        {!host ? (
          <>
            <p className="cf-muted">Override the protocol icon for requests to a particular upstream host. This applies to the flow list and detail view, without changing routing or protocol detection.</p>
            {loading ? <p className="cf-muted">Loading…</p> : (
              <div className="cf-host-icon-list">
                {!hosts.length && <div className="dt-empty">No route hosts or saved icons.</div>}
                {hosts.map(key => {
                  const icon = Object.hasOwn(icons, key) ? icons[key] : undefined;
                  return (
                    <button key={key} type="button" className="cf-host-icon-row" onClick={() => selectHost(key)} aria-label={`Configure icon for ${key}`}>
                      <IconPreview icon={icon} />
                      <code className="cf-host-icon-host">{key}</code>
                      <span className="cf-muted">{hostIconLabel(icon)}</span>
                      <span aria-hidden="true">›</span>
                    </button>
                  );
                })}
              </div>
            )}
          </>
        ) : (
          <>
            <div className="cf-host-icon-picker-head">
              <button type="button" className="cf-btn cf-btn--ghost cf-btn--xs" disabled={cannotClose} onClick={back}>‹ Hosts</button>
              <code className="cf-host-icon-host">{host}</code>
              <IconPreview icon={choice} size={26} />
            </div>
            <p className="cf-muted">Choose a built-in brand icon, upload a small image (up to 32 KB), or use Default to keep the protocol icon.</p>
            <div className="cf-host-icon-grid" role="group" aria-label="Brand icons">
              <button type="button" className="cf-host-icon-choice" aria-pressed={choice === null} disabled={cannotClose} onClick={() => {setChoice(null); setError("");}}>
                <IconPreview size={28} /><span>Default</span>
              </button>
              {HOST_ICON_CATALOG.map(item => (
                <button key={item.id} type="button" className="cf-host-icon-choice"
                  aria-pressed={choice?.kind === "builtin" && choice.id === item.id}
                  disabled={cannotClose} onClick={() => {setChoice({kind: "builtin", id: item.id}); setError("");}}>
                  <IconPreview size={28} icon={{kind: "builtin", id: item.id}} /><span>{item.label}</span>
                </button>
              ))}
            </div>
            <div className="cf-host-icon-upload">
              <input ref={fileRef} type="file" accept=".svg,.png,.jpg,.jpeg,.webp,.gif,.ico,image/svg+xml,image/png,image/jpeg,image/webp,image/gif,image/x-icon" hidden
                onChange={e => void upload(e.target.files?.[0])} />
              <button type="button" className="cf-btn cf-btn--sm" disabled={cannotClose} onClick={() => fileRef.current?.click()}>Upload icon</button>
              <span className="cf-muted">{choice?.kind === "upload" ? "Uploaded image selected" : "SVG, PNG, JPEG, WebP, GIF, ICO · 32 KB max"}</span>
            </div>
            <div className="cf-host-icon-footer">
              <button type="button" className="cf-btn cf-btn--sm" disabled={cannotClose} onClick={back}>Cancel</button>
              <button type="button" className="cf-btn cf-btn--primary cf-btn--sm" disabled={selected || loading || cannotClose} onClick={() => void save()}>
                {saving ? "Saving…" : "Save"}
              </button>
            </div>
          </>
        )}
        {error && <div className="cf-banner cf-banner--error" role="alert">{error}</div>}
      </div>
    </dialog>
  );
}
