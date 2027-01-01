//! SQLite I/O scheduling. Capture is best-effort and bounded; admin mutations are
//! acknowledged after commit. A single writer owns SQLite, while independent WAL
//! readers never wait on the application's writer queue.
use anyhow::{Context, Result, anyhow};
use rusqlite::{Connection, OpenFlags, TransactionBehavior};
use serde::Serialize;
use std::{
    path::Path,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, AtomicU64, Ordering::Relaxed},
    },
    time::{Duration, Instant},
};
use tokio::sync::{OwnedSemaphorePermit, Semaphore, mpsc, oneshot};

const COMMANDS: usize = 4096;
const READERS: usize = 4;
const BATCH_COMMANDS: usize = 256;
const BATCH_BYTES: usize = 32 * 1024 * 1024;
const BATCH_DELAY: Duration = Duration::from_millis(5);

#[derive(Default)]
pub struct Metrics {
    pub dropped_flows: AtomicU64,
    pub dropped_bytes: AtomicU64,
    pub write_errors: AtomicU64,
    pub write_batches: AtomicU64,
    pub write_commands: AtomicU64,
    pub writer_active_commands: AtomicU64,
    pub write_us: AtomicU64,
    pub write_max_us: AtomicU64,
    pub queue_wait_us: AtomicU64,
    pub queue_wait_max_us: AtomicU64,
    pub request_rejected: AtomicU64,
    pub finish_scan_skipped: AtomicU64,
    pub first_response_count: AtomicU64,
    pub first_response_us: AtomicU64,
    pub first_response_max_us: AtomicU64,
}
impl Metrics {
    pub fn first_response(&self, elapsed: Duration) {
        let us = elapsed.as_micros().min(u64::MAX as u128) as u64;
        self.first_response_count.fetch_add(1, Relaxed);
        self.first_response_us.fetch_add(us, Relaxed);
        self.first_response_max_us.fetch_max(us, Relaxed);
    }
}

#[derive(Serialize)]
pub struct Stats {
    pub queue_slots_used: usize,
    pub queue_slots_limit: usize,
    pub writer_active_commands: u64,
    pub capture_buffer_bytes: usize,
    pub capture_buffer_limit: usize,
    pub dropped_flows: u64,
    pub dropped_capture_bytes: u64,
    pub write_errors: u64,
    pub write_batches: u64,
    pub write_commands: u64,
    pub write_avg_us: u64,
    pub write_max_us: u64,
    pub queue_wait_avg_us: u64,
    pub queue_wait_max_us: u64,
    pub request_rejected: u64,
    pub finish_scan_skipped: u64,
    pub first_response_avg_us: u64,
    pub first_response_max_us: u64,
}

type AdminFn = Box<dyn FnOnce(&mut Connection) + Send>;
type CaptureFn = Box<dyn FnOnce(&Connection) -> Result<()> + Send>;

pub(crate) struct CaptureJob {
    execute: CaptureFn,
    health: Arc<AtomicBool>,
    queued_at: Instant,
    bytes: usize,
    begin: bool,
    // Keep the allocation budget until the transaction commits, not just dequeues.
    _budget: Option<OwnedSemaphorePermit>,
}
impl CaptureJob {
    pub(crate) fn new(
        health: Arc<AtomicBool>,
        budget: Option<OwnedSemaphorePermit>,
        execute: impl FnOnce(&Connection) -> Result<()> + Send + 'static,
    ) -> Self {
        let bytes = budget.as_ref().map_or(0, |p| p.num_permits());
        Self {
            execute: Box::new(execute),
            health,
            queued_at: Instant::now(),
            bytes,
            begin: false,
            _budget: budget,
        }
    }
    pub(crate) fn beginning(mut self) -> Self {
        self.begin = true;
        self
    }
}
pub(crate) enum Command {
    Admin(AdminFn),
    Capture(CaptureJob),
}

struct Readers {
    idle: Arc<Mutex<Vec<Connection>>>,
    slots: Arc<Semaphore>,
}
struct ReaderLease {
    conn: Option<Connection>,
    idle: Arc<Mutex<Vec<Connection>>>,
    _slot: OwnedSemaphorePermit,
}
impl Drop for ReaderLease {
    fn drop(&mut self) {
        if let Some(c) = self.conn.take() {
            self.idle.lock().unwrap_or_else(|e| e.into_inner()).push(c);
        }
    }
}

