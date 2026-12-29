import { useState, type FormEvent } from "react";
import { api } from "../api";
import { servicePath } from "../basePath";

export function LoginView({
  needsSetup = false,
  onAuthenticated,
}: {
  needsSetup?: boolean;
  onAuthenticated: () => void;
}) {
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!password || submitting) return;
    if (needsSetup) {
      if (password.trim().length < 4) {
        setError("Password must be at least 4 characters.");
        return;
      }
      if (password !== confirm) {
        setError("Passwords do not match.");
        return;
      }
    }
    setError("");
    setSubmitting(true);
    try {
      await api(needsSetup ? "/setup" : "/login", {
        method: "POST",
        body: JSON.stringify({ password }),
      });
      setPassword("");
      setConfirm("");
      onAuthenticated();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Authentication failed");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="cf-login-shell">
      <div className="cf-login-card">
        <div className="cf-login-brand">
          <img
            src={servicePath("/logo.png")}
            alt="LLM Better View"
            className="cf-brand-logo cf-brand-logo--lg"
          />
          <div>
            <h1>LLM Better View</h1>
            <p className="cf-muted">
              {needsSetup ? "Initial Gateway Setup" : "Standalone Observability Gateway"}
            </p>
          </div>
        </div>

        {needsSetup && (
          <div className="cf-banner cf-banner--info cf-login-hint">
            First time launching this gateway. Set an admin password to protect captured LLM
            traffic and proxy routes. You can change or disable authentication later in Settings.
          </div>
        )}

        <form className="cf-login-form" onSubmit={handleSubmit}>
          <label className="cf-field">
            <span>{needsSetup ? "Create admin password" : "Admin password"}</span>
            <input
              className="cf-input"
              type="password"
              autoComplete={needsSetup ? "new-password" : "current-password"}
              placeholder={needsSetup ? "At least 4 characters" : "Enter password"}
              autoFocus
              required
              minLength={needsSetup ? 4 : undefined}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </label>

          {needsSetup && (
            <label className="cf-field">
              <span>Confirm password</span>
              <input
                className="cf-input"
                type="password"
                autoComplete="new-password"
                placeholder="Re-enter password"
                required
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
              />
            </label>
          )}

          {error && (
            <div className="cf-banner cf-banner--error" role="alert">
              {error}
            </div>
          )}

          <button
            className="cf-btn cf-btn--primary cf-btn--full"
            type="submit"
            disabled={submitting}
          >
            {submitting
              ? needsSetup
                ? "Saving…"
                : "Signing in…"
              : needsSetup
                ? "Set Password & Enter"
                : "Sign in"}
          </button>
        </form>
      </div>
    </div>
  );
}
