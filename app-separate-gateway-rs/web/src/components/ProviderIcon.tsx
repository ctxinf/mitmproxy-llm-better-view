import type { Standard } from "../types";
import { hostIconSrc, iconForHost, type HostIcons } from "../hostIcons";
import { servicePath } from "../basePath";

export function ProviderIcon({
  standard,
  size = 15, host, hostIcons,
}: {
  standard: Standard;
  size?: number;
  host?: string;
  hostIcons?: HostIcons;
}) {
  const override = host && hostIcons ? iconForHost(hostIcons, host) : undefined;
  const custom = hostIconSrc(override);
  if (custom) {
    return <img className="cf-provider-icon cf-provider-icon--custom" data-brand={override?.kind === "builtin" ? override.id : undefined} src={custom} width={size} height={size} alt="" title={`Custom icon for ${host}`} />;
  }
  if (standard === "openai-embedding") {
    // Lucide chart-scatter icon (vector space representation)
    return (
      <svg
        className="cf-provider-icon cf-provider-icon--embedding"
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M3 3v16a2 2 0 0 0 2 2h16" />
        <circle cx="7.5" cy="7.5" r="1.25" fill="currentColor" stroke="none" />
        <circle cx="18.5" cy="5.5" r="1.25" fill="currentColor" stroke="none" />
        <circle cx="11.5" cy="11.5" r="1.25" fill="currentColor" stroke="none" />
        <circle cx="7.5" cy="16.5" r="1.25" fill="currentColor" stroke="none" />
        <circle cx="17.5" cy="14.5" r="1.25" fill="currentColor" stroke="none" />
      </svg>
    );
  }
  if (standard === "rerank") {
    // Lucide list-ordered icon (ranked document list)
    return (
      <svg
        className="cf-provider-icon cf-provider-icon--rerank"
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M11 5h10" />
        <path d="M11 12h10" />
        <path d="M11 19h10" />
        <path d="M4 4h1v5" />
        <path d="M4 9h2" />
        <path d="M6.5 20H3.4c0-1 2.6-1.925 2.6-3.5a1.5 1.5 0 0 0-2.6-1.02" />
      </svg>
    );
  }
  if (standard === "systemone") {
    // Lucide scale icon (structured decision / judgment)
    return (
      <svg
        className="cf-provider-icon cf-provider-icon--systemone"
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="m16 16 3-8 3 8c-.87.65-1.92 1-3 1s-2.13-.35-3-1Z" />
        <path d="m2 16 3-8 3 8c-.87.65-1.92 1-3 1s-2.13-.35-3-1Z" />
        <path d="M7 21h10" />
        <path d="M12 3v18" />
        <path d="M3 7h2c2 0 5-1 7-2 2 1 5 2 7 2h2" />
      </svg>
    );
  }
  if (standard === "other") {
    return (
      <svg
        className="cf-provider-icon cf-provider-icon--generic"
        width={size}
        height={size}
        viewBox="0 0 16 16"
        fill="none"
        aria-hidden="true"
      >
        <path
          d="M2.5 5.25h11m0 0L10.75 2.5m2.75 2.75L10.75 8M13.5 10.75h-11m0 0L5.25 8m-2.75 2.75 2.75 2.75"
          stroke="currentColor"
          strokeWidth="1.35"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }
  const iconName = standard === "openai-response" ? "openai" : standard;
  return (
    <img
      className="cf-provider-icon"
      src={servicePath(`/icons/${iconName}.svg`)}
      width={size}
      height={size}
      alt=""
    />
  );
}
