mod auth;
mod classify;
mod db;
mod host_icons;
mod proxy;
mod storage;

use anyhow::{Context, Result, bail};
use auth::{ApiResult, Error, bad, check_mutation, hash_password, random_token, require};
use axum::{
    Json, Router,
    body::HttpBody,
    extract::{DefaultBodyLimit, Path, Query, Request, State},
    http::{HeaderMap, Method, StatusCode, header},
    response::{IntoResponse, Response},
    routing::{delete, get, post},
};
use clap::Parser;
use db::{Db, Filter, Route, Settings};
use host_icons::{HostIcon, normalize_host};
use rust_embed::RustEmbed;
use serde::Deserialize;
use serde_json::json;
use std::{
    collections::BTreeMap,
    net::{IpAddr, SocketAddr},
    path::PathBuf,
    sync::Arc,
};

#[derive(Parser, Debug)]
#[command(version, about = "LLM Better View Gateway standalone reverse proxy")]
struct Args {
    /// SQLite database path (defaults to OS-specific user data directory; existing legacy data is reused).
    #[arg(long)]
    db: Option<PathBuf>,
    #[arg(long, default_value = "127.0.0.1")]
    listen: IpAddr,
    #[arg(long, default_value_t = 9090)]
    port: u16,
    /// Mount the entire gateway under a URL path (e.g. /llm); defaults to the server root.
    #[arg(long, default_value = "/", value_parser = normalize_base_path)]
    base_path: String,
    #[arg(long, env = "LLMV_ADMIN_PASSWORD", hide_env_values = true)]
    admin_password: Option<String>,
    /// Explicit first-run opt-in. Subsequent changes are made through the web UI.
    #[arg(long)]
    no_auth: bool,
    #[arg(long, requires = "tls_key")]
    tls_cert: Option<PathBuf>,
    #[arg(long, requires = "tls_cert")]
    tls_key: Option<PathBuf>,
    /// Optional extra trusted CA certificate (PEM) for private HTTPS upstreams.
    #[arg(long)]
    upstream_ca: Option<PathBuf>,
    /// Global in-flight request-body budget, MiB (overload returns HTTP 503).
    #[arg(long, env = "LLMV_REQUEST_MEMORY_MIB", default_value_t = 512, value_parser = clap::value_parser!(u32).range(1..=4095))]
    request_memory_mib: u32,
    /// Global capture payload buffer budget, MiB (overload truncates capture, not proxy traffic).
    #[arg(long, env = "LLMV_CAPTURE_QUEUE_MIB", default_value_t = 128, value_parser = clap::value_parser!(u32).range(1..=2048))]
    capture_queue_mib: u32,
    /// Global response metadata inspection budget, MiB.
    #[arg(long, env = "LLMV_INSPECT_MEMORY_MIB", default_value_t = 64, value_parser = clap::value_parser!(u32).range(1..=2048))]
    inspect_memory_mib: u32,
    /// Disable console warning logs for incoming requests that do not match any enabled route.
    #[arg(long)]
    no_warn_unmatched: bool,
}

// Only unreserved ASCII path segments are accepted. Reject ambiguous encodings,
// dot segments and path/query delimiters before using the mount in routes,
// cookies or the embedded HTML.
fn normalize_base_path(value: &str) -> std::result::Result<String, String> {
    let err = "Base path must be / or an absolute path with non-empty ASCII URL-safe segments";
    if value == "/" {
        return Ok(String::new());
    }
    let path = value.strip_suffix('/').unwrap_or(value);
    let segments = path.strip_prefix('/').ok_or_else(|| err.to_string())?;
    if path.len() > 512
        || !segments.split('/').all(|segment| {
            !segment.is_empty()
                && segment != "."
                && segment != ".."
                && segment
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~'))
        })
    {
        return Err(err.into());
    }
    Ok(path.to_string())
}

