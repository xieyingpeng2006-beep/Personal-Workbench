/* 音乐聚合源（APP5/6/7/8）：网易云 + 酷狗，Rust 侧请求绕过 CORS
APP8：cookie 分平台存储（netease/kugou），酷狗三级直链链路，fee 徽标 */

use serde::Serialize;
use std::{future::Future, sync::OnceLock, time::Duration};

const KUGOU_INTERFACE_TIMEOUT: Duration = Duration::from_secs(2);
const KUGOU_TOTAL_BUDGET: Duration = Duration::from_secs(5);
static MUSIC_CLIENT: OnceLock<Result<reqwest::Client, String>> = OnceLock::new();
use tauri::Manager;

#[derive(Serialize)]
pub struct MusicItem {
    pub source: String,
    pub id: String,
    pub name: String,
    pub artist: String,
    pub album: String,
    pub pic: String,
    pub duration_ms: i64,
    pub fee: i64, // 网易云：1=VIP；酷狗固定 -1
}

fn mclient() -> Result<&'static reqwest::Client, String> {
    MUSIC_CLIENT.get_or_init(|| reqwest::Client::builder()
        .timeout(Duration::from_secs(15))
        .connect_timeout(Duration::from_secs(3))
        .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36")
        .build()
        .map_err(|e| format!("创建音乐 HTTP 客户端失败: {e}")))
        .as_ref().map_err(Clone::clone)
}

/* ---- cookie 分平台持久化（music.cookie 为 JSON {netease,kugou}，兼容旧单值） ---- */

fn cookie_file(app: &tauri::AppHandle) -> Result<std::path::PathBuf, String> {
    Ok(app
        .path()
        .app_config_dir()
        .map_err(|e| format!("配置目录不可用: {e}"))?
        .join("music.cookie"))
}

fn parse_cookie_map(raw: &str) -> Result<serde_json::Value, String> {
    let text = raw.trim();
    if text.is_empty() {
        return Ok(serde_json::json!({}));
    }
    if text.starts_with('{') || text.starts_with('[') {
        let value: serde_json::Value =
            serde_json::from_str(text).map_err(|_| "账号配置格式损坏，请修复配置文件")?;
        if !value.is_object() {
            return Err("账号配置必须是 JSON 对象".into());
        }
        Ok(value)
    } else {
        Ok(serde_json::json!({ "netease": text }))
    }
}

fn read_cookie_map(app: &tauri::AppHandle) -> Result<serde_json::Value, String> {
    let raw = crate::files::read_optional(&cookie_file(app)?)?.unwrap_or_default();
    parse_cookie_map(&raw)
}

fn read_cookie(app: &tauri::AppHandle, platform: &str) -> Result<Option<String>, String> {
    let map = read_cookie_map(app)?;
    let Some(value) = map[platform]
        .as_str()
        .map(str::trim)
        .filter(|v| !v.is_empty())
    else {
        return Ok(None);
    };
    Ok(Some(if value.contains('=') {
        value.to_string()
    } else {
        format!("MUSIC_U={value}")
    }))
}

static COOKIE_WRITE: std::sync::Mutex<()> = std::sync::Mutex::new(());

#[tauri::command]
pub fn set_music_cookie(
    app: tauri::AppHandle,
    platform: String,
    cookie: String,
) -> Result<(), String> {
    if !matches!(platform.as_str(), "netease" | "kugou") {
        return Err("未知音源".into());
    }
    let _guard = COOKIE_WRITE.lock().map_err(|_| "账号配置状态不可用")?;
    let path = cookie_file(&app)?;
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let mut map = read_cookie_map(&app)?;
    map[platform.as_str()] = cookie.trim().into();
    crate::files::atomic_write(
        &path,
        serde_json::to_string(&map)
            .map_err(|e| e.to_string())?
            .as_bytes(),
    )
}

#[tauri::command]
pub fn has_music_cookie(app: tauri::AppHandle, platform: String) -> Result<bool, String> {
    Ok(read_cookie(&app, &platform)?.is_some())
}

