use super::{json, mclient, read_cookie, response};
use crate::music::MusicItem;
use serde::Serialize;
use serde_json::{json as value, Value};
use std::collections::{HashMap, HashSet};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Detail {
    pub id: String,
    pub name: String,
    pub cover_img_url: String,
    pub creator: String,
    pub play_count: Option<u64>,
    pub track_count: usize,
    pub songs: Vec<MusicItem>,
}
fn parse(data: &Value, expected: &str) -> Result<(Detail, Vec<String>), String> {
    response::success(data)?;
    let row = data
        .get("playlist")
        .or_else(|| data.get("result"))
        .ok_or_else(|| response::error("invalid_response", "歌单详情缺失"))?;
    let id = response::id(&row["id"])?;
    if id != expected {
        return Err(response::error("invalid_response", "歌单身份不匹配"));
    }
    let songs = response::playlist_tracks(data)?;
    let ids = match row["trackIds"].as_array() {
        Some(rows) => rows
            .iter()
            .map(|r| response::id(&r["id"]))
            .collect::<Result<Vec<_>, _>>()?,
        None => songs.iter().map(|s| s.id.clone()).collect(),
    };
    let count = row["trackCount"].as_u64().unwrap_or(ids.len() as u64);
    if count != ids.len() as u64 || ids.iter().collect::<HashSet<_>>().len() != ids.len() {
        return Err(response::error(
            "invalid_response",
            "歌单歌曲清单不完整，请重试",
        ));
    }
    if ids.len() > 10000 {
        return Err(response::error(
            "unsupported",
            "歌单超过10000首，暂不支持完整载入",
        ));
    }
    let detail = Detail {
        id,
        name: row["name"]
            .as_str()
            .filter(|s| !s.trim().is_empty())
            .ok_or_else(|| response::error("invalid_response", "歌单名称缺失"))?
            .into(),
        cover_img_url: row["coverImgUrl"].as_str().unwrap_or("").into(),
        creator: row["creator"]["nickname"]
            .as_str()
            .unwrap_or("作者暂未提供")
            .into(),
        play_count: row["playCount"].as_u64(),
        track_count: ids.len(),
        songs,
    };
    Ok((detail, ids))
}
fn ordered(
    ids: &[String],
    mut songs: HashMap<String, MusicItem>,
) -> Result<Vec<MusicItem>, String> {
    ids.iter()
        .map(|id| {
            songs.remove(id).ok_or_else(|| {
                response::error(
                    "unavailable",
                    "部分歌曲资料暂不可用，无法载入完整歌单，请重试",
                )
            })
        })
        .collect()
}
pub async fn detail(app: &tauri::AppHandle, pid: &str) -> Result<Detail, String> {
    let pid = response::input_id(pid)?;
    let cookie = read_cookie(app, "netease")
        .await
        .map_err(|e| response::error("storage", &e))?;
    let request = |url: &str| {
        let req = mclient()?
            .post(format!("https://music.163.com{url}"))
            .header("Referer", "https://music.163.com/");
        Ok::<_, String>(if let Some(cookie) = cookie.as_ref() {
            req.header("Cookie", cookie)
        } else {
            req
        })
    };
    let data = json(request("/api/v6/playlist/detail")?.form(&[
        ("id", pid.clone()),
        ("n", "100000".into()),
        ("s", "0".into()),
    ]))
    .await?;
    let (mut detail, ids) = parse(&data, &pid)?;
    let mut songs: HashMap<_, _> = std::mem::take(&mut detail.songs)
        .into_iter()
        .map(|s| (s.id.clone(), s))
        .collect();
    let missing: Vec<_> = ids
        .iter()
        .filter(|id| !songs.contains_key(*id))
        .cloned()
        .collect();
    for batch in missing.chunks(200) {
        let c: Vec<_> = batch.iter().map(|id| value!({"id":id})).collect();
        let data =
            json(request("/api/v3/song/detail")?.form(&[("c", value!(c).to_string())])).await?;
        response::success(&data)?;
        let rows = data["songs"]
            .as_array()
            .ok_or_else(|| response::error("invalid_response", "歌曲详情列表缺失"))?;
        for row in rows {
            let song = response::track(row)?;
            if batch.contains(&song.id) {
                songs.insert(song.id.clone(), song);
            }
        }
    }
    detail.songs = ordered(&ids, songs)?;
    Ok(detail)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn playlist_identity_completeness_and_original_order_are_required() {
        let song = |id| value!({"id":id,"name":"Song","dt":1000});
        let data = value!({"code":200,"playlist":{"id":9,"name":"List","trackCount":3,"trackIds":[{"id":3},{"id":1},{"id":2}],"tracks":[song(1)]}});
        let (detail, ids) = parse(&data, "9").unwrap();
        assert_eq!(detail.track_count, 3);
        assert_eq!(detail.songs.len(), 1);
        let songs = [song(1), song(2), song(3)]
            .iter()
            .map(|s| {
                let s = response::track(s).unwrap();
                (s.id.clone(), s)
            })
            .collect();
        assert_eq!(
            ordered(&ids, songs)
                .unwrap()
                .iter()
                .map(|s| s.id.as_str())
                .collect::<Vec<_>>(),
            vec!["3", "1", "2"]
        );
        assert!(ordered(&ids, HashMap::new()).is_err());
        assert!(parse(&data, "10").is_err());
        let mut short = data;
        short["playlist"]["trackIds"] = value!([{"id":1}]);
        assert!(parse(&short, "9").is_err());
    }
}
