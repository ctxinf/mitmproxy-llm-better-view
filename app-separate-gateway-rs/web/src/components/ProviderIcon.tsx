import type { Standard } from "../types";

export function ProviderIcon({
  standard,
  size = 15,
}: {
  standard: Standard;
  size?: number;
}) {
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
      src={`/icons/${iconName}.svg`}
      width={size}
      height={size}
      alt=""
    />
  );
}
