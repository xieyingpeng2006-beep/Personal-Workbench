use super::{credentials::Credentials, diagnostics, response};
use crate::music::http::mclient;
use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::{json, Value};
use std::time::{Duration, Instant};

const INTERFACE_TIMEOUT: Duration = Duration::from_secs(5);
const MAX_BODY: usize = 2 * 1024 * 1024;

#[derive(Clone, Copy)]
pub(super) enum Operation {
    Search,
    Lyric,
    Vkey,
    Account,
    Membership,
    Playlists,
    PlaylistDetail,
    ArtistDetail,
    ArtistSongs,
}
impl Operation {
    pub fn label(self) -> &'static str {
        match self {
            Self::Search => "search",
            Self::Lyric => "lyric",
            Self::Vkey => "vkey",
            Self::Account => "account",
            Self::Membership => "membership",
            Self::Playlists => "playlists",
            Self::PlaylistDetail => "playlist_detail",
            Self::ArtistDetail => "artist_detail",
            Self::ArtistSongs => "artist_songs",
        }
    }
    fn method(self) -> (&'static str, &'static str) {
        match self {
            Self::Search => ("music.search.SearchCgiService", "DoSearchForQQMusicDesktop"),
            Self::Lyric => ("music.musichallSong.PlayLyricInfo", "GetPlayLyricInfo"),
            Self::Vkey => ("vkey.GetVkeyServer", "CgiGetVkey"),
            Self::Account => ("music.UserInfo.userInfoServer", "GetLoginUserInfo"),
            Self::Membership => ("userInfo.VipQueryServer", "SRFVipQuery_V2"),
            Self::Playlists => ("music.musicasset.PlaylistBaseRead", "GetPlaylistByUin"),
            Self::PlaylistDetail => ("music.srfDissInfo.aiDissInfo", "uniform_get_Dissinfo"),
            Self::ArtistDetail => ("music.musichallSinger.SingerInfoInter", "GetSingerDetail"),
            Self::ArtistSongs => ("musichall.song_list_server", "GetSingerSongList"),
        }
    }
}

#[derive(Clone, Copy, PartialEq)]
pub(super) enum Signing {
    Unsigned,
    LegacyZzb,
}
impl Signing {
    pub fn label(self) -> &'static str {
        match self {
            Self::Unsigned => "unsigned",
            Self::LegacyZzb => "legacy_zzb",
        }
    }
}

pub(super) fn envelope(
    operation: Operation,
    param: Value,
    credentials: Option<&Credentials>,
) -> Value {
    let mut comm = json!({"ct":11,"cv":13020508,"format":"json","inCharset":"utf-8","outCharset":"utf-8","uid":"0","uin":"0","tmeAppID":"qqmusic"});
    if matches!(
        operation,
        Operation::Search
            | Operation::Membership
            | Operation::Playlists
            | Operation::PlaylistDetail
            | Operation::ArtistDetail
            | Operation::ArtistSongs
    ) {
        comm = json!({"ct":24,"cv":4747474,"format":"json","inCharset":"utf-8","outCharset":"utf-8",
            "notice":0,"platform":"yqq.json","needNewCode":1,"uin":0,"g_tk":5381,"g_tk_new_20200303":5381});
    }
    if matches!(operation, Operation::Vkey) {
        comm["ct"] = 19.into();
    }
    if let Some(credentials) = credentials {
        for key in ["uid", "uin", "qq", "loginUin"] {
            comm[key] = credentials.uin.clone().into();
        }
        comm["authst"] = credentials.key.clone().into();
        comm["tmeLoginType"] = credentials.login_type.into();
        comm["g_tk"] = credentials.gtk().into();
        comm["g_tk_new_20200303"] = credentials.gtk().into();
    }
    let (module, method) = operation.method();
    json!({"comm":comm,"req_0":{"module":module,"method":method,"param":param}})
}

/// Historical zzb protocol only. Newer browser challenges are deliberately not
/// emulated: rejection is classified and returned after one bounded retry.
/// Algorithm reference: https://gist.github.com/xyuanmu/9338af7dc3ac2d3a1c4cd067e7d51bc0
pub(super) fn legacy_sign(body: &str) -> String {
    let digest = md5::compute(body.as_bytes());
    let hex = format!("{digest:x}");
    let head: String = [21, 4, 9, 26, 16, 20, 27, 30]
        .iter()
        .map(|&index| hex.as_bytes()[index] as char)
        .collect();
    let tail: String = [18, 11, 3, 2, 1, 7, 6, 25]
        .iter()
        .map(|&index| hex.as_bytes()[index] as char)
        .collect();
    let mask = [
        212, 45, 80, 68, 195, 163, 163, 203, 157, 220, 254, 91, 204, 79, 104, 6,
    ];
    let mixed: Vec<u8> = digest
        .0
        .iter()
        .zip(mask)
        .map(|(byte, mask)| byte ^ mask)
        .collect();
    let middle: String = STANDARD
        .encode(mixed)
        .chars()
        .filter(|value| !matches!(value, '+' | '/' | '='))
        .collect();
    format!("zzb{head}{middle}{tail}").to_ascii_lowercase()
}

