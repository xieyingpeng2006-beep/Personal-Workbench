//! Official session maintenance; renewals must retain the authenticated identity.
use super::{
    credentials::Credentials,
    request::{self, Operation, Signing},
    response,
};
use crate::music::{account::session, http::mclient};

fn rotated(cookie: &str, headers: &reqwest::header::HeaderMap) -> Result<String, String> {
    let original = Credentials::parse(cookie)?;
    let mut names = session::QQ_AUXILIARY_FIELDS.to_vec();
    names.extend(["uin", "wxuin", "qqmusic_key", "qm_keyst"]);
    let merged = session::merge(
        cookie,
        headers,
        &["qq.com", "y.qq.com", "c.y.qq.com"],
        &names,
    );
    let mut fields = session::fields(&merged);
    let updates = session::fields(&session::merge(
        "",
        headers,
        &["qq.com", "y.qq.com", "c.y.qq.com"],
        &["qqmusic_key", "qm_keyst"],
    ));
    if let Some(key) = updates
        .get("qqmusic_key")
        .or_else(|| updates.get("qm_keyst"))
    {
        if updates
            .get("qqmusic_key")
            .zip(updates.get("qm_keyst"))
            .is_some_and(|(a, b)| a != b)
        {
            return Err(response::error("invalid_response", "续期凭证不一致"));
        }
        fields.insert("qqmusic_key".into(), key.clone());
    } else {
        fields.insert("qqmusic_key".into(), original.key.clone());
    }
    fields.remove("qm_keyst");
    fields.remove("musickey");
    let merged = fields
        .into_iter()
        .map(|(k, v)| format!("{k}={v}"))
        .collect::<Vec<_>>()
        .join("; ");
    let candidate = Credentials::parse(&merged)?;
    if candidate.uin != original.uin || candidate.login_type != original.login_type {
        return Err(response::error("invalid_response", "续期账号不匹配"));
    }
    Ok(merged)
}

fn qq_refresh_result(cookie: &str, data: &serde_json::Value) -> Result<String, String> {
    let original = Credentials::parse(cookie)?;
    let data = response::payload(data)?;
    let user = data["musicid"]
        .as_str()
        .map(str::to_owned)
        .or_else(|| data["musicid"].as_u64().map(|id| id.to_string()));
    if user.as_deref() != Some(&original.uin) {
        return Err(response::error("invalid_response", "续期账号不匹配"));
    }
    let key = data["musickey"]
        .as_str()
        .filter(|key| valid_value(key))
        .ok_or_else(|| response::error("invalid_response", "续期响应缺少凭证"))?;
    let mut fields = session::fields(cookie);
    for name in ["qm_keyst", "musickey"] {
        fields.remove(name);
    }
    fields.insert("qqmusic_key".into(), key.into());
    for (source, target) in [
        ("access_token", "psrf_qqaccess_token"),
        ("refresh_token", "psrf_qqrefresh_token"),
        ("openid", "psrf_qqopenid"),
    ] {
        if let Some(value) = data[source].as_str().filter(|value| valid_value(value)) {
            fields.insert(target.into(), value.into());
        }
    }
    let candidate = fields
        .into_iter()
        .map(|(k, v)| format!("{k}={v}"))
        .collect::<Vec<_>>()
        .join("; ");
    Credentials::parse(&candidate)?;
    Ok(candidate)
}

fn valid_value(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 16384
        && value.bytes().all(|b| b.is_ascii_graphic() && b != b';')
}

