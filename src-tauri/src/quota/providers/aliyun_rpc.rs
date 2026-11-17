use std::sync::atomic::{AtomicU64, Ordering};

use base64::{engine::general_purpose::STANDARD, Engine};
use hmac::{Hmac, Mac};
use sha1::Sha1;

const BSS_ENDPOINT: &str = "https://business.aliyuncs.com/";
const BSS_VERSION: &str = "2017-12-14";

pub fn account_balance_url(access_key_id: &str, access_key_secret: &str) -> String {
    signed_get(
        BSS_ENDPOINT,
        "QueryAccountBalance",
        &[],
        access_key_id,
        access_key_secret,
    )
}

pub const RESOURCE_PAGE_SIZE: usize = 100;

pub fn resource_package_url(access_key_id: &str, access_key_secret: &str, page: usize) -> String {
    signed_get(
        BSS_ENDPOINT,
        "QueryResourcePackageInstances",
        &[
            ("PageNum", &page.to_string()),
            ("PageSize", &RESOURCE_PAGE_SIZE.to_string()),
        ],
        access_key_id,
        access_key_secret,
    )
}

fn signed_get(
    endpoint: &str,
    action: &str,
    extra: &[(&str, &str)],
    access_key_id: &str,
    access_key_secret: &str,
) -> String {
    let nonce = unique_nonce();
    let timestamp = chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true);
    let mut params = vec![
        ("AccessKeyId".to_string(), access_key_id.to_string()),
        ("Action".to_string(), action.to_string()),
        ("Format".to_string(), "JSON".to_string()),
        ("SignatureMethod".to_string(), "HMAC-SHA1".to_string()),
        ("SignatureNonce".to_string(), nonce),
        ("SignatureVersion".to_string(), "1.0".to_string()),
        ("Timestamp".to_string(), timestamp),
        ("Version".to_string(), BSS_VERSION.to_string()),
    ];
    for (name, value) in extra {
        params.push(((*name).to_string(), (*value).to_string()));
    }
    format!(
        "{endpoint}?{}",
        signed_query("GET", &params, access_key_secret)
    )
}

fn signed_query(method: &str, params: &[(String, String)], access_key_secret: &str) -> String {
    let canonical = canonical_query(params);
    let string_to_sign = format!(
        "{}&{}&{}",
        percent_encode(method),
        percent_encode("/"),
        percent_encode(&canonical)
    );
    let signature = hmac_sha1_base64(&format!("{access_key_secret}&"), &string_to_sign);
    format!("{canonical}&Signature={}", percent_encode(&signature))
}

fn canonical_query(params: &[(String, String)]) -> String {
    let mut pairs = params.to_vec();
    pairs.sort_by(|left, right| left.0.cmp(&right.0).then(left.1.cmp(&right.1)));
    pairs
        .into_iter()
        .map(|(name, value)| format!("{}={}", percent_encode(&name), percent_encode(&value)))
        .collect::<Vec<_>>()
        .join("&")
}

fn percent_encode(value: &str) -> String {
    let mut encoded = String::new();
    for byte in value.bytes() {
        match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                encoded.push(byte as char);
            }
            _ => encoded.push_str(&format!("%{byte:02X}")),
        }
    }
    encoded
}

fn hmac_sha1_base64(key: &str, message: &str) -> String {
    let mut mac = Hmac::<Sha1>::new_from_slice(key.as_bytes()).expect("hmac key");
    mac.update(message.as_bytes());
    STANDARD.encode(mac.finalize().into_bytes())
}

fn unique_nonce() -> String {
    static COUNTER: AtomicU64 = AtomicU64::new(1);
    let tick = COUNTER.fetch_add(1, Ordering::Relaxed);
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|duration| duration.as_nanos())
        .unwrap_or(0);
    format!("{nanos:x}{tick:x}")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn signs_the_rpc_v1_vector() {
        let params = vec![
            ("AccessKeyId".to_string(), "testid".to_string()),
            ("Action".to_string(), "DescribeRegions".to_string()),
            ("Format".to_string(), "JSON".to_string()),
            ("SignatureMethod".to_string(), "HMAC-SHA1".to_string()),
            (
                "SignatureNonce".to_string(),
                "3ee8c1b8-83d3-44af-a94f-4e0ad82fd6cf".to_string(),
            ),
            ("SignatureVersion".to_string(), "1.0".to_string()),
            ("Timestamp".to_string(), "2016-02-23T12:46:24Z".to_string()),
            ("Version".to_string(), "2014-05-26".to_string()),
        ];
        let query = signed_query("GET", &params, "testsecret");
        assert!(query.ends_with("&Signature=3jelCdBwsBF1FhNF5D%2FtsWfZFsY%3D"));
        assert!(query.contains("Timestamp=2016-02-23T12%3A46%3A24Z"));
        assert!(!query.contains("testsecret"));
    }
}
