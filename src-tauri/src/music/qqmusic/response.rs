use crate::music::MusicItem;
use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::Value;

pub(super) fn error(kind: &str, message: &str) -> String {
    format!("[{kind}] QQ音乐{message}")
}
pub(super) fn unavailable() -> String {
    error(
        "unavailable",
        "：未取得完整播放地址，请在官方平台查看歌曲权限或稍后重试",
    )
}

pub(super) fn playback_failure(failure: String) -> String {
    if failure.contains("未取得完整播放地址，请在官方平台查看歌曲权限或稍后重试")
    {
        failure
    } else {
        // Retain the precise timeout/auth/service classification and safe detail.
        failure.replacen(
            "QQ音乐",
            "QQ音乐：未取得完整播放地址，请在官方平台查看歌曲权限或稍后重试。",
            1,
        )
    }
}

pub(super) fn input_mid(mid: &str) -> Result<(), String> {
    if mid.is_empty() || mid.len() > 64 || !mid.bytes().all(|byte| byte.is_ascii_alphanumeric()) {
        return Err(error("invalid_response", "歌曲songmid无效"));
    }
    Ok(())
}

pub(super) fn http_status(status: reqwest::StatusCode) -> Result<(), String> {
    if status.is_success() {
        return Ok(());
    }
    let kind = match status.as_u16() {
        401 => "auth_required",
        403 => "permission",
        404 => "unavailable",
        405 | 429 => "upstream_rejected",
        _ => "service",
    };
    Err(error(
        kind,
        &format!("请求失败（HTTP {}），请稍后重试", status.as_u16()),
    ))
}

fn code(value: &Value) -> Result<(), String> {
    match value
        .as_i64()
        .ok_or_else(|| error("invalid_response", "响应缺少有效状态码"))?
    {
        0 => Ok(()),
        1000 | 1001 | 401 => Err(error(
            "auth_required",
            "账号未登录或凭证已过期，请更新Cookie",
        )),
        403 => Err(error("permission", "拒绝访问，请检查账号权限")),
        404 => Err(unavailable()),
        2000 | 2001 | 405 | 429 => Err(error(
            "upstream_rejected",
            "接口暂时拒绝请求，可能受签名/限流限制，请稍后重试",
        )),
        code => Err(error("service", &format!("服务返回错误（code {code}）"))),
    }
}

pub(super) fn payload(data: &Value) -> Result<&Value, String> {
    code(&data["code"])?;
    code(&data["req_0"]["code"])?;
    let payload = data["req_0"]["data"]
        .as_object()
        .ok_or_else(|| error("invalid_response", "响应缺少模块数据"))?;
    if let Some(status) = payload.get("code") {
        code(status)?;
    }
    Ok(&data["req_0"]["data"])
}

pub(super) fn search(data: &Value) -> Result<Vec<MusicItem>, String> {
    let data = payload(data)?;
    let songs = data["body"]["song"]["list"]
        .as_array()
        .ok_or_else(|| error("invalid_response", "搜索响应缺少歌曲列表，接口可能已变化"))?;
    if songs.len() > 100 {
        return Err(error("invalid_response", "搜索条目超过限制"));
    }
    songs
        .iter()
        .map(|song| {
            let mid = song["mid"]
                .as_str()
                .ok_or_else(|| error("invalid_response", "搜索歌曲缺少songmid"))?;
            input_mid(mid)?;
            let name = song["name"]
                .as_str()
                .filter(|name| !name.trim().is_empty())
                .ok_or_else(|| error("invalid_response", "搜索歌曲缺少名称"))?;
            let artist = song["singer"]
                .as_array()
                .map(|rows| {
                    rows.iter()
                        .filter_map(|row| row["name"].as_str())
                        .collect::<Vec<_>>()
                        .join("/")
                })
                .unwrap_or_default();
            let album = song["album"]["name"].as_str().unwrap_or_default().into();
            let pic = song["album"]["mid"]
                .as_str()
                .filter(|mid| input_mid(mid).is_ok())
                .map(|mid| format!("https://y.gtimg.cn/music/photo_new/T002R300x300M000{mid}.jpg"))
                .unwrap_or_default();
            let duration_ms = match song.get("interval") {
                None | Some(Value::Null) => 0,
                Some(value) => value
                    .as_i64()
                    .filter(|seconds| *seconds >= 0)
                    .and_then(|seconds| seconds.checked_mul(1000))
                    .ok_or_else(|| error("invalid_response", "歌曲时长格式异常"))?,
            };
            Ok(MusicItem {
                source: "qqmusic".into(),
                id: mid.into(),
                name: name.into(),
                artist,
                album,
                pic,
                duration_ms,
                fee: if song["pay"]["pay_play"].as_i64() == Some(1) {
                    1
                } else {
                    -1
                },
            })
        })
        .collect()
}

