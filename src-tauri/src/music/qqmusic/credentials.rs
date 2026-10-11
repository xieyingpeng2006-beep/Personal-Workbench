use super::response::error;
use std::collections::BTreeMap;

// Deliberately no Debug/Serialize: credentials must not escape into diagnostics.
pub(super) struct Credentials {
    pub uin: String,
    pub key: String,
    pub login_type: &'static str,
    pub cookie: String,
}

fn invalid() -> String {
    error(
        "auth_required",
        "Cookie无效，请提供同一登录会话的uin和qqmusic_key（或等价凭证）",
    )
}

impl Credentials {
    pub fn parse(cookie: &str) -> Result<Self, String> {
        let cookie = cookie.trim();
        if cookie.is_empty()
            || cookie.len() > 16384
            || cookie.bytes().any(|byte| !(32..=126).contains(&byte))
        {
            return Err(invalid());
        }
        let mut fields = BTreeMap::new();
        for pair in cookie
            .split(';')
            .map(str::trim)
            .filter(|value| !value.is_empty())
        {
            let (name, value) = pair.split_once('=').ok_or_else(invalid)?;
            if name.is_empty()
                || !name
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || b"_-".contains(&byte))
                || value.bytes().any(|byte| byte.is_ascii_whitespace())
                || fields.insert(name, value).is_some()
            {
                return Err(invalid());
            }
        }
        let identity = fields
            .get("uin")
            .or_else(|| fields.get("wxuin"))
            .or_else(|| fields.get("musicid"))
            .ok_or_else(invalid)?;
        let uin = identity
            .strip_prefix('o')
            .unwrap_or(identity)
            .trim_start_matches('0');
        if uin.is_empty() || uin.len() > 20 || !uin.bytes().all(|byte| byte.is_ascii_digit()) {
            return Err(invalid());
        }
        for name in ["uin", "wxuin", "musicid"] {
            if let Some(other) = fields.get(name) {
                if other
                    .strip_prefix('o')
                    .unwrap_or(other)
                    .trim_start_matches('0')
                    != uin
                {
                    return Err(invalid());
                }
            }
        }
        let key = fields
            .get("qqmusic_key")
            .or_else(|| fields.get("qm_keyst"))
            .or_else(|| fields.get("musickey"))
            .ok_or_else(invalid)?;
        if key.len() < 8 || key.bytes().all(|byte| byte.is_ascii_digit()) {
            return Err(invalid());
        }
        for name in ["qqmusic_key", "qm_keyst", "musickey"] {
            if fields.get(name).is_some_and(|other| other != key) {
                return Err(invalid());
            }
        }
        let login_type = match fields.get("tmeLoginType").copied() {
            Some("1") => "1",
            Some("2") => "2",
            Some(_) => return Err(invalid()),
            None if key.starts_with("W_X") || fields.contains_key("wxuin") => "1",
            None => "2",
        };
        Ok(Self {
            uin: uin.into(),
            key: (*key).into(),
            login_type,
            cookie: cookie.into(),
        })
    }

    pub fn gtk(&self) -> u32 {
        self.key.bytes().fold(5381u32, |hash, byte| {
            hash.wrapping_mul(33).wrapping_add(byte as u32)
        }) & 0x7fff_ffff
    }
}
