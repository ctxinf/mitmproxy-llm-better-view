use axum::http::HeaderMap;
use hmac::{Hmac, Mac};
use serde_json::Value;
use sha2::Sha256;
use url::Url;

#[derive(Debug, Default, Clone)]
pub struct Metadata {
    pub standard: String,
    pub model: String,
    pub key_id: String,
    pub key_mask: String,
    pub session: String,
    pub session_source: String,
    pub previous_response_id: Option<String>,
}

pub fn fingerprint(salt: &[u8], value: &str) -> String {
    let mut h = Hmac::<Sha256>::new_from_slice(salt).expect("HMAC accepts any key size");
    h.update(value.as_bytes());
    hex::encode(h.finalize().into_bytes())
}

fn header<'a>(headers: &'a HeaderMap, key: &str) -> Option<&'a str> {
    headers
        .get(key)
        .and_then(|v| v.to_str().ok())
        .filter(|s| !s.is_empty())
}

pub fn sensitive(name: &str) -> bool {
    let n = name.to_ascii_lowercase();
    matches!(
        n.as_str(),
        "authorization"
            | "proxy-authorization"
            | "cookie"
            | "set-cookie"
            | "x-api-key"
            | "api-key"
            | "apikey"
            | "x-goog-api-key"
            | "key"
            | "access_token"
            | "token"
            | "password"
            | "secret"
            | "api_key"
    ) || n.contains("api-key")
        || n.contains("api_key")
        || n.ends_with("-token")
        || n.ends_with("-secret")
}

pub fn safe_headers(headers: &HeaderMap) -> String {
    // Never persist bearer credentials or cookie values.
    let fields: Vec<_> = headers
        .iter()
        .map(|(k, v)| {
            let value = if sensitive(k.as_str()) || k.as_str().contains("session") {
                "[redacted]".to_owned()
            } else {
                v.to_str().unwrap_or("[binary]").to_owned()
            };
            (k.as_str(), value)
        })
        .collect();
    serde_json::to_string(&fields).unwrap_or_else(|_| "[]".into())
}

pub fn safe_path(url: &Url) -> String {
    let q: Vec<_> = url
        .query_pairs()
        .map(|(k, v)| {
            let val = if sensitive(&k) || k.to_ascii_lowercase().contains("session") {
                "[redacted]".into()
            } else {
                v.into_owned()
            };
            (k.into_owned(), val)
        })
        .collect();
    if q.is_empty() {
        url.path().to_string()
    } else {
        format!(
            "{}?{}",
            url.path(),
            url::form_urlencoded::Serializer::new(String::new())
                .extend_pairs(q)
                .finish()
        )
    }
}