const DEFAULT_DB_FILENAME: &str = "llm-better-view-gateway-flows.sqlite";

// Keep existing legacy databases in place, including their WAL and SHM files.
// Only fall back on a definitely absent path, never on permission/IO errors.
fn select_default_db(current: PathBuf, legacy: impl IntoIterator<Item = PathBuf>) -> PathBuf {
    if !matches!(current.try_exists(), Ok(false)) {
        return current;
    }
    for path in legacy {
        if !matches!(path.try_exists(), Ok(false)) {
            return path;
        }
    }
    // The image sets this to its previous persistent-volume path. No arbitrary
    // system paths are probed on native installations.
    if let Some(path) = std::env::var_os("LLMV_LEGACY_DB_PATH").filter(|s| !s.is_empty()) {
        let path = PathBuf::from(path);
        if !matches!(path.try_exists(), Ok(false)) {
            return path;
        }
    }
    current
}

fn db_in_user_data_dir(dir: PathBuf) -> PathBuf {
    let app_dir = dir.join("llm-better-view-gateway");
    select_default_db(
        app_dir.join(DEFAULT_DB_FILENAME),
        [
            app_dir.join("flows.sqlite"),
            dir.join("llm-better-view").join("flows.sqlite"),
        ],
    )
}

fn default_db_path() -> PathBuf {
    #[cfg(target_os = "windows")]
    {
        if let Some(dir) = std::env::var_os("LOCALAPPDATA")
            .or_else(|| std::env::var_os("APPDATA"))
            .filter(|s| !s.is_empty())
        {
            return db_in_user_data_dir(PathBuf::from(dir));
        }
    }
    #[cfg(target_os = "macos")]
    {
        if let Some(home) = std::env::var_os("HOME").filter(|s| !s.is_empty()) {
            return db_in_user_data_dir(
                PathBuf::from(home)
                    .join("Library")
                    .join("Application Support"),
            );
        }
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        if let Some(xdg) = std::env::var_os("XDG_DATA_HOME").filter(|s| !s.is_empty()) {
            return db_in_user_data_dir(PathBuf::from(xdg));
        }
        if let Some(home) = std::env::var_os("HOME").filter(|s| !s.is_empty()) {
            return db_in_user_data_dir(PathBuf::from(home).join(".local").join("share"));
        }
    }
    select_default_db(
        PathBuf::from(DEFAULT_DB_FILENAME),
        [
            PathBuf::from("llm-better-view-gateway.sqlite"),
            PathBuf::from("llm-view.sqlite"),
        ],
    )
}
fn sanitized_startup_args() -> Vec<String> {
    let mut out = Vec::new();
    let mut redact_next = false;
    for arg in std::env::args() {
        if redact_next {
            out.push("***".to_string());
            redact_next = false;
        } else if arg == "--admin-password" {
            out.push(arg);
            redact_next = true;
        } else if arg.starts_with("--admin-password=") {
            out.push("--admin-password=***".to_string());
        } else {
            out.push(arg);
        }
    }
    out
}

#[derive(Clone)]
struct App {
    db: Db,
    db_path: PathBuf,
    listen: String,
    base_path: String,
    index_html: Arc<Vec<u8>>,
    startup_args: Vec<String>,
    client: reqwest::Client,
    salt: Vec<u8>,
    secure_cookie: bool,
    warn_unmatched: bool,
    login_limit: Arc<tokio::sync::Semaphore>,
    request_budget: Arc<tokio::sync::Semaphore>,
    request_budget_limit: usize,
    inspect_budget: Arc<tokio::sync::Semaphore>,
    inspect_budget_limit: usize,
    parse_slots: Arc<tokio::sync::Semaphore>,
}
#[derive(RustEmbed)]
#[folder = "web/dist/"]
struct Assets;

