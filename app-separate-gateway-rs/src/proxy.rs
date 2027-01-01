use crate::{
    App,
    auth::{ApiResult, Error, bad},
    classify::{classify, collect_finish_from_json, response_id, safe_headers, safe_path},
    db::{Flow, FlowWriter, Route, Settings, now},
    storage::Metrics,
};
use axum::{
    body::{Body, HttpBody, to_bytes},
    extract::Request,
    http::{HeaderMap, StatusCode, header},
    response::Response,
};
use bytes::{Bytes, BytesMut};
use futures_util::StreamExt;
use serde_json::Value;
use std::{
    sync::{Arc, atomic::Ordering::Relaxed},
    time::Instant,
};
use tokio::sync::{OwnedSemaphorePermit, Semaphore};
use url::Url;
use uuid::Uuid;
struct BudgetedRequest {
    body: Bytes,
    _budget: OwnedSemaphorePermit,
}
impl AsRef<[u8]> for BudgetedRequest {
    fn as_ref(&self) -> &[u8] {
        &self.body
    }
}

fn forward_headers(input: &HeaderMap, request: bool) -> HeaderMap {
    let connection: Vec<_> = input
        .get_all(header::CONNECTION)
        .iter()
        .filter_map(|v| v.to_str().ok())
        .flat_map(|v| v.split(',').map(|s| s.trim().to_ascii_lowercase()))
        .collect();
    let mut out = HeaderMap::new();
    for (k, v) in input {
        let n = k.as_str();
        if matches!(
            n,
            "connection"
                | "keep-alive"
                | "proxy-authenticate"
                | "proxy-authorization"
                | "te"
                | "trailer"
                | "transfer-encoding"
                | "upgrade"
        ) || connection.iter().any(|x| x == n)
            || (request && matches!(n, "host" | "content-length" | "accept-encoding"))
        {
            continue;
        }
        out.append(k.clone(), v.clone());
    }
    if request {
        out.insert(header::ACCEPT_ENCODING, "identity".parse().unwrap());
    }
    out
}

fn request_permit(app: &App, bytes: usize) -> ApiResult<OwnedSemaphorePermit> {
    app.request_budget
        .clone()
        .try_acquire_many_owned(bytes as u32)
        .map_err(|_| {
            app.db
                .storage()
                .metrics
                .request_rejected
                .fetch_add(1, Relaxed);
            Error(
                StatusCode::SERVICE_UNAVAILABLE,
                "Gateway request memory budget exhausted".into(),
            )
        })
}
fn too_large() -> Error {
    Error(
        StatusCode::PAYLOAD_TOO_LARGE,
        "Request exceeds configured limit".into(),
    )
}
async fn bounded_request_body(app: &App, body: Body, max: usize) -> ApiResult<Bytes> {
    let (body, budget) = if let Some(declared) = body.size_hint().exact() {
        if declared > max as u64 {
            return Err(too_large());
        }
        let bytes = declared as usize;
        let permit = request_permit(app, bytes)?;
        (
            to_bytes(body, bytes).await.map_err(|_| too_large())?,
            permit,
        )
    } else {
        // Charge chunked bodies incrementally. Never await more memory while
        // retaining a partially read request: reject explicitly on saturation.
        let mut stream = body.into_data_stream();
        let mut data = BytesMut::new();
        let mut budget = request_permit(app, 0)?;
        while let Some(chunk) = stream.next().await {
            let chunk = chunk.map_err(|_| too_large())?;
            if data.len().saturating_add(chunk.len()) > max {
                return Err(too_large());
            }
            budget.merge(request_permit(app, chunk.len())?);
            data.extend_from_slice(&chunk);
        }
        (data.freeze(), budget)
    };
    // Permit lives as long as any Bytes clone, including Reqwest's outgoing body.
    Ok(Bytes::from_owner(BudgetedRequest {
        body,
        _budget: budget,
    }))
}