pub fn classify(url: &Url, headers: &HeaderMap, body: &[u8], salt: &[u8]) -> Metadata {
    let parsed: Value = serde_json::from_slice(body).unwrap_or(Value::Null);
    let input = parsed
        .get("request")
        .filter(|v| v.is_object())
        .unwrap_or(&parsed);
    let path = url.path().to_ascii_lowercase();
    let contains = |name: &str| input.get(name).is_some();
    // Match existing Vue judge.ts, keeping Responses separate from Chat Completions.
    let standard =
        if path.trim_end_matches('/').ends_with("/responses") || path.contains("/responses/") {
            "openai-response"
        } else if path.contains("/chat/completions")
            || path.trim_end_matches('/').ends_with("/completions")
        {
            "openai"
        } else if path.contains("/v1/messages")
            || path.contains("/v1/complete")
            || header(headers, "anthropic-version").is_some()
        {
            "claude"
        } else if path.contains(":generatecontent")
            || path.contains(":streamgeneratecontent")
            || path.contains("gemini")
            || contains("contents")
        {
            "gemini"
        } else if contains("input") && contains("model") {
            "openai-response"
        } else if contains("messages") && contains("model") {
            "openai"
        } else {
            "other"
        };
    let model = input
        .get("model")
        .and_then(Value::as_str)
        .or_else(|| parsed.get("model").and_then(Value::as_str))
        .map(str::to_string)
        .unwrap_or_else(|| {
            url.path()
                .split("/models/")
                .nth(1)
                .and_then(|s| s.split(':').next())
                .unwrap_or("")
                .to_string()
        });
    let key = [
        "authorization",
        "x-api-key",
        "api-key",
        "x-goog-api-key",
        "apikey",
    ]
    .into_iter()
    .find_map(|h| {
        header(headers, h).map(|v| {
            if h == "authorization" {
                v.split_once(' ').map(|(_, s)| s).unwrap_or(v)
            } else {
                v
            }
        })
    })
    .map(str::to_owned)
    .or_else(|| {
        url.query_pairs()
            .find(|(k, _)| matches!(k.as_ref(), "key" | "api_key" | "apikey" | "access_token"))
            .map(|(_, v)| v.into_owned())
    });
    let (key_id, key_mask) = key
        .map(|k| {
            let hash = fingerprint(salt, &k);
            let mask = format!("•••• · {}", &hash[..10]);
            (hash, mask)
        })
        .unwrap_or_default();
    // Session headers are client-specific, not a universal HTTP convention.
    let explicit = [
        "x-deepseek-harness-session-id",
        "x-opencode-session",
        "x-claude-code-session-id",
        "x-coding-sh-session",
        "x-session-id",
        "session-id",
        "session_id",
        "n-session",
        "x-conversation-id",
    ]
    .into_iter()
    .find_map(|h| header(headers, h).map(|v| (h, v)));
    let conversation = input
        .get("conversation")
        .and_then(|v| v.as_str().or_else(|| v.get("id").and_then(Value::as_str)));
    let previous_response_id = input
        .get("previous_response_id")
        .and_then(Value::as_str)
        .map(str::to_owned);
    let affinity = header(headers, "x-session-affinity")
        .map(|v| ("affinity:x-session-affinity", v))
        .or_else(|| {
            input
                .get("prompt_cache_key")
                .and_then(Value::as_str)
                .map(|v| ("affinity:prompt_cache_key", v))
        });
    let (session, session_source) = explicit
        .or_else(|| conversation.map(|v| ("conversation", v)))
        .or_else(|| {
            if previous_response_id.is_none() {
                affinity
            } else {
                None
            }
        })
        .filter(|(_, v)| !v.is_empty() && v.len() <= 4096)
        .map(|(src, v)| {
            let kind = if src.starts_with("affinity:") {
                "affinity"
            } else {
                "session"
            };
            (
                fingerprint(
                    salt,
                    &format!("{kind}:{}:{key_id}:{v}", url.host_str().unwrap_or("")),
                ),
                src.to_string(),
            )
        })
        .unwrap_or_default();
    Metadata {
        standard: standard.into(),
        model,
        key_id,
        key_mask,
        session,
        session_source,
        previous_response_id,
    }
}

// Extract the Responses API id only, not a per-event request id.
pub fn response_id(value: &Value) -> Option<String> {
    let item = value.get("response").unwrap_or(value);
    item.get("id")
        .and_then(Value::as_str)
        .filter(|id| id.starts_with("resp_") && id.len() < 512)
        .map(str::to_owned)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn classify_and_redact() {
        let url = Url::parse("https://example.test/v1/responses?key=secret&a=1").unwrap();
        let mut h = HeaderMap::new();
        h.insert("x-session-id", "thread-a".parse().unwrap());
        h.insert("authorization", "Bearer secret-token".parse().unwrap());
        let a = classify(
            &url,
            &h,
            br#"{"model":"gpt-test","input":"hi"}"#,
            b"test-salt",
        );
        let b = classify(
            &url,
            &h,
            br#"{"model":"gpt-test","input":"again"}"#,
            b"test-salt",
        );
        assert_eq!(a.standard, "openai-response");
        assert_eq!(a.session, b.session);
        assert!(!a.key_mask.contains("secret"));
        assert!(!safe_headers(&h).contains("secret-token"));
        assert!(!safe_path(&url).contains("secret"));
        h.insert("authorization", "Bearer other".parse().unwrap());
        assert_ne!(a.session, classify(&url, &h, b"{}", b"test-salt").session);
    }
    #[test]
    fn distinguish_providers() {
        for (path, body, expected) in [
            (
                "/v1/chat/completions",
                r#"{"model":"m","messages":[]}"#,
                "openai",
            ),
            ("/v1/messages", r#"{"model":"m","messages":[]}"#, "claude"),
            (
                "/v1beta/models/gemini-x:streamGenerateContent",
                r#"{"contents":[]}"#,
                "gemini",
            ),
            (
                "/v1internal:streamGenerateContent",
                r#"{"request":{"contents":[]}}"#,
                "gemini",
            ),
        ] {
            let m = classify(
                &Url::parse(&format!("https://x.test{path}")).unwrap(),
                &HeaderMap::new(),
                body.as_bytes(),
                b"s",
            );
            assert_eq!(m.standard, expected)
        }
    }
}
