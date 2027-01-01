use crate::classify::{
    Metadata, captured_message_count, client_from_headers_json, extract_finish_reason, fingerprint,
};
use crate::host_icons::HostIcon;
use crate::storage::{CaptureJob, Command, Stats, Storage};
use anyhow::{Context, Result, bail};
use bytes::Bytes;
use rusqlite::{Connection, OptionalExtension, params, params_from_iter, types::Value as SqlValue};
use serde::{Deserialize, Serialize};
use std::sync::atomic::{AtomicBool, Ordering::Relaxed};
use std::time::{Duration, Instant};
use std::{
    collections::BTreeMap,
    path::Path,
    sync::{Arc, RwLock},
    time::{SystemTime, UNIX_EPOCH},
};
use tokio::sync::{OwnedSemaphorePermit, mpsc::OwnedPermit};

pub fn now() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as i64
}

#[derive(Clone)]
pub struct Db {
    storage: Storage,
    config: Arc<RwLock<Arc<Config>>>,
    facets_cache: Arc<tokio::sync::Mutex<Option<(Instant, Facets)>>>,
}
#[derive(Clone)]
pub struct Config {
    pub settings: Settings,
    pub routes: Vec<Route>,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct Settings {
    pub auth_enabled: bool,
    pub capture_bytes: usize,
    pub max_request_bytes: usize,
    pub gap_minutes: i64,
    pub proxy_prefix: String,
}
impl Default for Settings {
    fn default() -> Self {
        Self {
            auth_enabled: true,
            capture_bytes: 8 * 1024 * 1024,
            max_request_bytes: 32 * 1024 * 1024,
            gap_minutes: 30,
            proxy_prefix: "/proxy".into(),
        }
    }
}
impl Settings {
    pub fn validate(&self) -> Result<()> {
        if self.capture_bytes > 64 * 1024 * 1024
            || !(1024..=128 * 1024 * 1024).contains(&self.max_request_bytes)
            || !(1..=10080).contains(&self.gap_minutes)
        {
            bail!("Invalid capture, request or gap limits")
        }
        let valid_segment = |part: &str| {
            !part.is_empty()
                && part
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
        };
        let Some(path) = self.proxy_prefix.strip_prefix('/') else {
            bail!("Proxy prefix must start with /")
        };
        if self.proxy_prefix.len() > 256 || !path.split('/').all(valid_segment) {
            bail!(
                "Proxy prefix must contain non-empty path segments of ASCII letters, digits, - or _"
            )
        }
        let first = path.split('/').next().unwrap_or("").to_ascii_lowercase();
        if matches!(
            first.as_str(),
            "_admin" | "api" | "assets" | "icons" | "settings" | "flows"
        ) {
            bail!("Proxy prefix conflicts with a reserved server path")
        }
        Ok(())
    }
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Route {
    pub name: String,
    pub upstream: String,
    #[serde(default = "enabled")]
    pub enabled: bool,
}
fn enabled() -> bool {
    true
}
impl Route {
    pub fn validate(&self) -> Result<()> {
        if self.name.is_empty()
            || self.name.len() > 64
            || !self
                .name
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
        {
            bail!("Route name must be 1–64 ASCII letters, numbers, - or _")
        }
        let u = url::Url::parse(&self.upstream)?;
        if !matches!(u.scheme(), "http" | "https")
            || u.host_str().is_none()
            || !u.username().is_empty()
            || u.password().is_some()
            || u.query().is_some()
            || u.fragment().is_some()
        {
            bail!("Upstream must be an http(s) URL without credentials, query or fragment")
        }
        Ok(())
    }
}
#[derive(Clone, Debug, Serialize)]
pub struct Flow {
    pub id: String,
    pub started: i64,
    pub finished: Option<i64>,
    pub route: String,
    pub host: String,
    pub method: String,
    pub path: String,
    pub standard: String,
    pub model: String,
    pub key_id: String,
    pub key_mask: String,
    pub session: String,
    pub session_source: String,
    pub status: Option<i64>,
    pub state: String,
    pub content_type: String,
    pub req_bytes: i64,
    pub res_bytes: i64,
    pub req_truncated: bool,
    pub res_truncated: bool,
    pub error: Option<String>,
    pub preview_role: String,
    pub preview_text: String,
    pub message_count: Option<i64>,
    pub finish_reason: String,
    pub client: String,
}
#[derive(Serialize)]
pub struct Detail {
    #[serde(flatten)]
    pub flow: Flow,
    pub request_headers: serde_json::Value,
    pub response_headers: serde_json::Value,
    pub request_body: String,
    pub response_body: String,
}
#[derive(Debug, Default, Deserialize)]
pub struct Filter {
    pub host: Option<String>,
    pub key: Option<String>,
    pub model: Option<String>,
    pub standard: Option<String>,
    pub exclude_other: Option<bool>,
    pub from: Option<i64>,
    pub to: Option<i64>,
    pub limit: Option<usize>,
    pub offset: Option<usize>,
}
#[derive(Serialize)]
pub struct List {
    pub items: Vec<Flow>,
    pub total: i64,
}
#[derive(Clone, Serialize)]
pub struct Facets {
    pub hosts: Vec<String>,
    pub models: Vec<String>,
    pub keys: Vec<(String, String)>,
    pub standards: Vec<(String, i64)>,
}

const COLS: &str = "id,started,finished,route,host,method,path,standard,model,key_id,key_mask,session,session_source,status,state,content_type,req_bytes,res_bytes,req_truncated,res_truncated,error,preview_role,preview_text,request_headers,message_count,finish_reason";
fn row_flow(r: &rusqlite::Row<'_>) -> rusqlite::Result<Flow> {
    let req_headers: String = r.get(23)?;
    Ok(Flow {
        id: r.get(0)?,
        started: r.get(1)?,
        finished: r.get(2)?,
        route: r.get(3)?,
        host: r.get(4)?,
        method: r.get(5)?,
        path: r.get(6)?,
        standard: r.get(7)?,
        model: r.get(8)?,
        key_id: r.get(9)?,
        key_mask: r.get(10)?,
        session: r.get(11)?,
        session_source: r.get(12)?,
        status: r.get(13)?,
        state: r.get(14)?,
        content_type: r.get(15)?,
        req_bytes: r.get(16)?,
        res_bytes: r.get(17)?,
        req_truncated: r.get(18)?,
        res_truncated: r.get(19)?,
        error: r.get(20)?,
        preview_role: r.get(21)?,
        preview_text: r.get(22)?,
        message_count: r.get(24)?,
        finish_reason: r.get(25)?,
        client: client_from_headers_json(&req_headers),
    })
}
impl Db {
    pub fn open(path: &Path, capture_queue_bytes: usize) -> Result<Self> {
        let mut c = Connection::open(path).context("open SQLite")?;
        c.busy_timeout(std::time::Duration::from_secs(5))?;
        c.execute_batch("PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA foreign_keys=ON; PRAGMA wal_autocheckpoint=8192; PRAGMA journal_size_limit=67108864; PRAGMA cache_size=-65536;
            CREATE TABLE IF NOT EXISTS kv(k TEXT PRIMARY KEY,v TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS routes(name TEXT PRIMARY KEY,upstream TEXT NOT NULL,enabled INTEGER NOT NULL,sort_order INTEGER NOT NULL DEFAULT 0);
            CREATE TABLE IF NOT EXISTS host_icons(host TEXT PRIMARY KEY, icon TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY,expires INTEGER NOT NULL,created INTEGER NOT NULL DEFAULT 0,refreshed INTEGER NOT NULL DEFAULT 0);
            CREATE TABLE IF NOT EXISTS flows(
            id TEXT PRIMARY KEY, started INTEGER NOT NULL, finished INTEGER, route TEXT NOT NULL, host TEXT NOT NULL, method TEXT NOT NULL,path TEXT NOT NULL,
            standard TEXT NOT NULL, model TEXT NOT NULL,key_id TEXT NOT NULL,key_mask TEXT NOT NULL,session TEXT NOT NULL,session_source TEXT NOT NULL,
            status INTEGER,state TEXT NOT NULL DEFAULT 'pending',content_type TEXT NOT NULL DEFAULT '',req_bytes INTEGER NOT NULL,res_bytes INTEGER NOT NULL DEFAULT 0,
            req_truncated INTEGER NOT NULL,res_truncated INTEGER NOT NULL DEFAULT 0,error TEXT,request_headers TEXT NOT NULL,response_headers TEXT NOT NULL DEFAULT '[]',
            request_body BLOB NOT NULL,response_id TEXT,preview_role TEXT NOT NULL DEFAULT '',preview_text TEXT NOT NULL DEFAULT '',message_count INTEGER,finish_reason TEXT NOT NULL DEFAULT '');
            CREATE TABLE IF NOT EXISTS request_bodies(flow_id TEXT PRIMARY KEY REFERENCES flows(id) ON DELETE CASCADE,data BLOB NOT NULL);
            CREATE TABLE IF NOT EXISTS chunks(flow_id TEXT NOT NULL REFERENCES flows(id) ON DELETE CASCADE,seq INTEGER NOT NULL,data BLOB NOT NULL,PRIMARY KEY(flow_id,seq));
            CREATE INDEX IF NOT EXISTS flow_time ON flows(started DESC,id DESC);
            CREATE INDEX IF NOT EXISTS flow_host ON flows(host,started DESC);
            CREATE INDEX IF NOT EXISTS flow_model ON flows(model,started DESC);
            CREATE INDEX IF NOT EXISTS flow_key ON flows(key_id,started DESC);
            CREATE INDEX IF NOT EXISTS flow_standard ON flows(standard,started DESC);
            CREATE INDEX IF NOT EXISTS flow_response_id ON flows(route,key_id,response_id);
            CREATE INDEX IF NOT EXISTS flow_session ON flows(session,started DESC);
            UPDATE flows SET state='interrupted',finished=strftime('%s','now')*1000,error='server restarted' WHERE state='pending';")?;
        // Migrate existing databases missing preview columns.
        let mut stmt = c.prepare("PRAGMA table_info(flows)")?;
        let existing_cols: Vec<String> = stmt
            .query_map([], |r| r.get::<_, String>(1))?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        drop(stmt);
        if !existing_cols.iter().any(|col| col == "preview_role") {
            c.execute(
                "ALTER TABLE flows ADD COLUMN preview_role TEXT NOT NULL DEFAULT ''",
                [],
            )?;
        }
        if !existing_cols.iter().any(|col| col == "preview_text") {
            c.execute(
                "ALTER TABLE flows ADD COLUMN preview_text TEXT NOT NULL DEFAULT ''",
                [],
            )?;
        }
        if !existing_cols.iter().any(|col| col == "message_count") {
            // Alter and backfill atomically. Parse one captured body at a time,
            // only at migration, and never infer missing/truncated bodies.
            let tx = c.transaction()?;
            tx.execute("ALTER TABLE flows ADD COLUMN message_count INTEGER", [])?;
            {
                let mut next = tx.prepare("SELECT rowid,standard,CASE WHEN length(request_body)>0 THEN request_body ELSE COALESCE((SELECT data FROM request_bodies WHERE flow_id=flows.id),request_body) END FROM flows WHERE rowid>? AND req_truncated=0 AND req_bytes=length(CASE WHEN length(request_body)>0 THEN request_body ELSE COALESCE((SELECT data FROM request_bodies WHERE flow_id=flows.id),request_body) END) AND standard IN ('openai','claude','gemini','openai-response') ORDER BY rowid LIMIT 1")?;
                let mut update = tx.prepare("UPDATE flows SET message_count=? WHERE rowid=?")?;
                let mut last_rowid = i64::MIN;
                loop {
                    let row: Option<(i64, String, Vec<u8>)> = next
                        .query_row([last_rowid], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
                        .optional()?;
                    let Some((rowid, standard, body)) = row else {
                        break;
                    };
                    if let Some(count) = captured_message_count(&standard, &body) {
                        update.execute(params![count, rowid])?;
                    }
                    last_rowid = rowid;
                }
            }
            tx.commit()?;
        }
        if !existing_cols.iter().any(|col| col == "finish_reason") {
            let tx = c.transaction()?;
            tx.execute(
                "ALTER TABLE flows ADD COLUMN finish_reason TEXT NOT NULL DEFAULT ''",
                [],
            )?;
            {
                let mut next = tx.prepare("SELECT rowid,id,standard,content_type FROM flows WHERE rowid>? AND standard IN ('openai','claude','gemini','openai-response') ORDER BY rowid LIMIT 1")?;
                let mut chunks_stmt =
                    tx.prepare("SELECT data FROM chunks WHERE flow_id=? ORDER BY seq")?;
                let mut update = tx.prepare("UPDATE flows SET finish_reason=? WHERE rowid=?")?;
                let mut last_rowid = i64::MIN;
                loop {
                    let row: Option<(i64, String, String, String)> = next
                        .query_row([last_rowid], |r| {
                            Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?))
                        })
                        .optional()?;
                    let Some((rowid, id, standard, ct)) = row else {
                        break;
                    };
                    let mut body = Vec::new();
                    for chunk in chunks_stmt.query_map([&id], |r| r.get::<_, Vec<u8>>(0))? {
                        body.extend_from_slice(&chunk?);
                    }
                    let reason = extract_finish_reason(&standard, &ct, &body);
                    if !reason.is_empty() {
                        update.execute(params![reason, rowid])?;
                    }
                    last_rowid = rowid;
                }
            }
            tx.commit()?;
        }
        let mut sstmt = c.prepare("PRAGMA table_info(sessions)")?;
        let sess_cols: Vec<String> = sstmt
            .query_map([], |r| r.get::<_, String>(1))?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        drop(sstmt);
        if !sess_cols.iter().any(|col| col == "created") {
            c.execute(
                "ALTER TABLE sessions ADD COLUMN created INTEGER NOT NULL DEFAULT 0",
                [],
            )?;
        }
        if !sess_cols.iter().any(|col| col == "refreshed") {
            c.execute(
                "ALTER TABLE sessions ADD COLUMN refreshed INTEGER NOT NULL DEFAULT 0",
                [],
            )?;
        }
        let mut rstmt = c.prepare("PRAGMA table_info(routes)")?;
        let route_cols: Vec<String> = rstmt
            .query_map([], |r| r.get::<_, String>(1))?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        drop(rstmt);
        if !route_cols.iter().any(|col| col == "sort_order") {
            let tx = c.transaction()?;
            tx.execute(
                "ALTER TABLE routes ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0",
                [],
            )?;
            tx.execute("UPDATE routes SET sort_order = rowid", [])?;
            tx.commit()?;
        }
        let config = Arc::new(RwLock::new(Arc::new(load_config(&c)?)));
        Ok(Self {
            storage: Storage::new(c, path, capture_queue_bytes)?,
            config,
            facets_cache: Arc::new(tokio::sync::Mutex::new(None)),
        })
    }
    pub fn config(&self) -> Arc<Config> {
        self.config
            .read()
            .unwrap_or_else(|e| e.into_inner())
            .clone()
    }
    pub fn storage(&self) -> &Storage {
        &self.storage
    }
    pub fn stats(&self) -> Stats {
        self.storage.stats()
    }
    pub async fn flush(&self) -> Result<()> {
        self.call(|_| Ok(())).await
    }
    async fn call<T: Send + 'static>(
        &self,
        f: impl FnOnce(&mut Connection) -> Result<T> + Send + 'static,
    ) -> Result<T> {
        self.storage.write(f).await
    }
    async fn read<T: Send + 'static>(
        &self,
        f: impl FnOnce(&mut Connection) -> Result<T> + Send + 'static,
    ) -> Result<T> {
        self.storage.read(f).await
    }
    pub async fn kv(&self, k: &str) -> Result<Option<String>> {
        let k = k.to_owned();
        self.read(move |c| {
            Ok(c.query_row("SELECT v FROM kv WHERE k=?", [k], |r| r.get(0))
                .optional()?)
        })
        .await
    }
    pub async fn save_kv(&self, k: &str, v: String) -> Result<()> {
        let k = k.to_owned();
        let cache = self.config.clone();
        let settings = if k == "settings" {
            Some(serde_json::from_str::<Settings>(&v)?)
        } else {
            None
        };
        self.call(move |c| {
            c.execute(
                "INSERT INTO kv(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v",
                params![k, v],
            )?;
            if let Some(settings) = settings {
                let mut current = cache.write().unwrap_or_else(|e| e.into_inner());
                *current = Arc::new(Config {
                    settings,
                    routes: current.routes.clone(),
                });
            }
            Ok(())
        })
        .await
    }
    pub async fn settings(&self) -> Result<Settings> {
        Ok(self.config().settings.clone())
    }
    pub async fn host_icons(&self) -> Result<BTreeMap<String, HostIcon>> {
        self.read(|c| {
            let mut stmt = c.prepare("SELECT host,icon FROM host_icons ORDER BY host")?;
            let mut rows = stmt.query([])?;
            let mut icons = BTreeMap::new();
            while let Some(row) = rows.next()? {
                let host: String = row.get(0)?;
                let raw: String = row.get(1)?;
                icons.insert(host, serde_json::from_str(&raw)?);
            }
            Ok(icons)
        })
        .await
    }

