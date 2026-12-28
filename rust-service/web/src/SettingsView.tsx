import { useEffect, useState } from "react";
import { api } from "./api";
import type { Route, Settings } from "./types";
const empty: Route = { name: "", upstream: "https://", enabled: true };
export function SettingsView({ onSaved }: { onSaved: () => void }) {
  const [routes, setRoutes] = useState<Route[]>([]),
    [settings, setSettings] = useState<Settings | null>(null),
    [draft, setDraft] = useState<Route>(empty),
    [password, setPassword] = useState(""),
    [editing, setEditing] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const refresh = async () => {
    setRoutes(await api("/routes"));
    setSettings(await api("/settings"));
  };
  useEffect(() => {
    refresh().catch((e) => setError(String(e.message)));
  }, []);
  async function action(f: () => Promise<unknown>) {
    setError("");
    setNotice("");
    try {
      await f();
      onSaved();
      await refresh();
      setNotice("Saved");
    } catch (e) {
      setError((e as Error).message);
    }
  }
  return (
    <main className="settings-page">
      <h2>Options</h2>
      <p className="muted">
        Changes are persisted to SQLite and take effect without restarting.
      </p>
      {error && <div className="notice error">{error}</div>}
      {notice && <div className="notice">{notice}</div>}
      <section className="panel">
        <h3>Reverse proxy routes</h3>
        <p>
          Configure a fixed upstream URL, then point your agent's API base URL
          to the matching local route. HTTPS upstreams use normal certificate
          verification.
        </p>
        <table className="route-table">
          <thead>
            <tr>
              <th>Route</th>
              <th>Upstream</th>
              <th>Client base URL</th>
              <th>Enabled</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {routes.map((r) => (
              <tr key={r.name}>
                <td>{r.name}</td>
                <td className="wrap">{r.upstream}</td>
                <td className="wrap">
                  <code>
                    {location.origin}/proxy/{r.name}
                  </code>
                </td>
                <td>{r.enabled ? "Yes" : "No"}</td>
                <td>
                  <button
                    onClick={() => {
                      setDraft(r);
                      setEditing(true);
                    }}
                  >
                    Edit
                  </button>{" "}
                  <button
                    onClick={() => {
                      if (
                        confirm(
                          "Remove route " +
                            r.name +
                            "? Existing flow history is kept.",
                        )
                      )
                        action(() =>
                          api("/routes/" + encodeURIComponent(r.name), {
                            method: "DELETE",
                          }),
                        );
                    }}
                  >
                    Remove
                  </button>
                </td>
              </tr>
            ))}
            {!routes.length && (
              <tr>
                <td colSpan={5} className="muted">
                  No routes configured.
                </td>
              </tr>
            )}
          </tbody>
        </table>
        <form
          className="route-form"
          onSubmit={(e) => {
            e.preventDefault();
            action(async () => {
              await api("/routes", {
                method: "PUT",
                body: JSON.stringify(draft),
              });
              setDraft(empty);
              setEditing(false);
            });
          }}
        >
          <label>
            Route name
            <input
              required
              value={draft.name}
              disabled={editing}
              pattern="[a-zA-Z0-9_-]+"
              onChange={(e) => setDraft({ ...draft, name: e.target.value })}
              placeholder="openai"
            />
          </label>
          <label>
            Upstream
            <input
              required
              type="url"
              value={draft.upstream}
              onChange={(e) => setDraft({ ...draft, upstream: e.target.value })}
              placeholder="https://api.openai.com"
            />
          </label>
          <label className="inline">
            <input
              type="checkbox"
              checked={draft.enabled}
              onChange={(e) =>
                setDraft({ ...draft, enabled: e.target.checked })
              }
            />{" "}
            Enabled
          </label>
          <button className="primary">
            {editing ? "Save route" : "Add route"}
          </button>
          {editing && (
            <button
              type="button"
              onClick={() => {
                setDraft(empty);
                setEditing(false);
              }}
            >
              Cancel
            </button>
          )}
        </form>
        <p className="muted">
          Example: upstream <code>https://api.openai.com</code> → SDK base URL{" "}
          <code>{location.origin}/proxy/openai/v1</code>. Routes are independent
          of UI authentication. Bind to loopback or restrict access with your
          firewall.
        </p>
      </section>
      {settings && (
        <section className="panel">
          <h3>Capture and access</h3>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (
                !settings.auth_enabled &&
                !confirm(
                  "Disable admin login? Anyone who can reach this listener can view captured conversations and edit routes.",
                )
              )
                return;
              action(async () => {
                await api("/settings", {
                  method: "PUT",
                  body: JSON.stringify({
                    ...settings,
                    ...(password ? { password } : {}),
                  }),
                });
                setPassword("");
              });
            }}
          >
            <div className="settings-grid">
              <label>
                Capture limit per request / response (MiB)
                <input
                  type="number"
                  min="0"
                  max="64"
                  step="1"
                  value={settings.capture_bytes / 1048576}
                  onChange={(e) =>
                    setSettings({
                      ...settings,
                      capture_bytes: Number(e.target.value) * 1048576,
                    })
                  }
                />
              </label>
              <label>
                Max request (MiB)
                <input
                  type="number"
                  min="1"
                  max="128"
                  step="1"
                  value={settings.max_request_bytes / 1048576}
                  onChange={(e) =>
                    setSettings({
                      ...settings,
                      max_request_bytes: Number(e.target.value) * 1048576,
                    })
                  }
                />
              </label>
              <label>
                Time group gap (minutes)
                <input
                  type="number"
                  min="1"
                  max="10080"
                  value={settings.gap_minutes}
                  onChange={(e) =>
                    setSettings({
                      ...settings,
                      gap_minutes: Number(e.target.value),
                    })
                  }
                />
              </label>
              <label>
                Admin access
                <select
                  value={settings.auth_enabled ? "login" : "none"}
                  onChange={(e) =>
                    setSettings({
                      ...settings,
                      auth_enabled: e.target.value === "login",
                    })
                  }
                >
                  <option value="login">Require password</option>
                  <option value="none">No login</option>
                </select>
              </label>
              <label>
                New admin password (leave empty to retain)
                <input
                  type="password"
                  autoComplete="new-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </label>
            </div>
            <button className="primary">Save options</button>
          </form>
          <p className="muted">
            Authentication headers are redacted; request and response bodies are
            captured up to the configured limit and can contain sensitive
            prompts. SQLite is not encrypted. A value of 0 stores metadata only.
          </p>
        </section>
      )}
    </main>
  );
}
