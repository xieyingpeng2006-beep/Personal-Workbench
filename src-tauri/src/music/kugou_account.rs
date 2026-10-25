//! Validate the saved session using the official web client's AutoLogin request.
//! Only a matching, live KuGoo Set-Cookie is success; HTTP 200 alone is not.
use super::{http::mclient, kugou::cookie_fields};
use reqwest::header::{HeaderMap, SET_COOKIE};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

const ENDPOINT: &str = "https://login-user.kugou.com/v1/autologin";

pub(super) async fn membership(
    cookie: &str,
) -> Result<Option<super::account::membership::Membership>, String> {
    // Official membership centre's read-only query. The caller supplies the
    // normalized, verified account Cookie and an eight-second total deadline.
    // The shared client rejects redirects; neither request nor body is logged.
    let mut response = mclient()?
        .get("https://vip.kugou.com/recharge/roleinfo")
        .header("Referer", "https://vip.kugou.com/")
        .header("Cookie", cookie)
        .header("Cache-Control", "no-cache")
        .send()
        .await
        .map_err(|_| "[network] 酷狗会员查询连接失败".to_string())?;
    if !response.status().is_success() {
        return Err("[upstream_rejected] 酷狗会员查询暂不可用".into());
    }
    let mut body = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|_| "[network] 酷狗会员响应读取失败".to_string())?
    {
        if body.len() + chunk.len() > 64 * 1024 {
            return Err("[invalid_response] 酷狗会员响应异常".into());
        }
        body.extend_from_slice(&chunk);
    }
    let data = serde_json::from_slice(&body)
        .map_err(|_| "[invalid_response] 酷狗会员响应格式异常".to_string())?;
    Ok(super::account::membership::kugou(&data))
}

fn accepted_session(headers: &HeaderMap, expected_user: &str, now: i64) -> Option<String> {
    headers.get_all(SET_COOKIE).iter().find_map(|value| {
        let Ok(raw) = value.to_str() else {
            return None;
        };
        let Ok(cookie) = tauri::webview::Cookie::parse(raw) else {
            return None;
        };
        if cookie.name() != "KuGoo"
            || cookie.domain().map(|v| v.trim_start_matches('.')) != Some("kugou.com")
            || cookie.max_age().is_some_and(|age| age.whole_seconds() <= 0)
            || cookie
                .expires_datetime()
                .is_some_and(|date| date.unix_timestamp() <= now)
        {
            return None;
        }
        let fields = cookie_fields(&format!("KuGoo={}", cookie.value()));
        (fields
            .get("KugooID")
            .is_some_and(|id| id == expected_user && id != "0")
            && fields.get("t").is_some_and(|token| !token.is_empty()))
        .then(|| cookie.value().to_owned())
    })
}

pub(super) async fn validate_account_cookie(cookie: &str) -> Result<String, String> {
    let fields = cookie_fields(cookie);
    let user = fields
        .get("KugooID")
        .filter(|value| {
            !value.is_empty() && *value != "0" && value.bytes().all(|b| b.is_ascii_digit())
        })
        .ok_or("[auth_required] 酷狗账号信息不完整，请重新登录")?;
    let token = fields
        .get("t")
        .filter(|value| !value.is_empty())
        .ok_or("[auth_required] 酷狗登录凭证缺失，请重新登录")?;
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|_| "[invalid_response] 系统时间异常")?
        .as_secs();
    let numeric = |name: &str| {
        fields
            .get(name)
            .filter(|value| !value.is_empty() && value.bytes().all(|b| b.is_ascii_digit()))
            .cloned()
    };
    // These are the parameters in KgUser.AutoLogin (kguser.v2.min.js).
    let params = [
        ("a_id", numeric("a_id").unwrap_or_else(|| "1014".into())),
        ("userid", user.clone()),
        ("t", token.clone()),
        ("ct", numeric("ct").unwrap_or_else(|| now.to_string())),
        ("callback", String::new()),
        ("domain", "kugou.com".into()),
        ("plat", "4".into()),
        ("dfid", fields.get("kg_dfid").cloned().unwrap_or_default()),
    ];
    tokio::time::timeout(Duration::from_secs(8), async {
        // Shared client rejects redirects. Never log the URL, token, Cookie or response.
        let mut response = mclient()?
            .get(ENDPOINT)
            .query(&params)
            .header("Referer", "https://www.kugou.com/")
            .send()
            .await
            .map_err(|_| "[network] 酷狗账号验证连接失败".to_string())?;
        if !response.status().is_success() {
            return Err("[upstream_rejected] 酷狗账号验证暂不可用，请稍后重试".into());
        }
        let accepted = accepted_session(response.headers(), user, now as i64);
        let mut body = Vec::new();
        while let Some(chunk) = response
            .chunk()
            .await
            .map_err(|_| "[network] 酷狗账号验证响应读取失败".to_string())?
        {
            if body.len() + chunk.len() > 64 * 1024 {
                return Err("[invalid_response] 酷狗账号验证响应异常".into());
            }
            body.extend_from_slice(&chunk);
        }
        if let Some(value) = accepted {
            let mut fields = super::account::session::fields(cookie);
            fields.insert("KuGoo".into(), value);
            // KuGoo is authoritative; remove stale standalone aliases from manual input.
            for name in ["KugooID", "t", "a_id", "ct"] {
                fields.remove(name);
            }
            return Ok(fields
                .into_iter()
                .map(|(k, v)| format!("{k}={v}"))
                .collect::<Vec<_>>()
                .join("; "));
        }
        // Do not execute the script response. Invalid credentials return this fixed statement.
        if std::str::from_utf8(&body).is_ok_and(|text| {
            text.trim()
                .strip_prefix("var error_code")
                .and_then(|s| s.trim_start().strip_prefix('='))
                .is_some_and(|s| matches!(s.trim().trim_end_matches(';').trim(), "20017" | "20018"))
        }) {
            return Err("[auth_required] 酷狗登录会话已失效，请重新登录".into());
        }
        Err("[upstream_rejected] 酷狗未确认当前登录会话，请在官方窗口完成验证后重试".into())
    })
    .await
    .map_err(|_| "[timeout] 酷狗账号验证超时，请稍后重试".to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn requires_live_matching_official_session_not_just_http_success() {
        let now = 1_790_000_000;
        assert!(accepted_session(&HeaderMap::new(), "123", now).is_none());
        for value in [
            "KuGoo=KugooID=123&t=fixture; Domain=.kugou.com; Path=/; Max-Age=3600",
            "KuGoo=KugooID%3D123%26t%3Dfixture; Domain=kugou.com; Path=/",
        ] {
            let mut headers = HeaderMap::new();
            headers.append(SET_COOKIE, value.parse().unwrap());
            assert!(accepted_session(&headers, "123", now).is_some());
            assert!(accepted_session(&headers, "456", now).is_none());
        }
        for value in [
            "KuGoo=KugooID=123&t=fixture; Domain=kugou.com.evil.test",
            "KuGoo=KugooID=123&t=fixture; Domain=.kugou.com; Max-Age=0",
            "KuGoo=KugooID=123&t=fixture; Domain=.kugou.com; Expires=Thu, 01 Jan 1970 00:00:00 GMT",
            "KuGoo=KugooID=123&t=; Domain=.kugou.com",
            "KugooID=123; Domain=.kugou.com",
        ] {
            let mut headers = HeaderMap::new();
            headers.append(SET_COOKIE, value.parse().unwrap());
            assert!(accepted_session(&headers, "123", now).is_none());
        }
    }
}
