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

// These are advertised client identities, not authenticated process identities.
// See tests/client-identity-sources.md for upstream wire evidence.
fn known_client_product(value: &str) -> Option<&'static str> {
    let token = value.split_whitespace().next()?.split('/').next()?;
    match token.to_ascii_lowercase().as_str() {
        "pi" => Some("pi"),
        "codex_cli_rs" | "codex-tui" | "codex_vscode" | "codex_chatgpt_desktop" | "codex_atlas" => Some("codex"),
        "claude-cli" => Some("claudecode"),
        "deepseek-harness" => Some("dsh"),
        "goose" | "goose-muse-code" => Some("goose"),
        "githubcopilotchat" | "githubcopilot" => Some("github-copilot"),
        "hermesagent" | "hermes-agent" | "hermes-cli" => Some("hermes"),
        "openclaw" => Some("openclaw"),
        "cline" => Some("cline"),
        "roocode" | "roo-code" => Some("roo-code"),
        "geminicli" => Some("gemini-cli"),
        "opencode" => Some("opencode"),
        "continue" => Some("continue"),
        _ => None,
    }
}

pub fn parse_client_from_ua(ua: &str) -> String {
    let trimmed = ua.trim();
    if trimmed.is_empty() {
        return String::new();
    }
    if let Some(client) = known_client_product(trimmed) {
        return client.to_string();
    }
    // Preserve the original text fallback for unrecognized products; do not
    // interpret OpenAI/JS, Anthropic/Python, node-fetch, browser UAs, etc.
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
    let get = |name: &str| pairs.iter().find(|(k, _)| k.eq_ignore_ascii_case(name))
        .map(|(_, v)| v.trim()).filter(|v| !v.is_empty());
    let ua = get("user-agent").unwrap_or("");
    // Aider's Copilot integration reports its own Editor-Version even though
    // downstream provider libraries can carry a Copilot UA.
    if get("editor-version").and_then(|v| v.split_once('/'))
        .is_some_and(|(product, version)| product.eq_ignore_ascii_case("aider") && !version.is_empty())
    {
        return "aider".into();
    }
    // OpenRouter-compatible attribution requires the exact title AND the exact
    // official referrer. A lone generic title is insufficient.
    let attributed = get("http-referer").and_then(|referer| {
        let referer = referer.trim_end_matches('/');
        let title = get("x-openrouter-title").or_else(|| get("x-title"))?;
        match (referer, title.to_ascii_lowercase().as_str()) {
            ("https://pi.dev", "pi") => Some("pi"),
            ("https://goose-docs.ai", "goose") => Some("goose"),
            ("https://cline.bot", "cline") => Some("cline"),
            ("https://hermes-agent.nousresearch.com", "hermes agent") => Some("hermes"),
            ("https://openclaw.ai", "openclaw") => Some("openclaw"),
            ("https://github.com/RooVetGit/Roo-Cline", "roo code") => Some("roo-code"),
            _ => None,
        }
    });
    // pi-ai is also a library; an explicit app-attribution pair can identify
    // the application using it. Otherwise prefer the first advertised UA product.
    let product = known_client_product(ua);
    if product == Some("pi") {
        if let Some(app) = attributed { return app.into(); }
    }
    if let Some(client) = product.or(attributed) {
        return client.into();
    }
    if get("originator").is_some_and(|v| matches!(v,
        "codex_cli_rs" | "codex-tui" | "codex_vscode" | "codex_chatgpt_desktop" | "codex_atlas"))
    {
        return "codex".into();
    }
    parse_client_from_ua(ua)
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
        "openai-embedding" => {
            if let Some(inp) = input.get("input") {
                if let Some(s) = inp.as_str() {
                    return ("input".to_string(), compact_preview(s));
                }
                if let Some(first) = inp.as_array().and_then(|a| a.first()).and_then(Value::as_str) {
                    return ("input".to_string(), compact_preview(first));
                }
            }
        }
        "rerank" => {
            if let Some(q) = input.get("query").and_then(Value::as_str) {
                return ("query".to_string(), compact_preview(q));
            }
        }
        "systemone" => {
            if let Some(state) = input.get("state").and_then(Value::as_object) {
                let role = state
                    .get("tool")
                    .and_then(Value::as_str)
                    .filter(|s| !s.is_empty())
                    .unwrap_or("state")
                    .to_string();
                let text = state
                    .get("fullCommand")
                    .and_then(Value::as_str)
                    .or_else(|| state.get("value").and_then(Value::as_str))
                    .map(compact_preview)
                    .unwrap_or_default();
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
    if standard == "systemone" {
        return input
            .get("questions")
            .and_then(Value::as_object)
            .and_then(|m| i64::try_from(m.len()).ok());
    }
    let field = match standard {
        "openai" | "claude" => input.get("messages"),
        "gemini" => input.get("contents"),
        "openai-response" | "openai-embedding" => input.get("input"),
        "rerank" => input.get("documents"),
        _ => None,
    }?;
    if matches!(standard, "openai-response" | "openai-embedding") && field.is_string() {
        return Some(1);
    }
    field.as_array().and_then(|a| i64::try_from(a.len()).ok())
}

// Used only by the one-time migration for full, captured requests.
pub fn captured_message_count(standard: &str, body: &[u8]) -> Option<i64> {
    let parsed = serde_json::from_slice(body).ok()?;
    count_message_items(standard, request_payload(&parsed))
}

fn push_unique(out: &mut Vec<String>, val: &str) {
    let trimmed = val.trim();
    if !trimmed.is_empty() && !out.iter().any(|s| s == trimmed) {
        out.push(trimmed.to_string());
    }
}

pub(crate) fn collect_finish_from_json(standard: &str, val: &Value, out: &mut Vec<String>) {
    match standard {
        "openai" => {
            if let Some(choices) = val.get("choices").and_then(Value::as_array) {
                for c in choices {
                    if let Some(r) = c.get("finish_reason").and_then(Value::as_str) {
                        push_unique(out, r);
                    }
                }
            }
        }
        "openai-response" => {
            let target = val.get("response").filter(|v| v.is_object()).unwrap_or(val);
            if let Some(status) = target.get("status").and_then(Value::as_str) {
                if matches!(status, "completed" | "incomplete" | "failed" | "cancelled") {
                    out.clear();
                    push_unique(out, status);
                }
            }
        }
        "claude" => {
            if let Some(r) = val.get("stop_reason").and_then(Value::as_str) {
                push_unique(out, r);
            }
            if let Some(r) = val
                .get("delta")
                .and_then(|d| d.get("stop_reason"))
                .and_then(Value::as_str)
            {
                push_unique(out, r);
            }
            if let Some(r) = val
                .get("message")
                .and_then(|m| m.get("stop_reason"))
                .and_then(Value::as_str)
            {
                push_unique(out, r);
            }
        }
        "gemini" => {
            let inner = val.get("response").filter(|v| v.is_object()).unwrap_or(val);
            if let Some(cands) = inner.get("candidates").and_then(Value::as_array) {
                for c in cands {
                    if let Some(r) = c.get("finishReason").and_then(Value::as_str) {
                        push_unique(out, r);
                    }
                }
            }
        }
        _ => {}
    }
}

pub fn extract_finish_reason(standard: &str, content_type: &str, body: &[u8]) -> String {
    if body.is_empty() || standard == "other" {
        return String::new();
    }
    let mut reasons = Vec::new();
    let is_sse = content_type.to_ascii_lowercase().contains("text/event-stream");
    if is_sse {
        if let Ok(text) = std::str::from_utf8(body) {
            for line in text.lines() {
                let Some(rest) = line.strip_prefix("data:") else {
                    continue;
                };
                let payload = rest.trim();
                if payload.is_empty() || payload == "[DONE]" {
                    continue;
                }
                if let Ok(val) = serde_json::from_str::<Value>(payload) {
                    collect_finish_from_json(standard, &val, &mut reasons);
                }
            }
        }
    } else if let Ok(val) = serde_json::from_slice::<Value>(body) {
        collect_finish_from_json(standard, &val, &mut reasons);
    }
    reasons.join(", ")
}

pub fn classify(url: &Url, headers: &HeaderMap, body: &[u8], salt: &[u8]) -> Metadata {
    let parsed: Value = serde_json::from_slice(body).unwrap_or(Value::Null);
    let input = request_payload(&parsed);
    let path = url.path().to_ascii_lowercase();
    let contains = |name: &str| input.get(name).is_some();
    let trimmed_path = path.trim_end_matches('/');
    // Match existing Vue judge.ts, keeping Responses separate from Chat Completions.
    let standard =
        if trimmed_path.ends_with("/responses") {
            "openai-response"
        } else if trimmed_path.ends_with("/embeddings") {
            "openai-embedding"
        } else if trimmed_path.ends_with("/rerank") {
            "rerank"
        } else if trimmed_path.ends_with("/systemone") {
            "systemone"
        } else if path.contains("/chat/completions") || trimmed_path.ends_with("/completions") {
            "openai"
        } else if trimmed_path.ends_with("/v1/messages")
            || trimmed_path.ends_with("/v1/complete")
            || (header(headers, "anthropic-version").is_some() && contains("messages"))
        {
            "claude"
        } else if path.contains(":generatecontent")
            || path.contains(":streamgeneratecontent")
            || contains("contents")
        {
            "gemini"
        } else if contains("query") && contains("documents") {
            "rerank"
        } else if contains("state") && contains("questions") {
            "systemone"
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
    fn declared_client_identities() {
        let ua_cases = [
            ("pi/1.12.0 (linux; node/v24.24.0; x64)", "pi"),
            ("codex_cli_rs/0.180.0 (Linux 6.1; x86_64) Terminal/1", "codex"),
            ("codex_vscode/0.180.0", "codex"),
            ("claude-cli/2.1.358 (external, sdk-cli)", "claudecode"),
            ("deepseek-harness/0.4.0-rc.1 (+https://github.com/deepseek-ai/deepseek-harness) dsh-profile/sdk", "dsh"),
            ("goose/1.65.0", "goose"),
            ("goose-muse-code", "goose"),
            ("GitHubCopilotChat/0.44.0", "github-copilot"),
            ("GithubCopilot/1.155.0", "github-copilot"),
            ("Hermes-Agent/1.0.6", "hermes"),
            ("HermesAgent/1.0.6", "hermes"),
            ("openclaw/2026.12.21", "openclaw"),
            ("Cline/4.1.16 ai-sdk/provider-utils/1", "cline"),
            ("RooCode/3.40.0", "roo-code"),
            ("roo-code/3.40.0", "roo-code"),
            ("GeminiCLI/0.34.0/gemini-pro (linux; x64)", "gemini-cli"),
            ("opencode/1.14.28 ai-sdk/provider-utils/X", "opencode"),
            ("opencode/stable/2.1.4/tui", "opencode"),
            ("Continue/1.1.0", "continue"),
            ("OpenAI/JS 6.15.0 (pi)", "OpenAI"),
            ("Anthropic/Python 1.2.3", "Anthropic"),
            ("node-fetch", "node-fetch"),
            ("Mozilla/5.0 (Cline/4.0)", "Mozilla"),
            ("clinetest/1", "clinetest"),
            ("not-goose/1", "not-goose"),
            ("claude-code/0.1.0", "claude-code"),
            ("", ""),
        ];
        for (ua, expected) in ua_cases {
            assert_eq!(parse_client_from_ua(ua), expected, "{ua}");
            let headers = serde_json::to_string(&[("User-Agent",ua)]).unwrap();
            assert_eq!(client_from_headers_json(&headers), expected, "{ua}");
        }
        for (headers, expected) in [
            (r#"[["user-agent","OpenAI/Python 1"],["X-Title","Hermes Agent"],["HTTP-Referer","https://hermes-agent.nousresearch.com"]]"#, "hermes"),
            (r#"[["user-agent","OpenAI/Python 1"],["X-Title","Hermes Agent"]]"#, "OpenAI"),
            (r#"[["user-agent","OpenAI/Python 1"],["X-Title","Hermes Agent"],["HTTP-Referer","https://hermes-agent.nousresearch.com.evil.invalid"]]"#, "OpenAI"),
            (r#"[["User-Agent","pi/1.12.0"],["X-OpenRouter-Title","OpenClaw"],["HTTP-Referer","https://openclaw.ai"]]"#, "openclaw"),
            (r#"[["user-agent","GithubCopilot/1.155.0"],["editor-version","aider/0.86.0"]]"#, "aider"),
            (r#"[["user-agent","OpenAI/JS 6"],["originator","codex_cli_rs"]]"#, "codex"),
            (r#"[["user-agent","pi/1.12.0"],["originator","codex_cli_rs"]]"#, "pi"),
            (r#"[["user-agent","Cline/4"],["x-opencode-session","[redacted]"]]"#, "cline"),
            (r#"[["user-agent","OpenAI/JS 6"],["x-opencode-session","[redacted]"]]"#, "OpenAI"),
            ("invalid JSON", ""),
        ] {
            assert_eq!(client_from_headers_json(headers), expected, "{headers}");
        }
    }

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
            ("openai-embedding", r#"{"input":["a","b","c"]}"#, Some(3)),
            ("openai-embedding", r#"{"input":"single"}"#, Some(1)),
            ("rerank", r#"{"query":"q","documents":["a","b"]}"#, Some(2)),
            ("systemone", r#"{"state":{},"questions":{"a":{},"b":{}}}"#, Some(2)),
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
            (
                "/v1/embeddings",
                r#"{"model":"Qwen3-Embedding-0.6B","input":["hello"]}"#,
                "openai-embedding",
            ),
            (
                "/v1/rerank",
                r#"{"model":"Qwen3-Reranker-0.6B","query":"q","documents":["a"]}"#,
                "rerank",
            ),
            (
                "/v1/systemone",
                r#"{"model":"vllm-sr/d3-lite","state":{"tool":"bash","fullCommand":"pwd"},"questions":{"reversible":{"type":"noul"}}}"#,
                "systemone",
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