pub async fn proxy(
    app: App,
    route: Route,
    settings: Settings,
    req: Request,
) -> ApiResult<Response> {
    let started = now();
    let request_started = Instant::now();
    let name = route.name.clone();
    // Preserve the raw encoded suffix and query; never accept a caller-provided upstream origin.
    let (parts, body) = req.into_parts();
    if parts.method == axum::http::Method::CONNECT || parts.headers.contains_key(header::UPGRADE) {
        return Err(Error(
            StatusCode::NOT_IMPLEMENTED,
            "Only HTTP(S) reverse proxying is supported".into(),
        ));
    }
    let prefix = format!("{}{}/{name}", app.base_path, settings.proxy_prefix);
    let suffix = parts
        .uri
        .path()
        .strip_prefix(&prefix)
        .ok_or_else(|| bad("Invalid route path"))?;
    let query = parts
        .uri
        .query()
        .map(|q| format!("?{q}"))
        .unwrap_or_default();
    let target = Url::parse(&format!(
        "{}{}{}",
        route.upstream.trim_end_matches('/'),
        if suffix.is_empty() { "/" } else { suffix },
        query
    ))
    .map_err(|_| bad("Invalid upstream path"))?;
    let base = Url::parse(&route.upstream).map_err(|_| bad("Invalid configured upstream"))?;
    if target.origin() != base.origin() {
        return Err(bad("Upstream origin mismatch"));
    }
    let request_body = bounded_request_body(&app, body, settings.max_request_bytes).await?;
    // Large JSON classification must not occupy the Tokio network workers.
    let meta = if request_body.len() >= 64 * 1024 {
        let slot = app
            .parse_slots
            .clone()
            .acquire_owned()
            .await
            .map_err(|_| bad("Metadata parser unavailable"))?;
        let (url, headers, body, salt) = (
            target.clone(),
            parts.headers.clone(),
            request_body.clone(),
            app.salt.clone(),
        );
        tokio::task::spawn_blocking(move || {
            let _slot = slot;
            classify(&url, &headers, &body, &salt)
        })
        .await
        .map_err(|_| {
            Error(
                StatusCode::INTERNAL_SERVER_ERROR,
                "Metadata parser failed".into(),
            )
        })?
    } else {
        classify(&target, &parts.headers, &request_body, &app.salt)
    };
    let id = Uuid::new_v4().to_string();
    let cap = settings.capture_bytes.min(request_body.len());
    let row = Flow {
        id: id.clone(),
        started,
        finished: None,
        route: name,
        host: match target.port() {
            Some(port) => format!("{}:{port}", target.host_str().unwrap_or("")),
            None => target.host_str().unwrap_or("").to_owned(),
        },
        method: parts.method.to_string(),
        path: safe_path(&target),
        standard: meta.standard.clone(),
        model: meta.model.clone(),
        key_id: meta.key_id.clone(),
        key_mask: meta.key_mask.clone(),
        session: meta.session.clone(),
        session_source: meta.session_source.clone(),
        status: None,
        state: "pending".into(),
        content_type: String::new(),
        req_bytes: request_body.len() as i64,
        res_bytes: 0,
        req_truncated: cap < request_body.len(),
        res_truncated: false,
        error: None,
        preview_role: meta.preview_role.clone(),
        preview_text: meta.preview_text.clone(),
        message_count: meta.message_count,
        finish_reason: String::new(),
        client: String::new(),
    };
    let writer = app.db.begin_capture(
        row,
        meta.clone(),
        safe_headers(&parts.headers),
        &request_body,
        settings.capture_bytes,
        app.salt.clone(),
    );
    let mut cap = Capture::new(
        writer,
        settings.capture_bytes,
        meta.standard,
        app.salt.clone(),
        app.inspect_budget.clone(),
        app.parse_slots.clone(),
        app.db.storage().metrics.clone(),
        request_started,
    );
    let is_head = parts.method == axum::http::Method::HEAD;
    let outgoing = app
        .client
        .request(parts.method, target)
        .headers(forward_headers(&parts.headers, true))
        .body(request_body);
    let response = match outgoing.send().await {
        Ok(r) => r,
        Err(e) => {
            let msg = if e.is_timeout() {
                "upstream timeout"
            } else {
                "upstream connection failed"
            };
            cap.end("failed", Some(msg.into()));
            return Err(Error(StatusCode::BAD_GATEWAY, msg.into()));
        }
    };
    let expected = response.content_length();
    let status = response.status();
    let ct = response
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_owned();
    let headers = forward_headers(response.headers(), false);
    cap.set_headers(status, &ct, safe_headers(response.headers()));
    // Some HTTP writers stop polling after the declared number of bytes, rather than
    // polling the stream to EOF. Finalize before yielding the final known-length chunk.
    if is_head
        || status == StatusCode::NO_CONTENT
        || status == StatusCode::NOT_MODIFIED
        || expected == Some(0)
    {
        cap.end("complete", None);
        let mut out = Response::new(Body::empty());
        *out.status_mut() = status;
        *out.headers_mut() = headers;
        return Ok(out);
    }
    let mut upstream = response.bytes_stream();
    let stream = async_stream::stream! {
        while let Some(item)=upstream.next().await{
            match item {
                Ok(chunk)=>{
                    cap.feed(&chunk);
                    let complete=expected.is_some_and(|n| cap.total as u64>=n);
                    if complete{cap.end("complete",None);}
                    yield Ok::<Bytes,std::io::Error>(chunk);
                    if complete{return;}
                }
                Err(_)=>{cap.end("failed",Some("upstream stream interrupted".into()));yield Err(std::io::Error::other("upstream stream interrupted"));return;}
            }
        }
        cap.end("complete",None);
    };
    let mut out = Response::new(Body::from_stream(stream));
    *out.status_mut() = status;
    *out.headers_mut() = headers;
    Ok(out)
}

