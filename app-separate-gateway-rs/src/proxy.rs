use crate::{
    App,
    auth::{ApiResult, Error, bad},
    classify::{classify, response_id, safe_headers, safe_path},
    db::{Db, Flow, Settings, now},
};
use axum::{
    body::{Body, to_bytes},
    extract::Request,
    http::{HeaderMap, StatusCode, header},
    response::Response,
};
use bytes::Bytes;
use futures_util::StreamExt;
use serde_json::Value;
use url::Url;
use uuid::Uuid;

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

pub async fn proxy(app: App, name: String, settings: Settings, req: Request) -> ApiResult<Response> {
    let started = now();
    let route = match app.db.route(name.clone()).await? {
        Some(r) if r.enabled => r,
        Some(_) => {
            crate::warn_unmatched(&app, req.method(), req.uri().path(), "disabled route");
            return Err(Error(StatusCode::NOT_FOUND, "Unknown or disabled route".into()));
        }
        None => {
            crate::warn_unmatched(&app, req.method(), req.uri().path(), "unknown route");
            return Err(Error(StatusCode::NOT_FOUND, "Unknown or disabled route".into()));
        }
    };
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
    // Bounded request memory. The complete request still goes upstream even if capture is truncated.
    let request_body = to_bytes(body, settings.max_request_bytes)
        .await
        .map_err(|_| {
            Error(
                StatusCode::PAYLOAD_TOO_LARGE,
                "Request exceeds configured limit".into(),
            )
        })?;
    let meta = classify(&target, &parts.headers, &request_body, &app.salt);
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
    app.db
        .begin(
            row,
            meta.clone(),
            safe_headers(&parts.headers),
            request_body[..cap].to_vec(),
            app.salt.clone(),
        )
        .await?;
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
            let _ = app
                .db
                .finish(id, "failed", Some(msg.into()), 0, false)
                .await;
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
    app.db
        .headers(
            id.clone(),
            status.as_u16() as i64,
            ct.clone(),
            safe_headers(response.headers()),
        )
        .await?;
    let mut cap = Capture::new(
        app.db.clone(),
        id,
        settings.capture_bytes,
        meta.standard == "openai-response",
        ct.contains("text/event-stream"),
        status.is_success(),
        app.salt.clone(),
    );
    // Some HTTP writers stop polling after the declared number of bytes, rather than
    // polling the stream to EOF. Finalize before yielding the final known-length chunk.
    if is_head
        || status == StatusCode::NO_CONTENT
        || status == StatusCode::NOT_MODIFIED
        || expected == Some(0)
    {
        cap.end("complete", None).await;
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
                    cap.feed(&chunk).await;
                    let complete=expected.is_some_and(|n| cap.total as u64>=n);
                    if complete{cap.end("complete",None).await;}
                    yield Ok::<Bytes,std::io::Error>(chunk);
                    if complete{return;}
                }
                Err(_)=>{cap.end("failed",Some("upstream stream interrupted".into())).await;yield Err(std::io::Error::other("upstream stream interrupted"));return;}
            }
        }
        cap.end("complete",None).await;
    };
    let mut out = Response::new(Body::from_stream(stream));
    *out.status_mut() = status;
    *out.headers_mut() = headers;
    Ok(out)
}

