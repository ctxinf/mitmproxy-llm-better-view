use anyhow::{Result, bail};
use base64::{Engine as _, engine::general_purpose::STANDARD};
use serde::{Deserialize, Serialize};
use url::{Host, Url};

const MAX_ICON_BYTES: usize = 32 * 1024;
const SVG_NS: &str = "http://www.w3.org/2000/svg";
const XLINK_NS: &str = "http://www.w3.org/1999/xlink";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase", deny_unknown_fields)]
pub enum HostIcon {
    Builtin { id: String },
    Upload { mime: String, data: String },
}

// Accept a hostname, never a URL, origin, or endpoint. URL's IDNA/IP parser
// agrees with browser URL.hostname; keep IPv6 brackets to match that property.
pub fn normalize_host(raw: &str) -> Result<String> {
    if raw.is_empty() || raw.len() > 1024 || raw.chars().any(|c| {
        c.is_whitespace() || c.is_control() || matches!(c, '/' | '\\' | '@' | '?' | '#' | '%')
    }) {
        bail!("Invalid hostname");
    }
    if raw.contains(':') && !(raw.starts_with('[') && raw.ends_with(']')) {
        bail!("Host icons are keyed by hostname only (no port); bracket IPv6 addresses");
    }
    let url = Url::parse(&format!("http://{raw}/"))?;
    if url.port().is_some() || !url.username().is_empty()
        || url.password().is_some() || url.path() != "/" || url.query().is_some() || url.fragment().is_some()
    {
        bail!("Invalid hostname");
    }
    match url.host() {
        Some(Host::Domain(host)) => {
            let normalized = host.strip_suffix('.').unwrap_or(host).to_ascii_lowercase();
            if normalized.len() > 253 || !normalized.split('.').all(|label| {
                !label.is_empty() && label.len() <= 63
                    && !label.starts_with('-') && !label.ends_with('-')
                    && label.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
            }) {
                bail!("Invalid domain hostname");
            }
            Ok(normalized)
        }
        Some(Host::Ipv4(ip)) => Ok(ip.to_string()),
        Some(Host::Ipv6(_)) => Ok(url.host_str().expect("IPv6 host exists").to_string()),
        None => bail!("Missing hostname"),
    }
}

impl HostIcon {
    pub fn validate(&self) -> Result<()> {
        match self {
            Self::Builtin { id } => {
                // Slug is used only as a static local icon filename by the UI.
                if id.is_empty() || id.len() > 80 || !id.bytes().all(|b| {
                    b.is_ascii_lowercase() || b.is_ascii_digit() || matches!(b, b'-' | b'_')
                }) {
                    bail!("Invalid built-in icon ID");
                }
            }
            Self::Upload { mime, data } => {
                // Bound memory even before decoding.
                if data.len() > MAX_ICON_BYTES.div_ceil(3) * 4 {
                    bail!("Icon exceeds 32 KiB");
                }
                let bytes = STANDARD.decode(data).map_err(|_| anyhow::anyhow!("Invalid base64 icon data"))?;
                if bytes.is_empty() || bytes.len() > MAX_ICON_BYTES {
                    bail!("Icon must contain 1–32768 bytes");
                }
                let valid = match mime.as_str() {
                    "image/png" => bytes.starts_with(b"\x89PNG\r\n\x1a\n") && bytes.get(12..16) == Some(b"IHDR"),
                    "image/jpeg" => bytes.starts_with(b"\xff\xd8\xff"),
                    "image/gif" => bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a"),
                    "image/webp" => bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP")
                        && matches!(bytes.get(12..16), Some(b"VP8 " | b"VP8L" | b"VP8X")),
                    "image/x-icon" | "image/vnd.microsoft.icon" => bytes.starts_with(b"\0\0\x01\0")
                        && bytes.get(4..6).is_some_and(|n| n != [0, 0]),
                    "image/svg+xml" => { validate_svg(&bytes)?; true }
                    _ => bail!("Unsupported icon MIME type"),
                };
                if !valid {
                    bail!("Icon content does not match the specified MIME type");
                }
            }
        }
        Ok(())
    }
}

fn local_fragment(value: &str) -> bool {
    value.strip_prefix('#').is_some_and(|id| !id.is_empty()
        && id.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b':')))
}