// Per-flow capture is non-blocking with globally bounded payload buffers.
struct Capture {
    writer: Option<FlowWriter>,
    limit: usize,
    total: i64,
    saved: usize,
    seq: i64,
    pending: Vec<u8>,
    pending_budget: Option<OwnedSemaphorePermit>,
    last_flush: Instant,
    last_total: i64,
    finished: bool,
    standard: String,
    sse: bool,
    status_ok: bool,
    seen_sse_done: bool,
    reasons: Vec<String>,
    // Only keep a bounded JSON body or a single SSE line for metadata.
    scan: Vec<u8>,
    scan_budget: Option<OwnedSemaphorePermit>,
    scan_overflow: bool,
    response_id_seen: bool,
    salt: Vec<u8>,
    capture_failed: bool,
    inspect_budget: Arc<Semaphore>,
    parse_slots: Arc<Semaphore>,
    metrics: Arc<Metrics>,
    request_started: Instant,
    response_seen: bool,
}
const MAX_SSE_LINE: usize = 1024 * 1024;
const COMPLETE_JSON_LIMIT: usize = 512 * 1024;

fn merge_budget(target: &mut Option<OwnedSemaphorePermit>, permit: OwnedSemaphorePermit) {
    if let Some(existing) = target.as_mut() {
        existing.merge(permit);
    } else {
        *target = Some(permit);
    }
}

