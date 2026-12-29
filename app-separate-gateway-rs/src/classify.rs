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
    pub preview_role: String,
    pub preview_text: String,
    pub message_count: Option<i64>,
}

pub fn parse_client_from_ua(ua: &str) -> String {
    let trimmed = ua.trim();
    if trimmed.is_empty() {
        return String::new();
    }
    let head = if let Some((prefix, _)) = trimmed.split_once('/') {
        prefix.trim()
    } else {
        trimmed.split_whitespace().next().unwrap_or("")
    };
    head.chars().take(40).collect()
}

pub fn client_from_headers_json(raw: &str) -> String {
    let Ok(pairs) = serde_json::from_str::<Vec<(String, String)>>(raw) else {
        return String::new();
    };
    pairs
        .iter()
        .find(|(k, _)| k.eq_ignore_ascii_case("user-agent"))
        .map(|(_, v)| parse_client_from_ua(v))
        .unwrap_or_default()
}

pub fn mask_key(key: &str) -> String {
    let chars: Vec<char> = key.chars().collect();
    let len = chars.len();
    if len <= 4 {
        return "****".to_string();
    }
    if len <= 8 {
        let head: String = chars[..2].iter().collect();
        let tail: String = chars[len - 2..].iter().collect();
        return format!("{head}**{tail}");
    }
    if len < 10 {
        let head: String = chars[..4].iter().collect();
        let tail: String = chars[len - 2..].iter().collect();
        return format!("{head}**{tail}");
    }
    let head: String = chars[..5].iter().collect();
    let tail: String = chars[len - 2..].iter().collect();
    format!("{head}**{tail}")
}

fn compact_preview(text: &str) -> String {
    let mut out = String::new();
    let mut prev_ws = false;
    let mut count = 0usize;
    for ch in text.trim().chars() {
        if ch.is_whitespace() {
            if !prev_ws && !out.is_empty() {
                out.push(' ');
                count += 1;
            }
            prev_ws = true;
        } else {
            out.push(ch);
            count += 1;
            prev_ws = false;
        }
        if count >= 140 {
            out.push('…');
            break;
        }
    }
    out
}

fn extract_content_text(val: &Value) -> String {
    if let Some(s) = val.as_str() {
        return compact_preview(s);
    }
    if let Some(arr) = val.as_array() {
        for item in arr.iter().rev() {
            if let Some(t) = item.get("text").and_then(Value::as_str) {
                let p = compact_preview(t);
                if !p.is_empty() {
                    return p;
                }
            }
            if let Some(name) = item.get("name").and_then(Value::as_str) {
                return compact_preview(&format!("{name}()"));
            }
            if let Some(c) = item.get("content") {
                let p = extract_content_text(c);
                if !p.is_empty() {
                    return p;
                }
            }
            if let Some(fc) = item.get("functionCall").and_then(|v| v.get("name")).and_then(Value::as_str) {
                return compact_preview(&format!("{fc}()"));
            }
            if let Some(fr) = item.get("functionResponse").and_then(|v| v.get("name")).and_then(Value::as_str) {
                return compact_preview(&format!("result:{fr}"));
            }
        }
    }
    String::new()
}

