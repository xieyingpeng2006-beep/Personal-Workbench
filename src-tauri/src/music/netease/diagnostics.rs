use reqwest::{header::HeaderMap, Request, StatusCode, Url};
use std::sync::atomic::{AtomicU64, Ordering};

static SEQUENCE: AtomicU64 = AtomicU64::new(1);

fn headers(headers: &HeaderMap) -> serde_json::Value {
    let mut safe = serde_json::Map::new();
    for (name, value) in headers {
        let name = name.as_str();
        let value =
            if name.contains("cookie") || name.contains("authorization") || name.contains("csrf") {
                "[REDACTED]"
            } else {
                value.to_str().unwrap_or("[non-text]")
            };
        safe.insert(name.into(), value.into());
    }
    safe.entry("user-agent")
        .or_insert(super::super::http::USER_AGENT.into());
    safe.into()
}

pub(super) fn request(operation: &str, request: &Request) -> u64 {
    let id = SEQUENCE.fetch_add(1, Ordering::Relaxed);
    println!(
        "[netease.{operation}#{id}] request method={} url={} headers={}",
        request.method(),
        request.url(),
        headers(request.headers())
    );
    id
}

// Retain status diagnostics without dumping lyrics, search candidates, signed
// audio URLs or arbitrary upstream response text into the development console.
fn summary(body: Option<&[u8]>) -> serde_json::Value {
    let Some(body) = body else {
        return serde_json::json!({"body": "omitted"});
    };
    match serde_json::from_slice::<serde_json::Value>(body) {
        Ok(data) => serde_json::json!({
            "code": data["code"].as_i64(),
            "song_code": data["data"][0]["code"].as_i64(),
            "song_id": data["data"][0]["id"].as_u64(),
            "fee": data["data"][0]["fee"].as_i64(),
            "payed": data["data"][0]["payed"].as_i64(),
            "flag": data["data"][0]["flag"].as_i64(),
            "expi": data["data"][0]["expi"].as_i64(),
            "bitrate": data["data"][0]["br"].as_i64(),
            "trial": data["data"][0]["freeTrialInfo"].is_object(),
            "audio_url_present": data["data"][0]["url"].as_str().is_some_and(|url| !url.trim().is_empty()),
            "search_items": data["result"]["songs"].as_array().map(Vec::len),
            "lyric_characters": data["lrc"]["lyric"].as_str().map(|lyric| lyric.chars().count()),
        }),
        Err(_) => serde_json::json!({"invalid_json": true, "bytes": body.len()}),
    }
}

pub(super) fn playback_id(id: &str) {
    // input_id has already accepted a numeric identifier. Never log a signed URL.
    println!("[netease.playback] requested_song_id={id}");
}

pub(super) fn response(
    operation: &str,
    id: u64,
    status: StatusCode,
    url: &Url,
    body: Option<&[u8]>,
) {
    println!(
        "[netease.{operation}#{id}] response HTTP={} final_host={} summary={}",
        status.as_u16(),
        url.host_str().unwrap_or("unknown"),
        summary(body)
    );
}

pub(super) fn failure(operation: &str, id: u64, message: &str) {
    println!("[netease.{operation}#{id}] response error={message}");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn response_summary_preserves_failure_codes_without_echoing_payloads() {
        let body = br#"{"code":200,"data":[{"code":404,"url":null}],"lrc":{"lyric":"private lyric"},"extra":"private token"}"#;
        let value = summary(Some(body));
        assert_eq!(value["code"], 200);
        assert_eq!(value["song_code"], 404);
        assert_eq!(value["audio_url_present"], false);
        assert_eq!(value["lyric_characters"], 13);
        assert!(!value.to_string().contains("private"));
        assert_eq!(
            summary(Some(b"private non-json response"))["invalid_json"],
            true
        );
        assert!(!summary(Some(b"private non-json response"))
            .to_string()
            .contains("private"));
        assert_eq!(summary(None)["body"], "omitted");
    }

    #[test]
    fn playback_summary_keeps_pricing_and_trial_evidence_but_no_signed_url() {
        let body = br#"{"code":200,"data":[{"id":123,"code":200,"url":"https://cdn.invalid/private-signature","fee":1,"payed":0,"flag":8,"expi":1200,"br":128000,"freeTrialInfo":{"start":0,"end":30}}]}"#;
        let safe = summary(Some(body));
        assert_eq!(safe["song_id"], 123);
        assert_eq!(safe["fee"], 1);
        assert_eq!(safe["trial"], true);
        assert_eq!(safe["audio_url_present"], true);
        assert!(!safe.to_string().contains("private-signature"));
    }

    #[test]
    fn request_headers_preserve_metadata_and_redact_credentials() {
        let request = super::super::super::http::mclient()
            .unwrap()
            .post("https://music.163.com/api/song/enhance/player/url")
            .header("Referer", "https://music.163.com")
            .header("Cookie", "MUSIC_U=private-credential")
            .header("Authorization", "Bearer private-token")
            .header("X-CSRF-Token", "private-csrf")
            .build()
            .unwrap();
        let safe = headers(request.headers());
        assert_eq!(safe["cookie"], "[REDACTED]");
        assert_eq!(safe["authorization"], "[REDACTED]");
        assert_eq!(safe["x-csrf-token"], "[REDACTED]");
        assert_eq!(safe["referer"], "https://music.163.com");
        assert!(safe["user-agent"].as_str().unwrap().contains("Mozilla"));
        assert!(!safe.to_string().contains("private-"));
    }
}
