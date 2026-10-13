//! Engine admission only. No Tauri state, network, filesystem, native loaders,
//! credentials or platform APIs are passed to JavaScript. The production
//! Supervisor / Windows Job boundary must land before exposing plugin IPC.
use rquickjs::{Context, Runtime};
use serde::{Deserialize, Serialize};
use std::{
    io::{self, Read, Write},
    time::{Duration, Instant},
};

pub const WORKER_ARG: &str = "--internal-lx-worker-v1";
const MAX_FRAME: usize = 2 * 1024 * 1024;
const MAX_RESULT: usize = 64 * 1024;
const HEAP_BYTES: usize = 64 * 1024 * 1024;
const STACK_BYTES: usize = 512 * 1024;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Request {
    version: u32,
    request_id: String,
    script: String,
    timeout_ms: u64,
}

#[derive(Serialize)]
#[serde(tag = "event", rename_all = "snake_case")]
enum Response<'a> {
    Started {
        version: u32,
        request_id: &'a str,
    },
    Completed {
        request_id: &'a str,
        result: &'a str,
    },
    Failed {
        request_id: &'a str,
        code: &'a str,
    },
}

fn read_request(input: &mut impl Read) -> Result<Request, &'static str> {
    let mut length = [0; 4];
    input.read_exact(&mut length).map_err(|_| "invalid_frame")?;
    let length = u32::from_le_bytes(length) as usize;
    if length == 0 || length > MAX_FRAME {
        return Err("invalid_frame");
    }
    // Validate the frame size BEFORE allocation. Exactly one frame is accepted;
    // no script source is read from argv, disk or environment variables.
    let mut bytes = vec![0; length];
    input.read_exact(&mut bytes).map_err(|_| "invalid_frame")?;
    let request: Request = serde_json::from_slice(&bytes).map_err(|_| "invalid_request")?;
    if request.version != 1
        || request.request_id.is_empty()
        || request.request_id.len() > 128
        || !request
            .request_id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
        || request.script.is_empty()
        || !(25..=1000).contains(&request.timeout_ms)
    {
        return Err("invalid_request");
    }
    Ok(request)
}

fn send(output: &mut impl Write, response: &Response<'_>) -> io::Result<()> {
    let bytes = serde_json::to_vec(response)?;
    output.write_all(&(bytes.len() as u32).to_le_bytes())?;
    output.write_all(&bytes)?;
    output.flush()
}

fn evaluate(request: &Request) -> Result<String, &'static str> {
    let deadline = Instant::now() + Duration::from_millis(request.timeout_ms);
    let runtime = Runtime::new().map_err(|_| "engine_unavailable")?;
    // Keep rquickjs's default C allocator: rust-alloc/allocator would disable
    // set_memory_limit in the selected version.
    runtime.set_memory_limit(HEAP_BYTES);
    runtime.set_max_stack_size(STACK_BYTES);
    runtime.set_interrupt_handler(Some(Box::new(move || Instant::now() >= deadline)));
    // Standard ECMAScript intrinsics only, not QuickJS libc / Node / Web APIs.
    let context = Context::full(&runtime).map_err(|_| "engine_unavailable")?;
    let outcome = context.with(|ctx| {
        let pending = ctx
            .eval::<rquickjs::promise::MaybePromise<'_>, _>(request.script.as_bytes())
            .map_err(|_| "script_error")?;
        loop {
            if Instant::now() >= deadline {
                return Err("deadline_exceeded");
            }
            if let Some(value) = pending.result::<rquickjs::Value<'_>>() {
                let value = value.map_err(|_| "script_error")?;
                // Never stringify a thrown value or coerce a plugin object:
                // getters/toString can execute code and may contain secrets.
                let string = value.as_string().ok_or("invalid_result")?;
                let string = string.clone().to_cstring().map_err(|_| "script_error")?;
                if string.len() > MAX_RESULT {
                    return Err("output_limit");
                }
                return Ok(string.as_str().to_owned());
            }
            // A deadline check surrounds EACH microtask, so a Promise storm
            // cannot evade interruption by continually scheduling short jobs.
            if !ctx.execute_pending_job() {
                std::thread::sleep(Duration::from_millis(1));
            }
        }
    });
    // Includes synchronous eval/regex/string conversion in the same budget.
    if Instant::now() >= deadline {
        Err("deadline_exceeded")
    } else {
        outcome
    }
}

pub fn run_stdio() -> i32 {
    let mut input = io::stdin().lock();
    let mut output = io::stdout().lock();
    let request = match read_request(&mut input) {
        Ok(request) => request,
        Err(code) => {
            let _ = send(
                &mut output,
                &Response::Failed {
                    request_id: "",
                    code,
                },
            );
            return 2;
        }
    };
    if send(
        &mut output,
        &Response::Started {
            version: 1,
            request_id: &request.request_id,
        },
    )
    .is_err()
    {
        return 3;
    }
    let result = evaluate(&request);
    let response = match &result {
        Ok(result) => Response::Completed {
            request_id: &request.request_id,
            result,
        },
        Err(code) => Response::Failed {
            request_id: &request.request_id,
            code,
        },
    };
    if send(&mut output, &response).is_err() {
        return 3;
    }
    if result.is_ok() {
        0
    } else {
        2
    }
}