#[tokio::main]
async fn main() -> Result<()> {
    // The DB and its WAL contain private conversations. Restrict new files by default.
    #[cfg(unix)]
    {
        unsafe extern "C" {
            fn umask(mask: u32) -> u32;
        }
        unsafe {
            umask(0o077);
        }
    }
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env().unwrap_or_else(|_| {
                tracing_subscriber::EnvFilter::new("llm_better_view_gateway=warn")
            }),
        )
        .init();
    // Explicitly use the same TLS crypto provider for the HTTP client and server.
    #[allow(deprecated)]
    let _ = rustls::crypto::ring::default_provider().install_default();
    let args = Args::parse();
    let index_html = Arc::new(mounted_index_html(&args.base_path)?);
    let db_path = args.db.unwrap_or_else(default_db_path);
    if let Some(parent) = db_path.parent().filter(|p| !p.as_os_str().is_empty()) {
        std::fs::create_dir_all(parent)?;
    }
    let db = Db::open(&db_path, args.capture_queue_mib as usize * 1024 * 1024)?;
    let shutdown_db = db.clone();
    if db.kv("settings").await?.is_none() {
        let mut settings = Settings::default();
        settings.auth_enabled = !args.no_auth;
        if let Some(password) = args.admin_password {
            if password.is_empty() {
                bail!("Use --no-auth to explicitly disable login; password cannot be empty")
            }
            db.save_kv("password_hash", hash_password(password).await?)
                .await?;
        }
        db.save_kv("settings", serde_json::to_string(&settings)?)
            .await?;
    }
    let needs_web_setup =
        db.settings().await?.auth_enabled && db.kv("password_hash").await?.is_none();
    let salt = match db.kv("fingerprint_salt").await? {
        Some(s) => hex::decode(s)?,
        None => {
            let s = random_token();
            db.save_kv("fingerprint_salt", s.clone()).await?;
            hex::decode(s)?
        }
    };
    let secure_cookie = args.tls_cert.is_some();
    if !db.settings().await?.auth_enabled && !args.listen.is_loopback() {
        eprintln!("WARNING: admin authentication is disabled on a non-loopback listener");
    }
    let mut client = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(std::time::Duration::from_secs(20))
        .pool_idle_timeout(std::time::Duration::from_secs(90));
    if let Some(ca) = args.upstream_ca {
        let bytes = std::fs::read(ca).context("read upstream CA PEM")?;
        for cert in reqwest::Certificate::from_pem_bundle(&bytes)? {
            client = client.add_root_certificate(cert);
        }
    }
    let client = client.build()?;
    let addr = SocketAddr::new(args.listen, args.port);
    let scheme = if secure_cookie { "https" } else { "http" };
    let listen = format!("{scheme}://{addr}{}", args.base_path);
    let admin_path = format!("{}/_admin", args.base_path);
    let app = App {
        db,
        db_path: db_path.clone(),
        listen: listen.clone(),
        base_path: args.base_path,
        index_html,
        startup_args: sanitized_startup_args(),
        client,
        salt,
        secure_cookie,
        warn_unmatched: !args.no_warn_unmatched,
        login_limit: Arc::new(tokio::sync::Semaphore::new(2)),
        request_budget: Arc::new(tokio::sync::Semaphore::new(
            args.request_memory_mib as usize * 1024 * 1024,
        )),
        request_budget_limit: args.request_memory_mib as usize * 1024 * 1024,
        inspect_budget: Arc::new(tokio::sync::Semaphore::new(
            args.inspect_memory_mib as usize * 1024 * 1024,
        )),
        inspect_budget_limit: args.inspect_memory_mib as usize * 1024 * 1024,
        parse_slots: Arc::new(tokio::sync::Semaphore::new(
            std::thread::available_parallelism()
                .map_or(4, |n| n.get())
                .clamp(2, 32),
        )),
    };
    let shutdown_inspect = app.inspect_budget.clone();
    let shutdown_inspect_limit = app.inspect_budget_limit as u32;
    let admin = Router::new()
        .route("/session", get(auth::session))
        .route("/session/refresh", post(auth::refresh_session))
        .route("/setup", post(auth::setup))
        .route("/login", post(auth::login))
        .route("/logout", post(auth::logout))
        .route("/info", get(system_info))
        .route("/flows", get(list))
        .route("/flows/batch-delete", post(batch_delete_flows))
        .route("/flows/cleanup-count", get(cleanup_count))
        .route("/flows/cleanup", post(cleanup_flows))
        .route("/flows/{id}", get(detail).delete(delete_flow))
        .route("/flows/{id}/body/{direction}", get(raw_body))
        .route("/facets", get(facets))
        .route("/settings", get(settings).put(save_settings))
        .route("/routes", get(routes).put(save_route))
        .route("/routes/reorder", axum::routing::put(reorder_routes))
        .route("/routes/{name}", delete(delete_route))
        .route("/host-icons", get(get_host_icons))
        .route(
            "/host-icons/{host}",
            axum::routing::put(put_host_icon).delete(delete_host_icon),
        )
        .layer(DefaultBodyLimit::max(128 * 1024))
        .layer(tower_http::set_header::SetResponseHeaderLayer::overriding(
            header::CACHE_CONTROL,
            header::HeaderValue::from_static("no-store"),
        ));
    let router = Router::new()
        .nest(&admin_path, admin)
        .fallback(dispatch)
        .with_state(app);
    println!("LLM Better View Gateway listening on {listen}");
    println!("Database: {}", db_path.display());
    if needs_web_setup {
        println!("First-run setup: open {listen} in your browser to set the admin password.");
    }
    if let (Some(cert), Some(key)) = (args.tls_cert, args.tls_key) {
        let config = axum_server::tls_rustls::RustlsConfig::from_pem_file(cert, key)
            .await
            .context("load TLS certificate/key")?;
        let handle = axum_server::Handle::new();
        let shutdown_handle = handle.clone();
        tokio::spawn(async move {
            shutdown_signal().await;
            shutdown_handle.graceful_shutdown(None);
        });
        axum_server::bind_rustls(addr, config)
            .handle(handle)
            .serve(router.into_make_service())
            .await?;
    } else {
        let listener = tokio::net::TcpListener::bind(addr).await?;
        axum::serve(listener, router)
            .with_graceful_shutdown(shutdown_signal())
            .await?;
    }
    // Network tasks have drained. Wait for large JSON metadata parsing jobs
    // to release their buffers and enqueue their terminal capture markers.
    let _inspect = shutdown_inspect
        .acquire_many_owned(shutdown_inspect_limit)
        .await?;
    shutdown_db.flush().await?;
    Ok(())
}
async fn shutdown_signal() {
    #[cfg(unix)]
    {
        let mut term = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
            .expect("install SIGTERM handler");
        tokio::select! {
            _ = tokio::signal::ctrl_c() => {},
            _ = term.recv() => {},
        }
    }
    #[cfg(not(unix))]
    {
        let _ = tokio::signal::ctrl_c().await;
    }
}
pub(crate) fn warn_unmatched(app: &App, method: &Method, path: &str, reason: &str) {
    if app.warn_unmatched {
        tracing::warn!(method = %method, path = %path, reason, "unmatched request");
    }
}

