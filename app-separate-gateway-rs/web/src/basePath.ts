// The server injects the normalized mount in index.html (root = empty).
// Never infer it from location: deep links may contain arbitrary flow IDs.
export function serviceBasePath(): string {
  if (typeof document === "undefined") return "";
  const value = document.querySelector<HTMLMetaElement>('meta[name="llmv-base-path"]')?.content ?? "";
  return /^\/(?:[A-Za-z0-9._~-]+\/)*[A-Za-z0-9._~-]+$/.test(value) &&
    !value.split("/").some(segment => segment === "." || segment === "..") ? value : "";
}

// All application URLs are absolute within the configured mount. No arbitrary
// external URLs or user-supplied SVG URLs should be passed here.
export function servicePath(path: string, base = serviceBasePath()): string {
  return `${base}${path}`;
}

export function serviceOrigin(): string {
  return (typeof window === "undefined" ? "" : window.location.origin) + serviceBasePath();
}

export function stripServicePath(path: string, base = serviceBasePath()): string | undefined {
  if (!base) return path;
  if (path === base) return "/";
  return path.startsWith(base + "/") ? path.slice(base.length) : undefined;
}