impl Capture {
    fn new(
        writer: Option<FlowWriter>,
        limit: usize,
        standard: String,
        salt: Vec<u8>,
        inspect_budget: Arc<Semaphore>,
        parse_slots: Arc<Semaphore>,
        metrics: Arc<Metrics>,
        request_started: Instant,
    ) -> Self {
        Self {
            writer,
            limit,
            total: 0,
            saved: 0,
            seq: 0,
            pending: Vec::new(),
            pending_budget: None,
            last_flush: Instant::now(),
            last_total: 0,
            finished: false,
            standard,
            sse: false,
            status_ok: false,
            seen_sse_done: false,
            reasons: Vec::new(),
            scan: Vec::new(),
            scan_budget: None,
            scan_overflow: false,
            response_id_seen: false,
            salt,
            capture_failed: false,
            inspect_budget,
            parse_slots,
            metrics,
            request_started,
            response_seen: false,
        }
    }
    fn set_headers(&mut self, status: StatusCode, ct: &str, headers: String) {
        self.sse = ct.to_ascii_lowercase().contains("text/event-stream");
        self.status_ok = status.is_success();
        if let Some(writer) = self.writer.as_mut() {
            writer.headers(status.as_u16() as i64, ct.to_owned(), headers);
        }
    }
    fn first_response(&mut self) {
        if !self.response_seen {
            self.response_seen = true;
            self.metrics.first_response(self.request_started.elapsed());
        }
    }
    fn set_id(&mut self, rid: String) {
        if !self.response_id_seen {
            if let Some(writer) = self.writer.as_mut() {
                writer.response_id(rid, self.salt.clone());
            }
            self.response_id_seen = true;
        }
    }
    fn scan_append(&mut self, part: &[u8], max: usize) -> bool {
        if self.scan.len().saturating_add(part.len()) > max {
            return false;
        }
        let Ok(permit) = self
            .inspect_budget
            .clone()
            .try_acquire_many_owned(part.len() as u32)
        else {
            return false;
        };
        merge_budget(&mut self.scan_budget, permit);
        self.scan.extend_from_slice(part);
        true
    }
    fn reset_scan(&mut self) {
        self.scan = Vec::new();
        self.scan_budget = None;
    }
    fn skip_scan(&mut self) {
        self.reset_scan();
        self.scan_overflow = true;
        self.metrics.finish_scan_skipped.fetch_add(1, Relaxed);
    }
    fn inspect_line(&mut self, line: &[u8]) {
        let Ok(text) = std::str::from_utf8(line) else {
            return;
        };
        let text = text.trim_end();
        if text == "event: message_stop" || text == "event: response.completed" {
            self.seen_sse_done = true;
        }
        let Some(payload) = text.strip_prefix("data:").map(str::trim) else {
            return;
        };
        if payload == "[DONE]" {
            self.seen_sse_done = true;
            return;
        }
        if payload.contains("\"message_stop\"") || payload.contains("\"response.completed\"") {
            self.seen_sse_done = true;
        }
        // Most SSE frames only contain token deltas. Avoid building a JSON tree
        // unless the frame can carry metadata we actually need.
        let candidate = match self.standard.as_str() {
            "openai" => payload.match_indices("\"finish_reason\"").any(|(i, k)| {
                payload[i + k.len()..]
                    .trim_start()
                    .strip_prefix(':')
                    .is_some_and(|v| v.trim_start().starts_with('"'))
            }),
            "claude" => payload.contains("\"stop_reason\""),
            "gemini" => payload.contains("\"finishReason\""),
            "openai-response" => !self.response_id_seen || payload.contains("\"status\""),
            _ => false,
        };
        if candidate {
            if let Ok(value) = serde_json::from_str::<Value>(payload) {
                collect_finish_from_json(&self.standard, &value, &mut self.reasons);
                if self.standard == "openai-response" && !self.response_id_seen {
                    if let Some(id) = response_id(&value) {
                        self.set_id(id);
                    }
                }
            }
        }
    }
    fn inspect_sse(&mut self, chunk: &[u8]) {
        for part in chunk.split_inclusive(|b| *b == b'\n') {
            let newline = part.ends_with(b"\n");
            if self.scan_overflow {
                if newline {
                    self.scan_overflow = false;
                }
                continue;
            }
            if self.scan.is_empty() && newline {
                if part.len() <= MAX_SSE_LINE {
                    self.inspect_line(part);
                } else {
                    self.metrics.finish_scan_skipped.fetch_add(1, Relaxed);
                }
            } else if self.scan_append(part, MAX_SSE_LINE) {
                if newline {
                    let line = std::mem::take(&mut self.scan);
                    self.inspect_line(&line);
                    self.scan_budget = None;
                }
            } else {
                self.skip_scan();
                if newline {
                    self.scan_overflow = false;
                }
            }
        }
    }
    fn feed(&mut self, chunk: &Bytes) {
        self.first_response();
        self.total = self.total.saturating_add(chunk.len() as i64);
        let count = chunk.len().min(self.limit.saturating_sub(self.saved));
        if self.writer.is_none() && count > 0 {
            self.metrics.dropped_bytes.fetch_add(count as u64, Relaxed);
            self.saved += count;
        }
        if let Some(writer) = self.writer.as_ref() {
            if self.capture_failed || writer.failed() {
                if count > 0 {
                    writer.drop_bytes(count);
                    self.saved += count;
                }
                self.capture_failed = true;
            } else if count > 0 {
                if let Some(permit) = writer.bytes(count) {
                    merge_budget(&mut self.pending_budget, permit);
                    self.pending.extend_from_slice(&chunk[..count]);
                    self.saved += count;
                } else {
                    writer.drop_bytes(count);
                    self.saved += count;
                    self.capture_failed = true;
                }
            }
            if self.sse {
                self.inspect_sse(chunk);
            } else if !self.scan_overflow {
                let max = self.limit.max(COMPLETE_JSON_LIMIT);
                if !self.scan_append(chunk, max) {
                    self.skip_scan();
                }
            }
            if self.seq == 0
                || self.pending.len() >= 65536
                || self.last_flush.elapsed().as_millis() >= 250
            {
                self.flush();
            }
        }
    }
    fn flush(&mut self) {
        if self.total == self.last_total && self.pending.is_empty() {
            return;
        }
        let Some(writer) = self.writer.as_ref() else {
            return;
        };
        // Keep the already-admitted prefix even if a later buffer reservation failed.
        let data = std::mem::take(&mut self.pending);
        let budget = self.pending_budget.take();
        if !self.capture_failed || !data.is_empty() {
            let truncated = self.capture_failed || self.total > self.saved as i64;
            if writer.chunk(self.seq, data, self.total, truncated, budget) {
                self.seq += 1;
            } else {
                self.capture_failed = true;
            }
        }
        self.last_total = self.total;
        self.last_flush = Instant::now();
    }
    fn end(&mut self, state: &'static str, error: Option<String>) {
        if self.finished {
            return;
        }
        if state == "complete" {
            self.first_response();
        }
        self.flush();
        self.finished = true;
        if self.sse && !self.scan.is_empty() && !self.scan_overflow {
            let line = std::mem::take(&mut self.scan);
            self.inspect_line(&line);
            self.scan_budget = None;
        }
        let Some(mut writer) = self.writer.take() else {
            return;
        };
        let truncated = self.capture_failed || self.total > self.saved as i64;
        let total = self.total;
        let error = error.or_else(|| {
            self.capture_failed
                .then(|| "capture buffer exhausted".into())
        });
        if self.sse {
            writer.finish(state, error, total, truncated, self.reasons.join(", "));
        } else if !self.scan_overflow {
            let body = std::mem::take(&mut self.scan);
            let budget = self.scan_budget.take();
            let standard = self.standard.clone();
            let salt = self.salt.clone();
            let capture_id = !self.response_id_seen;
            let large = body.len() > 64 * 1024;
            let finish = move || {
                let _budget = budget;
                let mut reasons = Vec::new();
                if let Ok(value) = serde_json::from_slice::<Value>(&body) {
                    collect_finish_from_json(&standard, &value, &mut reasons);
                    if standard == "openai-response" && capture_id && body.len() <= 256 * 1024 {
                        if let Some(id) = response_id(&value) {
                            writer.response_id(id, salt);
                        }
                    }
                }
                writer.finish(state, error, total, truncated, reasons.join(", "));
            };
            // Small Responses IDs must precede a subsequent chained request.
            if large && !(self.standard == "openai-response" && body_len_hint(total) <= 256 * 1024)
            {
                if let Ok(runtime) = tokio::runtime::Handle::try_current() {
                    let slots = self.parse_slots.clone();
                    runtime.spawn(async move {
                        // Incoming and outgoing large JSON share a bounded CPU pool.
                        let Ok(slot) = slots.acquire_owned().await else {
                            return;
                        };
                        let _ = tokio::task::spawn_blocking(move || {
                            let _slot = slot;
                            finish();
                        })
                        .await;
                    });
                } else {
                    finish();
                }
            } else {
                finish();
            }
        } else {
            writer.finish(state, error, total, truncated, String::new());
        }
    }
}
fn body_len_hint(total: i64) -> usize {
    usize::try_from(total).unwrap_or(usize::MAX)
}
impl Drop for Capture {
    fn drop(&mut self) {
        if self.finished {
            return;
        }
        let looks_complete = self.status_ok
            && ((self.sse && self.seen_sse_done)
                || (!self.sse
                    && self.total > 0
                    && !self.scan_overflow
                    && self.scan.len() <= COMPLETE_JSON_LIMIT
                    && serde_json::from_slice::<Value>(&self.scan).is_ok()));
        self.end(
            if looks_complete {
                "complete"
            } else {
                "interrupted"
            },
            if looks_complete {
                None
            } else {
                Some("client disconnected".into())
            },
        );
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn strips_hop_headers_and_keeps_auth() {
        let mut h = HeaderMap::new();
        h.insert("connection", "X-Hop".parse().unwrap());
        h.insert("x-hop", "foo".parse().unwrap());
        h.insert("authorization", "Bearer x".parse().unwrap());
        h.insert("host", "other".parse().unwrap());
        let out = forward_headers(&h, true);
        assert!(!out.contains_key("x-hop"));
        assert!(!out.contains_key("host"));
        assert!(out.contains_key("authorization"));
    }
}