pub(super) fn suggestions(data: &Value) -> Result<Vec<MusicItem>, String> {
    code(&data["code"])?;
    let rows = data["data"]["song"]["itemlist"]
        .as_array()
        .ok_or_else(|| error("invalid_response", "官方候选搜索响应缺少歌曲列表"))?;
    if rows.len() > 30 {
        return Err(error("invalid_response", "官方候选歌曲数量异常"));
    }
    rows.iter()
        .map(|row| {
            let mid = row["mid"]
                .as_str()
                .ok_or_else(|| error("invalid_response", "候选歌曲缺少 songmid"))?;
            input_mid(mid)?;
            let name = row["name"]
                .as_str()
                .filter(|s| !s.trim().is_empty())
                .ok_or_else(|| error("invalid_response", "候选歌曲缺少名称"))?;
            let artist = row["singer"]
                .as_str()
                .ok_or_else(|| error("invalid_response", "候选歌曲缺少歌手"))?;
            Ok(MusicItem {
                source: "qqmusic".into(),
                id: mid.into(),
                name: name.into(),
                artist: artist.into(),
                album: String::new(),
                pic: String::new(),
                duration_ms: 0,
                fee: -1,
            })
        })
        .collect()
}

fn entities(text: &str) -> String {
    let mut output = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(index) = rest.find('&') {
        output.push_str(&rest[..index]);
        rest = &rest[index..];
        let decoded = rest.find(';').filter(|end| *end <= 16).and_then(|end| {
            let value = &rest[1..end];
            let character = match value {
                "amp" => Some('&'),
                "quot" => Some('"'),
                "apos" => Some('\''),
                "lt" => Some('<'),
                "gt" => Some('>'),
                _ => value
                    .strip_prefix("#x")
                    .or_else(|| value.strip_prefix("#X"))
                    .and_then(|hex| u32::from_str_radix(hex, 16).ok())
                    .or_else(|| {
                        value
                            .strip_prefix('#')
                            .and_then(|number| number.parse().ok())
                    })
                    .and_then(char::from_u32),
            }?;
            Some((end + 1, character))
        });
        if let Some((end, character)) = decoded {
            output.push(character);
            rest = &rest[end..];
        } else {
            output.push('&');
            rest = &rest[1..];
        }
    }
    output.push_str(rest);
    output
}

pub(super) fn lyric(data: &Value) -> Result<String, String> {
    let data = payload(data)?;
    if data["nolyric"].as_bool() == Some(true) {
        return Ok(String::new());
    }
    let raw = data["lyric"]
        .as_str()
        .ok_or_else(|| error("invalid_response", "歌词字段缺失，暂不支持仅加密QRC的响应"))?
        .trim();
    if raw.is_empty() {
        return Ok(String::new());
    }
    if raw.len() > 1024 * 1024 {
        return Err(error("invalid_response", "歌词超过大小限制"));
    }
    let text = if raw.contains('[') || raw.contains('\n') || !raw.is_ascii() || raw.contains('&') {
        raw.to_string()
    } else {
        let bytes = STANDARD
            .decode(raw)
            .map_err(|_| error("invalid_response", "歌词Base64解码失败"))?;
        String::from_utf8(bytes)
            .map_err(|_| error("invalid_response", "歌词不是有效UTF-8，暂不支持该加密格式"))?
    };
    let text = entities(text.trim_start_matches('\u{feff}'));
    if text
        .chars()
        .any(|value| value.is_control() && !matches!(value, '\n' | '\r' | '\t'))
    {
        return Err(error(
            "invalid_response",
            "歌词包含无效字符或尚不支持的加密内容",
        ));
    }
    Ok(text)
}

