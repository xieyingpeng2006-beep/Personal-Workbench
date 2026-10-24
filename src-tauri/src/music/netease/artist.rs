use super::{json, mclient, read_cookie, response};
use crate::music::MusicItem;
use serde::Serialize;
use serde_json::Value;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Artist {
    pub id: String,
    pub name: String,
    pub avatar: String,
    pub brief: String,
    pub fans: Option<u64>,
    pub song_count: Option<u64>,
    pub album_count: Option<u64>,
    pub verified: bool,
}

fn image(value: &Value) -> String {
    value
        .as_str()
        .and_then(|text| {
            let mut url = reqwest::Url::parse(text).ok()?;
            let host = url.host_str()?;
            if !matches!(url.scheme(), "http" | "https")
                || !(host == "music.126.net" || host.ends_with(".music.126.net"))
            {
                return None;
            }
            url.set_scheme("https").ok()?;
            Some(url.into())
        })
        .unwrap_or_default()
}

fn parse_artist(value: &Value) -> Result<Artist, String> {
    let raw_id = value["id"]
        .as_u64()
        .map(|id| id.to_string())
        .or_else(|| value["id"].as_str().map(str::to_string))
        .ok_or_else(|| response::error("invalid_response", "歌手ID缺失"))?;
    let name = value["name"]
        .as_str()
        .filter(|name| !name.trim().is_empty())
        .ok_or_else(|| response::error("invalid_response", "歌手名称缺失"))?;
    Ok(Artist {
        id: response::input_id(&raw_id)?,
        name: name.into(),
        avatar: image(
            value
                .get("avatar")
                .or_else(|| value.get("picUrl"))
                .unwrap_or(&Value::Null),
        ),
        brief: value["briefDesc"].as_str().unwrap_or("").into(),
        fans: value["fansSize"].as_u64(),
        song_count: value["musicSize"].as_u64(),
        album_count: value["albumSize"].as_u64(),
        // An account ID or popularity alone is not proof of certification.
        verified: value["verified"].as_bool() == Some(true),
    })
}

fn matching_artists(data: &Value, query: &str) -> Result<Vec<Artist>, String> {
    response::success(data)?;
    let result = &data["result"];
    let Some(rows) = result["artists"].as_array() else {
        return if result["artistCount"].as_u64() == Some(0) {
            Ok(Vec::new())
        } else {
            Err(response::error("invalid_response", "搜索响应缺少歌手列表"))
        };
    };
    let query = query.trim().to_lowercase();
    let mut artists: Vec<_> = rows
        .iter()
        .filter(|row| matches_query(row, &query))
        .map(parse_artist)
        .collect::<Result<_, _>>()?;
    artists.sort_by_key(|artist| {
        std::cmp::Reverse((
            artist.verified,
            artist.fans.unwrap_or(0),
            artist.album_count.unwrap_or(0),
            artist.song_count.unwrap_or(0),
        ))
    });
    let mut seen = std::collections::HashSet::new();
    artists.retain(|artist| seen.insert(artist.id.clone()));
    Ok(artists)
}

fn matches_query(row: &Value, query: &str) -> bool {
    let name = row["name"].as_str().unwrap_or("").trim().to_lowercase();
    if matches_name(&name, query) {
        return true;
    }
    row["alias"].as_array().is_some_and(|aliases| {
        aliases.iter().any(|alias| {
            alias
                .as_str()
                .is_some_and(|alias| matches_name(alias, query))
        })
    })
}

pub(crate) fn matches_name(name: &str, query: &str) -> bool {
    let name = name.trim().to_lowercase();
    let query = query.trim().to_lowercase();
    if query.is_empty() {
        return false;
    }
    if name == query {
        return true;
    }
    // Permit established Latin stage-name prefixes such as G.E.M.邓紫棋,
    // while excluding suffix fan accounts such as 邓紫棋陪伴站.
    name.strip_suffix(query.as_str()).is_some_and(|prefix| {
        !prefix.is_empty()
            && prefix.chars().any(|c| c.is_ascii_alphabetic())
            && prefix
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || " .·_-".contains(c))
    })
}

fn top_songs(data: &Value) -> Result<Vec<MusicItem>, String> {
    response::success(data)?;
    let rows = data["songs"]
        .as_array()
        .ok_or_else(|| response::error("invalid_response", "热门歌曲列表缺失"))?;
    let mut seen = std::collections::HashSet::new();
    let songs = rows
        .iter()
        .take(500)
        .map(response::track)
        .collect::<Result<Vec<_>, _>>()?;
    Ok(songs
        .into_iter()
        .filter(|song| seen.insert(song.id.clone()))
        .collect())
}

// All browsing reads share the existing account store, HTTP client and cancellation future.
async fn request(
    app: &tauri::AppHandle,
    endpoint: &str,
    form: &[(&str, String)],
) -> Result<Value, String> {
    let mut req = mclient()?
        .post(format!("https://music.163.com{endpoint}"))
        .header("Referer", "https://music.163.com/")
        .form(form);
    if let Some(cookie) = read_cookie(app, "netease")
        .await
        .map_err(|message| response::error("storage", &message))?
    {
        req = req.header("Cookie", cookie);
    }
    json(req).await
}

