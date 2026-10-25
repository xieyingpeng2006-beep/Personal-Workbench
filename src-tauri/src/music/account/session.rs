//! Cookie rotation is accepted only from an explicitly selected official response.
//! No Debug/Serialize implementations: session material never belongs in diagnostics.
use reqwest::header::{HeaderMap, SET_COOKIE};
use std::collections::BTreeMap;

pub(crate) const QQ_AUXILIARY_FIELDS: &[&str] = &[
    "wxopenid",
    "wxrefresh_token",
    "wxunionid",
    "psrf_qqopenid",
    "psrf_qqaccess_token",
    "psrf_qqrefresh_token",
    "psrf_qqunionid",
];

pub(crate) fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as i64
}

pub(crate) fn fields(cookie: &str) -> BTreeMap<String, String> {
    cookie
        .split(';')
        .filter_map(|part| {
            let (name, value) = part.trim().split_once('=')?;
            Some((name.into(), value.into()))
        })
        .collect()
}

pub(crate) fn merge(
    original: &str,
    headers: &HeaderMap,
    domains: &[&str],
    names: &[&str],
) -> String {
    let mut values = fields(original);
    for raw in headers.get_all(SET_COOKIE) {
        let Ok(raw) = raw.to_str() else { continue };
        let Ok(cookie) = tauri::webview::Cookie::parse(raw) else {
            continue;
        };
        if !names.contains(&cookie.name())
            || !domains.contains(&cookie.domain().unwrap_or("").trim_start_matches('.'))
            || cookie.max_age().is_some_and(|v| v.whole_seconds() <= 0)
            || cookie
                .expires_datetime()
                .is_some_and(|v| v.unix_timestamp() <= now_ms() / 1000)
            || cookie.value().is_empty()
            || cookie.value().len() > 16384
            || cookie
                .value()
                .bytes()
                .any(|b| !b.is_ascii_graphic() || b == b';')
        {
            continue;
        }
        values.insert(cookie.name().into(), cookie.value().into());
    }
    values
        .into_iter()
        .map(|(k, v)| format!("{k}={v}"))
        .collect::<Vec<_>>()
        .join("; ")
}

pub(crate) async fn body(
    mut response: reqwest::Response,
) -> Result<(HeaderMap, serde_json::Value), String> {
    if !response.status().is_success() {
        return Err(match response.status().as_u16() {
            401 => "[auth_required] 官方已拒绝当前登录会话，请重新登录",
            403 => "[permission] 官方会话服务拒绝访问，请稍后重试",
            _ => "[upstream_rejected] 官方会话服务暂不可用",
        }
        .into());
    }
    let headers = response.headers().clone();
    let mut bytes = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|_| "[network] 会话响应读取失败")?
    {
        if bytes.len() + chunk.len() > 128 * 1024 {
            return Err("[invalid_response] 会话响应过大".into());
        }
        bytes.extend_from_slice(&chunk);
    }
    let value =
        serde_json::from_slice(&bytes).map_err(|_| "[invalid_response] 会话响应格式异常")?;
    Ok((headers, value))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rotation_ignores_foreign_deleted_and_unrelated_cookies() {
        let mut headers = HeaderMap::new();
        for value in [
            "MUSIC_U=bad; Domain=music.163.com.evil.test",
            "MUSIC_U=deleted; Domain=music.163.com; Max-Age=0",
            "tracking=secret; Domain=music.163.com",
            "__csrf=new; Domain=.music.163.com",
        ] {
            headers.append(SET_COOKIE, value.parse().unwrap());
        }
        assert_eq!(
            merge(
                "MUSIC_U=original; __csrf=old",
                &headers,
                &["music.163.com"],
                &["MUSIC_U", "__csrf"]
            ),
            "MUSIC_U=original; __csrf=new"
        );
    }
}
