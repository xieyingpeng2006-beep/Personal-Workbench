use super::{
    broker::{Broker, Policy},
    job::{Child, Job},
    protocol::{self, Event, Execute, HttpReply, Operation},
};
use std::{
    collections::HashMap,
    io::{Read, Write},
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    time::{Duration, Instant},
};

struct Run {
    owner: String,
    cancelled: AtomicBool,
    job: Arc<Job>,
}
impl Run {
    fn cancel(&self) {
        self.cancelled.store(true, Ordering::SeqCst);
        self.job.terminate();
    }
    fn check(&self, deadline: Instant) -> Result<(), String> {
        if self.cancelled.load(Ordering::SeqCst) {
            Err("cancelled".into())
        } else if Instant::now() >= deadline {
            Err("deadline_exceeded".into())
        } else {
            Ok(())
        }
    }
}
#[derive(Default)]
pub struct Supervisor {
    active: Arc<Mutex<HashMap<String, Arc<Run>>>>,
}
struct Registration {
    source: String,
    run: Arc<Run>,
    active: Arc<Mutex<HashMap<String, Arc<Run>>>>,
}
impl Drop for Registration {
    fn drop(&mut self) {
        self.run.cancel();
        if let Ok(mut active) = self.active.lock() {
            active.remove(&self.source);
        }
    }
}
struct CancelOnDrop(Arc<Run>);
impl Drop for CancelOnDrop {
    fn drop(&mut self) {
        self.0.cancel();
    }
}
impl Drop for Supervisor {
    fn drop(&mut self) {
        self.cancel_owner(None);
    }
}
impl Supervisor {
    /// Caller holds the registry gate, so no replacement run can start here.
    pub async fn cancel_source_and_wait(&self, source: &str) -> Result<(), String> {
        self.cancel_source(source);
        let deadline = Instant::now() + Duration::from_secs(2);
        loop {
            if !self
                .active
                .lock()
                .map_err(|_| "supervisor_unavailable")?
                .contains_key(source)
            {
                return Ok(());
            }
            if Instant::now() >= deadline {
                return Err("source_stop_timeout".into());
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    }
    pub fn cancel_source(&self, source: &str) {
        if let Ok(active) = self.active.lock() {
            if let Some(run) = active.get(source) {
                run.cancel();
            }
        }
    }
    pub fn cancel_owner(&self, owner: Option<&str>) {
        if let Ok(active) = self.active.lock() {
            for run in active
                .values()
                .filter(|run| owner.is_none_or(|owner| owner == run.owner))
            {
                run.cancel();
            }
        }
    }
    pub async fn execute(
        &self,
        exe: PathBuf,
        owner: String,
        source: String,
        script: String,
        policy: Policy,
        timeout: Duration,
    ) -> Result<String, String> {
        self.start_program(
            exe,
            owner,
            source,
            script,
            Broker::new(policy)?,
            (timeout, None),
        )?
        .wait()
        .await
    }
    pub async fn execute_lx(
        &self,
        exe: PathBuf,
        owner: String,
        source: String,
        script: String,
        policy: Policy,
        operation: Operation,
    ) -> Result<String, String> {
        self.start_lx(exe, owner, source, script, policy, operation)?
            .wait()
            .await
    }
    /// Register synchronously while the caller holds the registry gate.
    pub fn start_lx(
        &self,
        exe: PathBuf,
        owner: String,
        source: String,
        script: String,
        policy: Policy,
        operation: Operation,
    ) -> Result<Pending, String> {
        let timeout = if matches!(operation, Operation::Probe) {
            Duration::from_secs(15)
        } else {
            Duration::from_secs(5)
        };
        self.start_program(
            exe,
            owner,
            source,
            script,
            Broker::new(policy)?,
            (timeout, Some(operation)),
        )
    }
    #[cfg(test)]
    pub(crate) fn start_fixture(
        &self,
        script: String,
        operation: Operation,
        broker: Broker,
    ) -> Result<Pending, String> {
        self.start_program(
            PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("target/debug/workbench-tauri.exe"),
            "fixture".into(),
            "fixture".into(),
            script,
            broker,
            (Duration::from_secs(5), Some(operation)),
        )
    }
    fn start_program(
        &self,
        exe: PathBuf,
        owner: String,
        source: String,
        script: String,
        broker: Broker,
        settings: (Duration, Option<Operation>),
    ) -> Result<Pending, String> {
        let (timeout, operation) = settings;
        let initialization = matches!(operation, Some(Operation::Probe));
        if script.is_empty()
            || script.len() > protocol::MAX_SCRIPT
            || !(25..=15000).contains(&timeout.as_millis())
        {
            return Err("invalid_request".into());
        }
        let registration = {
            let mut active = self.active.lock().map_err(|_| "supervisor_unavailable")?;
            // Reject overload immediately: no unbounded spawn_blocking/IPC queue.
            if active.len() >= 2 || active.contains_key(&source) {
                return Err("worker_busy".into());
            }
            let run = Arc::new(Run {
                owner,
                cancelled: AtomicBool::new(false),
                job: Arc::new(Job::new()?),
            });
            active.insert(source.clone(), run.clone());
            Registration {
                source,
                run,
                active: self.active.clone(),
            }
        };
        let guard = CancelOnDrop(registration.run.clone());
        let runtime = tokio::runtime::Handle::current();
        let deadline = Instant::now() + timeout;
        let (sender, receiver) = tokio::sync::oneshot::channel();
        // Dedicated and globally bounded threads: never occupy the music or
        // Tauri blocking pool while waiting for a faulty plugin or its pipes.
        std::thread::Builder::new()
            .name("lx-supervisor".into())
            .spawn(move || {
                let result = run_worker(
                    &exe,
                    &registration.run,
                    (&script, operation),
                    broker,
                    timeout,
                    deadline,
                    runtime,
                );
                drop(registration);
                let _ = sender.send(result);
            })
            .map_err(|_| "supervisor_unavailable")?;
        Ok(Pending {
            guard,
            receiver,
            timeout,
            initialization,
        })
    }
}
/// Dropping before the first poll also kills a registered worker.
pub struct Pending {
    guard: CancelOnDrop,
    receiver: tokio::sync::oneshot::Receiver<Result<String, String>>,
    timeout: Duration,
    initialization: bool,
}
impl Pending {
    pub async fn wait(self) -> Result<String, String> {
        let result = tokio::time::timeout(self.timeout + Duration::from_secs(1), self.receiver)
            .await
            .map_err(|_| "deadline_exceeded".to_string())
            .and_then(|value| value.map_err(|_| "supervisor_failed".to_string()))
            .and_then(|value| value)
            .map_err(|error| {
                if self.initialization && error == "deadline_exceeded" {
                    "init_timeout".into()
                } else {
                    error
                }
            });
        drop(self.guard);
        result
    }
}

fn run_worker(
    exe: &std::path::Path,
    run: &Run,
    program: (&str, Option<Operation>),
    broker: Broker,
    timeout: Duration,
    deadline: Instant,
    runtime: tokio::runtime::Handle,
) -> Result<String, String> {
    run.check(deadline)?;
    let began = Instant::now();
    let id = uuid::Uuid::new_v4().to_string();
    let operation = match program.1 {
        Some(Operation::Probe) => "probe",
        Some(Operation::Search { .. }) => "search",
        Some(Operation::Resolve { .. }) => "resolve",
        None => "diagnostic",
    };
    eprintln!(
        "[lx-worker {id}] start operation={operation} bytes={} budget_ms={}",
        program.0.len(),
        timeout.as_millis()
    );
    let (child, mut output, mut input) = Child::spawn(exe, protocol::WORKER_ARG, run.job.clone())?;
    eprintln!(
        "[lx-worker {id}] spawned elapsed_ms={}",
        began.elapsed().as_millis()
    );
    let (sender, receiver) = std::sync::mpsc::sync_channel::<Vec<u8>>(16);
    // A faulty child may never read stdin. Isolate writes so the watchdog can
    // kill it, which releases the OS pipe before this thread is joined.
    let writer = std::thread::Builder::new()
        .name("lx-pipe-writer".into())
        .spawn(move || {
            for bytes in receiver {
                if input.write_all(&bytes).is_err() {
                    break;
                }
            }
        })
        .map_err(|_| "pipe_unavailable")?;
    let mut last_stage = None;
    let mut diagnostic_mask = 0u8;
    let mut error_reported = false;
    let mut console_count = 0u8;
    let mut http_started = HashMap::<u32, Instant>::new();
    let result: Result<String, String> = (|| {
        sender
            .try_send(protocol::encode(&Execute {
                id: id.clone(),
                script: program.0.into(),
                operation: program.1,
                timeout_ms: timeout.as_millis() as u64,
            })?)
            .map_err(|_| "pipe_closed")?;
        let mut network = NetworkTasks::default();
        let mut buffer = Vec::new();
        let mut started = false;
        let mut sequence = 0;
        loop {
            run.check(deadline)?;
            let finished: Vec<u32> = network
                .0
                .iter()
                .filter(|(_, task)| task.is_finished())
                .map(|(id, _)| *id)
                .collect();
            for sequence in finished {
                let task = network.0.remove(&sequence).unwrap();
                let mut reply = match runtime.block_on(task) {
                    Ok(Ok(reply)) => reply,
                    Ok(Err(error)) => failure(sequence, error),
                    Err(_) => failure(sequence, "http_cancelled".into()),
                };
                reply.sequence = sequence;
                if let Some(start) = http_started.remove(&sequence) {
                    eprintln!("[lx-worker {id}] http_end sequence={sequence} duration_ms={} outcome={} status={:?}", start.elapsed().as_millis(), reply.error.as_deref().unwrap_or("ok"), reply.status);
                }
                // The child may complete without waiting for outstanding HTTP.
                // A closed input must not hide its already buffered final frame.
                // At most eight replies exist; the 16-slot queue cannot overflow.
                let _ = sender.try_send(protocol::encode(&reply)?);
            }
            let available = Child::available(&output)?;
            if available > 0 {
                let mut chunk = vec![0; available.min(16384)];
                let count = output.read(&mut chunk).map_err(|_| "pipe_closed")?;
                if count == 0 {
                    return Err("worker_exited".into());
                }
                buffer.extend_from_slice(&chunk[..count]);
                if buffer.len() > protocol::MAX_FRAME + 4 {
                    return Err("frame_limit".into());
                }
            }
            while buffer.len() >= 4 {
                let size = u32::from_le_bytes(buffer[..4].try_into().unwrap()) as usize;
                if size == 0 || size > protocol::MAX_FRAME {
                    return Err("frame_limit".into());
                }
                if buffer.len() < size + 4 {
                    break;
                }
                let event: Event = protocol::read(&mut std::io::Cursor::new(&buffer[..size + 4]))?;
                buffer.drain(..size + 4);
                match event {
                    Event::Started { id: event_id } if event_id == id && !started => started = true,
                    Event::Diagnostic {
                        id: event_id,
                        stage,
                        elapsed_ms,
                    } if event_id == id
                        && started
                        && elapsed_ms <= timeout.as_millis() as u64 + 1000 =>
                    {
                        let bit = 1u8 << stage as u8;
                        if diagnostic_mask & bit != 0 {
                            return Err("protocol_error".into());
                        }
                        diagnostic_mask |= bit;
                        last_stage = Some(stage);
                        eprintln!(
                            "[lx-worker {id}] stage={stage:?} worker_ms={elapsed_ms} host_ms={}",
                            began.elapsed().as_millis()
                        );
                    }
                    Event::Completed {
                        id: event_id,
                        result,
                    } if event_id == id && started && result.len() <= 65536 => {
                        run.check(deadline)?;
                        return Ok(result);
                    }
                    Event::JsError {
                        id: event_id,
                        name,
                        message,
                        stack,
                    } if event_id == id
                        && started
                        && !error_reported
                        && name.len() <= 256
                        && message.len() <= 2048
                        && stack.len() <= 8192 =>
                    {
                        error_reported = true;
                        // Developer diagnostics only. Never propagate arbitrary JS text to IPC/UI.
                        // Escape terminal controls and redact common credential/URL payloads.
                        if cfg!(debug_assertions) {
                            eprintln!(
                                "[lx-worker {id}] js_error operation={operation} location={} name={} message={} stack={}",
                                diagnostic_text(&source_location(&stack)),
                                diagnostic_text(&name),
                                diagnostic_text(&message),
                                diagnostic_text(&stack)
                            );
                        }
                    }
                    Event::Console {
                        id: event_id,
                        level,
                        message,
                        stack,
                    } if event_id == id
                        && started
                        && console_count < 32
                        && message.len() <= 2048
                        && stack.len() <= 8192
                        && matches!(
                            level.as_str(),
                            "log"
                                | "warn"
                                | "error"
                                | "info"
                                | "debug"
                                | "trace"
                                | "dir"
                                | "dirxml"
                                | "table"
                                | "assert"
                                | "clear"
                                | "group"
                                | "groupCollapsed"
                                | "groupEnd"
                                | "count"
                                | "countReset"
                                | "time"
                                | "timeLog"
                                | "timeEnd"
                        ) =>
                    {
                        console_count += 1;
                        if cfg!(debug_assertions) {
                            eprintln!("[lx-worker {id}] console operation={operation} level={level} location={} message={}",
                                diagnostic_text(&source_location(&stack)), diagnostic_text(&message));
                            if console_count == 32 {
                                eprintln!("[lx-worker {id}] console_limit count=32 further_messages=omitted");
                            }
                        }
                    }
                    Event::Failed { id: event_id, code } if event_id == id && started => {
                        // Only fixed codes cross the boundary; never forward worker text.
                        return Err(match code.as_str() {
                            "deadline_exceeded" => "deadline_exceeded",
                            "output_limit" => "output_limit",
                            "invalid_result" => "invalid_result",
                            "init_error" => "init_error",
                            "unsupported_capability" => "unsupported_capability",
                            _ => "script_error",
                        }
                        .into());
                    }
                    Event::Http {
                        id: event_id,
                        sequence: next,
                        url,
                        options,
                    } if event_id == id && started && next == sequence + 1 && next <= 8 => {
                        sequence = next;
                        if network.0.len() >= 4 {
                            eprintln!("[lx-worker {id}] http_rejected sequence={next} reason=concurrency_limit");
                            let _ = sender
                                .try_send(protocol::encode(&failure(next, "http_busy".into()))?);
                        } else {
                            http_started.insert(next, Instant::now());
                            eprintln!(
                                "[lx-worker {id}] http_start sequence={next} elapsed_ms={}",
                                began.elapsed().as_millis()
                            );
                            let broker = broker.clone();
                            network.0.insert(
                                next,
                                runtime.spawn(async move {
                                    broker.request(&url, options, 256 * 1024).await
                                }),
                            );
                        }
                    }
                    Event::HttpCancel {
                        id: event_id,
                        sequence: cancel_id,
                    } if event_id == id && started && cancel_id > 0 && cancel_id <= sequence => {
                        if let Some(task) = network.0.remove(&cancel_id) {
                            task.abort();
                            if let Some(start) = http_started.remove(&cancel_id) {
                                eprintln!("[lx-worker {id}] http_cancel sequence={cancel_id} duration_ms={}", start.elapsed().as_millis());
                            }
                        }
                    }
                    _ => return Err("protocol_error".into()),
                }
            }
            if child.exited() && available == 0 {
                return Err("worker_exited".into());
            }
            std::thread::sleep(Duration::from_millis(5));
        }
    })();
    drop(child); // kill + reap, BEFORE waiting for a blocked pipe writer
    drop(sender);
    let _ = writer.join();
    eprintln!("[lx-worker {id}] finished elapsed_ms={} last_stage={last_stage:?} pending_http={} outcome={}", began.elapsed().as_millis(), http_started.len(), result.as_ref().map(|_| "ok").unwrap_or_else(|error| error.as_str()));
    result
}

#[derive(Default)]
struct NetworkTasks(HashMap<u32, tokio::task::JoinHandle<Result<HttpReply, String>>>);
impl Drop for NetworkTasks {
    fn drop(&mut self) {
        for task in self.0.values() {
            task.abort();
        }
    }
}
fn failure(sequence: u32, error: String) -> HttpReply {
    HttpReply {
        sequence,
        body: None,
        error: Some(error),
        status: None,
        headers: Default::default(),
    }
}

fn source_location(stack: &str) -> String {
    stack
        .split_once("lx-source.js:")
        .map(|(_, suffix)| {
            suffix
                .chars()
                .take_while(|c| c.is_ascii_digit() || *c == ':')
                .take(32)
                .collect::<String>()
        })
        .filter(|value| !value.is_empty())
        .map(|value| format!("lx-source.js:{value}"))
        .unwrap_or_else(|| "unavailable".into())
}

fn diagnostic_text(text: &str) -> String {
    let lines: Vec<String> = text
        .lines()
        .take(16)
        .map(|line| {
            let lower = line.to_ascii_lowercase();
            if [
                "cookie",
                "authorization",
                "api_key",
                "apikey",
                "api-key",
                "x-request-key",
                "password",
                "token=",
                "\"token\":",
                "access_token",
                "refresh_token",
                "bearer ",
                "secret=",
            ]
            .iter()
            .any(|key| lower.contains(key))
            {
                return "[redacted credential detail]".into();
            }
            line.split_whitespace()
                .map(|word| {
                    if word.contains("://") || word.len() > 96 {
                        "[redacted]"
                    } else {
                        word
                    }
                })
                .collect::<Vec<_>>()
                .join(" ")
        })
        .collect();
    // JSON encoding makes CR/LF/ESC and quotes inert in the terminal.
    serde_json::to_string(&lines.join("\n")).unwrap_or_else(|_| "\"unavailable\"".into())
}

#[cfg(test)]
mod diagnostic_tests {
    use super::{diagnostic_text, source_location};
    #[test]
    fn extracts_source_line_and_column_without_logging_source_text() {
        assert_eq!(
            source_location("at native\nat f (lx-source.js:266:17)"),
            "lx-source.js:266:17"
        );
        assert_eq!(source_location("at lx-source.js:2"), "lx-source.js:2");
        assert_eq!(source_location("at native"), "unavailable");
    }
    #[test]
    fn details_keep_error_context_but_redact_credentials_urls_and_controls() {
        let log = diagnostic_text("cannot read property 'aesEncrypt'\n at resolve (lx-source.js:12:4)\nAPI_KEY=private\nhttps://example.com/?token=private\n\u{1b}[2J");
        assert!(log.contains("aesEncrypt"));
        assert!(log.contains("lx-source.js:12:4"));
        assert!(!log.contains("private"));
        assert!(!log.contains('\u{1b}'));
        assert!(diagnostic_text("failed https://example.com/signed").contains("[redacted]"));
        assert!(diagnostic_text("unexpected token: 'undefined'").contains("undefined"));
    }
}