fn wx_refresh_result(cookie: &str, data: &serde_json::Value) -> Result<String, String> {
    let original = Credentials::parse(cookie)?;
    if data["code"].as_i64() != Some(0) {
        return Err(response::error("upstream_rejected", "官方暂未允许会话续期"));
    }
    let user = data["music_uin"]
        .as_str()
        .map(str::to_owned)
        .or_else(|| data["music_uin"].as_u64().map(|id| id.to_string()));
    if original.login_type != "1" || user.as_deref() != Some(&original.uin) {
        return Err(response::error("invalid_response", "续期账号不匹配"));
    }
    let key = data["music_key"]
        .as_str()
        .filter(|value| valid_value(value))
        .ok_or_else(|| response::error("invalid_response", "续期响应缺少凭证"))?;
    let mut fields = session::fields(cookie);
    for name in ["qm_keyst", "musickey"] {
        fields.remove(name);
    }
    fields.insert("qqmusic_key".into(), key.into());
    for name in ["wxopenid", "wxrefresh_token", "wxunionid"] {
        if let Some(value) = data[name].as_str().filter(|value| valid_value(value)) {
            if name != "wxrefresh_token" && fields.get(name).is_some_and(|old| old != value) {
                return Err(response::error("invalid_response", "续期账号不匹配"));
            }
            fields.insert(name.into(), value.into());
        }
    }
    let candidate = fields
        .into_iter()
        .map(|(k, v)| format!("{k}={v}"))
        .collect::<Vec<_>>()
        .join("; ");
    Credentials::parse(&candidate)?;
    Ok(candidate)
}

async fn refresh_qq(auth: &Credentials) -> Result<String, String> {
    let fields = session::fields(&auth.cookie);
    let mut param =
        serde_json::json!({"musicid":auth.uin,"musickey":auth.key,"expired_in":7776000});
    for (name, key) in [
        ("access_token", "psrf_qqaccess_token"),
        ("refresh_token", "psrf_qqrefresh_token"),
    ] {
        if let Some(value) = fields.get(key).filter(|value| !value.is_empty()) {
            param[name] = value.clone().into();
        }
    }
    // Same QQLogin service as the official OAuth callback. A lifetime requested
    // here is not a guarantee: only returned credentials and verification count.
    let body = serde_json::json!({"comm":{"ct":24,"cv":0,"tmeAppID":"qqmusic","tmeLoginType":"2","uin":auth.uin,"authst":auth.key},
        "req_0":{"module":"QQConnectLogin.LoginServer","method":"QQLogin","param":param}});
    let reply = mclient()?
        .post("https://u.y.qq.com/cgi-bin/musicu.fcg")
        .header("Referer", "https://y.qq.com/")
        .header("Cookie", &auth.cookie)
        .timeout(std::time::Duration::from_secs(6))
        .json(&body)
        .send()
        .await
        .map_err(|_| response::error("network", "会话续期连接失败"))?;
    let (_, data) = session::body(reply).await?;
    qq_refresh_result(&auth.cookie, &data)
}

async fn refresh_wx(auth: &Credentials) -> Result<String, String> {
    let fields = session::fields(&auth.cookie);
    let Some(token) = fields.get("wxrefresh_token").filter(|v| !v.is_empty()) else {
        return Ok(auth.cookie.clone());
    };
    let Some(openid) = fields.get("wxopenid").filter(|v| !v.is_empty()) else {
        return Ok(auth.cookie.clone());
    };
    // Official ryqq session endpoint. Request the music credential: mode 1
    // returns only a WX access token, with empty music_key and music_uin=0.
    let reply = mclient()?
        .get("https://c.y.qq.com/base/fcgi-bin/login_get_musickey.fcg")
        .header("Referer", "https://y.qq.com/")
        .header("Cookie", &auth.cookie)
        .timeout(std::time::Duration::from_secs(6))
        .query(&[
            ("from", "1"),
            ("force_access", "1"),
            ("wxopenid", openid.as_str()),
            ("wxrefresh_token", token.as_str()),
            ("musickey", auth.key.as_str()),
            ("musicuin", auth.uin.as_str()),
            ("get_access_token", "0"),
            ("ct", "1001"),
            ("format", "json"),
            ("inCharset", "utf-8"),
            ("outCharset", "utf-8"),
        ])
        .send()
        .await
        .map_err(|_| response::error("network", "会话续期连接失败"))?;
    let (headers, value) = session::body(reply).await?;
    // The current official endpoint returns music_key/music_uin and refresh
    // credentials in JSON (no Set-Cookie). Merge any accompanying cookies only
    // after validating the JSON identity and credential.
    let renewed = wx_refresh_result(&auth.cookie, &value)?;
    rotated(&renewed, &headers)
}