pub async fn search(app: &tauri::AppHandle, query: &str) -> Result<Vec<Artist>, String> {
    let query = query.trim();
    if query.is_empty() || query.chars().count() > 200 {
        return Ok(Vec::new());
    }
    let data = request(
        app,
        "/api/search/get",
        &[
            ("s", query.into()),
            ("type", "100".into()),
            ("limit", "100".into()),
            ("offset", "0".into()),
        ],
    )
    .await?;
    matching_artists(&data, query)
}

pub async fn detail(app: &tauri::AppHandle, id: &str) -> Result<Artist, String> {
    let id = response::input_id(id)?;
    let form = [("id", id.clone())];
    let (info, fans) = tokio::join!(
        request(app, "/api/artist/head/info/get", &form),
        request(app, "/api/artist/follow/count/get", &form)
    );
    let info = info?;
    response::success(&info)?;
    let mut artist = parse_artist(&info["data"]["artist"])?;
    if artist.id != id {
        return Err(response::error("invalid_response", "歌手响应身份不匹配"));
    }
    // A failed auxiliary count must not hide the artist; unknown is never rendered as zero.
    artist.fans = fans
        .ok()
        .filter(|data| response::success(data).is_ok())
        .and_then(|data| data["data"]["fansCnt"].as_u64());
    Ok(artist)
}

pub async fn songs(app: &tauri::AppHandle, id: &str) -> Result<Vec<MusicItem>, String> {
    let id = response::input_id(id)?;
    top_songs(&request(app, "/api/artist/top/song", &[("id", id)]).await?)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn main_artist_ranks_before_namesakes_and_preserves_expansion_candidates() {
        let rows = matching_artists(
            &json!({"code":200,"result":{"artists":[
                {"id":1,"name":"邓紫棋","fansSize":2074,"albumSize":1},
                {"id":7763,"name":"G.E.M.邓紫棋","fansSize":14568104,"albumSize":58},
                {"id":3,"name":"邓紫棋陪伴站","fansSize":99999999},
                {"id":4,"name":"邓紫棋","fansSize":19},
                {"id":5,"name":"邓紫棋","fansSize":32},
                {"id":6,"name":"邓紫棋","fansSize":186}
            ]}}),
            "邓紫棋",
        )
        .unwrap();
        assert_eq!(rows.len(), 5);
        assert_eq!(rows[0].id, "7763");
        assert!(!rows[0].verified);
        let ranked = matching_artists(
            &json!({"code":200,"result":{"artists":[
                {"id":1,"name":"A","fansSize":999},
                {"id":2,"name":"A","verified":true},
                {"id":3,"name":"A","albumSize":10},
                {"id":4,"name":"A","albumSize":1}
            ]}}),
            "a",
        )
        .unwrap();
        assert_eq!(
            ranked.iter().map(|a| a.id.as_str()).collect::<Vec<_>>(),
            ["2", "1", "3", "4"]
        );
    }
    #[test]
    fn artist_search_matches_exact_name_and_rejects_malformed_success() {
        let data = json!({"code":200,"result":{"artists":[{"id":10763,"name":"曾沛慈","picUrl":"http://p1.music.126.net/avatar.jpg"},
            {"id":2,"name":"曾沛慈陪伴站"}]}});
        let rows = matching_artists(&data, " 曾沛慈 ").unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].id, "10763");
        assert!(rows[0].avatar.starts_with("https://"));
        assert_eq!(rows[0].fans, None);
        assert!(
            matching_artists(&json!({"code":200,"result":{"artistCount":0}}), "x")
                .unwrap()
                .is_empty()
        );
        assert!(matching_artists(&json!({"code":200}), "x").is_err());
        assert!(matching_artists(&json!({"code":403}), "x").is_err());
    }
    #[test]
    fn fifty_top_songs_keep_covers_duration_and_vip_without_truncating_to_search_limit() {
        let rows: Vec<_> = (1..=50).map(|id| json!({"id":id,"name":format!("song {id}"),"ar":[{"name":"artist"}],
            "al":{"name":"album","picUrl":"https://p1.music.126.net/cover.jpg"},"dt":243000,"fee":1})).collect();
        let songs = top_songs(&json!({"code":200,"songs":rows})).unwrap();
        assert_eq!(songs.len(), 50);
        assert_eq!(songs[49].id, "50");
        assert_eq!(songs[0].duration_ms, 243000);
        assert_eq!(songs[0].fee, 1);
        assert!(!songs[0].pic.is_empty());
        assert!(top_songs(&json!({"code":200})).is_err());
        assert!(parse_artist(&json!({"id":0,"name":"invalid"})).is_err());
        assert!(image(&json!("javascript:alert(1)")).is_empty());
    }
}
