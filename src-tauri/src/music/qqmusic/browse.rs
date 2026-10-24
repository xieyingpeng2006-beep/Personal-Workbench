//! Read-only official website RPCs. Never return a truncated playlist as complete.
use super::{
    credentials,
    request::{self, Operation, Signing},
    response,
};
use crate::music::{netease::artist::Artist, MusicItem};
use serde::Serialize;
use serde_json::{json, Value};
use std::{collections::HashSet, time::Duration};

fn invalid() -> String {
    response::error("invalid_response", "返回的数据不完整，请稍后重试")
}
fn text(v: &Value) -> String {
    v.as_str()
        .map(str::to_owned)
        .or_else(|| v.as_u64().map(|n| n.to_string()))
        .unwrap_or_default()
}
fn number(v: &Value) -> Option<u64> {
    v.as_u64().or_else(|| v.as_str()?.parse().ok())
}
fn image(v: &Value) -> String {
    let raw = text(v);
    let raw = if raw.starts_with("//") {
        format!("https:{raw}")
    } else {
        raw
    };
    let Ok(mut url) = reqwest::Url::parse(&raw) else {
        return String::new();
    };
    if !matches!(url.scheme(), "http" | "https")
        || !url.username().is_empty()
        || url.password().is_some()
        || url.port().is_some()
        || !url
            .host_str()
            .is_some_and(|h| matches!(h, "y.gtimg.cn" | "qpic.y.qq.com"))
    {
        return String::new();
    }
    let _ = url.set_scheme("https");
    url.into()
}
fn songs(rows: &[Value]) -> Result<Vec<MusicItem>, String> {
    response::search(&json!({"code":0,"req_0":{"code":0,"data":{"body":{"song":{"list":rows}}}}}))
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
fn playlist(v: &Value) -> Result<Playlist, String> {
    let id = text(
        v.get("tid")
            .or_else(|| v.get("dissid"))
            .or_else(|| v.get("id"))
            .ok_or_else(invalid)?,
    );
    if id.is_empty() || !id.bytes().all(|b| b.is_ascii_digit()) {
        return Err(invalid());
    }
    let name = text(
        v.get("title")
            .or_else(|| v.get("diss_name"))
            .or_else(|| v.get("name"))
            .or_else(|| v.get("dirName"))
            .ok_or_else(invalid)?,
    );
    if name.trim().is_empty() {
        return Err(invalid());
    }
    Ok(Playlist {
        id,
        name,
        track_count: number(
            v.get("songnum")
                .or_else(|| v.get("song_cnt"))
                .or_else(|| v.get("song_num"))
                .or_else(|| v.get("songNum"))
                .ok_or_else(invalid)?,
        )
        .ok_or_else(invalid)?,
        cover_img_url: [
            "picUrl",
            "bigpicUrl",
            "picurl",
            "diss_cover",
            "pic",
            "dirPicUrl",
        ]
        .iter()
        .map(|key| image(&v[*key]))
        .find(|url| !url.is_empty())
        .unwrap_or_default(),
        creator: text(
            v.get("host_nick")
                .or_else(|| v.get("nickname"))
                .unwrap_or(&Value::Null),
        ),
        play_count: number(
            v.get("listennum")
                .or_else(|| v.get("listen_cnt"))
                .unwrap_or(&Value::Null),
        ),
        source: "qqmusic",
    })
}
pub async fn playlists(app: &tauri::AppHandle) -> Result<Vec<Playlist>, String> {
    let auth = credentials(app)
        .await?
        .ok_or_else(|| response::error("auth_required", "请先在账号面板登录，再同步个人歌单"))?;
    let raw = request::call(
        Operation::Playlists,
        json!({"uin":auth.uin,"bWithoutStatus":false}),
        Some(&auth),
        Signing::Unsigned,
    )
    .await?;
    let data = response::payload(&raw)?;
    let rows = data["v_playlist"].as_array().ok_or_else(invalid)?;
    if rows.len() > 10000 {
        return Err(invalid());
    }
    rows.iter().map(playlist).collect()
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Detail {
    #[serde(flatten)]
    playlist: Playlist,
    songs: Vec<MusicItem>,
    complete: bool,
    notice: String,
}
fn page(raw: &Value, pid: &str) -> Result<(Playlist, Vec<MusicItem>), String> {
    let data = response::payload(raw)?;
    let meta = playlist(&data["dirinfo"])?;
    if meta.id != pid
        || number(&data["total_song_num"]) != Some(meta.track_count)
        || meta.track_count > 10000
    {
        return Err(invalid());
    }
    let rows = data["songlist"].as_array().ok_or_else(invalid)?;
    Ok((meta, songs(rows)?))
}
pub async fn detail(app: &tauri::AppHandle, pid: &str) -> Result<Detail, String> {
    let auth = credentials(app).await?;
    detail_with(pid, |params| {
        request::call(
            Operation::PlaylistDetail,
            params,
            auth.as_ref(),
            Signing::Unsigned,
        )
    })
    .await
}

async fn detail_with<F, Fut>(pid: &str, mut fetch: F) -> Result<Detail, String>
where
    F: FnMut(Value) -> Fut,
    Fut: std::future::Future<Output = Result<Value, String>>,
{
    let id: u64 = pid.parse().map_err(|_| invalid())?;
    if id == 0 {
        return Err(invalid());
    }
    tokio::time::timeout(Duration::from_secs(30), async {
        let mut begin = 0;
        let mut all = Vec::new();
        let mut seen = HashSet::new();
        let mut expected = None;
        loop {
            let raw = fetch(json!({"disstid":id,"userinfo":1,"tag":1,"orderlist":1,"song_begin":begin,"song_num":100,"onlysonglist":0})).await?;
            let (meta, rows) = page(&raw, pid)?;
            if expected.is_some_and(|n| n != meta.track_count) { return Err(response::error("invalid_response", "歌单已变化，请刷新后重试")); }
            expected = Some(meta.track_count);
            if rows.is_empty() && all.len() < meta.track_count as usize { return Err(response::error("unavailable", "未返回完整歌单，请稍后重试")); }
            for song in rows {
                if !seen.insert(song.id.clone()) { return Err(response::error("invalid_response", "歌单分页重复，暂不替换播放队列")); }
                all.push(song);
            }
            if all.len() == meta.track_count as usize { return Ok(Detail { playlist:meta, songs:all, complete:true, notice:String::new() }); }
            if all.len() > meta.track_count as usize { return Err(invalid()); }
            begin = all.len();
        }
    }).await.map_err(|_| response::error("timeout", "完整歌单读取超时，请稍后重试"))?
}

pub async fn artists(keyword: &str) -> Result<Vec<Artist>, String> {
    if keyword.trim().is_empty() || keyword.chars().count() > 256 {
        return Err(invalid());
    }
    let data = request::suggestions(keyword).await?;
    if data["code"].as_i64() != Some(0) {
        return Err(invalid());
    }
    data["data"]["singer"]["itemlist"]
        .as_array()
        .ok_or_else(invalid)?
        .iter()
        .filter(|v| crate::music::netease::artist::matches_name(&text(&v["name"]), keyword))
        .take(30)
        .map(|v| {
            let id = text(&v["mid"]);
            response::input_mid(&id)?;
            Ok(Artist {
                avatar: format!("https://y.gtimg.cn/music/photo_new/T001R300x300M000{id}.jpg"),
                id,
                name: text(&v["name"]),
                brief: String::new(),
                fans: None,
                song_count: None,
                album_count: None,
                verified: false,
            })
        })
        .collect()
}
pub async fn artist_detail(_app: &tauri::AppHandle, id: &str) -> Result<Artist, String> {
    response::input_mid(id)?;
    let raw = request::call(Operation::ArtistDetail, json!({"singer_mids":[id],"ex_singer":1,"wiki_singer":1,"group_singer":0,"pic":1,"photos":0}), None, Signing::Unsigned).await?;
    let rows = response::payload(&raw)?["singer_list"]
        .as_array()
        .ok_or_else(invalid)?;
    let v = rows
        .iter()
        .find(|v| v["basic_info"]["singer_mid"].as_str() == Some(id))
        .ok_or_else(invalid)?;
    let name = text(&v["basic_info"]["name"]);
    if name.is_empty() {
        return Err(invalid());
    }
    Ok(Artist {
        id: id.into(),
        name,
        avatar: format!("https://y.gtimg.cn/music/photo_new/T001R300x300M000{id}.jpg"),
        brief: text(&v["ex_info"]["desc"]),
        fans: None,
        song_count: None,
        album_count: None,
        verified: false,
    })
}
pub async fn artist_songs(_app: &tauri::AppHandle, id: &str) -> Result<Vec<MusicItem>, String> {
    response::input_mid(id)?;
    let raw = request::call(
        Operation::ArtistSongs,
        json!({"singerMid":id,"order":1,"begin":0,"num":50}),
        None,
        Signing::Unsigned,
    )
    .await?;
    let data = response::payload(&raw)?;
    if data["singerMid"].as_str() != Some(id) {
        return Err(invalid());
    }
    let rows = data["songList"].as_array().ok_or_else(invalid)?;
    songs(
        &rows
            .iter()
            .map(|v| v["songInfo"].clone())
            .collect::<Vec<_>>(),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    #[ignore = "explicit anonymous official playlist pagination check"]
    fn public_playlist_live_pagination() {
        tauri::async_runtime::block_on(async {
            let detail = detail_with("9203440742", |params| {
                request::call(Operation::PlaylistDetail, params, None, Signing::Unsigned)
            })
            .await
            .unwrap();
            assert!(detail.complete);
            assert!(detail.songs.len() > 100);
            assert_eq!(detail.songs.len() as u64, detail.playlist.track_count);
            println!(
                "official public playlist: {} / {} complete",
                detail.songs.len(),
                detail.playlist.track_count
            );
        });
    }

    #[test]
    fn pagination_requires_all_pages_and_rejects_duplicate_or_partial_rows() {
        tauri::async_runtime::block_on(async {
            let fixture = |mid: &str| json!({"code":0,"req_0":{"code":0,"data":{"dirinfo":{"id":123,"title":"歌单","songnum":2},"total_song_num":2,"songlist":[{"mid":mid,"name":"歌","interval":2}]}}});
            let mut calls = 0;
            let complete = detail_with("123", |params| {
                assert_eq!(params["song_begin"], calls);
                calls += 1;
                std::future::ready(Ok(fixture(if calls == 1 { "first" } else { "second" })))
            })
            .await
            .unwrap();
            assert_eq!(complete.songs.len(), 2);
            assert!(
                detail_with("123", |_| std::future::ready(Ok(fixture("same"))))
                    .await
                    .is_err()
            );
            let mut empty = fixture("unused");
            empty["req_0"]["data"]["songlist"] = json!([]);
            assert!(
                detail_with("123", |_| std::future::ready(Ok(empty.clone())))
                    .await
                    .is_err()
            );
        });
    }

    #[test]
    fn playlist_pages_require_matching_identity_totals_and_song_schema() {
        let raw = json!({"code":0,"req_0":{"code":0,"data":{"dirinfo":{"id":123,"title":"歌单","songnum":1},"total_song_num":1,"songlist":[{"mid":"abc","name":"歌","interval":2}]}}});
        let (meta, rows) = page(&raw, "123").unwrap();
        assert_eq!(meta.track_count, 1);
        let own = playlist(&json!({"tid":"456","diss_name":"我的歌单","song_cnt":0,"diss_cover":"https://qpic.y.qq.com/cover"})).unwrap();
        assert_eq!(own.id, "456");
        assert_eq!(own.track_count, 0);
        assert!(!own.cover_img_url.is_empty());
        let current = playlist(&json!({"tid":"789","dirName":"当前歌单","songNum":2,"picUrl":"https://y.gtimg.cn/cover.jpg"})).unwrap();
        assert_eq!(current.cover_img_url, "https://y.gtimg.cn/cover.jpg");
        let fallback = playlist(&json!({"tid":"789","dirName":"当前歌单","songNum":2,"picUrl":"","bigpicUrl":"https://y.gtimg.cn/large.jpg"})).unwrap();
        assert_eq!(fallback.cover_img_url, "https://y.gtimg.cn/large.jpg");
        assert_eq!(rows[0].duration_ms, 2000);
        assert!(page(&raw, "124").is_err());
        let mut truncated = raw.clone();
        truncated["req_0"]["data"]["total_song_num"] = 2.into();
        assert!(page(&truncated, "123").is_err());
        assert!(playlist(&json!({"id":1,"title":"missing total"})).is_err());
        assert!(image(&json!("https://qpic.y.qq.com.evil.test/cover")).is_empty());
    }
}