pub(super) async fn maintain(cookie: &str) -> Result<String, String> {
    let original = Credentials::parse(cookie)?;
    let candidate = if original.login_type == "1" {
        refresh_wx(&original)
            .await
            .unwrap_or_else(|_| cookie.into())
    } else {
        // QQLogin's successful reply includes the matching musicid and key.
        // Persist that authenticated rotation immediately: a second request's
        // network failure must not throw away a token already rotated upstream.
        match refresh_qq(&original).await {
            Ok(renewed) => return Ok(renewed),
            Err(_) => cookie.into(),
        }
    };
    let auth = Credentials::parse(&candidate)?;
    if candidate != cookie {
        return Ok(candidate);
    }
    // Renewal rejection alone does not prove logout. Verify the saved session.
    let reply = request::build(
        Operation::Account,
        serde_json::json!({}),
        Some(&auth),
        Signing::Unsigned,
    )?
    .send()
    .await
    .map_err(|_| response::error("network", "账号验证连接失败"))?;
    let (headers, data) = session::body(reply).await?;
    response::account(&data, &original.uin)?;
    rotated(&candidate, &headers)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rotation_cannot_switch_user_and_retains_oauth_fields() {
        let raw =
            "uin=123; qqmusic_key=W_Xfixtureold; tmeLoginType=1; wxrefresh_token=refresh-fixture";
        let mut headers = reqwest::header::HeaderMap::new();
        headers.append(
            reqwest::header::SET_COOKIE,
            "qm_keyst=W_Xfixturenew; Domain=.qq.com".parse().unwrap(),
        );
        let value = rotated(raw, &headers).unwrap();
        assert!(value.contains("qqmusic_key=W_Xfixturenew"));
        assert!(value.contains("wxrefresh_token=refresh-fixture"));
        headers.append(
            reqwest::header::SET_COOKIE,
            "wxuin=456; Domain=.qq.com".parse().unwrap(),
        );
        assert!(rotated(raw, &headers).is_err());
    }
    #[test]
    fn qq_refresh_requires_success_key_and_same_identity() {
        let cookie = "uin=123; qqmusic_key=old-fixture; tmeLoginType=2";
        let mut data = serde_json::json!({"code":0,"req_0":{"code":0,"data":{"musicid":123,"musickey":"new-fixture","refresh_token":"renew-fixture"}}});
        assert!(qq_refresh_result(cookie, &data)
            .unwrap()
            .contains("psrf_qqrefresh_token=renew-fixture"));
        data["req_0"]["data"]["musicid"] = 456.into();
        assert!(qq_refresh_result(cookie, &data).is_err());
        data["req_0"]["code"] = 10006.into();
        assert!(qq_refresh_result(cookie, &data).is_err());
    }
    #[test]
    fn wx_json_rotation_requires_matching_identity_and_preserves_new_refresh_token() {
        let cookie="uin=123; qqmusic_key=W_Xoldfixture; tmeLoginType=1; wxopenid=openid-fixture; wxrefresh_token=old-refresh";
        let mut data = serde_json::json!({"code":0,"music_uin":"123","music_key":"W_Xnewfixture","wxopenid":"openid-fixture","wxrefresh_token":"new-refresh"});
        let renewed = wx_refresh_result(cookie, &data).unwrap();
        assert!(renewed.contains("qqmusic_key=W_Xnewfixture"));
        assert!(renewed.contains("wxrefresh_token=new-refresh"));
        // WX music IDs exceed JavaScript's safe integer range. Rust must keep
        // the exact u64 from the official JSON response when matching identity.
        data["music_uin"] = serde_json::json!(1_152_921_504_606_846_977u64);
        assert!(
            wx_refresh_result(&cookie.replace("uin=123", "uin=1152921504606846977"), &data).is_ok()
        );
        data["music_uin"] = "123".into();
        data["wxopenid"] = "other-account".into();
        assert!(wx_refresh_result(cookie, &data).is_err());
        data["wxopenid"] = "openid-fixture".into();
        data["music_uin"] = "456".into();
        assert!(wx_refresh_result(cookie, &data).is_err());
        data["music_uin"] = "123".into();
        data["music_key"] = "bad; injection=value".into();
        assert!(wx_refresh_result(cookie, &data).is_err());
        data["code"] = 1000.into();
        assert!(wx_refresh_result(cookie, &data).is_err());
    }
}
