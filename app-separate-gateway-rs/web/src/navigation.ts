import { servicePath, stripServicePath, serviceBasePath } from "./basePath";

export type InspectorTab = "request" | "response" | "http";

export type HttpSubTab = "headers" | "request" | "response" | "timing";

export function flowHref(id: string, tab: InspectorTab = "request", httpSubTab?: HttpSubTab) {
  return servicePath(`/flows/${encodeURIComponent(id)}/${tab}${tab === "http" && httpSubTab ? `/${httpSubTab}` : ""}`);
}

export function readLocation({pathname, hash}: Pick<Location, "pathname" | "hash">, base = serviceBasePath()) {
  const path = (stripServicePath(pathname, base) ?? "").replace(/\/+$/, "");
  const settings = path === "/settings";
  const flow = path.match(/^\/flows\/([^/]+)(?:\/(request|response|http(?:\/(?:headers|request|response|timing))?))?$/);
  return {
    page: settings ? "settings" as const : "flows" as const,
    selectedId: flow?.[1] ?? "",
    tab: (flow?.[2]?.split("/")[0] ?? "request") as InspectorTab,
    httpSubTab: (flow?.[2]?.split("/")[1] ?? "headers") as HttpSubTab,
    routesTarget: settings && hash === "#settings-routes" ? "settings-routes" : null,
  };
}
