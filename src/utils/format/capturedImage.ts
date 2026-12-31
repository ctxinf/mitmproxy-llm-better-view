// Only bytes already present in the capture may be displayed. Never hand
// captured network/relative/blob/file URLs or SVG documents to an <img>.
// Check the declared raster MIME and the byte signature before rendering.
export function capturedRasterSrc(url: string): string | undefined {
  const match = /^data:(image\/(?:png|jpeg|gif|webp|bmp|avif));base64,([A-Za-z0-9+/]+={0,2})$/i.exec(url);
  if (!match || match[2].length % 4 === 1) return undefined;
  const mime = match[1].toLowerCase();
  let prefix: string;
  try {
    prefix = atob(match[2].slice(0, 24));
  } catch {
    return undefined;
  }
  const matches = mime === "image/png" ? prefix.startsWith("\x89PNG\r\n\x1a\n")
    : mime === "image/jpeg" ? prefix.startsWith("\xff\xd8\xff")
    : mime === "image/gif" ? /^(GIF87a|GIF89a)/.test(prefix)
    : mime === "image/webp" ? prefix.startsWith("RIFF") && prefix.slice(8, 12) === "WEBP"
    : mime === "image/bmp" ? prefix.startsWith("BM")
    : prefix.slice(4, 8) === "ftyp" && /^(avif|avis)$/.test(prefix.slice(8, 12));
  return matches ? url : undefined;
}

export function capturedImageReference(url: string): string {
  return /^data:/i.test(url) ? "Embedded image data is unsupported or invalid." : url;
}