#[derive(Clone)]
pub struct Storage {
    pub(crate) tx: mpsc::Sender<Command>,
    readers: Option<Arc<Readers>>,
    pub budget: Arc<Semaphore>,
    capture_limit: usize,
    pub metrics: Arc<Metrics>,
}
impl Storage {
    pub fn new(conn: Connection, path: &Path, capture_limit: usize) -> Result<Self> {
        let readers = if path == Path::new(":memory:") || path.as_os_str().is_empty() {
            None // Preserve explicitly ephemeral SQLite databases.
        } else {
            let mut idle = Vec::with_capacity(READERS);
            for _ in 0..READERS {
                let c = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)
                    .context("open SQLite WAL reader")?;
                c.busy_timeout(Duration::from_secs(2))?;
                c.execute_batch("PRAGMA query_only=ON;")?;
                idle.push(c);
            }
            Some(Arc::new(Readers {
                idle: Arc::new(Mutex::new(idle)),
                slots: Arc::new(Semaphore::new(READERS)),
            }))
        };
        let (tx, rx) = mpsc::channel(COMMANDS);
        let metrics = Arc::new(Metrics::default());
        let writer_metrics = metrics.clone();
        std::thread::Builder::new()
            .name("llmv-sqlite-writer".into())
            .spawn(move || writer(conn, rx, writer_metrics))
            .context("start SQLite writer")?;
        Ok(Self {
            tx,
            readers,
            budget: Arc::new(Semaphore::new(capture_limit)),
            capture_limit,
            metrics,
        })
    }

    pub async fn write<T: Send + 'static>(
        &self,
        f: impl FnOnce(&mut Connection) -> Result<T> + Send + 'static,
    ) -> Result<T> {
        let (reply, result) = oneshot::channel();
        self.tx
            .send(Command::Admin(Box::new(move |c| {
                let _ = reply.send(f(c));
            })))
            .await
            .map_err(|_| anyhow!("SQLite writer stopped"))?;
        result.await.context("SQLite writer stopped")?
    }

    pub async fn read<T: Send + 'static>(
        &self,
        f: impl FnOnce(&mut Connection) -> Result<T> + Send + 'static,
    ) -> Result<T> {
        let Some(pool) = &self.readers else {
            return self.write(f).await;
        };
        // Acquire before spawn_blocking: no pile-up of OS threads waiting on a mutex.
        let slot = pool.slots.clone().acquire_owned().await?;
        let conn = pool
            .idle
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .pop()
            .ok_or_else(|| anyhow!("SQLite reader pool invariant"))?;
        let mut lease = ReaderLease {
            conn: Some(conn),
            idle: pool.idle.clone(),
            _slot: slot,
        };
        tokio::task::spawn_blocking(move || f(lease.conn.as_mut().expect("reader lease"))).await?
    }

    pub fn bytes(&self, len: usize) -> Option<OwnedSemaphorePermit> {
        self.budget
            .clone()
            .try_acquire_many_owned(u32::try_from(len).ok()?)
            .ok()
    }

    pub fn stats(&self) -> Stats {
        let m = &self.metrics;
        let batches = m.write_batches.load(Relaxed);
        let commands = m.write_commands.load(Relaxed);
        let responses = m.first_response_count.load(Relaxed);
        Stats {
            queue_slots_used: COMMANDS.saturating_sub(self.tx.capacity()),
            queue_slots_limit: COMMANDS,
            writer_active_commands: m.writer_active_commands.load(Relaxed),
            capture_buffer_bytes: self
                .capture_limit
                .saturating_sub(self.budget.available_permits()),
            capture_buffer_limit: self.capture_limit,
            dropped_flows: m.dropped_flows.load(Relaxed),
            dropped_capture_bytes: m.dropped_bytes.load(Relaxed),
            write_errors: m.write_errors.load(Relaxed),
            write_batches: batches,
            write_commands: commands,
            write_avg_us: m.write_us.load(Relaxed) / batches.max(1),
            write_max_us: m.write_max_us.load(Relaxed),
            queue_wait_avg_us: m.queue_wait_us.load(Relaxed) / commands.max(1),
            queue_wait_max_us: m.queue_wait_max_us.load(Relaxed),
            request_rejected: m.request_rejected.load(Relaxed),
            finish_scan_skipped: m.finish_scan_skipped.load(Relaxed),
            first_response_avg_us: m.first_response_us.load(Relaxed) / responses.max(1),
            first_response_max_us: m.first_response_max_us.load(Relaxed),
        }
    }
}