async fn music_search_impl(
    app: tauri::AppHandle,
    source: String,
    keyword: String,
) -> Result<Vec<MusicItem>, String> {
    match source.as_str() {
        "netease" => netease_search(&app, &keyword).await,
        "kugou" => kugou_search(&keyword).await,
        _ => Err("未知音源".into()),
    }
}

async fn netease_search(app: &tauri::AppHandle, kw: &str) -> Result<Vec<MusicItem>, String> {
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

async fn kugou_search(kw: &str) -> Result<Vec<MusicItem>, String> {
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

/// 播放地址（APP8）：
/// 网易云：cookie → enhance/player/url（VIP 可播）；无 → outer url 重定向取 https 直链
/// 酷狗：trackercdn → wwwapi → m.kugou 三级链路（保留原始协议，Windows 宿主为 http 不受混合内容限制）
async fn music_play_url_impl(
    app: tauri::AppHandle,
    source: String,
    id: String,
) -> Result<String, String> {
    match source.as_str() {
        "netease" => {
            if let Some(ck) = read_cookie(&app, "netease")? {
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
        "kugou" => kugou_play_url(&app, &id).await,
        _ => Err("未知音源".into()),
    }
}

/// Budget covers every attempt including response body/JSON, not just headers.
async fn resolve_kugou_with<F, Fut>(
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

async fn kugou_play_url(app: &tauri::AppHandle, hash: &str) -> Result<String, String> {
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

/// 歌词（LRC 文本）
async fn music_lyric_impl(
    app: tauri::AppHandle,
    source: String,
    id: String,
) -> Result<String, String> {
    match source.as_str() {
        "netease" => {
            let mut req = mclient()?
                .get(format!(
                    "https://music.163.com/api/song/lyric?id={}&lv=1&kv=1&tv=-1",
                    id
                ))
                .header("Referer", "https://music.163.com");
            if let Some(ck) = read_cookie(&app, "netease")? {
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
        _ => Ok(String::new()),
    }
}

/// 我的歌单（需网易云 cookie 登录）
async fn music_my_playlists_impl(app: tauri::AppHandle) -> Result<Vec<serde_json::Value>, String> {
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

/// 歌单内歌曲
async fn music_playlist_songs_impl(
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

#[tauri::command]
pub async fn music_search(
    app: tauri::AppHandle,
    window: tauri::Window,
    requests: tauri::State<'_, crate::requests::Requests>,
    request_id: Option<String>,
    source: String,
    keyword: String,
) -> Result<Vec<MusicItem>, String> {
    requests
        .run(
            window.label(),
            request_id,
            music_search_impl(app, source, keyword),
        )
        .await
}

#[tauri::command]
pub async fn music_play_url(
    app: tauri::AppHandle,
    window: tauri::Window,
    requests: tauri::State<'_, crate::requests::Requests>,
    request_id: Option<String>,
    source: String,
    id: String,
) -> Result<String, String> {
    requests
        .run(
            window.label(),
            request_id,
            music_play_url_impl(app, source, id),
        )
        .await
}

#[tauri::command]
pub async fn music_lyric(
    app: tauri::AppHandle,
    window: tauri::Window,
    requests: tauri::State<'_, crate::requests::Requests>,
    request_id: Option<String>,
    source: String,
    id: String,
) -> Result<String, String> {
    requests
        .run(
            window.label(),
            request_id,
            music_lyric_impl(app, source, id),
        )
        .await
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn music_client_and_connections_are_reused() {
        use std::{
            io::{BufRead, BufReader, Write},
            net::TcpListener,
        };
        assert!(std::ptr::eq(mclient().unwrap(), mclient().unwrap()));
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        listener.set_nonblocking(true).unwrap();
        let server = std::thread::spawn(move || {
            let deadline = std::time::Instant::now() + Duration::from_secs(3);
            let mut stream = loop {
                match listener.accept() {
                    Ok((stream, _)) => break stream,
                    Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {
                        assert!(std::time::Instant::now() < deadline);
                        std::thread::sleep(Duration::from_millis(5));
                    }
                    Err(error) => panic!("{error}"),
                }
            };
            stream.set_nonblocking(false).unwrap();
            stream
                .set_read_timeout(Some(Duration::from_secs(3)))
                .unwrap();
            let mut reader = BufReader::new(stream.try_clone().unwrap());
            // Both requests must arrive on this same TCP connection.
            for _ in 0..2 {
                loop {
                    let mut line = String::new();
                    assert!(reader.read_line(&mut line).unwrap() > 0);
                    if line == "\r\n" {
                        break;
                    }
                }
                stream
                    .write_all(
                        b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: keep-alive\r\n\r\nOK",
                    )
                    .unwrap();
            }
        });
        tauri::async_runtime::block_on(async {
            for _ in 0..2 {
                assert_eq!(
                    mclient()
                        .unwrap()
                        .get(format!("http://{address}/"))
                        .send()
                        .await
                        .unwrap()
                        .text()
                        .await
                        .unwrap(),
                    "OK"
                );
            }
        });
        server.join().unwrap();
    }

    #[test]
    fn kugou_budget_bounds_all_attempts_and_drops_timed_out_work() {
        use std::sync::{
            atomic::{AtomicUsize, Ordering},
            Arc,
        };
        struct Work(Arc<AtomicUsize>);
        impl Drop for Work {
            fn drop(&mut self) {
                self.0.fetch_add(1, Ordering::SeqCst);
            }
        }
        tauri::async_runtime::block_on(async {
            let dropped = Arc::new(AtomicUsize::new(0));
            let started = std::time::Instant::now();
            let result =
                resolve_kugou_with(Duration::from_millis(90), Duration::from_millis(60), |_| {
                    let work = Work(dropped.clone());
                    async move {
                        let _work = work;
                        futures_util::future::pending::<Result<String, String>>().await
                    }
                })
                .await;
            assert!(result.is_err());
            // Scheduler delays may consume the remaining budget after attempt 1.
            // No third attempt may start, and all started work must be dropped.
            assert!((1..=2).contains(&dropped.load(Ordering::SeqCst)));
            assert!(started.elapsed() < Duration::from_secs(1));
        });
    }

    #[test]
    fn kugou_falls_through_failure_and_stops_at_first_success() {
        tauri::async_runtime::block_on(async {
            let mut attempts = Vec::new();
            let result = resolve_kugou_with(KUGOU_TOTAL_BUDGET, KUGOU_INTERFACE_TIMEOUT, |index| {
                attempts.push(index);
                async move {
                    if index == 0 {
                        Err("failed".into())
                    } else {
                        Ok("https://audio.test/song".into())
                    }
                }
            })
            .await
            .unwrap();
            assert_eq!(result, "https://audio.test/song");
            assert_eq!(attempts, vec![0, 1]);
        });
    }
    #[test]
    fn corrupt_cookie_config_is_not_silently_replaced() {
        assert!(parse_cookie_map("{broken").is_err());
        assert!(parse_cookie_map("[]").is_err());
        assert!(parse_cookie_map("").unwrap().is_object());
        assert_eq!(
            parse_cookie_map("legacy-test-value").unwrap()["netease"],
            "legacy-test-value"
        );
    }
}

#[tauri::command]
pub async fn music_my_playlists(
    app: tauri::AppHandle,
    window: tauri::Window,
    requests: tauri::State<'_, crate::requests::Requests>,
    request_id: Option<String>,
) -> Result<Vec<serde_json::Value>, String> {
    requests
        .run(window.label(), request_id, music_my_playlists_impl(app))
        .await
}

#[tauri::command]
pub async fn music_playlist_songs(
    app: tauri::AppHandle,
    window: tauri::Window,
    requests: tauri::State<'_, crate::requests::Requests>,
    request_id: Option<String>,
    pid: String,
) -> Result<Vec<MusicItem>, String> {
    requests
        .run(
            window.label(),
            request_id,
            music_playlist_songs_impl(app, pid),
        )
        .await
}
