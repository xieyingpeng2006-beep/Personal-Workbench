//! Actual OS-process admission tests. Dangerous scripts are NEVER evaluated in
//! the test runner or the application's Tauri process. Production supervision
//! (Job Objects, cancellation, quotas) is a separate, user-gated next step.
use serde_json::{json, Value};
use std::{
    io::{Read, Write},
    process::{Child, Command, ExitStatus, Stdio},
    sync::mpsc::{self, Receiver},
    thread,
    time::{Duration, Instant},
};

const CHILD_LIMIT: Duration = Duration::from_secs(8);

struct ChildGuard {
    child: Child,
    frames: Receiver<Result<Value, String>>,
    reader: Option<thread::JoinHandle<()>>,
}

fn hidden_command(executable: impl AsRef<std::ffi::OsStr>) -> Command {
    let mut command = Command::new(executable);
    command.env_clear();
    for name in ["SystemRoot", "WINDIR", "TEMP", "TMP"] {
        if let Some(value) = std::env::var_os(name) {
            command.env(name, value);
        }
    }
    command
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    command
}

impl ChildGuard {
    fn start(command: &mut Command, bytes: &[u8]) -> Self {
        let mut child = command.spawn().expect("spawn isolated worker");
        let mut stdout = child.stdout.take().unwrap();
        let (sender, frames) = mpsc::sync_channel(4);
        let reader = thread::spawn(move || loop {
            let mut length = [0; 4];
            if stdout.read_exact(&mut length).is_err() {
                break;
            }
            let length = u32::from_le_bytes(length) as usize;
            if length == 0 || length > 512 * 1024 {
                let _ = sender.send(Err("worker output frame exceeded admission limit".into()));
                break;
            }
            let mut bytes = vec![0; length];
            let result = stdout
                .read_exact(&mut bytes)
                .map_err(|e| e.to_string())
                .and_then(|()| serde_json::from_slice(&bytes).map_err(|e| e.to_string()));
            let failed = result.is_err();
            if sender.send(result).is_err() || failed {
                break;
            }
        });
        let mut guard = Self {
            child,
            frames,
            reader: Some(reader),
        };
        if !bytes.is_empty() {
            guard
                .child
                .stdin
                .as_mut()
                .unwrap()
                .write_all(bytes)
                .unwrap();
        }
        guard.child.stdin.take(); // EOF, including deliberately truncated frames
        guard
    }

    fn frame(&self) -> Value {
        self.frames
            .recv_timeout(CHILD_LIMIT)
            .expect("worker must answer within parent deadline")
            .expect("valid bounded worker frame")
    }

    fn wait(&mut self) -> ExitStatus {
        let deadline = Instant::now() + CHILD_LIMIT;
        loop {
            if let Some(status) = self.child.try_wait().unwrap() {
                return status;
            }
            assert!(
                Instant::now() < deadline,
                "worker did not exit; guard kills it"
            );
            thread::sleep(Duration::from_millis(5));
        }
    }

    fn terminate(&mut self) {
        self.child
            .kill()
            .expect("terminate the actual child process");
        assert!(!self.wait().success());
        assert!(self.child.try_wait().unwrap().is_some(), "child reaped");
    }
}

impl Drop for ChildGuard {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
        // Drain the bounded channel before joining: even an unexpected producer
        // must not leave the reader blocked in sync_channel::send.
        while self.frames.recv_timeout(Duration::from_millis(10)).is_ok() {}
        if let Some(reader) = self.reader.take() {
            let _ = reader.join();
        }
    }
}

fn encode(value: Value) -> Vec<u8> {
    let bytes = serde_json::to_vec(&value).unwrap();
    let mut frame = (bytes.len() as u32).to_le_bytes().to_vec();
    frame.extend(bytes);
    frame
}

