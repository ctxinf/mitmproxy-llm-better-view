import { HOST_ICON_CATALOG } from "./hostIconCatalog";
import { servicePath } from "./basePath";
import type { Route } from "./types";

export type HostIcon = { kind: "builtin"; id: string } | { kind: "upload"; mime: string; data: string };
export type HostIcons = Record<string, HostIcon>;
export const MAX_ICON_BYTES = 32 * 1024;
export const EMPTY_HOST_ICONS: HostIcons = {};

const catalog = new Map(HOST_ICON_CATALOG.map(icon => [icon.id, icon.label]));
const imageMimes = new Set(["image/png", "image/jpeg", "image/webp", "image/gif", "image/x-icon", "image/vnd.microsoft.icon", "image/svg+xml"]);

export function normalizeHost(host: string): string {
  try {
    return new URL(`http://${host}`).hostname.toLowerCase().replace(/\.$/, "");
  } catch {
    return "";
  }
}

export function routeHostname(url: string): string {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "";
    return parsed.hostname.toLowerCase().replace(/\.$/, "");
  } catch {
    return "";
  }
}

export function configuredHosts(icons: HostIcons, routes: Pick<Route, "upstream">[]): string[] {
  const hosts = new Set(Object.keys(icons));
  for (const route of routes) {
    const host = routeHostname(route.upstream);
    if (host) hosts.add(host);
  }
  return Array.from(hosts).sort((a, b) => a.localeCompare(b));
}

export function iconForHost(icons: HostIcons, host: string): HostIcon | undefined {
  const key = normalizeHost(host);
  return Object.hasOwn(icons, key) ? icons[key] : undefined;
}

export function hostIconSrc(icon: HostIcon | null | undefined): string | undefined {
  if (!icon) return undefined;
  if (icon.kind === "builtin") return catalog.has(icon.id) ? servicePath(`/icons/host-icons/${icon.id}.svg`) : undefined;
  if (icon.kind === "upload" && imageMimes.has(icon.mime) && icon.data.length <= 4 * Math.ceil(MAX_ICON_BYTES / 3) &&
    /^[A-Za-z0-9+/]+={0,2}$/.test(icon.data)) return `data:${icon.mime};base64,${icon.data}`;
  return undefined;
}

export function hostIconLabel(icon: HostIcon | null | undefined): string {
  if (!icon) return "Default";
  return icon.kind === "builtin" ? catalog.get(icon.id) ?? "Unknown icon" : "Uploaded icon";
}

export async function readUploadedIcon(file: File): Promise<HostIcon> {
  if (file.size === 0 || file.size > MAX_ICON_BYTES) throw new Error("Choose a non-empty image up to 32 KB.");
  const mime = file.type === "image/vnd.microsoft.icon" ? "image/x-icon" : file.type ||
    ({ svg: "image/svg+xml", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif", ico: "image/x-icon" } as Record<string, string>)[file.name.split(".").pop()?.toLowerCase() ?? ""];
  if (!imageMimes.has(mime)) throw new Error("Choose an SVG, PNG, JPEG, WebP, GIF or ICO image.");
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return { kind: "upload", mime, data: btoa(binary) };
}
