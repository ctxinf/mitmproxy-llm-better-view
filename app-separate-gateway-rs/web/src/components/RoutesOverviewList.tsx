import { serviceOrigin } from "../basePath";
import { copyText } from "../hooks";
import type { Route } from "../types";

export function RoutesOverviewList({
  routes,
  proxyPrefix,
  emptyText = "No routes configured yet.",
}: {
  routes: Route[];
  proxyPrefix: string;
  emptyText?: string;
}) {
  const origin = serviceOrigin();

  if (routes.length === 0) {
    return <div className="cf-routes-popover__empty">{emptyText}</div>;
  }

  return (
    <div className="cf-routes-popover__list">
      {routes.map((route, idx) => {
        const baseUrl = `${origin}${proxyPrefix}/${route.name}`;
        return (
          <div
            key={route.name}
            className={`cf-routes-popover__item ${route.enabled ? "" : "is-disabled"}`}
          >
            <div className="cf-routes-popover__item-head">
              <span className="cf-routes-popover__index cf-tabular">{idx + 1}.</span>
              <span
                className={`cf-routes-dot ${route.enabled ? "is-enabled" : "is-disabled"}`}
                aria-hidden="true"
              />
              <span className="cf-routes-popover__name">{route.name}</span>
              {!route.enabled && (
                <span className="cf-routes-popover__status">Disabled</span>
              )}
            </div>
            <div className="cf-routes-popover__endpoints">
              <button
                type="button"
                className="cf-routes-endpoint-card"
                title="Click to copy local endpoint"
                onClick={() => copyText(baseUrl, "Base URL copied")}
              >
                <code>{baseUrl}</code>
              </button>
              <div className="cf-routes-popover__target-row">
                <svg
                  className="cf-routes-popover__l-arrow"
                  width="14"
                  height="14"
                  viewBox="0 0 14 14"
                  fill="none"
                  aria-hidden="true"
                >
                  <path
                    d="M3 1.5v7h8.5m0 0-2.5-2.5m2.5 2.5L9 11"
                    stroke="currentColor"
                    strokeWidth="1.3"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
                <button
                  type="button"
                  className="cf-routes-endpoint-card"
                  title="Click to copy target endpoint"
                  onClick={() => copyText(route.upstream, "Upstream URL copied")}
                >
                  <code>{route.upstream}</code>
                </button>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