fn spawn_raw(bytes: &[u8]) -> ChildGuard {
    // Reuse this exact fault matrix against `cargo build --release` output.
    // This override exists in the test harness only, never in app/Worker code.
    let executable = std::env::var_os("WB_LX_ADMISSION_WORKER")
        .unwrap_or_else(|| env!("CARGO_BIN_EXE_workbench-tauri").into());
    let mut command = hidden_command(executable);
    command.arg("--internal-lx-worker-v1");
    ChildGuard::start(&mut command, bytes)
}

fn spawn_script(script: &str, timeout: u64) -> ChildGuard {
    let child = spawn_raw(&encode(json!({
        "version": 1, "request_id": "admission-1", "script": script, "timeout_ms": timeout
    })));
    let started = child.frame();
    assert_eq!(
        started,
        json!({"event":"started","version":1,"request_id":"admission-1"})
    );
    child
}

fn evaluate(script: &str) -> Value {
    let mut child = spawn_script(script, 500);
    let result = child.frame();
    assert_eq!(result["request_id"], "admission-1");
    assert_eq!(child.wait().success(), result["event"] == "completed");
    result
}

fn healthy_worker() {
    assert_eq!(evaluate("Promise.resolve('healthy')")["result"], "healthy");
}

#[test]
fn child_evaluates_unicode_and_async_promise_chain() {
    let result = evaluate(
        "(async () => { const n = await Promise.resolve(40); return `音源-${n + 2}`; })()",
    );
    assert_eq!(result["result"], "音源-42");
}

#[test]
fn child_has_no_host_authority_or_module_loader() {
    let script = r#"(async () => {
        const names = ['process', 'require', 'fetch', 'XMLHttpRequest', 'WebSocket',
          '__TAURI_INTERNALS__', 'Deno', 'std', 'os', 'console', 'setTimeout'];
        const absent = names.every(name => typeof globalThis[name] === 'undefined');
        let blocked = false;
        try { await import('node:fs'); } catch (_) { blocked = true; }
        return absent && blocked ? 'isolated' : 'authority-leak';
    })()"#;
    assert_eq!(evaluate(script)["result"], "isolated");
}

#[test]
fn synchronous_infinite_loop_exits_at_engine_deadline() {
    let start = Instant::now();
    assert_eq!(evaluate("while (true) {}")["code"], "deadline_exceeded");
    assert!(start.elapsed() < CHILD_LIMIT);
    healthy_worker();
}

#[test]
fn infinite_loop_inside_promise_job_is_interrupted() {
    assert_eq!(
        evaluate("Promise.resolve().then(() => { while (true) {} })")["code"],
        "deadline_exceeded"
    );
    healthy_worker();
}

#[test]
fn promise_microtask_storm_cannot_reset_budget() {
    assert_eq!(
        evaluate("new Promise(() => { function tick(){ Promise.resolve().then(tick); } tick(); })")
            ["code"],
        "deadline_exceeded"
    );
    healthy_worker();
}

#[test]
fn never_resolving_promise_has_finite_lifetime() {
    assert_eq!(
        evaluate("new Promise(() => {})")["code"],
        "deadline_exceeded"
    );
}

#[test]
fn heap_limit_rejects_large_array_buffer_in_child() {
    // The failure must come from the allocation, not merely the wall deadline.
    assert_eq!(
        evaluate("new ArrayBuffer(128 * 1024 * 1024); 'unexpected'")["code"],
        "script_error"
    );
    healthy_worker();
}

#[test]
fn stack_overflow_remains_in_child() {
    assert_eq!(
        evaluate("function recurse(){ return 1 + recurse(); } String(recurse())")["code"],
        "script_error"
    );
    healthy_worker();
}

#[test]
fn exceptions_and_rejections_do_not_echo_plugin_content() {
    for script in [
        "throw new Error('DO_NOT_ECHO_SECRET')",
        "Promise.reject('DO_NOT_ECHO_SECRET')",
        "throw { toString(){ while(true){} } }",
        "this is not valid javascript",
    ] {
        let response = evaluate(script);
        assert_eq!(response["code"], "script_error");
        assert!(!response.to_string().contains("DO_NOT_ECHO_SECRET"));
    }
}