// Dispatch only the configured prefix, using the same settings snapshot for
// matching and forwarding. The reserved admin router is always more specific.
async fn dispatch(State(app): State<App>, req: Request) -> ApiResult<Response> {
    let outer_path = req.uri().path();
    // The admin router is mounted directly at the full external path. For
    // fallback dispatch, strip the mount only at a whole segment boundary.
    let path = if app.base_path.is_empty() {
        outer_path
    } else if outer_path == app.base_path {
        if req.method() != Method::GET && req.method() != Method::HEAD {
            warn_unmatched(
                &app,
                req.method(),
                outer_path,
                "method not allowed at base_path",
            );
            return Ok(StatusCode::NOT_FOUND.into_response());
        }
        let query = req
            .uri()
            .query()
            .map(|q| format!("?{q}"))
            .unwrap_or_default();
        let location = format!("{}/{}", app.base_path, query);
        return Ok((
            StatusCode::PERMANENT_REDIRECT,
            [(header::LOCATION, location)],
        )
            .into_response());
    } else if let Some(path) = outer_path
        .strip_prefix(&app.base_path)
        .filter(|p| p.starts_with('/'))
    {
        path
    } else {
        warn_unmatched(&app, req.method(), outer_path, "outside base_path");
        return Ok(StatusCode::NOT_FOUND.into_response());
    };
    // Never serve/forward an unmatched admin API path or its encoded variants.
    if path == "/_admin" || path.starts_with("/_admin/") {
        warn_unmatched(&app, req.method(), outer_path, "unknown admin path");
        return Ok(StatusCode::NOT_FOUND.into_response());
    }
    let config = app.db.config();
    let settings = &config.settings;
    if let Some(rest) = path
        .strip_prefix(&settings.proxy_prefix)
        .and_then(|suffix| suffix.strip_prefix('/'))
    {
        let name = rest.split('/').next().unwrap_or("");
        if !name.is_empty()
            && name.len() <= 64
            && name
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
        {
            if let Some(route) = config.routes.iter().find(|r| r.name == name && r.enabled) {
                return proxy::proxy(app, route.clone(), settings.clone(), req).await;
            }
            let reason = if config.routes.iter().any(|r| r.name == name) {
                "disabled route"
            } else {
                "unknown route"
            };
            warn_unmatched(&app, req.method(), outer_path, reason);
            return Err(Error(
                StatusCode::NOT_FOUND,
                "Unknown or disabled route".into(),
            ));
        }
        warn_unmatched(&app, req.method(), outer_path, "invalid route name");
        return Ok(StatusCode::NOT_FOUND.into_response());
    }
    if req.method() != Method::GET && req.method() != Method::HEAD {
        warn_unmatched(&app, req.method(), outer_path, "no matching proxy prefix");
        return Ok(StatusCode::NOT_FOUND.into_response());
    }
    let is_head = req.method() == Method::HEAD;
    let is_spa_path = matches!(
        path,
        "/" | "/settings" | "/settings/" | "/flows" | "/flows/"
    ) || path.strip_prefix("/flows/").is_some_and(|rest| {
        let mut parts = rest.split('/');
        let valid_id = parts
            .next()
            .is_some_and(|id| uuid::Uuid::parse_str(id).is_ok());
        let valid_suffix = match parts.next() {
            None | Some("request" | "response") => true,
            Some("http") => matches!(
                parts.next(),
                None | Some("headers" | "request" | "response" | "timing")
            ),
            _ => false,
        };
        valid_id && valid_suffix && parts.next().is_none()
    });
    let asset = if is_spa_path {
        "index.html"
    } else {
        path.trim_start_matches('/')
    };
    let mut response = serve_asset(asset, &app);
    if response.status() == StatusCode::NOT_FOUND {
        warn_unmatched(&app, req.method(), outer_path, "not found");
    }
    if is_head {
        // Fallback handlers do not receive axum's automatic GET/HEAD adaptation.
        if let Some(length) = response.body().size_hint().exact() {
            response
                .headers_mut()
                .insert(header::CONTENT_LENGTH, header::HeaderValue::from(length));
        }
        *response.body_mut() = axum::body::Body::empty();
    }
    Ok(response)
}
fn mounted_index_html(base_path: &str) -> Result<Vec<u8>> {
    let asset = Assets::get("index.html").context("Embedded index.html not found")?;
    let html =
        std::str::from_utf8(asset.data.as_ref()).context("Embedded index.html is not UTF-8")?;
    // Both markers are built into the trusted frontend entry point. Fail at
    // startup rather than serve a partially mounted HTML document.
    const META: &str = r#"name="llmv-base-path" content="""#;
    const BASE: &str = r#"<base href="/""#;
    if html.matches(META).count() != 1 || html.matches(BASE).count() != 1 {
        bail!("Embedded index.html is missing or duplicates the mount-path placeholders");
    }
    Ok(html
        .replace(
            META,
            &format!(r#"name="llmv-base-path" content="{base_path}""#),
        )
        .replace(BASE, &format!(r#"<base href="{base_path}/""#))
        .into_bytes())
}
fn serve_asset(path: &str, app: &App) -> Response {
    let body = if path == "index.html" {
        app.index_html.as_ref().clone()
    } else if let Some(asset) = Assets::get(path) {
        asset.data.into_owned()
    } else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let kind = mime_guess::from_path(path)
        .first_or_octet_stream()
        .to_string();
    ([(header::CONTENT_TYPE,kind),(header::CACHE_CONTROL,if path=="index.html"{"no-cache".into()}else{"public, max-age=3600".into()}),(header::CONTENT_SECURITY_POLICY,"default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self'; img-src 'self' data:; connect-src 'self'; object-src 'none'; frame-src 'none'; form-action 'none'; frame-ancestors 'none'; base-uri 'self'".into()),(header::X_CONTENT_TYPE_OPTIONS,"nosniff".into()),(header::REFERRER_POLICY,"no-referrer".into())],body).into_response()
}
async fn list(
    State(a): State<App>,
    h: HeaderMap,
    Query(f): Query<Filter>,
) -> ApiResult<Json<db::List>> {
    require(&a, &h).await?;
    Ok(Json(a.db.list(f).await?))
}
async fn facets(State(a): State<App>, h: HeaderMap) -> ApiResult<Json<db::Facets>> {
    require(&a, &h).await?;
    Ok(Json(a.db.facets().await?))
}
async fn detail(
    State(a): State<App>,
    h: HeaderMap,
    Path(id): Path<String>,
) -> ApiResult<Json<db::Detail>> {
    require(&a, &h).await?;
    Ok(Json(a.db.detail(id).await?.ok_or_else(|| {
        Error(StatusCode::NOT_FOUND, "Flow not found".into())
    })?))
}
async fn delete_flow(
    State(a): State<App>,
    h: HeaderMap,
    Path(id): Path<String>,
) -> ApiResult<StatusCode> {
    require(&a, &h).await?;
    check_mutation(&h)?;
    a.db.delete_flow(id).await?;
    Ok(StatusCode::NO_CONTENT)
}
#[derive(Deserialize)]
struct BatchDeleteRequest {
    ids: Vec<String>,
}
async fn batch_delete_flows(
    State(a): State<App>,
    h: HeaderMap,
    Json(req): Json<BatchDeleteRequest>,
) -> ApiResult<Json<serde_json::Value>> {
    require(&a, &h).await?;
    check_mutation(&h)?;
    if req.ids.is_empty() {
        return Err(bad("At least one flow id is required"));
    }
    if req.ids.len() > 1000 {
        return Err(bad("Cannot delete more than 1000 flows at once"));
    }
    let deleted = a.db.delete_flows(req.ids).await?;
    Ok(Json(json!({ "deleted": deleted })))
}
#[derive(Deserialize)]
struct TimeRangeQuery {
    from: Option<i64>,
    to: Option<i64>,
}
async fn cleanup_count(
    State(a): State<App>,
    h: HeaderMap,
    Query(q): Query<TimeRangeQuery>,
) -> ApiResult<Json<serde_json::Value>> {
    require(&a, &h).await?;
    if let (Some(from), Some(to)) = (q.from, q.to) {
        if from > to {
            return Err(bad("Start time must be before end time"));
        }
    }
    let count = a.db.count_flows_in_range(q.from, q.to).await?;
    Ok(Json(json!({ "count": count })))
}
async fn cleanup_flows(
    State(a): State<App>,
    h: HeaderMap,
    Json(req): Json<TimeRangeQuery>,
) -> ApiResult<Json<serde_json::Value>> {
    require(&a, &h).await?;
    check_mutation(&h)?;
    if let (Some(from), Some(to)) = (req.from, req.to) {
        if from > to {
            return Err(bad("Start time must be before end time"));
        }
    }
    let deleted = a.db.delete_flows_in_range(req.from, req.to).await?;
    Ok(Json(json!({ "deleted": deleted })))
}
async fn routes(State(a): State<App>, h: HeaderMap) -> ApiResult<Json<Vec<Route>>> {
    require(&a, &h).await?;
    Ok(Json(a.db.routes().await?))
}
async fn save_route(
    State(a): State<App>,
    h: HeaderMap,
    Json(r): Json<Route>,
) -> ApiResult<StatusCode> {
    require(&a, &h).await?;
    check_mutation(&h)?;
    r.validate().map_err(|e| bad(e.to_string()))?;
    a.db.save_route(r).await?;
    Ok(StatusCode::NO_CONTENT)
}
async fn delete_route(
    State(a): State<App>,
    h: HeaderMap,
    Path(name): Path<String>,
) -> ApiResult<StatusCode> {
    require(&a, &h).await?;
    check_mutation(&h)?;
    a.db.delete_route(name).await?;
    Ok(StatusCode::NO_CONTENT)
}
#[derive(Deserialize)]
struct ReorderRoutesRequest {
    names: Vec<String>,
}
async fn reorder_routes(
    State(a): State<App>,
    h: HeaderMap,
    Json(req): Json<ReorderRoutesRequest>,
) -> ApiResult<StatusCode> {
    require(&a, &h).await?;
    check_mutation(&h)?;
    a.db.reorder_routes(req.names).await?;
    Ok(StatusCode::NO_CONTENT)
}
async fn get_host_icons(
    State(a): State<App>,
    h: HeaderMap,
) -> ApiResult<Json<BTreeMap<String, HostIcon>>> {
    require(&a, &h).await?;
    Ok(Json(a.db.host_icons().await?))
}

async fn put_host_icon(
    State(a): State<App>,
    h: HeaderMap,
    Path(host): Path<String>,
    Json(icon): Json<HostIcon>,
) -> ApiResult<StatusCode> {
    require(&a, &h).await?;
    check_mutation(&h)?;
    let host = normalize_host(&host).map_err(|e| bad(e.to_string()))?;
    icon.validate().map_err(|e| bad(e.to_string()))?;
    if let HostIcon::Builtin { id } = &icon {
        if Assets::get(&format!("icons/host-icons/{id}.svg")).is_none() {
            return Err(bad("Unknown built-in icon"));
        }
    }
    a.db.save_host_icon(host, icon).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn delete_host_icon(
    State(a): State<App>,
    h: HeaderMap,
    Path(host): Path<String>,
) -> ApiResult<StatusCode> {
    require(&a, &h).await?;
    check_mutation(&h)?;
    let host = normalize_host(&host).map_err(|e| bad(e.to_string()))?;
    a.db.delete_host_icon(host).await?;
    Ok(StatusCode::NO_CONTENT)
}

pub(crate) fn build_time_ms() -> u64 {
    env!("LLMV_BUILD_TIME")
        .parse()
        .expect("build.rs emits Unix milliseconds")
}

async fn settings(State(a): State<App>, h: HeaderMap) -> ApiResult<Json<Settings>> {
    require(&a, &h).await?;
    Ok(Json(a.db.settings().await?))
}
async fn system_info(State(a): State<App>, h: HeaderMap) -> ApiResult<Json<serde_json::Value>> {
    require(&a, &h).await?;
    let db_bytes = std::fs::metadata(&a.db_path).map(|m| m.len()).unwrap_or(0);
    let mut wal_path = a.db_path.as_os_str().to_os_string();
    wal_path.push("-wal");
    let wal_bytes = std::fs::metadata(&wal_path).map(|m| m.len()).unwrap_or(0);
    let flow_count = a.db.flow_count().await?;
    let session = if let Some(t) = auth::cookie_token(&h) {
        let fp = classify::fingerprint(&a.salt, t);
        a.db.session_meta(fp)
            .await?
            .map(|(created, expires, refreshed)| {
                let fallback_created = expires.saturating_sub(86400 * 7 * 1000);
                let created_at = if created > 0 {
                    created
                } else {
                    fallback_created
                };
                let refreshed_at = if refreshed > 0 { refreshed } else { created_at };
                json!({
                    "created_at": created_at,
                    "expires_at": expires,
                    "refreshed_at": refreshed_at
                })
            })
    } else {
        None
    };
    Ok(Json(json!({
        "server": {
            "version": env!("CARGO_PKG_VERSION"),
            "build_hash": env!("LLMV_BUILD_HASH"),
            "build_time": build_time_ms(),
        },
        "listen": a.listen,
        "base_path": a.base_path,
        "startup_args": a.startup_args,
        "db_path": a.db_path.to_string_lossy(),
        "db_bytes": db_bytes,
        "wal_bytes": wal_bytes,
        "flow_count": flow_count,
        "performance": {
            "storage": a.db.stats(),
            "request_memory_bytes": a.request_budget_limit.saturating_sub(a.request_budget.available_permits()),
            "request_memory_limit": a.request_budget_limit,
            "inspect_memory_bytes": a.inspect_budget_limit.saturating_sub(a.inspect_budget.available_permits()),
            "inspect_memory_limit": a.inspect_budget_limit,
        },
        "session": session
    })))
}
#[derive(Deserialize)]
struct UpdateSettings {
    #[serde(flatten)]
    settings: Settings,
    password: Option<String>,
}
async fn save_settings(
    State(a): State<App>,
    h: HeaderMap,
    Json(u): Json<UpdateSettings>,
) -> ApiResult<Json<serde_json::Value>> {
    require(&a, &h).await?;
    check_mutation(&h)?;
    u.settings.validate().map_err(|e| bad(e.to_string()))?;
    let current = a.db.settings().await?;
    if let Some(p) = u.password.as_ref() {
        if p.is_empty() {
            return Err(bad(
                "Password cannot be empty; disable login explicitly instead",
            ));
        }
        a.db.save_kv("password_hash", hash_password(p.clone()).await?)
            .await?;
    }
    if u.settings.auth_enabled && a.db.kv("password_hash").await?.is_none() {
        return Err(bad("Set an admin password before enabling login"));
    }
    if current.auth_enabled != u.settings.auth_enabled || u.password.is_some() {
        a.db.clear_sessions().await?;
    }
    a.db.save_kv(
        "settings",
        serde_json::to_string(&u.settings).map_err(anyhow::Error::from)?,
    )
    .await?;
    Ok(Json(json!({"ok":true})))
}

async fn raw_body(
    State(a): State<App>,
    h: HeaderMap,
    Path((id, direction)): Path<(String, String)>,
) -> ApiResult<Response> {
    require(&a, &h).await?;
    let request = match direction.as_str() {
        "request" => true,
        "response" => false,
        _ => return Err(bad("Invalid direction")),
    };
    let bytes =
        a.db.raw_body(id, request)
            .await?
            .ok_or_else(|| Error(StatusCode::NOT_FOUND, "Flow not found".into()))?;
    Ok((
        [
            (header::CONTENT_TYPE, "application/octet-stream"),
            (header::CONTENT_DISPOSITION, "attachment"),
            (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
        ],
        bytes,
    )
        .into_response())
}
