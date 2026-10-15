//! Child-only LX runtime. No AppHandle, database, filesystem or socket binding.
use super::lx_protocol::{self as protocol, Event, Execute, HttpOptions, HttpReply, InitStage};
use rquickjs::{context::EvalOptions, Context, Function, Runtime};
use serde::Deserialize;
use std::{
    io::Write,
    time::{Duration, Instant},
};

fn send(event: &Event) -> Result<(), String> {
    let bytes = protocol::encode(event)?;
    let mut output = std::io::stdout().lock();
    output
        .write_all(&bytes)
        .and_then(|_| output.flush())
        .map_err(|_| "pipe_closed".into())
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct HttpMessage {
    sequence: Option<u32>,
    url: Option<String>,
    options: Option<HttpOptions>,
    cancel: Option<u32>,
}
fn metadata(script: &str) -> serde_json::Value {
    let mut value = serde_json::json!({"rawScript":script});
    for line in script.lines().take(40) {
        let line = line.trim().trim_start_matches('*').trim();
        for key in ["name", "description", "version", "author", "homepage"] {
            if let Some(text) = line.strip_prefix(&format!("@{key} ")) {
                value[key] = serde_json::Value::String(text.chars().take(256).collect());
            }
        }
    }
    value
}
fn codec(action: String, value: String, format: String) -> rquickjs::Result<String> {
    use base64::Engine;
    let error = || rquickjs::Error::new_from_js("buffer", "encoding");
    // A JSON byte array of 262144 values equal to 255 occupies 4*N+1 bytes.
    if value.len() > 4 * 262144 + 1 {
        return Err(error());
    }
    if action == "from" {
        let bytes = match format.as_str() {
            "utf8" | "utf-8" => value.into_bytes(),
            "base64" => base64::engine::general_purpose::STANDARD
                .decode(value)
                .map_err(|_| error())?,
            "hex" => {
                if !value.len().is_multiple_of(2) {
                    return Err(error());
                }
                (0..value.len())
                    .step_by(2)
                    .map(|i| {
                        value
                            .get(i..i + 2)
                            .and_then(|s| u8::from_str_radix(s, 16).ok())
                            .ok_or_else(error)
                    })
                    .collect::<Result<Vec<_>, _>>()?
            }
            _ => return Err(error()),
        };
        if bytes.len() > 262144 {
            return Err(error());
        }
        serde_json::to_string(&bytes).map_err(|_| error())
    } else {
        let bytes: Vec<u8> = serde_json::from_str(&value).map_err(|_| error())?;
        if bytes.len() > 262144 {
            return Err(error());
        }
        match format.as_str() {
            "utf8" | "utf-8" => Ok(String::from_utf8_lossy(&bytes).into_owned()),
            "utf8-fatal" => String::from_utf8(bytes).map_err(|_| error()),
            "base64" => Ok(base64::engine::general_purpose::STANDARD.encode(bytes)),
            "hex" => Ok(bytes.iter().map(|v| format!("{v:02x}")).collect()),
            _ => Err(error()),
        }
    }
}
fn digest(algorithm: String, value: String) -> rquickjs::Result<String> {
    use sha2::{Digest, Sha256, Sha384, Sha512};
    let error = || rquickjs::Error::new_from_js("digest", "bounded bytes or algorithm");
    if value.len() > 4 * 262144 + 1 {
        return Err(error());
    }
    let bytes: Vec<u8> = serde_json::from_str(&value).map_err(|_| error())?;
    if bytes.len() > 262144 {
        return Err(error());
    }
    let hash = match algorithm.as_str() {
        "SHA-256" => Sha256::digest(bytes).to_vec(),
        "SHA-384" => Sha384::digest(bytes).to_vec(),
        "SHA-512" => Sha512::digest(bytes).to_vec(),
        _ => return Err(error()),
    };
    serde_json::to_string(&hash).map_err(|_| error())
}
pub fn run(request: Execute) -> i32 {
    if send(&Event::Started {
        id: request.id.clone(),
    })
    .is_err()
    {
        return 3;
    }
    let outcome = evaluate(&request);
    let event = match outcome {
        Ok(result) => Event::Completed {
            id: request.id,
            result,
        },
        Err(code) => Event::Failed {
            id: request.id,
            code: code.into(),
        },
    };
    if send(&event).is_ok() {
        0
    } else {
        3
    }
}
fn evaluate(request: &Execute) -> Result<String, &'static str> {
    let started = Instant::now();
    let diagnostic = |stage| {
        send(&Event::Diagnostic {
            id: request.id.clone(),
            stage,
            elapsed_ms: started.elapsed().as_millis() as u64,
        })
        .map_err(|_| "pipe_closed")
    };
    let deadline = started + Duration::from_millis(request.timeout_ms);
    let runtime = Runtime::new().map_err(|_| "engine_unavailable")?;
    runtime.set_memory_limit(64 * 1024 * 1024);
    runtime.set_max_stack_size(512 * 1024);
    runtime.set_interrupt_handler(Some(Box::new(move || Instant::now() >= deadline)));
    let context = Context::full(&runtime).map_err(|_| "engine_unavailable")?;
    diagnostic(InitStage::RuntimeReady)?;
    let (tx, rx) = std::sync::mpsc::sync_channel::<HttpReply>(16);
    // Process lifetime owns this reader; parent closes pipes on every exit.
    std::thread::Builder::new()
        .name("lx-replies".into())
        .spawn(move || {
            while let Ok(reply) = protocol::read(&mut std::io::stdin().lock()) {
                if tx.send(reply).is_err() {
                    break;
                }
            }
        })
        .map_err(|_| "engine_unavailable")?;
    let outcome = context.with(|ctx| {
        let id = request.id.clone();
        let emit = Function::new(
            ctx.clone(),
            move |message: String| -> rquickjs::Result<()> {
                let error = || rquickjs::Error::new_from_js("http", "request");
                if message.len() > 128 * 1024 {
                    return Err(error());
                }
                let msg: HttpMessage = serde_json::from_str(&message).map_err(|_| error())?;
                let event = if let Some(sequence) = msg.cancel {
                    Event::HttpCancel {
                        id: id.clone(),
                        sequence,
                    }
                } else {
                    Event::Http {
                        id: id.clone(),
                        sequence: msg.sequence.ok_or_else(error)?,
                        url: msg.url.ok_or_else(error)?,
                        options: msg.options.unwrap_or_default(),
                    }
                };
                send(&event).map_err(|_| error())
            },
        )
        .map_err(|_| "engine_unavailable")?;
        let poll = Function::new(ctx.clone(), move || -> String {
            serde_json::to_string(&rx.try_iter().take(16).collect::<Vec<_>>())
                .unwrap_or_else(|_| "[]".into())
        })
        .map_err(|_| "engine_unavailable")?;
        let clock = Function::new(ctx.clone(), move || started.elapsed().as_millis() as f64)
            .map_err(|_| "engine_unavailable")?;
        let md5 = Function::new(ctx.clone(), |text: String| -> rquickjs::Result<String> {
            if text.len() > 1048576 {
                return Err(rquickjs::Error::new_from_js("text", "limit"));
            }
            Ok(format!("{:x}", md5::compute(text)))
        })
        .map_err(|_| "engine_unavailable")?;
        let codec = Function::new(ctx.clone(), codec).map_err(|_| "engine_unavailable")?;
        let digest = Function::new(ctx.clone(), digest).map_err(|_| "engine_unavailable")?;
        let install: Function = ctx
            .eval_with_options(include_str!("polyfills.js"), {
                let mut options = EvalOptions::default();
                options.filename = Some("lx-polyfills.js".into());
                options
            })
            .map_err(|_| "engine_unavailable")?;
        let crypto: rquickjs::Object = install
            .call((codec.clone(), md5.clone(), digest))
            .map_err(|_| "engine_unavailable")?;
        let diagnostic_id = request.id.clone();
        let initialized = std::rc::Rc::new(std::cell::Cell::new(false));
        let init_flag = initialized.clone();
        let inited = Function::new(ctx.clone(), move || -> rquickjs::Result<()> {
            init_flag.set(true);
            send(&Event::Diagnostic {
                id: diagnostic_id.clone(),
                stage: InitStage::Inited,
                elapsed_ms: started.elapsed().as_millis() as u64,
            })
            .map_err(|_| rquickjs::Error::new_from_js("diagnostic", "pipe"))
        })
        .map_err(|_| "engine_unavailable")?;
        let config =
            serde_json::json!({"metadata":metadata(&request.script),"operation":request.operation});
        let config: rquickjs::Value = ctx
            .json_parse(config.to_string())
            .map_err(|_| "engine_unavailable")?;
        let error_id = request.id.clone();
        let report_error = Function::new(
            ctx.clone(),
            move |name: String, message: String, stack: String| -> rquickjs::Result<()> {
                let event = Event::JsError {
                    id: error_id.clone(),
                    name: name.chars().take(64).collect(),
                    message: message.chars().take(512).collect(),
                    stack: stack.chars().take(2048).collect(),
                };
                send(&event).map_err(|_| rquickjs::Error::new_from_js("diagnostic", "pipe"))
            },
        )
        .map_err(|_| "engine_unavailable")?;
        let factory: Function = ctx
            .eval_with_options(include_str!("compat.js"), {
                let mut options = EvalOptions::default();
                options.filename = Some("lx-compat.js".into());
                options
            })
            .map_err(|_| "engine_unavailable")?;
        let observers = rquickjs::Object::new(ctx.clone()).map_err(|_| "engine_unavailable")?;
        let console_id = request.id.clone();
        let mut console_count = 0u8;
        let console = Function::new(
            ctx.clone(),
            rquickjs::function::MutFn::new(
                move |level: String, message: String, stack: String| -> rquickjs::Result<()> {
                    if !cfg!(debug_assertions) || console_count >= 32 {
                        return Ok(());
                    }
                    console_count += 1;
                    send(&Event::Console {
                        id: console_id.clone(),
                        level: level.chars().take(20).collect(),
                        message: message.chars().take(512).collect(),
                        stack: stack.chars().take(2048).collect(),
                    })
                    .map_err(|_| rquickjs::Error::new_from_js("diagnostic", "pipe"))
                },
            ),
        )
        .map_err(|_| "engine_unavailable")?;
        observers
            .set("console", console)
            .map_err(|_| "engine_unavailable")?;
        observers
            .set("consoleEnabled", cfg!(debug_assertions))
            .map_err(|_| "engine_unavailable")?;
        observers
            .set("inited", inited)
            .map_err(|_| "engine_unavailable")?;
        observers
            .set("error", report_error)
            .map_err(|_| "engine_unavailable")?;
        let bindings: rquickjs::Object = factory
            .call((emit, poll, clock, crypto, codec, config, observers))
            .map_err(|_| "engine_unavailable")?;
        let drive: Function = bindings.get("drive").map_err(|_| "engine_unavailable")?;
        let report: Function = bindings.get("report").map_err(|_| "engine_unavailable")?;
        diagnostic(InitStage::CompatReady)?;
        diagnostic(InitStage::ScriptEvalStart)?;
        // Ordinary LX scripts choose their own strictness via "use strict".
        // This changes JS semantics only, never the available host bindings.
        let mut options = EvalOptions::default();
        options.strict = false;
        options.filename = Some("lx-source.js".into());
        ctx.eval_with_options::<(), _>(request.script.as_bytes(), options)
            .map_err(|_| {
                let _: rquickjs::Result<()> = report.call((ctx.catch(),));
                "init_error"
            })?;
        diagnostic(InitStage::ScriptEvalEnd)?;
        if !initialized.get() {
            diagnostic(InitStage::AwaitInited)?;
        }
        loop {
            if Instant::now() >= deadline {
                return Err("deadline_exceeded");
            }
            let state: String = drive.call(()).map_err(|_| {
                let _: rquickjs::Result<()> = report.call((ctx.catch(),));
                "script_error"
            })?;
            if !state.is_empty() {
                if state.len() > 65536 {
                    return Err("output_limit");
                }
                let value: serde_json::Value =
                    serde_json::from_str(&state).map_err(|_| "invalid_result")?;
                if let Some(error) = value.get("error").and_then(|v| v.as_str()) {
                    return Err(match error {
                        "init_error" => "init_error",
                        "unsupported_capability" => "unsupported_capability",
                        "invalid_result" => "invalid_result",
                        _ => "script_error",
                    });
                }
                return value
                    .get("result")
                    .map(|v| v.to_string())
                    .ok_or("invalid_result");
            }
            if !ctx.execute_pending_job() {
                std::thread::sleep(Duration::from_millis(1));
            }
        }
    });
    if Instant::now() >= deadline {
        Err("deadline_exceeded")
    } else {
        outcome
    }
}
