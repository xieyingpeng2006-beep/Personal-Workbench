use super::request::{Operation, Signing};
use serde_json::{json, Value};
use std::{
    sync::atomic::{AtomicU64, Ordering},
    time::Duration,
};

static SEQUENCE: AtomicU64 = AtomicU64::new(1);

pub(super) fn request(operation: Operation, envelope: &Value, signing: Signing, cookie: bool) {
    // Allowlist diagnostic fields. Never serialize arbitrary envelopes or headers.
    let module = &envelope["req_0"];
    println!(
        "[qqmusic.{}] request={}",
        operation.label(),
        json!({
            "method":"POST","host":"u.y.qq.com","path":if signing == Signing::Unsigned {"/cgi-bin/musicu.fcg"} else {"/cgi-bin/musics.fcg"},
            "sign_mode":signing.label(),"referer":"https://y.qq.com/","content_type":"application/json","cookie_present":cookie,
            "ct":envelope["comm"]["ct"],"cv":envelope["comm"]["cv"],"module":module["module"],"rpc_method":module["method"],
            "parameter_keys":module["param"].as_object().map(|p|p.keys().collect::<Vec<_>>()),
            "page_num":module["param"]["page_num"],"num_per_page":module["param"]["num_per_page"],"search_type":module["param"]["search_type"],
            "query_characters":module["param"]["query"].as_str().map(|s|s.chars().count()),"identity":"redacted","sign":"redacted"
        })
    );
}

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