fn validate_svg(bytes: &[u8]) -> Result<()> {
    let text = std::str::from_utf8(bytes).map_err(|_| anyhow::anyhow!("SVG must be UTF-8"))?;
    let lower = text.to_ascii_lowercase();
    if lower.contains("<!doctype") || lower.contains("<!entity") {
        bail!("SVG must not contain a DTD or entities");
    }
    let document = roxmltree::Document::parse(text).map_err(|_| anyhow::anyhow!("Invalid SVG XML"))?;
    let root = document.root_element();
    if root.tag_name().name() != "svg" || !matches!(root.tag_name().namespace(), None | Some(SVG_NS)) {
        bail!("SVG must contain an SVG root element");
    }
    // Conservative static SVG subset. Unknown elements and styles are not
    // accepted; uploaded content is shown only via img/data URI in the UI.
    for node in document.descendants() {
        if node.is_pi() {
            bail!("SVG must not contain processing instructions");
        }
        if !node.is_element() { continue; }
        if !matches!(node.tag_name().namespace(), None | Some(SVG_NS)) || !matches!(
            node.tag_name().name(),
            "svg" | "g" | "defs" | "path" | "rect" | "circle" | "ellipse" | "line"
                | "polygon" | "polyline" | "linearGradient" | "radialGradient" | "stop"
                | "clipPath" | "mask" | "pattern" | "use" | "symbol" | "title" | "desc" | "text" | "tspan"
        ) {
            bail!("SVG contains an unsupported or active element");
        }
        for attr in node.attributes() {
            let name = attr.name().to_ascii_lowercase();
            let value = attr.value().trim();
            let lower_value = value.to_ascii_lowercase();
            if name.starts_with("on") || name == "style" || name == "base"
                || !matches!(attr.namespace(), None | Some(XLINK_NS) | Some("http://www.w3.org/XML/1998/namespace"))
            {
                bail!("SVG contains an unsupported attribute");
            }
            if name == "href" {
                if !local_fragment(value) { bail!("SVG href must be a local fragment"); }
                continue;
            }
            if name == "src" || lower_value.contains("javascript:") || lower_value.contains("data:")
                || lower_value.contains("http:") || lower_value.contains("https:")
                || lower_value.contains("file:") || value.contains("//") || value.contains('\\')
                || lower_value.contains("@import")
            {
                bail!("SVG external references are not allowed");
            }
            if lower_value.contains("url") {
                let fragment = value.strip_prefix("url(").and_then(|v| v.strip_suffix(')'))
                    .map(|v| v.trim().trim_matches(['\'', '"']));
                if !fragment.is_some_and(local_fragment) {
                    bail!("SVG URLs must be local fragments");
                }
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn host_keys() {
        assert_eq!(normalize_host("Example.COM.").unwrap(), "example.com");
        assert_eq!(normalize_host("[2001:0DB8:0:0:0:0:0:1]").unwrap(), "[2001:db8::1]");
        assert_eq!(normalize_host("例子.测试").unwrap(), "xn--fsqu00a.xn--0zwm56d");
        for host in ["", "example.com:80", "https://example.com", "bad/path", "bad..name", "example.com..", "x@y", "example.com?x", " example.com", "::1", "[::1]:80"] {
            assert!(normalize_host(host).is_err(), "{host}");
        }
    }

    #[test]
    fn icon_validation() {
        let svg = |text: &str| HostIcon::Upload { mime: "image/svg+xml".into(), data: STANDARD.encode(text) };
        assert!(svg(r#"<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0L2 2"/></svg>"#).validate().is_ok());
        for text in [
            r#"<svg><script>alert(1)</script></svg>"#,
            r#"<svg><g onload="alert(1)"/></svg>"#,
            r#"<svg><foreignObject/></svg>"#,
            r#"<svg><use href="https://example.org/a"/></svg>"#,
            r#"<svg><path fill="url(https://example.org/a)"/></svg>"#,
            r#"<svg><use href="&#x68;ttps://example.org/a"/></svg>"#,
            r#"<!DOCTYPE svg [<!ENTITY x SYSTEM "file:///etc/passwd">]><svg><text>&x;</text></svg>"#,
            r#"<?xml-stylesheet href="bad.css"?><svg/>"#,
        ] { assert!(svg(text).validate().is_err(), "{text}"); }
        assert!(HostIcon::Builtin { id: "../bad".into() }.validate().is_err());
        assert!(HostIcon::Upload { mime: "image/png".into(), data: STANDARD.encode(vec![0; MAX_ICON_BYTES+1]) }.validate().is_err());
        assert!(HostIcon::Upload { mime: "image/jpeg".into(), data: STANDARD.encode(b"not a jpeg") }.validate().is_err());
    }
}