fn extract_last_message_preview(standard: &str, input: &Value) -> (String, String) {
    match standard {
        "openai" | "claude" => {
            if let Some(last) = input.get("messages").and_then(Value::as_array).and_then(|a| a.last()) {
                let role = last.get("role").and_then(Value::as_str).unwrap_or("message").to_string();
                let mut text = last.get("content").map(extract_content_text).unwrap_or_default();
                if text.is_empty() {
                    if let Some(tc) = last.get("tool_calls").and_then(Value::as_array).and_then(|a| a.last()) {
                        if let Some(name) = tc.get("function").and_then(|f| f.get("name")).and_then(Value::as_str) {
                            text = format!("{name}()");
                        }
                    }
                }
                return (role, text);
            }
        }
        "openai-response" => {
            if let Some(inp) = input.get("input") {
                if let Some(s) = inp.as_str() {
                    return ("user".to_string(), compact_preview(s));
                }
                if let Some(last) = inp.as_array().and_then(|a| a.last()) {
                    let typ = last.get("type").and_then(Value::as_str).unwrap_or("");
                    if typ == "function_call" {
                        let name = last.get("name").and_then(Value::as_str).unwrap_or("tool");
                        return ("tool".to_string(), compact_preview(&format!("{name}()")));
                    }
                    if typ == "function_call_output" {
                        let out = last.get("output").map(extract_content_text).unwrap_or_default();
                        return ("tool".to_string(), out);
                    }
                    let role = last.get("role").and_then(Value::as_str).unwrap_or("user").to_string();
                    let text = last.get("content").map(extract_content_text).unwrap_or_default();
                    return (role, text);
                }
            }
        }
        "gemini" => {
            if let Some(last) = input.get("contents").and_then(Value::as_array).and_then(|a| a.last()) {
                let role = last.get("role").and_then(Value::as_str).unwrap_or("user").to_string();
                let text = last.get("parts").map(extract_content_text).unwrap_or_default();
                return (role, text);
            }
        }
        _ => {}
    }
    (String::new(), String::new())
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
            let key = k.as_str();
            let value = if sensitive(key)
                || (key.contains("session") && !key.eq_ignore_ascii_case("x-session-id"))
            {
                "[redacted]".to_owned()
            } else {
                v.to_str().unwrap_or("[binary]").to_owned()
            };
            (key, value)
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

// Count protocol-level history items, not semantic turns or tokens. For wrapped
// requests (Gemini internal clients), use the same input as classification.
fn request_payload(parsed: &Value) -> &Value {
    parsed.get("request").filter(|v| v.is_object()).unwrap_or(parsed)
}

fn count_message_items(standard: &str, input: &Value) -> Option<i64> {
    let field = match standard {
        "openai" | "claude" => input.get("messages"),
        "gemini" => input.get("contents"),
        "openai-response" => input.get("input"),
        _ => None,
    }?;
    if standard == "openai-response" && field.is_string() {
        return Some(1);
    }
    field.as_array().and_then(|a| i64::try_from(a.len()).ok())
}

// Used only by the one-time migration for full, captured requests.
pub fn captured_message_count(standard: &str, body: &[u8]) -> Option<i64> {
    let parsed = serde_json::from_slice(body).ok()?;
    count_message_items(standard, request_payload(&parsed))
}

pub fn classify(url: &Url, headers: &HeaderMap, body: &[u8], salt: &[u8]) -> Metadata {
    let parsed: Value = serde_json::from_slice(body).unwrap_or(Value::Null);
    let input = request_payload(&parsed);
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
            let mask = mask_key(&k);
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
    let (preview_role, preview_text) = extract_last_message_preview(standard, input);
    Metadata {
        standard: standard.into(),
        model,
        key_id,
        key_mask,
        session,
        session_source,
        previous_response_id,
        preview_role,
        preview_text,
        message_count: count_message_items(standard, input),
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
    fn message_count_protocols() {
        for (standard, body, expected) in [
            ("openai", r#"{"messages":[{},{}]}"#, Some(2)),
            ("claude", r#"{"messages":[]}"#, Some(0)),
            ("openai", r#"{"messages":null}"#, None),
            ("claude", r#"{"messages":"hi"}"#, None),
            ("gemini", r#"{"request":{"contents":[{}]}}"#, Some(1)),
            ("openai-response", r#"{"input":"hello"}"#, Some(1)),
            ("openai-response", r#"{"input":[]}"#, Some(0)),
            ("other", r#"{"messages":[{}]}"#, None),
            ("openai", r#"{"messages":["#, None),
        ] {
            assert_eq!(captured_message_count(standard, body.as_bytes()), expected);
        }
    }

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
        assert_eq!(a.key_mask, "secre**en");
        assert_eq!(a.preview_role, "user");
        assert_eq!(a.preview_text, "hi");
        assert!(!a.key_mask.contains("secret"));
        assert_eq!(mask_key("sk-ab1234567890yz"), "sk-ab**yz");
        assert_eq!(mask_key("sk-ab123yz"), "sk-ab**yz");
        assert_eq!(mask_key("abcd"), "****");
        assert_eq!(parse_client_from_ua("pi/1.5.0 (linux; node/v24.13.0; x64)"), "pi");
        assert_eq!(parse_client_from_ua("OpenAI/JS 4.82.0"), "OpenAI");
        assert!(!safe_headers(&h).contains("secret-token"));
        assert!(safe_headers(&h).contains("thread-a"));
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
