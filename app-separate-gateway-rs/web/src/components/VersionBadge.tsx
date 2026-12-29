import type { BuildInfo } from "../types";

export function formatBuildTime(timestamp: number | undefined): string {
  if (!timestamp || !Number.isFinite(timestamp)) return "";
  const d = new Date(timestamp);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function VersionBadge({ server }: { server?: BuildInfo }) {
  const webVer = typeof __WEB_VERSION__ !== "undefined" ? __WEB_VERSION__ : "0.0.0";
  const webHash = typeof __WEB_BUILD_HASH__ !== "undefined" ? __WEB_BUILD_HASH__ : "dev";
  const webTime = formatBuildTime(typeof __WEB_BUILD_TIME__ !== "undefined" ? __WEB_BUILD_TIME__ : undefined);

  const srvVer = server?.version ?? "—";
  const srvHash = server?.build_hash ?? "—";
  const srvTime = formatBuildTime(server?.build_time);

  const title = [
    `Web UI: v${webVer} (${webHash})${webTime ? ` · ${webTime}` : ""}`,
    `Server: v${srvVer} (${srvHash})${srvTime ? ` · ${srvTime}` : ""}`,
  ].join("\n");

  return (
    <footer className="cf-app-footer">
      <div className="cf-version-badge" title={title}>
        <span>
          UI v{webVer}·{webHash}
        </span>
        <span className="cf-version-badge__sep">/</span>
        <span>
          Srv v{srvVer}·{srvHash}
        </span>
        {srvTime && (
          <>
            <span className="cf-version-badge__sep">·</span>
            <span>{srvTime}</span>
          </>
        )}
      </div>
    </footer>
  );
}