#[test]
fn output_limit_and_strict_result_type_are_enforced() {
    assert_eq!(evaluate("'x'.repeat(65537)")["code"], "output_limit");
    assert_eq!(
        evaluate("({ toString(){ while(true){} } })")["code"],
        "invalid_result"
    );
}

#[test]
fn malformed_oversized_and_truncated_frames_are_rejected_before_eval() {
    for bytes in [
        u32::MAX.to_le_bytes().to_vec(),
        vec![1, 0, 0, 0],
        vec![1, 0, 0, 0, b'{'],
        encode(json!({"version":2,"request_id":"x","script":"'x'","timeout_ms":500})),
        encode(json!({"version":1,"request_id":"x","script":"'x'","timeout_ms":5001})),
        encode(
            json!({"version":1,"request_id":"x","script":"'x'","timeout_ms":500,"path":"forbidden"}),
        ),
    ] {
        let mut child = spawn_raw(&bytes);
        assert_eq!(child.frame()["event"], "failed");
        assert!(!child.wait().success());
    }
    healthy_worker();
}

#[test]
fn parent_can_kill_and_reap_running_js_without_waiting_for_interrupt() {
    let mut child = spawn_script("while (true) {}", 1000);
    thread::sleep(Duration::from_millis(50));
    assert!(child.child.try_wait().unwrap().is_none());
    let started = Instant::now();
    child.terminate();
    assert!(started.elapsed() < Duration::from_secs(2));
    healthy_worker();
}

fn spawn_fault(mode: &str) -> ChildGuard {
    // Native crash and uncooperative hang hooks exist ONLY in this test binary;
    // no production flag or JavaScript function can invoke abort/native sleep.
    let mut command = hidden_command(std::env::current_exe().unwrap());
    command.args([
        "--ignored",
        "--exact",
        "child_fault_fixture",
        "--nocapture",
        "--quiet",
    ]);
    command.env("WB_LX_ADMISSION_FAULT", mode);
    // Rust's test harness prints its own text, so the fixture uses stderr as a
    // ready pipe and stdout is discarded; the normal worker stays framed.
    command.stdout(Stdio::null()).stderr(Stdio::piped());
    let mut child = command.spawn().unwrap();
    child.stdin.take();
    let mut ready_pipe = child.stderr.take().unwrap();
    let (sender, frames) = mpsc::sync_channel(1);
    let reader = thread::spawn(move || {
        let mut ready = [0; 5];
        let result = ready_pipe
            .read_exact(&mut ready)
            .map_err(|e| e.to_string())
            .map(|()| {
                assert_eq!(&ready, b"READY");
                json!({"event":"started"})
            });
        let _ = sender.send(result);
    });
    let guard = ChildGuard {
        child,
        frames,
        reader: Some(reader),
    };
    assert_eq!(guard.frame()["event"], "started");
    guard
}

#[test]
#[ignore = "native fault fixture, invoked only in a separate OS process"]
fn child_fault_fixture() {
    let Ok(mode) = std::env::var("WB_LX_ADMISSION_FAULT") else {
        return;
    };
    std::io::stderr().write_all(b"READY").unwrap();
    std::io::stderr().flush().unwrap();
    match mode.as_str() {
        "abort" => std::process::abort(),
        "hang" => loop {
            thread::sleep(Duration::from_secs(1));
        },
        _ => panic!("unknown admission fixture"),
    }
}

#[test]
fn native_abort_does_not_kill_parent_or_next_worker() {
    let mut child = spawn_fault("abort");
    assert!(!child.wait().success());
    healthy_worker();
}

#[test]
fn native_hang_without_engine_interrupt_is_forcibly_reaped() {
    let mut child = spawn_fault("hang");
    let start = Instant::now();
    child.terminate();
    assert!(start.elapsed() < Duration::from_secs(2));
    healthy_worker();
}