pub(super) fn account(data: &Value, expected_uin: &str) -> Result<(), String> {
    let data = payload(data)?;
    let info = &data["info"];
    if info.get("retCode").is_some_and(|v| v.as_i64() != Some(0)) {
        return Err(error("auth_required", "官方会话校验失败，请重新登录"));
    }
    // This is the authenticated GetLoginUserInfo RPC with no requested profile ID.
    // Its current response omits uin; anonymous and invalid sessions return code 1000.
    // If an identity is provided, never ignore a mismatch or malformed value.
    let mut identified = false;
    for identity in [
        &info["uin"],
        &info["musicid"],
        &data["uin"],
        &data["musicid"],
    ] {
        if !identity.is_null() {
            let actual = identity
                .as_str()
                .map(str::to_owned)
                .or_else(|| identity.as_u64().map(|id| id.to_string()));
            if actual.as_deref() != Some(expected_uin) {
                return Err(error("auth_required", "账号身份与Cookie不一致，请重新登录"));
            }
            identified = true;
        }
    }
    if identified
        || (info["retCode"].as_i64() == Some(0)
            && info["nick"].as_str().is_some_and(|s| !s.trim().is_empty())
            && info["logo"].as_str().is_some_and(|s| !s.trim().is_empty()))
    {
        return Ok(());
    }
    Err(error(
        "unsupported",
        "暂无法可靠验证账号会话，保持已保存/未验证",
    ))
}
fn cdn(url: &reqwest::Url) -> bool {
    url.host_str().is_some_and(|host| {
        host == "stream.qqmusic.qq.com"
            || host.ends_with(".stream.qqmusic.qq.com")
            || host == "aqqmusic.tc.qq.com"
    }) && url.username().is_empty()
        && url.password().is_none()
        && url.port().is_none()
}

pub(super) fn play_url(data: &Value, mid: &str) -> Result<String, String> {
    let data = payload(data)?;
    let rows = data["midurlinfo"]
        .as_array()
        .ok_or_else(|| error("invalid_response", "直链响应缺少歌曲列表"))?;
    if rows.is_empty() {
        return Err(unavailable());
    }
    if rows.len() != 1 {
        return Err(error("invalid_response", "直链歌曲数量异常"));
    }
    let row = &rows[0];
    if row["songmid"].as_str().is_some_and(|value| value != mid) {
        return Err(error("invalid_response", "直链歌曲身份不匹配"));
    }
    if row["pneedbuy"].as_i64().is_some_and(|value| value != 0) {
        return Err(unavailable());
    }
    let purl = match row["purl"].as_str() {
        Some(value) if !value.trim().is_empty() => value,
        Some(_) | None if row["purl"].is_null() || row["purl"].is_string() => {
            return Err(unavailable())
        }
        _ => return Err(error("invalid_response", "直链地址字段格式异常")),
    };
    if purl.len() > 8192
        || purl.starts_with('/')
        || purl.contains('\\')
        || purl.chars().any(char::is_control)
    {
        return Err(error("invalid_response", "直链地址格式异常"));
    }
    let sip = data["sip"]
        .as_array()
        .ok_or_else(|| error("invalid_response", "直链响应缺少CDN地址"))?;
    for base in sip.iter().take(16).filter_map(Value::as_str) {
        let Ok(mut base) = reqwest::Url::parse(base) else {
            continue;
        };
        if !matches!(base.scheme(), "http" | "https") || !cdn(&base) {
            continue;
        }
        if base.set_scheme("https").is_err() {
            continue;
        }
        let Ok(url) = base.join(purl) else {
            continue;
        };
        if url.scheme() == "https"
            && cdn(&url)
            && url.fragment().is_none()
            && [".m4a", ".mp3", ".flac"]
                .iter()
                .any(|extension| url.path().ends_with(extension))
        {
            return Ok(url.into());
        }
    }
    Err(error("invalid_response", "未返回可信的HTTPS音频地址"))
}
