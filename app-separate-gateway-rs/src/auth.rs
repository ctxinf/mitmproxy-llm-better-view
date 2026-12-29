use crate::{App, classify::fingerprint, db::now};
use anyhow::{Result, anyhow};
use argon2::{Argon2, PasswordHash, PasswordHasher, PasswordVerifier, password_hash::SaltString};
use axum::{
    Json,
    http::{HeaderMap, StatusCode, header},
    response::{IntoResponse, Response},
};
use rand::{RngCore, rngs::OsRng};
use serde::Deserialize;
use serde_json::json;

pub struct Error(pub StatusCode, pub String);
impl IntoResponse for Error {
    fn into_response(self) -> Response {
        (self.0, Json(json!({"error":self.1}))).into_response()
    }
}
impl From<anyhow::Error> for Error {
    fn from(e: anyhow::Error) -> Self {
        tracing::error!(error=%e,"internal operation failed");
        Self(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Internal server error".into(),
        )
    }
}
pub type ApiResult<T> = std::result::Result<T, Error>;
pub fn bad(s: impl Into<String>) -> Error {
    Error(StatusCode::BAD_REQUEST, s.into())
}

pub fn random_token() -> String {
    let mut bytes = [0u8; 32];
    OsRng.fill_bytes(&mut bytes);
    hex::encode(bytes)
}
pub async fn hash_password(password: String) -> Result<String> {
    tokio::task::spawn_blocking(move || {
        let salt = SaltString::generate(&mut OsRng);
        Ok(Argon2::default()
            .hash_password(password.as_bytes(), &salt)
            .map_err(|e| anyhow!("{e}"))?
            .to_string())
    })
    .await?
}
pub async fn verify_password(password: String, hash: String) -> Result<bool> {
    tokio::task::spawn_blocking(move || {
        let parsed = PasswordHash::new(&hash).map_err(|e| anyhow!("{e}"))?;
        Ok(Argon2::default()
            .verify_password(password.as_bytes(), &parsed)
            .is_ok())
    })
    .await?
}

