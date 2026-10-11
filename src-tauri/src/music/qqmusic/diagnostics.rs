use super::request::{Operation, Signing};
use serde_json::{json, Value};
use std::{
    sync::atomic::{AtomicU64, Ordering},
    time::Duration,
};

static SEQUENCE: AtomicU64 = AtomicU64::new(1);

pub(super) fn summary(data: &Value) -> Value {
    json!({
        "code":data["code"].as_i64(),"module_code":data["req_0"]["code"].as_i64(),
        "data_code":data["req_0"]["data"]["code"].as_i64(),
        "search_items":data["req_0"]["data"]["body"]["song"]["list"].as_array().map(Vec::len),
        "lyric_characters":data["req_0"]["data"]["lyric"].as_str().map(str::len),
        "audio_url_present":data["req_0"]["data"]["midurlinfo"].as_array().is_some_and(|rows| rows.iter().any(|row| row["purl"].as_str().is_some_and(|url| !url.trim().is_empty())))
    })
}

pub(super) fn kind(error: &str) -> &'static str {
    [
        "auth_required",
        "unsupported",
        "unavailable",
        "permission",
        "upstream_rejected",
        "timeout",
        "network",
        "invalid_response",
        "storage",
        "service",
    ]
    .into_iter()
    .find(|kind| error.starts_with(&format!("[{kind}]")))
    .unwrap_or("unknown")
}

pub(super) fn report(
    operation: Operation,
    signing: Signing,
    elapsed: Duration,
    http: Option<u16>,
    data: Option<&Value>,
    error: Option<&str>,
) {
    let id = SEQUENCE.fetch_add(1, Ordering::Relaxed);
    // No request bodies/keywords/identities/headers, raw errors, lyrics, sign or vkey URLs.
    println!(
        "[qqmusic.{}#{id}] mode={} elapsed_ms={} http={http:?} outcome={} summary={}",
        operation.label(),
        signing.label(),
        elapsed.as_millis(),
        error.map(kind).unwrap_or("ok"),
        data.map(summary).unwrap_or(Value::Null)
    );
}

pub(super) fn failure(operation: Operation, mode: &str, reason: &str) {
    // Call sites supply static labels only, never upstream messages or user input.
    println!(
        "[qqmusic.{}] mode={mode} outcome={reason}",
        operation.label()
    );
}
