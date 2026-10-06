use super::{account::read_cookie, http::mclient, MusicItem};
pub(super) async fn netease_search(
    app: &tauri::AppHandle,
    kw: &str,
) -> Result<Vec<MusicItem>, String> {
    let mut req = mclient()?
        .post("https://music.163.com/api/search/get")
        .header("Referer", "https://music.163.com")
        .form(&[
            ("s", kw.to_string()),
            ("type", "1".to_string()),
            ("offset", "0".to_string()),
            ("limit", "30".to_string()),
        ]);
    if let Some(ck) = read_cookie(app, "netease")? {
        req = req.header("Cookie", ck);
    }
    let data: serde_json::Value = req
        .send()
        .await
        .map_err(|e| format!("网易云搜索失败: {}", e))?
        .json()
        .await
        .map_err(|e| e.to_string())?;
    let songs = data["result"]["songs"].as_array().ok_or("没有搜到结果")?;
    Ok(songs
        .iter()
        .map(|s| MusicItem {
            source: "netease".into(),
            id: s["id"].as_i64().unwrap_or(0).to_string(),
            name: s["name"].as_str().unwrap_or("").into(),
            artist: s["artists"]
                .as_array()
                .map(|a| {
                    a.iter()
                        .filter_map(|x| x["name"].as_str())
                        .collect::<Vec<_>>()
                        .join("/")
                })
                .unwrap_or_default(),
            album: s["album"]["name"].as_str().unwrap_or("").into(),
            pic: s["album"]["picUrl"].as_str().unwrap_or("").into(),
            duration_ms: s["duration"].as_i64().unwrap_or(0),
            fee: s["fee"].as_i64().unwrap_or(-1),
        })
        .collect())
}

pub(super) async fn netease_play_url(app: &tauri::AppHandle, id: &str) -> Result<String, String> {
    if let Some(ck) = read_cookie(app, "netease")? {
        let resp = mclient()?
            .post("https://music.163.com/api/song/enhance/player/url")
            .header("Referer", "https://music.163.com")
            .header("Cookie", ck)
            .form(&[("ids", format!("[{}]", id)), ("br", "320000".to_string())])
            .send()
            .await
            .map_err(|e| e.to_string())?;
        if let Ok(data) = resp.json::<serde_json::Value>().await {
            if let Some(u) = data["data"][0]["url"].as_str().filter(|s| !s.is_empty()) {
                return Ok(u.replace("http://", "https://"));
            }
            let code = data["data"][0]["code"].as_i64().unwrap_or(0);
            if code == 0 {
                return Err("该歌曲需要 VIP，请确认账号已开通会员".into());
            }
        }
    }
    let resp = mclient()?
        .get(format!(
            "https://music.163.com/song/media/outer/url?id={}.mp3",
            id
        ))
        .header("Referer", "https://music.163.com")
        .send()
        .await
        .map_err(|e| e.to_string())?;
    let final_url = resp.url().to_string();
    if final_url.contains("404") {
        return Err("该歌曲暂无免费播放（VIP），可在「账号」里登录解锁".into());
    }
    Ok(final_url.replace("http://", "https://"))
}

pub(super) async fn netease_lyric(app: &tauri::AppHandle, id: &str) -> Result<String, String> {
    let mut req = mclient()?
        .get(format!(
            "https://music.163.com/api/song/lyric?id={}&lv=1&kv=1&tv=-1",
            id
        ))
        .header("Referer", "https://music.163.com");
    if let Some(ck) = read_cookie(app, "netease")? {
        req = req.header("Cookie", ck);
    }
    let data: serde_json::Value = req
        .send()
        .await
        .map_err(|e| e.to_string())?
        .json()
        .await
        .map_err(|e| e.to_string())?;
    Ok(data["lrc"]["lyric"].as_str().unwrap_or("").to_string())
}

pub(super) async fn music_my_playlists_impl(
    app: tauri::AppHandle,
) -> Result<Vec<serde_json::Value>, String> {
    let ck = read_cookie(&app, "netease")?.ok_or("请先在「账号」里登录网易云")?;
    let acc: serde_json::Value = mclient()?
        .post("https://music.163.com/api/nuser/account/get")
        .header("Referer", "https://music.163.com")
        .header("Cookie", ck.clone())
        .send()
        .await
        .map_err(|e| e.to_string())?
        .json()
        .await
        .map_err(|e| e.to_string())?;
    let uid = acc["profile"]["userId"]
        .as_i64()
        .ok_or("cookie 无效或已过期，请重新获取")?;
    let pl: serde_json::Value = mclient()?
        .get(format!(
            "https://music.163.com/api/user/playlist?uid={}&limit=40",
            uid
        ))
        .header("Referer", "https://music.163.com")
        .header("Cookie", ck)
        .send()
        .await
        .map_err(|e| e.to_string())?
        .json()
        .await
        .map_err(|e| e.to_string())?;
    Ok(pl["playlist"].as_array().cloned().unwrap_or_default())
}

pub(super) async fn music_playlist_songs_impl(
    app: tauri::AppHandle,
    pid: String,
) -> Result<Vec<MusicItem>, String> {
    let ck = read_cookie(&app, "netease")?.ok_or("请先在「账号」里登录网易云")?;
    let data: serde_json::Value = mclient()?
        .get(format!(
            "https://music.163.com/api/playlist/detail?id={}",
            pid
        ))
        .header("Referer", "https://music.163.com")
        .header("Cookie", ck)
        .send()
        .await
        .map_err(|e| e.to_string())?
        .json()
        .await
        .map_err(|e| e.to_string())?;
    let tracks = data["result"]["tracks"]
        .as_array()
        .ok_or("歌单为空或拉取失败")?;
    Ok(tracks
        .iter()
        .map(|s| MusicItem {
            source: "netease".into(),
            id: s["id"].as_i64().unwrap_or(0).to_string(),
            name: s["name"].as_str().unwrap_or("").into(),
            artist: s["artists"]
                .as_array()
                .map(|a| {
                    a.iter()
                        .filter_map(|x| x["name"].as_str())
                        .collect::<Vec<_>>()
                        .join("/")
                })
                .unwrap_or_default(),
            album: s["album"]["name"].as_str().unwrap_or("").into(),
            pic: s["album"]["picUrl"].as_str().unwrap_or("").into(),
            duration_ms: s["duration"].as_i64().unwrap_or(0),
            fee: s["fee"].as_i64().unwrap_or(-1),
        })
        .collect())
}