// Bounded per-flow response capture. Forward chunks immediately; batch small SSE writes.
// The primary stream is never materialized as an in-memory response.
struct Capture {
    db: Db,
    id: String,
    limit: usize,
    total: i64,
    saved: usize,
    seq: i64,
    pending: Vec<u8>,
    last_flush: std::time::Instant,
    finished: bool,
    inspect_id: bool,
    sse: bool,
    status_ok: bool,
    seen_sse_done: bool,
    complete_buf: Vec<u8>,
    complete_buf_overflow: bool,
    scan: Vec<u8>,
    response_id_seen: bool,
    salt: Vec<u8>,
    capture_failed: bool,
}
impl Capture {
    fn new(
        db: Db,
        id: String,
        limit: usize,
        inspect_id: bool,
        sse: bool,
        status_ok: bool,
        salt: Vec<u8>,
    ) -> Self {
        Self {
            db,
            id,
            limit,
            total: 0,
            saved: 0,
            seq: 0,
            pending: Vec::with_capacity(65536),
            last_flush: std::time::Instant::now(),
            finished: false,
            inspect_id,
            sse,
            status_ok,
            seen_sse_done: false,
            complete_buf: Vec::new(),
            complete_buf_overflow: false,
            scan: Vec::new(),
            response_id_seen: false,
            salt,
            capture_failed: false,
        }
    }
    async fn set_id(&mut self, rid: String) {
        if !self.response_id_seen {
            if let Err(e) = self
                .db
                .set_response_id(self.id.clone(), rid, self.salt.clone())
                .await
            {
                tracing::warn!(error=%e,"could not index response id");
            } else {
                self.response_id_seen = true;
            }
        }
    }
    async fn feed(&mut self, chunk: &Bytes) {
        self.total = self.total.saturating_add(chunk.len() as i64);
        let count = chunk.len().min(self.limit.saturating_sub(self.saved));
        if count > 0 && !self.capture_failed {
            self.pending.extend_from_slice(&chunk[..count]);
            self.saved += count;
        }
        // Track terminal SSE markers or bounded JSON completeness so chunked responses where
        // the client closes immediately after the final frame are not mislabeled as disconnected.
        if self.sse {
            if !self.seen_sse_done {
                if let Ok(text) = std::str::from_utf8(chunk) {
                    if text.contains("data: [DONE]")
                        || text.contains("data:[DONE]")
                        || text.contains("\"message_stop\"")
                        || text.contains("\"response.completed\"")
                        || text.contains("event: message_stop")
                        || text.contains("event: response.completed")
                    {
                        self.seen_sse_done = true;
                    }
                }
            }
        } else if !self.complete_buf_overflow {
            if self.complete_buf.len() + chunk.len() <= 512 * 1024 {
                self.complete_buf.extend_from_slice(chunk);
            } else {
                self.complete_buf.clear();
                self.complete_buf_overflow = true;
            }
        }
        // Only inspect a bounded prefix for JSON, or small SSE event lines, not the entire stream.
        if self.inspect_id && !self.response_id_seen {
            if self.sse {
                for part in chunk.split_inclusive(|b| *b == b'\n') {
                    if self.scan.len() + part.len() > 256 * 1024 {
                        self.scan.clear();
                        continue;
                    }
                    self.scan.extend_from_slice(part);
                    if part.ends_with(b"\n") {
                        let value = std::str::from_utf8(&self.scan)
                            .ok()
                            .and_then(|s| s.trim().strip_prefix("data:"))
                            .and_then(|s| serde_json::from_str::<Value>(s.trim()).ok());
                        self.scan.clear();
                        if let Some(id) = value.as_ref().and_then(response_id) {
                            self.set_id(id).await;
                            break;
                        }
                    }
                }
            } else if self.scan.len() + chunk.len() <= 256 * 1024 {
                self.scan.extend_from_slice(chunk)
            } else {
                self.inspect_id = false;
                self.scan.clear()
            }
        }
        if self.seq == 0
            || self.pending.len() >= 65536
            || self.last_flush.elapsed().as_millis() >= 250
        {
            self.flush().await;
        }
    }
    async fn flush(&mut self) {
        if self.capture_failed {
            return;
        }
        let data = std::mem::take(&mut self.pending);
        let truncated = self.total > self.saved as i64;
        match self
            .db
            .chunk(self.id.clone(), self.seq, data, self.total, truncated)
            .await
        {
            Ok(()) => self.seq += 1,
            Err(e) => {
                self.capture_failed = true;
                tracing::warn!(error=%e,"capture write failed");
            }
        }
        self.last_flush = std::time::Instant::now();
    }
    async fn end(&mut self, state: &'static str, error: Option<String>) {
        if self.finished {
            return;
        }
        self.flush().await;
        if self.inspect_id && !self.sse && !self.response_id_seen {
            if let Some(rid) = serde_json::from_slice::<Value>(&self.scan)
                .ok()
                .as_ref()
                .and_then(response_id)
            {
                self.set_id(rid).await;
            }
        }
        let error = error.or_else(|| self.capture_failed.then(|| "capture write failed".into()));
        let _ = self
            .db
            .finish(
                self.id.clone(),
                state,
                error,
                self.total,
                self.capture_failed || self.total > self.saved as i64,
            )
            .await;
        self.finished = true;
    }
}
impl Drop for Capture {
    fn drop(&mut self) {
        if self.finished {
            return;
        }
        // Preserve partial data on client disconnect or dropped response body.
        // If a chunked 2xx stream already delivered its terminal SSE marker or complete JSON body,
        // treat the client closing the socket immediately as a normal completion.
        let looks_complete = self.status_ok
            && ((self.sse && self.seen_sse_done)
                || (!self.sse
                    && self.total > 0
                    && !self.complete_buf_overflow
                    && serde_json::from_slice::<Value>(&self.complete_buf).is_ok()));
        if let Ok(runtime) = tokio::runtime::Handle::try_current() {
            let (db, id, seq, pending, total, truncated) = (
                self.db.clone(),
                self.id.clone(),
                self.seq,
                std::mem::take(&mut self.pending),
                self.total,
                self.capture_failed || self.total > self.saved as i64,
            );
            let state = if looks_complete { "complete" } else { "interrupted" };
            let err = if looks_complete {
                None
            } else {
                Some("client disconnected".into())
            };
            runtime.spawn(async move {
                let _ = db.chunk(id.clone(), seq, pending, total, truncated).await;
                let _ = db.finish(id, state, err, total, truncated).await;
            });
        }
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
