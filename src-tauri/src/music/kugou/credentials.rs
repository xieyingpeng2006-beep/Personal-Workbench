use std::collections::HashMap;
pub(super) struct Credentials {
    pub user: String,
    pub token: String,
    pub app: String,
    pub time: String,
}
impl Credentials {
    pub(super) fn parse(cookie: &str) -> Result<Self, String> {
        let mut values = HashMap::new();
        for pair in cookie.split(';').map(str::trim) {
            if let Some((key, value)) = pair.split_once('=') {
                insert_valid(&mut values, key, value);
                if key == "KuGoo" {
                    for part in value.split('&') {
                        if let Some((key, value)) = part.split_once('=') {
                            insert_valid(&mut values, key, value);
                        }
                    }
                }
            }
        }
        let user = values
            .get("KugooID")
            .or_else(|| values.get("userid"))
            .cloned()
            .unwrap_or_default();
        let token = values
            .get("t")
            .or_else(|| values.get("token"))
            .cloned()
            .unwrap_or_default();
        if token.is_empty() || user.parse::<u64>().unwrap_or(0) == 0 {
            return Err("[unsupported] 酷狗凭证需要完整 Cookie（userid / token 或 KuGoo），不能使用追踪 Cookie 验证登录".into());
        }
        if !token
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"-_.%+/=".contains(&b))
        {
            return Err("[auth_required] 酷狗 token 格式无效".into());
        }
        let app = values.get("a_id").cloned().unwrap_or_else(|| "1014".into());
        let time = values.get("ct").cloned().unwrap_or_else(|| "0".into());
        if app.parse::<u32>().is_err() || time.parse::<u64>().is_err() {
            return Err("[auth_required] 酷狗凭证参数无效".into());
        }
        Ok(Self {
            user,
            token,
            app,
            time,
        })
    }
}
fn insert_valid(values: &mut HashMap<String, String>, key: &str, value: &str) {
    let value = value.trim();
    let valid = !value.is_empty()
        && match key {
            "t" | "token" => value
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"-_.%+/=".contains(&b)),
            "KugooID" | "userid" => value.parse::<u64>().is_ok_and(|id| id > 0),
            "a_id" | "ct" => value.parse::<u64>().is_ok(),
            _ => true,
        };
    if valid {
        values.insert(key.into(), value.into());
    }
}
pub(super) fn identity(text: &str, expected: &str) -> Result<(), String> {
    let text = text.trim().trim_end_matches(';');
    let text = text
        .strip_prefix("wbVerify(")
        .and_then(|s| s.strip_suffix(')'))
        .unwrap_or(text);
    if let Ok(value) = serde_json::from_str::<serde_json::Value>(text) {
        let id = &value["data"]["userid"];
        let matches = id
            .as_str()
            .map(str::to_owned)
            .or_else(|| id.as_u64().map(|n| n.to_string()))
            .as_deref()
            == Some(expected);
        if value["status"].as_i64() == Some(1) && matches {
            return Ok(());
        }
        return Err("[auth_required] 酷狗账号未登录、凭证过期或身份不匹配，未保存".into());
    }
    if text.starts_with("var error_code") {
        let code = text
            .split_once('=')
            .and_then(|(_, value)| value.trim().parse::<u32>().ok());
        if code.is_some_and(|code| code != 0) {
            return Err("[auth_required] 酷狗凭证验证被拒绝，请更新完整 Cookie，未保存".into());
        }
    }
    Err("[unsupported] 酷狗账号接口未返回可核验身份，未保存；匿名搜索仍可使用".into())
}
pub(super) async fn verify(cookie: &str) -> Result<(), String> {
    let credentials = Credentials::parse(cookie)?;
    tokio::time::timeout(std::time::Duration::from_secs(5), async {
        let mut response = super::mclient()?
            .get("https://login-user.kugou.com/v1/autologin")
            .header("Referer", "https://www.kugou.com/")
            .header("Cookie", cookie)
            .query(&[
                ("a_id", credentials.app.as_str()),
                ("userid", credentials.user.as_str()),
                ("t", credentials.token.as_str()),
                ("ct", credentials.time.as_str()),
                ("callback", "wbVerify"),
                ("domain", "kugou.com"),
                ("plat", "1"),
            ])
            .send()
            .await
            .map_err(|_| "[network] 酷狗账号验证网络失败，未保存")?;
        if !response.status().is_success() {
            return Err("[service] 酷狗账号验证服务不可用，未保存".into());
        }
        let mut bytes = Vec::new();
        while let Some(chunk) = response
            .chunk()
            .await
            .map_err(|_| "[network] 酷狗账号响应读取失败")?
        {
            if bytes.len() + chunk.len() > 65536 {
                return Err("[invalid_response] 酷狗账号响应超过限制".into());
            }
            bytes.extend_from_slice(&chunk);
        }
        let text =
            std::str::from_utf8(&bytes).map_err(|_| "[invalid_response] 酷狗账号响应编码异常")?;
        identity(text, &credentials.user)
    })
    .await
    .map_err(|_| "[timeout] 酷狗账号验证超时，未保存")?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn repeated_fields_keep_last_valid_value_including_nested_cookie() {
        let parsed =
            Credentials::parse("userid=123; token=first; token=second; token=; token=bad value")
                .unwrap();
        assert_eq!(parsed.token, "second");
        let parsed = Credentials::parse("KuGoo=KugooID=123&t=one&t=two&ct=0").unwrap();
        assert_eq!(parsed.token, "two");
    }
    #[test]
    fn full_cookie_parses_both_token_forms_but_tracking_never_authenticates() {
        assert!(Credentials::parse("tracking=test").is_err());
        assert_eq!(
            Credentials::parse("KuGoo=KugooID=123&t=test-token&a_id=1014&ct=0; other=value")
                .unwrap()
                .user,
            "123"
        );
        assert_eq!(
            Credentials::parse("userid=123; token=test-token")
                .unwrap()
                .token,
            "test-token"
        );
    }
    #[test]
    fn nickname_or_success_without_matching_identity_never_authenticates() {
        for text in [
            r#"{"status":1,"data":{"nickname":"someone"}}"#,
            r#"{"status":1,"data":{"userid":456}}"#,
            "var error_code =20017;",
            "var error_code=0;",
        ] {
            assert!(identity(text, "123").is_err());
        }
        assert!(identity(r#"wbVerify({"status":1,"data":{"userid":123}});"#, "123").is_ok());
    }
}
