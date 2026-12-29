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