pub(super) fn build(
    operation: Operation,
    param: Value,
    credentials: Option<&Credentials>,
    signing: Signing,
) -> Result<reqwest::RequestBuilder, String> {
    let body = serde_json::to_string(&envelope(operation, param, credentials))
        .map_err(|_| response::error("invalid_response", "请求序列化失败"))?;
    let endpoint = match signing {
        Signing::Unsigned => "https://u.y.qq.com/cgi-bin/musicu.fcg",
        Signing::LegacyZzb => "https://u.y.qq.com/cgi-bin/musics.fcg",
    };
    let mut request = mclient()?
        .post(endpoint)
        .timeout(INTERFACE_TIMEOUT)
        .header("Referer", "https://y.qq.com/")
        .header("Origin", "https://y.qq.com")
        .header("Content-Type", "application/json");
    if signing == Signing::LegacyZzb {
        request = request.query(&[("sign", legacy_sign(&body))]);
    }
    if let Some(credentials) = credentials {
        request = request.header("Cookie", &credentials.cookie);
    }
    // Sign precisely these bytes, never serialize the envelope again after signing.
    Ok(request.body(body))
}

fn network(error: reqwest::Error) -> String {
    if error.is_timeout() {
        response::error("timeout", "请求超时，请稍后重试")
    } else {
        response::error("network", "网络请求失败，请检查网络")
    }
}

#[cfg(test)]
pub(super) async fn execute(request: reqwest::RequestBuilder) -> Result<(u16, Value), String> {
    execute_with_status(request, |_| {}).await
}

async fn execute_with_status(
    request: reqwest::RequestBuilder,
    observe: impl FnOnce(u16),
) -> Result<(u16, Value), String> {
    let mut reply = request.send().await.map_err(network)?;
    let status = reply.status();
    observe(status.as_u16());
    response::http_status(status)?;
    if reply
        .content_length()
        .is_some_and(|length| length > MAX_BODY as u64)
    {
        return Err(response::error("invalid_response", "响应超过大小限制"));
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = reply.chunk().await.map_err(network)? {
        if bytes.len().saturating_add(chunk.len()) > MAX_BODY {
            return Err(response::error("invalid_response", "响应超过大小限制"));
        }
        bytes.extend_from_slice(&chunk);
    }
    let data = serde_json::from_slice(&bytes).map_err(|_| {
        response::error(
            "invalid_response",
            "响应不是有效JSON，可能需要更新接口/签名",
        )
    })?;
    Ok((status.as_u16(), data))
}

pub(super) async fn call(
    operation: Operation,
    param: Value,
    credentials: Option<&Credentials>,
    signing: Signing,
) -> Result<Value, String> {
    diagnostics::request(
        operation,
        &envelope(operation, param.clone(), credentials),
        signing,
        credentials.is_some(),
    );
    let start = Instant::now();
    let mut http = None;
    let result = execute_with_status(build(operation, param, credentials, signing)?, |status| {
        http = Some(status)
    })
    .await;
    match result {
        Ok((status, data)) => {
            let checked = response::payload(&data);
            diagnostics::report(
                operation,
                signing,
                start.elapsed(),
                Some(status),
                Some(&data),
                checked.as_ref().err().map(String::as_str),
            );
            checked?;
            Ok(data)
        }
        Err(error) => {
            diagnostics::report(
                operation,
                signing,
                start.elapsed(),
                http,
                None,
                Some(&error),
            );
            Err(error)
        }
    }
}

pub(super) async fn suggestions(keyword: &str) -> Result<Value, String> {
    let start = Instant::now();
    let request = mclient()?
        .get("https://c.y.qq.com/splcloud/fcgi-bin/smartbox_new.fcg")
        .query(&[
            ("format", "json"),
            ("hostUin", "0"),
            ("is_xml", "0"),
            ("key", keyword),
        ])
        .header("Referer", "https://y.qq.com/")
        .timeout(INTERFACE_TIMEOUT);
    let result = execute_with_status(request, |_| {}).await;
    println!("[qqmusic.search] mode=official_suggestions method=GET host=c.y.qq.com path=/splcloud/fcgi-bin/smartbox_new.fcg query_keys=format,hostUin,is_xml,key keyword_chars={} cookie=false elapsed_ms={} status={:?} items={:?}",
        keyword.chars().count(), start.elapsed().as_millis(), result.as_ref().ok().map(|(status,_)|status),
        result.as_ref().ok().and_then(|(_,data)|data["data"]["song"]["itemlist"].as_array().map(Vec::len)));
    result.map(|(_, data)| data)
}