pub fn cookie_token(headers: &HeaderMap) -> Option<&str> {
    headers
        .get_all(header::COOKIE)
        .iter()
        .filter_map(|h| h.to_str().ok())
        .flat_map(|s| s.split(';'))
        .find_map(|s| s.trim().strip_prefix("llmv_session="))
        .filter(|s| s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit()))
}
pub async fn authenticated(app: &App, headers: &HeaderMap) -> Result<bool> {
    if !app.db.settings().await?.auth_enabled {
        return Ok(true);
    }
    if let Some(t) = cookie_token(headers) {
        return app.db.has_session(fingerprint(&app.salt, t)).await;
    }
    Ok(false)
}
pub async fn require(app: &App, headers: &HeaderMap) -> ApiResult<()> {
    if !authenticated(app, headers).await? {
        return Err(Error(StatusCode::UNAUTHORIZED, "Login required".into()));
    }
    Ok(())
}
// Same-origin JSON mutations; no permissive CORS and no cross-site form submission.
pub fn check_mutation(headers: &HeaderMap) -> ApiResult<()> {
    if headers.get("sec-fetch-site").and_then(|v| v.to_str().ok()) == Some("cross-site") {
        return Err(Error(
            StatusCode::FORBIDDEN,
            "Cross-site request rejected".into(),
        ));
    }
    if let Some(origin) = headers.get(header::ORIGIN) {
        let origin = origin
            .to_str()
            .ok()
            .and_then(|s| url::Url::parse(s).ok())
            .ok_or_else(|| bad("Invalid Origin"))?;
        let host = headers
            .get(header::HOST)
            .and_then(|v| v.to_str().ok())
            .unwrap_or("");
        let authority = origin
            .host_str()
            .map(|h| match origin.port() {
                Some(p) => format!("{h}:{p}"),
                None => h.to_string(),
            })
            .unwrap_or_default();
        if !authority.eq_ignore_ascii_case(host)
            && !(host.is_empty()
                && headers.get("sec-fetch-site").and_then(|v| v.to_str().ok())
                    == Some("same-origin"))
        {
            return Err(Error(StatusCode::FORBIDDEN, "Origin mismatch".into()));
        }
    }
    Ok(())
}
fn cookie(app: &App, value: &str, max_age: i64) -> String {
    format!(
        "llmv_session={value}; Path={}/_admin; HttpOnly; SameSite=Strict; Max-Age={max_age}{}",
        app.base_path,
        if app.secure_cookie { "; Secure" } else { "" }
    )
}
#[derive(Deserialize)]
pub struct Login {
    password: String,
}
pub async fn session(
    axum::extract::State(app): axum::extract::State<App>,
    headers: HeaderMap,
) -> ApiResult<Json<serde_json::Value>> {
    let auth_enabled = app.db.settings().await?.auth_enabled;
    let has_password = app.db.kv("password_hash").await?.is_some();
    Ok(Json(json!({
        "auth_enabled": auth_enabled,
        "needs_setup": auth_enabled && !has_password,
        "authenticated": authenticated(&app, &headers).await?,
        "server": {
            "version": env!("CARGO_PKG_VERSION"),
            "build_hash": env!("LLMV_BUILD_HASH"),
            "build_time": crate::build_time_ms()
        }
    })))
}
pub async fn setup(
    axum::extract::State(app): axum::extract::State<App>,
    headers: HeaderMap,
    Json(input): Json<Login>,
) -> ApiResult<Response> {
    check_mutation(&headers)?;
    if !app.db.settings().await?.auth_enabled {
        return Ok(Json(json!({"ok":true})).into_response());
    }
    if app.db.kv("password_hash").await?.is_some() {
        return Err(Error(
            StatusCode::CONFLICT,
            "Admin password is already configured".into(),
        ));
    }
    if input.password.trim().len() < 4 {
        return Err(bad("Password must be at least 4 characters"));
    }
    app.db
        .save_kv("password_hash", hash_password(input.password).await?)
        .await?;
    let token = random_token();
    let ttl = 86400 * 7;
    app.db
        .create_session(fingerprint(&app.salt, &token), now() + ttl * 1000)
        .await?;
    Ok((
        [(header::SET_COOKIE, cookie(&app, &token, ttl))],
        Json(json!({"ok":true})),
    )
        .into_response())
}
pub async fn login(
    axum::extract::State(app): axum::extract::State<App>,
    headers: HeaderMap,
    Json(input): Json<Login>,
) -> ApiResult<Response> {
    check_mutation(&headers)?;
    if !app.db.settings().await?.auth_enabled {
        return Ok(Json(json!({"ok":true})).into_response());
    }
    // Bound expensive password checks; no password or token is logged.
    let _permit = app
        .login_limit
        .clone()
        .try_acquire_owned()
        .map_err(|_| Error(StatusCode::TOO_MANY_REQUESTS, "Try again shortly".into()))?;
    let hash = app
        .db
        .kv("password_hash")
        .await?
        .ok_or_else(|| Error(StatusCode::UNAUTHORIZED, "No password configured".into()))?;
    if !verify_password(input.password, hash).await? {
        return Err(Error(StatusCode::UNAUTHORIZED, "Incorrect password".into()));
    }
    let token = random_token();
    let ttl = 86400 * 7;
    app.db
        .create_session(fingerprint(&app.salt, &token), now() + ttl * 1000)
        .await?;
    Ok((
        [(header::SET_COOKIE, cookie(&app, &token, ttl))],
        Json(json!({"ok":true})),
    )
        .into_response())
}
pub async fn refresh_session(
    axum::extract::State(app): axum::extract::State<App>,
    headers: HeaderMap,
) -> ApiResult<Response> {
    require(&app, &headers).await?;
    check_mutation(&headers)?;
    let ttl = 86400 * 7;
    if let Some(t) = cookie_token(&headers) {
        let fp = fingerprint(&app.salt, t);
        if app.db.refresh_session(fp, now() + ttl * 1000).await? {
            return Ok((
                [(header::SET_COOKIE, cookie(&app, t, ttl))],
                Json(json!({"ok": true})),
            )
                .into_response());
        }
    }
    Ok(Json(json!({"ok": true})).into_response())
}
pub async fn logout(
    axum::extract::State(app): axum::extract::State<App>,
    headers: HeaderMap,
) -> ApiResult<Response> {
    check_mutation(&headers)?;
    if let Some(t) = cookie_token(&headers) {
        app.db.delete_session(fingerprint(&app.salt, t)).await?
    }
    Ok((
        [(header::SET_COOKIE, cookie(&app, "", 0))],
        Json(json!({"ok":true})),
    )
        .into_response())
}
