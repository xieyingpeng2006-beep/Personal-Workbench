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
        "[netease.{operation}#{id}] request method={} url={} headers={} body={:?}",
        request.method(),
        request.url(),
        headers(request.headers()),
        request
            .body()
            .and_then(|body| body.as_bytes())
            .map(String::from_utf8_lossy)
    );
    id
}

pub(super) fn response(
    operation: &str,
    id: u64,
    status: StatusCode,
    url: &Url,
    body: Option<&[u8]>,
) {
    println!(
        "[netease.{operation}#{id}] response HTTP={} final_url={} raw_body={}",
        status.as_u16(),
        url,
        body.map(String::from_utf8_lossy)
            .unwrap_or("[audio body omitted]".into())
    );
}

pub(super) fn failure(operation: &str, id: u64, message: &str) {
    println!("[netease.{operation}#{id}] response error={message}");
}

#[cfg(test)]
mod tests {
    use super::*;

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