    pub async fn save_host_icon(&self, host: String, icon: HostIcon) -> Result<()> {
        self.call(move |c| {
            c.execute(
                "INSERT INTO host_icons(host,icon) VALUES(?,?) ON CONFLICT(host) DO UPDATE SET icon=excluded.icon",
                params![host,serde_json::to_string(&icon)?],
            )?;
            Ok(())
        }).await
    }

    pub async fn delete_host_icon(&self, host: String) -> Result<()> {
        self.call(move |c| {
            c.execute("DELETE FROM host_icons WHERE host=?", [host])?;
            Ok(())
        })
        .await
    }

    pub async fn routes(&self) -> Result<Vec<Route>> {
        Ok(self.config().routes.clone())
    }
    pub async fn save_route(&self, r: Route) -> Result<()> {
        r.validate()?;
        let cache = self.config.clone();
        self.call(move |c| {
            c.execute(
                "INSERT INTO routes(name,upstream,enabled,sort_order) VALUES(?,?,?,COALESCE((SELECT MAX(sort_order) FROM routes),0)+1) ON CONFLICT(name) DO UPDATE SET upstream=excluded.upstream,enabled=excluded.enabled",
                params![r.name, r.upstream, r.enabled],
            )?;
            update_routes(c, &cache)?;
            Ok(())
        })
        .await
    }
    pub async fn reorder_routes(&self, names: Vec<String>) -> Result<()> {
        let cache = self.config.clone();
        self.call(move |c| {
            let tx = c.transaction()?;
            let mut existing: Vec<String> = {
                let mut s =
                    tx.prepare("SELECT name FROM routes ORDER BY sort_order ASC, rowid ASC")?;
                s.query_map([], |r| r.get(0))?
                    .collect::<rusqlite::Result<Vec<_>>>()?
            };
            let mut ordered = Vec::with_capacity(existing.len());
            for name in names {
                if let Some(pos) = existing.iter().position(|x| x == &name) {
                    ordered.push(existing.remove(pos));
                }
            }
            ordered.extend(existing);
            {
                let mut upd = tx.prepare("UPDATE routes SET sort_order=? WHERE name=?")?;
                for (idx, name) in ordered.iter().enumerate() {
                    upd.execute(params![(idx + 1) as i64, name])?;
                }
            }
            tx.commit()?;
            update_routes(c, &cache)?;
            Ok(())
        })
        .await
    }
    pub async fn delete_route(&self, n: String) -> Result<()> {
        let cache = self.config.clone();
        self.call(move |c| {
            c.execute("DELETE FROM routes WHERE name=?", [n])?;
            update_routes(c, &cache)?;
            Ok(())
        })
        .await
    }
    pub async fn create_session(&self, token: String, expires: i64) -> Result<()> {
        self.call(move |c| {
            let ts = now();
            c.execute("DELETE FROM sessions WHERE expires<?", [ts])?;
            c.execute(
                "INSERT INTO sessions(token,expires,created,refreshed) VALUES(?,?,?,?)",
                params![token, expires, ts, ts],
            )?;
            Ok(())
        })
        .await
    }
    pub async fn session_meta(&self, token: String) -> Result<Option<(i64, i64, i64)>> {
        self.read(move |c| {
            let ts = now();
            Ok(c.query_row(
                "SELECT created,expires,refreshed FROM sessions WHERE token=? AND expires>?",
                params![token, ts],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .optional()?)
        })
        .await
    }
    pub async fn refresh_session(&self, token: String, new_expires: i64) -> Result<bool> {
        self.call(move |c| {
            let ts = now();
            let updated = c.execute(
                "UPDATE sessions SET expires=?,refreshed=? WHERE token=? AND expires>?",
                params![new_expires, ts, token, ts],
            )?;
            Ok(updated > 0)
        })
        .await
    }
    pub async fn flow_count(&self) -> Result<i64> {
        self.read(|c| Ok(c.query_row("SELECT count(*) FROM flows", [], |r| r.get(0))?))
            .await
    }
    pub async fn has_session(&self, token: String) -> Result<bool> {
        self.read(move |c| {
            Ok(c.query_row(
                "SELECT expires>? FROM sessions WHERE token=?",
                params![now(), token],
                |r| r.get(0),
            )
            .optional()?
            .unwrap_or(false))
        })
        .await
    }
    pub async fn delete_session(&self, token: String) -> Result<()> {
        self.call(move |c| {
            c.execute("DELETE FROM sessions WHERE token=?", [token])?;
            Ok(())
        })
        .await
    }
    pub async fn clear_sessions(&self) -> Result<()> {
        self.call(|c| {
            c.execute("DELETE FROM sessions", [])?;
            Ok(())
        })
        .await
    }

    pub fn begin_capture(
        &self,
        mut row: Flow,
        meta: Metadata,
        request_headers: String,
        body: &Bytes,
        limit: usize,
        salt: Vec<u8>,
    ) -> Option<FlowWriter> {
        let reserve = || self.storage.tx.clone().try_reserve_owned().ok();
        let slots = (|| Some((reserve()?, reserve()?, reserve()?, reserve()?)))();
        let Some((start, headers, response_id, finish)) = slots else {
            self.storage.metrics.dropped_flows.fetch_add(1, Relaxed);
            self.storage
                .metrics
                .dropped_bytes
                .fetch_add(body.len().min(limit) as u64, Relaxed);
            return None;
        };
        let cap = body.len().min(limit);
        let budget = self.storage.bytes(cap);
        let saved = if budget.is_some() {
            cap
        } else {
            self.storage
                .metrics
                .dropped_bytes
                .fetch_add(cap as u64, Relaxed);
            row.req_truncated = true;
            0
        };
        let data = body[..saved].to_vec();
        let id = row.id.clone();
        let health = Arc::new(AtomicBool::new(false));
        let job = CaptureJob::new(health.clone(), budget, move |c| {
            if row.session.is_empty() {
                if let Some(prev) = meta.previous_response_id {
                    let parent:Option<String>=c.query_row("SELECT session FROM flows WHERE route=? AND key_id=? AND response_id=? ORDER BY started DESC LIMIT 1",params![row.route,row.key_id,prev],|r|r.get(0)).optional()?;
                    row.session = parent.filter(|s| !s.is_empty()).unwrap_or_else(|| {
                        fingerprint(
                            &salt,
                            &format!("response:{}:{}:{prev}", row.route, row.key_id),
                        )
                    });
                    row.session_source = "previous_response_id".into();
                }
            } else {
                row.session = fingerprint(&salt, &format!("{}:{}", row.route, row.session));
            }
            c.execute("INSERT INTO flows(id,started,route,host,method,path,standard,model,key_id,key_mask,session,session_source,req_bytes,req_truncated,request_headers,request_body,preview_role,preview_text,message_count) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,X'',?,?,?)",
            params![row.id,row.started,row.route,row.host,row.method,row.path,row.standard,row.model,row.key_id,row.key_mask,row.session,row.session_source,row.req_bytes,row.req_truncated,request_headers,row.preview_role,row.preview_text,row.message_count])?;
            if !data.is_empty() {
                // Mutable flow metadata stays small even for multi-megabyte user requests.
                c.execute(
                    "INSERT INTO request_bodies(flow_id,data) VALUES(?,?)",
                    params![row.id, data],
                )?;
            }
            Ok(())
        });
        start.send(Command::Capture(job.beginning()));
        Some(FlowWriter {
            storage: self.storage.clone(),
            id,
            health,
            headers: Some(headers),
            response_id: Some(response_id),
            finish: Some(finish),
        })
    }
    pub async fn list(&self, f: Filter) -> Result<List> {
        self.read(move |c| {
            let snapshot = c.transaction()?;
            let c = &*snapshot;
            let mut cond = Vec::new();
            let mut args = Vec::<SqlValue>::new();
            for (column, val) in [("host", f.host), ("key_id", f.key), ("model", f.model)] {
                if let Some(v) = val.filter(|s| !s.is_empty()) {
                    cond.push(format!("{column}=?"));
                    args.push(v.into())
                }
            }
            if let Some(v) = f.standard.filter(|s| !s.is_empty()) {
                if v == "openai-family" {
                    cond.push("standard IN ('openai','openai-response')".into());
                } else {
                    cond.push("standard=?".into());
                    args.push(v.into());
                }
            }
            if f.exclude_other.unwrap_or(false) {
                cond.push("standard!='other'".into());
            }
            if let Some(v) = f.from {
                cond.push("started>=?".into());
                args.push(v.into())
            }
            if let Some(v) = f.to {
                cond.push("started<=?".into());
                args.push(v.into())
            }
            let wh = if cond.is_empty() {
                String::new()
            } else {
                format!(" WHERE {}", cond.join(" AND "))
            };
            let total = c.query_row(
                &format!("SELECT count(*) FROM flows{wh}"),
                params_from_iter(args.iter()),
                |r| r.get(0),
            )?;
            args.push((f.limit.unwrap_or(100).clamp(1, 500) as i64).into());
            args.push((f.offset.unwrap_or(0).min(1_000_000) as i64).into());
            let mut s = c.prepare(&format!(
                "SELECT {COLS} FROM flows{wh} ORDER BY started DESC,id DESC LIMIT ? OFFSET ?"
            ))?;
            let items = s
                .query_map(params_from_iter(args.iter()), row_flow)?
                .collect::<rusqlite::Result<Vec<_>>>()?;
            Ok(List { items, total })
        })
        .await
    }
    pub async fn facets(&self) -> Result<Facets> {
        let mut cache = self.facets_cache.lock().await;
        if let Some((_, value)) = cache
            .as_ref()
            .filter(|(ts, _)| ts.elapsed() < Duration::from_secs(1))
        {
            return Ok(value.clone());
        }
        let value = self.read(|c|{
        let snapshot = c.transaction()?;
        let c = &*snapshot;
        fn strings(c:&Connection,sql:&str)->Result<Vec<String>>{let mut s=c.prepare(sql)?;Ok(s.query_map([],|r|r.get(0))?.collect::<rusqlite::Result<Vec<_>>>()?)}
        let hosts=strings(c,"SELECT DISTINCT host FROM flows ORDER BY host LIMIT 1000")?;
        let models=strings(c,"SELECT DISTINCT model FROM flows WHERE model<>'' ORDER BY model LIMIT 1000")?;
        let mut s=c.prepare("SELECT DISTINCT key_id,key_mask FROM flows WHERE key_id<>'' ORDER BY key_mask LIMIT 1000")?;
        let keys=s.query_map([],|r|Ok((r.get(0)?,r.get(1)?)))?.collect::<rusqlite::Result<Vec<_>>>()?;
        let mut s=c.prepare("SELECT standard,count(*) FROM flows GROUP BY standard ORDER BY standard")?;
        let standards=s.query_map([],|r|Ok((r.get(0)?,r.get(1)?)))?.collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(Facets{hosts,models,keys,standards})
    }).await?;
        *cache = Some((Instant::now(), value.clone()));
        Ok(value)
    }
    pub async fn detail(&self, id: String) -> Result<Option<Detail>> {
        self.read(move|c|{
        let snapshot = c.transaction()?;
        let c = &*snapshot;
        let base=c.query_row(&format!("SELECT {COLS},response_headers,CASE WHEN length(request_body)>0 THEN request_body ELSE COALESCE((SELECT data FROM request_bodies WHERE flow_id=flows.id),request_body) END AS request_body FROM flows WHERE id=?"),[&id],|r|Ok((row_flow(r)?,r.get::<_,String>("request_headers")?,r.get::<_,String>("response_headers")?,r.get::<_,Vec<u8>>("request_body")?))).optional()?;
        let Some((flow,h1,h2,req))=base else{return Ok(None)};
        let mut s=c.prepare("SELECT data FROM chunks WHERE flow_id=? ORDER BY seq")?;
        let mut res=Vec::new(); let mut rows=s.query([&id])?;while let Some(r)=rows.next()?{res.extend(r.get::<_,Vec<u8>>(0)?);}
        Ok(Some(Detail{flow,request_headers:serde_json::from_str(&h1)?,response_headers:serde_json::from_str(&h2)?,request_body:String::from_utf8_lossy(&req).into_owned(),response_body:String::from_utf8_lossy(&res).into_owned()}))
    }).await
    }
    pub async fn raw_body(&self, id: String, request: bool) -> Result<Option<Vec<u8>>> {
        self.read(move |c| {
            let snapshot = c.transaction()?;
            let c = &*snapshot;
            if request {
                return Ok(c
                    .query_row("SELECT CASE WHEN length(request_body)>0 THEN request_body ELSE COALESCE((SELECT data FROM request_bodies WHERE flow_id=flows.id),request_body) END FROM flows WHERE id=?", [id], |r| {
                        r.get(0)
                    })
                    .optional()?);
            }
            if !c.query_row(
                "SELECT EXISTS(SELECT 1 FROM flows WHERE id=?)",
                [&id],
                |r| r.get::<_, bool>(0),
            )? {
                return Ok(None);
            }
            let mut s = c.prepare("SELECT data FROM chunks WHERE flow_id=? ORDER BY seq")?;
            let mut res = Vec::new();
            let mut rows = s.query([id])?;
            while let Some(r) = rows.next()? {
                res.extend(r.get::<_, Vec<u8>>(0)?);
            }
            Ok(Some(res))
        })
        .await
    }
    pub async fn delete_flow(&self, id: String) -> Result<()> {
        self.call(move |c| {
            c.execute("DELETE FROM flows WHERE id=? AND state<>'pending'", [id])?;
            Ok(())
        })
        .await?;
        *self.facets_cache.lock().await = None;
        Ok(())
    }
    pub async fn delete_flows(&self, ids: Vec<String>) -> Result<usize> {
        let mut deleted = 0;
        for chunk in ids.chunks(16) {
            let args: Vec<SqlValue> = chunk.iter().cloned().map(SqlValue::from).collect();
            deleted += self
                .call(move |c| {
                    let placeholders = vec!["?"; args.len()].join(",");
                    let sql = format!(
                        "DELETE FROM flows WHERE state<>'pending' AND id IN ({placeholders})"
                    );
                    Ok(c.execute(&sql, params_from_iter(args.iter()))?)
                })
                .await?;
        }
        *self.facets_cache.lock().await = None;
        Ok(deleted)
    }
    pub async fn count_flows_in_range(&self, from: Option<i64>, to: Option<i64>) -> Result<i64> {
        self.read(move |c| {
            let mut cond = vec!["state<>'pending'".to_string()];
            let mut args = Vec::<SqlValue>::new();
            if let Some(v) = from {
                cond.push("started>=?".into());
                args.push(v.into());
            }
            if let Some(v) = to {
                cond.push("started<=?".into());
                args.push(v.into());
            }
            let sql = format!("SELECT count(*) FROM flows WHERE {}", cond.join(" AND "));
            Ok(c.query_row(&sql, params_from_iter(args.iter()), |r| r.get(0))?)
        })
        .await
    }
    pub async fn delete_flows_in_range(&self, from: Option<i64>, to: Option<i64>) -> Result<usize> {
        let high: i64 = self
            .read(
                |c| Ok(c.query_row("SELECT COALESCE(MAX(rowid),0) FROM flows", [], |r| r.get(0))?),
            )
            .await?;
        let mut deleted = 0;
        loop {
            let n = self.call(move |c| {
                let mut cond = vec!["state<>'pending'".to_string(), "rowid<=?".to_string()];
                let mut args = vec![SqlValue::Integer(high)];
                if let Some(v) = from { cond.push("started>=?".into()); args.push(v.into()); }
                if let Some(v) = to { cond.push("started<=?".into()); args.push(v.into()); }
                let sql = format!("DELETE FROM flows WHERE rowid IN (SELECT rowid FROM flows WHERE {} ORDER BY rowid LIMIT 16)", cond.join(" AND "));
                Ok(c.execute(&sql, params_from_iter(args.iter()))?)
            }).await?;
            deleted += n;
            if n == 0 {
                break;
            }
            tokio::task::yield_now().await;
        }
        *self.facets_cache.lock().await = None;
        Ok(deleted)
    }
}

fn load_routes(c: &Connection) -> Result<Vec<Route>> {
    let mut stmt =
        c.prepare("SELECT name,upstream,enabled FROM routes ORDER BY sort_order ASC,rowid ASC")?;
    Ok(stmt
        .query_map([], |r| {
            Ok(Route {
                name: r.get(0)?,
                upstream: r.get(1)?,
                enabled: r.get(2)?,
            })
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?)
}
fn load_config(c: &Connection) -> Result<Config> {
    let raw: Option<String> = c
        .query_row("SELECT v FROM kv WHERE k='settings'", [], |r| r.get(0))
        .optional()?;
    Ok(Config {
        settings: raw
            .map(|s| serde_json::from_str(&s))
            .transpose()?
            .unwrap_or_default(),
        routes: load_routes(c)?,
    })
}
fn update_routes(c: &Connection, cache: &RwLock<Arc<Config>>) -> Result<()> {
    let routes = load_routes(c)?;
    let mut current = cache.write().unwrap_or_else(|e| e.into_inner());
    *current = Arc::new(Config {
        settings: current.settings.clone(),
        routes,
    });
    Ok(())
}

/// A flow owns reserved queue slots for control messages. Overload can drop
/// payloads, but cannot crowd out the terminal marker of an admitted capture.
pub struct FlowWriter {
    storage: Storage,
    id: String,
    health: Arc<AtomicBool>,
    headers: Option<OwnedPermit<Command>>,
    response_id: Option<OwnedPermit<Command>>,
    finish: Option<OwnedPermit<Command>>,
}
impl FlowWriter {
    pub fn failed(&self) -> bool {
        self.health.load(Relaxed)
    }
    pub fn bytes(&self, len: usize) -> Option<OwnedSemaphorePermit> {
        self.storage.bytes(len)
    }
    pub fn drop_bytes(&self, n: usize) {
        self.storage
            .metrics
            .dropped_bytes
            .fetch_add(n as u64, Relaxed);
    }
    pub fn headers(&mut self, status: i64, ct: String, headers: String) {
        let Some(slot) = self.headers.take() else {
            return;
        };
        let id = self.id.clone();
        slot.send(Command::Capture(CaptureJob::new(
            self.health.clone(),
            None,
            move |c| {
                c.execute(
                    "UPDATE flows SET status=?,content_type=?,response_headers=? WHERE id=?",
                    params![status, ct, headers, id],
                )?;
                Ok(())
            },
        )));
    }
    pub fn chunk(
        &self,
        seq: i64,
        data: Vec<u8>,
        total: i64,
        truncated: bool,
        budget: Option<OwnedSemaphorePermit>,
    ) -> bool {
        let len = data.len();
        if self.failed() {
            self.drop_bytes(len);
            return false;
        }
        let id = self.id.clone();
        let health = self.health.clone();
        let metrics = self.storage.metrics.clone();
        let job = CaptureJob::new(self.health.clone(), budget, move |c| {
            // A failed earlier write makes subsequent body bytes non-contiguous.
            if health.load(Relaxed) {
                metrics.dropped_bytes.fetch_add(len as u64, Relaxed);
                return Ok(());
            }
            if !data.is_empty() {
                c.execute(
                    "INSERT INTO chunks(flow_id,seq,data) VALUES(?,?,?)",
                    params![id, seq, data],
                )?;
            }
            c.execute(
                "UPDATE flows SET res_bytes=?,res_truncated=? WHERE id=?",
                params![total, truncated, id],
            )?;
            Ok(())
        });
        if self.storage.tx.try_send(Command::Capture(job)).is_err() {
            self.drop_bytes(len);
            return false;
        }
        true
    }
    pub fn response_id(&mut self, rid: String, salt: Vec<u8>) {
        let Some(slot) = self.response_id.take() else {
            return;
        };
        let id = self.id.clone();
        slot.send(Command::Capture(CaptureJob::new(self.health.clone(), None, move |c|{
            let (route,key,session):(String,String,String)=c.query_row("SELECT route,key_id,session FROM flows WHERE id=?",[&id],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?)))?;
            let s=if session.is_empty(){fingerprint(&salt,&format!("response:{route}:{key}:{rid}"))}else{session};
            c.execute("UPDATE flows SET response_id=?,session=?,session_source=CASE WHEN session_source='' THEN 'response_id' ELSE session_source END WHERE id=?",params![rid,s,id])?;
            Ok(())
        })));
    }
    pub fn finish(
        &mut self,
        state: &'static str,
        error: Option<String>,
        total: i64,
        truncated: bool,
        reason: String,
    ) {
        let Some(slot) = self.finish.take() else {
            return;
        };
        let id = self.id.clone();
        let health = self.health.clone();
        slot.send(Command::Capture(CaptureJob::new(self.health.clone(), None, move |c| {
            let failed=health.load(Relaxed);
            let error=error.or_else(||failed.then(||"capture write failed".to_string()));
            c.execute("UPDATE flows SET finished=?,state=?,error=?,res_bytes=?,res_truncated=?,finish_reason=? WHERE id=?",params![now(),state,error,total,truncated||failed,reason,id])?;
            Ok(())
        })));
    }
}
impl Drop for FlowWriter {
    fn drop(&mut self) {
        self.finish(
            "interrupted",
            Some("client disconnected".into()),
            0,
            true,
            String::new(),
        );
    }
}
