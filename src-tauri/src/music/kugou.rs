//! Official web requests only. Never resolve through another source or log credentials/URLs.
mod cloud;
use super::{account::read_cookie, http::mclient, netease::artist::Artist, MusicItem};
use serde::Serialize;
use serde_json::Value;
use std::{collections::BTreeMap, sync::OnceLock, time::Duration};

const WEB_SIGNING_SALT: &str = "NVPh5oo715z5DIWAeQlhMDsWXXQV4hwt"; // Public infSign.min.js protocol constant, not an account secret.
static MID: OnceLock<String> = OnceLock::new();
const JSONP: &str = "callback123";
fn invalid() -> String {
    "[invalid_response] 酷狗返回的数据不完整，请稍后重试".into()
}
fn text(v: &Value) -> String {
    v.as_str()
        .map(str::to_owned)
        .or_else(|| v.as_u64().map(|n| n.to_string()))
        .unwrap_or_default()
}
fn clean(v: &Value) -> String {
    text(v)
        .replace("<em>", "")
        .replace("</em>", "")
        .replace("&amp;", "&")
}
fn number(v: &Value) -> Option<u64> {
    v.as_u64().or_else(|| v.as_str()?.parse().ok())
}
fn input(value: &str) -> Result<&str, String> {
    if value.is_empty()
        || value.len() > 96
        || !value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_')
    {
        return Err(invalid());
    }
    Ok(value)
}
fn image(v: &Value) -> String {
    let raw = text(v).replace("{size}", "480");
    let Ok(mut url) = reqwest::Url::parse(&raw) else {
        return String::new();
    };
    if !matches!(url.scheme(), "http" | "https")
        || !url
            .host_str()
            .is_some_and(|h| {
                h == "kugou.com" || h.ends_with(".kugou.com") || h == "c1.kgimg.com"
            })
    {
        return String::new();
    }
    let _ = url.set_scheme("https");
    url.into()
}
pub(super) fn cookie_fields(cookie: &str) -> BTreeMap<String, String> {
    let mut out = BTreeMap::new();
    // KuGoo is an encoded query string in the official web client. Last duplicate wins.
    for pair in cookie.split(';').map(str::trim) {
        if let Some((key, value)) = pair.split_once('=') {
            if matches!(key, "KuGoo" | "kg_mid" | "kg_dfid") {
                out.insert(key.to_owned(), value.to_owned());
            }
        }
    }
    let raw = out.get("KuGoo").cloned().unwrap_or_default();
    let decoded = percent_encoding::percent_decode_str(&raw).decode_utf8_lossy();
    for pair in decoded.split('&') {
        if let Some((key, value)) = pair.split_once('=') {
            if matches!(key, "KugooID" | "t" | "a_id" | "ct") {
                out.insert(key.to_owned(), value.to_owned());
            }
        }
    }
    out
}
fn sign(params: &mut BTreeMap<String, String>) {
    let joined = params
        .iter()
        .map(|(k, v)| format!("{k}={v}"))
        .collect::<String>();
    params.insert(
        "signature".into(),
        format!(
            "{:x}",
            md5::compute(format!("{WEB_SIGNING_SALT}{joined}{WEB_SIGNING_SALT}"))
        ),
    );
}
fn parse_json(body: &str) -> Result<Value, String> {
    let body = body.trim();
    let body = if let Some(rest) = body.strip_prefix(&format!("{JSONP}(")) {
        rest.trim_end_matches(';')
            .strip_suffix(')')
            .ok_or_else(invalid)?
    } else {
        body
    };
    let data: Value = serde_json::from_str(body).map_err(|_| invalid())?;
    let code = number(&data["error_code"])
        .or_else(|| number(&data["err_code"]))
        .unwrap_or(0);
    if matches!(code, 20028 | 30020) {
        return Err(
            "[upstream_rejected] 酷狗要求官方安全验证，请在官方登录窗口完成验证后重试".into(),
        );
    }
    if number(&data["status"]) != Some(1) || code != 0 {
        return Err("[service] 酷狗暂时拒绝请求，请稍后重试".into());
    }
    Ok(data)
}
async fn request(
    app: &tauri::AppHandle,
    host: &str,
    path: &str,
    values: &[(&str, String)],
) -> Result<Value, String> {
    let cookie = read_cookie(app, "kugou").await?.unwrap_or_default();
    request_cookie(&cookie, host, path, values).await
}
async fn request_cookie(
    cookie: &str,
    host: &str,
    path: &str,
    values: &[(&str, String)],
) -> Result<Value, String> {
    let fields = cookie_fields(cookie);
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_err(|_| invalid())?
        .as_millis()
        .to_string();
    let mid = fields
        .get("kg_mid")
        .filter(|v| !v.is_empty())
        .cloned()
        .unwrap_or_else(|| {
            MID.get_or_init(|| uuid::Uuid::new_v4().simple().to_string())
                .clone()
        });
    let mut params: BTreeMap<String, String> = [
        ("srcappid", "2919".into()),
        ("appid", "1014".into()),
        ("clientver", "20000".into()),
        ("clienttime", stamp),
        ("mid", mid.clone()),
        ("uuid", mid),
        ("dfid", fields.get("kg_dfid").cloned().unwrap_or("-".into())),
        (
            "userid",
            fields.get("KugooID").cloned().unwrap_or("0".into()),
        ),
        ("token", fields.get("t").cloned().unwrap_or_default()),
    ]
    .into_iter()
    .map(|(k, v)| (k.into(), v))
    .collect();
    params.extend(values.iter().map(|(k, v)| ((*k).into(), v.clone())));
    sign(&mut params);
    tokio::time::timeout(Duration::from_secs(12), async {
        let response = mclient()?
            .get(format!("https://{host}{path}"))
            .header("Referer", "https://www.kugou.com/")
            .query(&params)
            .send()
            .await
            .map_err(|_| "[network] 酷狗连接失败".to_string())?;
        if !response.status().is_success() {
            return Err("[upstream_rejected] 酷狗服务暂不可用，请稍后重试".into());
        }
        let mut response = response;
        let mut bytes = Vec::new();
        while let Some(chunk) = response
            .chunk()
            .await
            .map_err(|_| "[network] 酷狗响应读取失败".to_string())?
        {
            if bytes.len() + chunk.len() > 8 * 1024 * 1024 {
                return Err(invalid());
            }
            bytes.extend_from_slice(&chunk);
        }
        parse_json(std::str::from_utf8(&bytes).map_err(|_| invalid())?)
    })
    .await
    .map_err(|_| "[timeout] 酷狗请求超时，请稍后重试".to_string())?
}
async fn search_data(
    app: &tauri::AppHandle,
    kind: &str,
    keyword: &str,
    page: u64,
    size: u64,
) -> Result<Value, String> {
    if keyword.trim().is_empty() || keyword.len() > 300 {
        return Err("[invalid_response] 请输入有效搜索词".into());
    }
    let path = match kind {
        "song" => "/v2/search/song",
        "author" => "/v1/search/author",
        "special" => "/v1/search/special",
        _ => return Err(invalid()),
    };
    request(
        app,
        "complexsearch.kugou.com",
        path,
        &[
            ("keyword", keyword.trim().into()),
            ("page", page.to_string()),
            ("pagesize", size.to_string()),
            ("platform", "WebFilter".into()),
            ("iscorrection", "1".into()),
            ("privilege_filter", "0".into()),
            ("filter", "10".into()),
            ("callback", JSONP.into()),
        ],
    )
    .await
}
fn rows(data: &Value) -> Result<&Vec<Value>, String> {
    data["data"]["lists"].as_array().ok_or_else(invalid)
}
fn song(v: &Value) -> Result<MusicItem, String> {
    let id = text(
        v.get("EMixSongID")
            .or_else(|| v.get("encode_album_audio_id"))
            .unwrap_or(&Value::Null),
    );
    input(&id)?;
    let name = clean(
        v.get("SongName")
            .or_else(|| v.get("songname"))
            .unwrap_or(&Value::Null),
    );
    if name.is_empty() {
        return Err(invalid());
    }
    Ok(MusicItem {
        source: "kugou".into(),
        id,
        name,
        artist: clean(
            v.get("SingerName")
                .or_else(|| v.get("author_name"))
                .unwrap_or(&Value::Null),
        ),
        album: clean(
            v.get("AlbumName")
                .or_else(|| v.get("album_name"))
                .unwrap_or(&Value::Null),
        ),
        pic: image(v.get("Image").unwrap_or(&v["trans_param"]["union_cover"])),
        duration_ms: number(&v["Duration"])
            .map(|n| n.saturating_mul(1000))
            .or_else(|| number(&v["timelength"]))
            .unwrap_or(0)
            .min(i64::MAX as u64) as i64,
        fee: if number(
            v.get("PayType")
                .or_else(|| v.get("pay_type"))
                .unwrap_or(&Value::Null),
        )
        .is_some_and(|n| n > 0)
        {
            1
        } else {
            0
        },
    })
}
pub(super) async fn search(
    app: &tauri::AppHandle,
    keyword: &str,
) -> Result<Vec<MusicItem>, String> {
    rows(&search_data(app, "song", keyword, 1, 50).await?)?
        .iter()
        .map(song)
        .collect()
}
async fn info(app: &tauri::AppHandle, id: &str) -> Result<Value, String> {
    input(id)?;
    let identity = if let Some(id) = id.strip_prefix("mix_") {
        let (id, hash) = id.split_once('_').ok_or_else(invalid)?;
        if hash.len() != 32 || !hash.bytes().all(|b| b.is_ascii_hexdigit()) {
            return Err(invalid());
        }
        if id.is_empty() || !id.bytes().all(|b| b.is_ascii_digit()) {
            return Err(invalid());
        }
        ("album_audio_id", id.to_owned())
    } else {
        ("encode_album_audio_id", id.to_owned())
    };
    request(
        app,
        "wwwapi.kugou.com",
        "/play/songinfo",
        &[("platid", "4".into()), identity],
    )
    .await
}
pub(super) async fn play(app: &tauri::AppHandle, id: &str) -> Result<Option<String>, String> {
    let data = info(app, id).await?;
    let d = &data["data"];
    // Do not pass a paid preview off as the full track.
    if number(&d["is_free_part"]).is_some_and(|n| n > 0) {
        return Err("[unavailable] 酷狗当前仅提供试听片段，请在官方客户端查看完整播放权限".into());
    }
    Ok(d["play_url"]
        .as_str()
        .filter(|s| !s.is_empty())
        .map(str::to_owned))
}
pub(super) async fn lyric(app: &tauri::AppHandle, id: &str) -> Result<String, String> {
    let data = info(app, id).await?;
    Ok(data["data"]["lyrics"].as_str().unwrap_or("").into())
}
pub(super) async fn artists(app: &tauri::AppHandle, keyword: &str) -> Result<Vec<Artist>, String> {
    let data = search_data(app, "author", keyword, 1, 30).await?;
    let mut out = Vec::new();
    for v in rows(&data)? {
        let name = clean(&v["AuthorName"]);
        if !super::netease::artist::matches_name(&name, keyword) {
            continue;
        }
        let id = text(&v["AuthorId"]);
        input(&id)?;
        out.push(Artist {
            id,
            name,
            avatar: image(&v["Avatar"]),
            brief: clean(&v["Auxiliary"]),
            fans: number(&v["FansNum"]),
            song_count: number(&v["AudioCount"]),
            album_count: number(&v["AlbumCount"]),
            verified: number(&v["IsSettledAuthor"]) == Some(1) && number(&v["IsReal"]) == Some(1),
        });
    }
    out.sort_by_key(|a| {
        std::cmp::Reverse((a.verified, a.fans.unwrap_or(0), a.album_count.unwrap_or(0)))
    });
    Ok(out)
}
pub(super) async fn artist_detail(
    app: &tauri::AppHandle,
    id: &str,
    name: &str,
) -> Result<Artist, String> {
    input(id)?;
    let mut artist = artists(app, name)
        .await?
        .into_iter()
        .find(|a| a.id == id)
        .ok_or_else(invalid)?;
    artist.brief = super::kugou_artist::load(id).await?;
    Ok(artist)
}
pub(super) async fn artist_songs(
    app: &tauri::AppHandle,
    id: &str,
    name: &str,
) -> Result<Vec<MusicItem>, String> {
    input(id)?;
    let data = search_data(app, "song", name, 1, 100).await?;
    rows(&data)?
        .iter()
        .filter(|v| {
            v["SingerId"]
                .as_array()
                .is_some_and(|ids| ids.iter().any(|v| text(v) == id))
        })
        .map(song)
        .collect()
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Playlist {
    id: String,
    name: String,
    track_count: u64,
    cover_img_url: String,
    creator: String,
    play_count: Option<u64>,
    source: &'static str,
}
pub(super) async fn my_playlists(app: &tauri::AppHandle) -> Result<Vec<Playlist>, String> {
    cloud::list(app).await
}
pub(super) async fn detail(app: &tauri::AppHandle, id: &str, total: u64) -> Result<Detail, String> {
    if id.starts_with("cloud_") {
        cloud::detail(app, id).await
    } else {
        playlist_detail(id, total).await
    }
}
pub(super) async fn playlists(
    app: &tauri::AppHandle,
    keyword: &str,
) -> Result<Vec<Playlist>, String> {
    let data = search_data(app, "special", keyword, 1, 30).await?;
    rows(&data)?
        .iter()
        .map(|v| {
            let id = text(&v["specialid"]);
            input(&id)?;
            Ok(Playlist {
                id,
                name: clean(&v["specialname"]),
                track_count: number(&v["song_count"]).ok_or_else(invalid)?,
                cover_img_url: image(&v["img"]),
                creator: clean(&v["nickname"]),
                play_count: number(&v["total_play_count"]),
                source: "kugou",
            })
        })
        .collect()
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Detail {
    id: String,
    name: String,
    track_count: u64,
    cover_img_url: String,
    creator: String,
    play_count: Option<u64>,
    songs: Vec<MusicItem>,
    complete: bool,
    notice: String,
}
fn embedded(body: &str, marker: &str) -> Result<Value, String> {
    let raw = body.split_once(marker).ok_or_else(invalid)?.1.trim_start();
    let mut stream = serde_json::Deserializer::from_str(raw).into_iter::<Value>();
    stream.next().ok_or_else(invalid)?.map_err(|_| invalid())
}
pub(super) async fn playlist_detail(id: &str, total: u64) -> Result<Detail, String> {
    if !input(id)?.bytes().all(|b| b.is_ascii_digit()) || total > 10000 {
        return Err(invalid());
    }
    let response = mclient()?
        .get(format!("https://www.kugou.com/yy/special/single/{id}.html"))
        .header("Referer", "https://www.kugou.com/")
        .send()
        .await
        .map_err(|_| "[network] 酷狗歌单读取失败".to_string())?;
    if !response.status().is_success() {
        return Err("[upstream_rejected] 酷狗歌单暂不可用".into());
    }
    let mut response = response;
    let mut bytes = Vec::new();
    while let Some(c) = response.chunk().await.map_err(|_| invalid())? {
        if bytes.len() + c.len() > 8 * 1024 * 1024 {
            return Err(invalid());
        }
        bytes.extend_from_slice(&c);
    }
    let body = std::str::from_utf8(&bytes).map_err(|_| invalid())?;
    let data = embedded(body, "var data=")?;
    let meta = embedded(body, "var specialInfo = ")?;
    if text(&meta["id"]) != id {
        return Err(invalid());
    }
    let songs: Vec<MusicItem> = data
        .as_array()
        .ok_or_else(invalid)?
        .iter()
        .map(song)
        .collect::<Result<_, _>>()?;
    let complete = songs.len() as u64 == total;
    Ok(Detail {
        id: id.into(),
        name: clean(&meta["name"]),
        track_count: total,
        cover_img_url: image(&meta["image"]),
        creator: clean(&meta["nickname"]),
        play_count: None,
        notice: if complete {
            String::new()
        } else {
            format!(
                "酷狗官方网页仅返回 {} / {total} 首；完整歌单尚不可用，暂不替换播放队列。",
                songs.len()
            )
        },
        songs,
        complete,
    })
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn jsonp_and_rejections_are_distinct() {
        assert_eq!(
            parse_json("callback123({\"status\":1,\"data\":{\"lists\":[]}});").unwrap()["status"],
            1
        );
        assert!(parse_json("{\"status\":0,\"err_code\":30020}")
            .unwrap_err()
            .contains("安全验证"));
        assert!(parse_json("other({\"status\":1})").is_err());
    }
    #[test]
    fn song_identity_and_units_are_preserved() {
        let s=song(&serde_json::json!({"EMixSongID":"abc12","SongName":"<em>歌</em>","Duration":243,"SingerName":"人","PayType":3})).unwrap();
        assert_eq!(s.id, "abc12");
        assert_eq!(s.duration_ms, 243000);
        assert_eq!(s.fee, 1);
        assert!(song(&serde_json::json!({"SongName":"歌"})).is_err());
    }
    #[test]
    fn cookie_parsing_keeps_last_official_fields() {
        let c = cookie_fields(
            "KuGoo=KugooID%3D12%26t%3Dtest; kg_mid=old; kg_mid=new; unrelated=secret",
        );
        assert_eq!(c["KugooID"], "12");
        assert_eq!(c["t"], "test");
        assert_eq!(c["kg_mid"], "new");
        assert!(!c.contains_key("unrelated"));
    }
    #[test]
    fn embedded_json_is_parsed_without_executing_javascript() {
        assert_eq!(
            embedded(
                "var data=[{\"x\":\"] ; injection\"}], next=alert(1)",
                "var data="
            )
            .unwrap()[0]["x"],
            "] ; injection"
        );
        assert!(image(&Value::String("https://kugou.com.evil.test/x".into())).is_empty());
        assert_eq!(image(&Value::String("http://c1.kgimg.com/custom/{size}/cover.jpg".into())), "https://c1.kgimg.com/custom/480/cover.jpg");
        assert!(image(&Value::String("https://c1.kgimg.com.evil.test/x".into())).is_empty());
    }
}
