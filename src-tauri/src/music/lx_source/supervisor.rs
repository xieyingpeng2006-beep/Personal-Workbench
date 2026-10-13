use super::{
    broker::{Broker, Policy},
    job::{Child, Job},
    protocol::{self, Event, Execute, HttpReply},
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
                    &script,
                    policy,
                    timeout,
                    deadline,
                    runtime,
                );
                drop(registration);
                let _ = sender.send(result);
            })
            .map_err(|_| "supervisor_unavailable")?;
        let result = tokio::time::timeout(timeout + Duration::from_secs(1), receiver)
            .await
            .map_err(|_| "deadline_exceeded")?
            .map_err(|_| "supervisor_failed")?;
        drop(guard);
        result
    }
}

fn run_worker(
    exe: &std::path::Path,
    run: &Run,
    script: &str,
    policy: Policy,
    timeout: Duration,
    deadline: Instant,
    runtime: tokio::runtime::Handle,
) -> Result<String, String> {
    run.check(deadline)?;
    let (child, mut output, mut input) = Child::spawn(exe, protocol::WORKER_ARG, run.job.clone())?;
    let (sender, receiver) = std::sync::mpsc::sync_channel::<Vec<u8>>(1);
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
    let result = (|| {
        let id = uuid::Uuid::new_v4().to_string();
        sender
            .try_send(protocol::encode(&Execute {
                id: id.clone(),
                script: script.into(),
                timeout_ms: timeout.as_millis() as u64,
            })?)
            .map_err(|_| "pipe_closed")?;
        let broker = Broker::new(policy)?;
        let mut buffer = Vec::new();
        let mut started = false;
        let mut sequence = 0;
        loop {
            run.check(deadline)?;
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
                    Event::Completed {
                        id: event_id,
                        result,
                    } if event_id == id && started && result.len() <= 65536 => {
                        run.check(deadline)?;
                        return Ok(result);
                    }
                    Event::Failed { id: event_id, code } if event_id == id && started => {
                        // Only fixed codes cross the boundary; never forward worker text.
                        return Err(match code.as_str() {
                            "deadline_exceeded" => "deadline_exceeded",
                            "output_limit" => "output_limit",
                            "invalid_result" => "invalid_result",
                            _ => "script_error",
                        }
                        .into());
                    }
                    Event::Http {
                        id: event_id,
                        sequence: next,
                        url,
                    } if event_id == id && started && next == sequence + 1 && next <= 8 => {
                        sequence = next;
                        let response = runtime.block_on(async {
                            let fetch = broker.get(&url); tokio::pin!(fetch);
                            loop { tokio::select! {
                                response = &mut fetch => break response,
                                _ = tokio::time::sleep(Duration::from_millis(10)) => { run.check(deadline)?; }
                            } }
                        });
                        run.check(deadline)?;
                        let (body, error) = match response {
                            Ok(body) => (Some(body), None),
                            Err(error) => (None, Some(error)),
                        };
                        sender
                            .try_send(protocol::encode(&HttpReply {
                                sequence,
                                body,
                                error,
                            })?)
                            .map_err(|_| "pipe_closed")?;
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
    result
}