fn writer(mut conn: Connection, mut rx: mpsc::Receiver<Command>, metrics: Arc<Metrics>) {
    let mut deferred = None;
    while let Some(cmd) = deferred.take().or_else(|| rx.blocking_recv()) {
        match cmd {
            Command::Admin(job) => job(&mut conn),
            Command::Capture(first) => {
                let mut bytes = first.bytes;
                let mut jobs = vec![first];
                let start = Instant::now();
                // Never reorder a following admin command or flow mutation.
                while jobs.len() < BATCH_COMMANDS && bytes < BATCH_BYTES {
                    match rx.try_recv() {
                        Ok(Command::Capture(next)) => {
                            if bytes + next.bytes > BATCH_BYTES {
                                deferred = Some(Command::Capture(next));
                                break;
                            }
                            bytes += next.bytes;
                            jobs.push(next);
                        }
                        Ok(next @ Command::Admin(_)) => {
                            deferred = Some(next);
                            break;
                        }
                        Err(mpsc::error::TryRecvError::Disconnected) => break,
                        Err(mpsc::error::TryRecvError::Empty) if start.elapsed() < BATCH_DELAY => {
                            std::thread::sleep(Duration::from_millis(1))
                        }
                        Err(_) => break,
                    }
                }
                let start = Instant::now();
                metrics
                    .writer_active_commands
                    .store(jobs.len() as u64, Relaxed);
                let mut finished = Vec::with_capacity(jobs.len());
                let result = (|| -> Result<()> {
                    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
                    for job in jobs.drain(..) {
                        let wait = job.queued_at.elapsed().as_micros() as u64;
                        metrics.queue_wait_us.fetch_add(wait, Relaxed);
                        metrics.queue_wait_max_us.fetch_max(wait, Relaxed);
                        // Savepoints isolate individual flow errors; the outer transaction
                        // remains one commit regardless of the number of queued operations.
                        let result = (|| -> Result<()> {
                            tx.execute_batch("SAVEPOINT capture_job")?;
                            match (job.execute)(&tx) {
                                Ok(()) => tx.execute_batch("RELEASE capture_job")?,
                                Err(e) => {
                                    tx.execute_batch(
                                        "ROLLBACK TO capture_job; RELEASE capture_job",
                                    )?;
                                    return Err(e);
                                }
                            }
                            Ok(())
                        })();
                        if let Err(e) = result {
                            job.health.store(true, Relaxed);
                            metrics.write_errors.fetch_add(1, Relaxed);
                            if job.begin {
                                metrics.dropped_flows.fetch_add(1, Relaxed);
                            }
                            metrics.dropped_bytes.fetch_add(job.bytes as u64, Relaxed);
                            tracing::warn!(error=%e, "capture write failed");
                        }
                        finished.push((job.health, job._budget, job.bytes, job.begin));
                    }
                    tx.commit()?;
                    Ok(())
                })();
                if let Err(e) = result {
                    for job in jobs {
                        job.health.store(true, Relaxed);
                        if job.begin {
                            metrics.dropped_flows.fetch_add(1, Relaxed);
                        }
                        metrics.dropped_bytes.fetch_add(job.bytes as u64, Relaxed);
                        metrics.write_errors.fetch_add(1, Relaxed);
                    }
                    for (health, _, bytes, begin) in &finished {
                        health.store(true, Relaxed);
                        if *begin {
                            metrics.dropped_flows.fetch_add(1, Relaxed);
                        }
                        metrics.dropped_bytes.fetch_add(*bytes as u64, Relaxed);
                        metrics.write_errors.fetch_add(1, Relaxed);
                    }
                    tracing::warn!(error=%e, "capture transaction failed");
                }
                let us = start.elapsed().as_micros() as u64;
                metrics.write_batches.fetch_add(1, Relaxed);
                metrics
                    .write_commands
                    .fetch_add(finished.len() as u64, Relaxed);
                metrics.write_us.fetch_add(us, Relaxed);
                metrics.write_max_us.fetch_max(us, Relaxed);
                drop(finished);
                metrics.writer_active_commands.store(0, Relaxed);
            }
        }
    }
}
