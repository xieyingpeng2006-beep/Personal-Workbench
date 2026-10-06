use super::{account::read_cookie, http::mclient, MusicItem};
use std::{future::Future, time::Duration};
pub(super) const KUGOU_INTERFACE_TIMEOUT: Duration = Duration::from_secs(2);
pub(super) const KUGOU_TOTAL_BUDGET: Duration = Duration::from_secs(5);
pub(super) async fn kugou_search(kw: &str) -> Result<Vec<MusicItem>, String> {
    let resp = mclient()?
        .get("http://mobilecdn.kugou.com/api/v3/search/song")
        .query(&[
            ("format", "json"),
            ("keyword", kw),
            ("page", "1"),
            ("pagesize", "30"),
        ])
        .send()
        .await
        .map_err(|e| format!("酷狗搜索失败: {}", e))?;
    let data: serde_json::Value = resp.json().await.map_err(|e| e.to_string())?;
    let info = data["data"]["info"].as_array().ok_or("没有搜到结果")?;
    Ok(info
        .iter()
        .map(|s| MusicItem {
            source: "kugou".into(),
            id: s["hash"].as_str().unwrap_or("").into(),
            name: s["songname"].as_str().unwrap_or("").into(),
            artist: s["singername"].as_str().unwrap_or("").into(),
            album: s["album_name"].as_str().unwrap_or("").into(),
            pic: String::new(),
            duration_ms: (s["duration"].as_i64().unwrap_or(0)) * 1000,
            fee: -1,
        })
        .collect())
}

pub(super) async fn resolve_kugou_with<F, Fut>(
    budget: Duration,
    per_attempt: Duration,
    mut attempt: F,
) -> Result<String, String>
where
    F: FnMut(usize) -> Fut,
    Fut: Future<Output = Result<String, String>>,
{
    let deadline = tokio::time::Instant::now() + budget;
    for index in 0..3 {
        let now = tokio::time::Instant::now();
        if now >= deadline {
            break;
        }
        let attempt_deadline = deadline.min(now + per_attempt);
        if let Ok(Ok(url)) = tokio::time::timeout_at(attempt_deadline, attempt(index)).await {
            if !url.is_empty() {
                return Ok(url);
            }
        }
    }
    Err("酷狗直链解析失败或超时，建议换网易云源".into())
}

pub(super) async fn kugou_play_url(app: &tauri::AppHandle, hash: &str) -> Result<String, String> {
    let cookie = read_cookie(app, "kugou")?;
    let client = mclient()?;
    // TODO: 酷狗高级API待后续更新。旧签名/接口仅作尽力解析，失败继续友好降级。
    let key = format!("{:x}", md5::compute(format!("{}kgcloudv2", hash)));
    let endpoints = [
        format!("https://trackercdn.kugou.com/i/v2/?cmd=25&hash={hash}&key={key}&behavior=play"),
        format!("https://wwwapi.kugou.com/play/songinfo?srcappid=2919&clientver=20000&clienttime=0&mid=0&uuid=0&dfid=0&hash={hash}"),
        format!("https://m.kugou.com/app/i/get_song_info.php?cmd=playinfo&hash={hash}"),
    ];
    resolve_kugou_with(KUGOU_TOTAL_BUDGET, KUGOU_INTERFACE_TIMEOUT, |index| {
        let mut request = client
            .get(&endpoints[index])
            .timeout(KUGOU_INTERFACE_TIMEOUT);
        if index == 1 {
            request = request.header("Referer", "https://www.kugou.com/");
        } else if index == 2 {
            request = request.header("Referer", "https://m.kugou.com/");
        }
        if index == 1 {
            if let Some(cookie) = &cookie {
                request = request.header("Cookie", cookie);
            }
        }
        async move {
            let value: serde_json::Value = request
                .send()
                .await
                .map_err(|e| e.to_string())?
                .error_for_status()
                .map_err(|e| e.to_string())?
                .json()
                .await
                .map_err(|e| e.to_string())?;
            let url = if index == 0 {
                value["url"]
                    .as_array()
                    .and_then(|a| a.first())
                    .and_then(|s| s.as_str())
            } else {
                value["url"].as_str()
            };
            url.filter(|url| !url.is_empty())
                .map(str::to_string)
                .ok_or_else(|| "接口未返回直链".into())
        }
    })
    .await
}
