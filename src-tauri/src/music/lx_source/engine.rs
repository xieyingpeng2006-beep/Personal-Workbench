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

fn evaluate(request: &Request, supervised: bool) -> Result<String, &'static str> {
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
        if supervised {
            install_broker(&ctx, &request.request_id)?;
        }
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
    let result = evaluate(&request, false);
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

fn install_broker(ctx: &rquickjs::Ctx<'_>, id: &str) -> Result<(), &'static str> {
    let id = id.to_string();
    let sequence = std::cell::Cell::new(0u32);
    let http = rquickjs::Function::new(
        ctx.clone(),
        move |url: String| -> rquickjs::Result<String> {
            use super::lx_protocol::{self as protocol, Event, HttpReply};
            let next = sequence.get() + 1;
            if next > 8 || url.len() > 2048 {
                return Err(rquickjs::Error::new_from_js("request", "limit"));
            }
            sequence.set(next);
            let exchange = || -> Result<String, String> {
                let frame = protocol::encode(&Event::Http {
                    id: id.clone(),
                    sequence: next,
                    url,
                    options: Default::default(),
                })?;
                let mut output = io::stdout().lock();
                output
                    .write_all(&frame)
                    .and_then(|_| output.flush())
                    .map_err(|_| "pipe_closed")?;
                drop(output);
                let reply: HttpReply = protocol::read(&mut io::stdin().lock())?;
                if reply.sequence != next {
                    return Err("protocol_error".into());
                }
                serde_json::to_string(&reply).map_err(|_| "protocol_error".into())
            };
            exchange().map_err(|_| rquickjs::Error::new_from_js("broker", "reply"))
        },
    )
    .map_err(|_| "engine_unavailable")?;
    ctx.globals()
        .set("__lx_http", http)
        .map_err(|_| "engine_unavailable")?;
    ctx.eval::<(), _>(
        r#"Object.defineProperty(globalThis, 'lx', { value: Object.freeze({
        request: async function(url) {
            if (typeof url !== 'string') throw Error('invalid_url');
            const reply = JSON.parse(__lx_http(url));
            if (reply.error) throw Error(reply.error);
            return reply.body;
        }
    }), writable: false, configurable: false });"#,
    )
    .map_err(|_| "engine_unavailable")?;
    Ok(())
}

pub fn run_supervised() -> i32 {
    use super::lx_protocol::{self as protocol, Event, Execute};
    let request: Execute = match protocol::read(&mut io::stdin().lock()) {
        Ok(r) => r,
        Err(_) => return 2,
    };
    if request.script.is_empty()
        || request.script.len() > protocol::MAX_SCRIPT
        || uuid::Uuid::parse_str(&request.id).is_err()
        || !(25..=15000).contains(&request.timeout_ms)
    {
        return 2;
    }
    if request.operation.is_some() {
        return super::lx_compat::run(request);
    }
    let send = |event: &Event| -> Result<(), String> {
        let frame = protocol::encode(event)?;
        let mut output = io::stdout().lock();
        output
            .write_all(&frame)
            .and_then(|_| output.flush())
            .map_err(|_| "pipe_closed".into())
    };
    if send(&Event::Started {
        id: request.id.clone(),
    })
    .is_err()
    {
        return 3;
    }
    let result = evaluate(
        &Request {
            version: 2,
            request_id: request.id.clone(),
            script: request.script,
            timeout_ms: request.timeout_ms,
        },
        true,
    );
    let event = match result {
        Ok(result) => Event::Completed {
            id: request.id,
            result,
        },
        Err(code) => Event::Failed {
            id: request.id,
            code: code.into(),
        },
    };
    if send(&event).is_err() {
        3
    } else {
        0
    }
}
