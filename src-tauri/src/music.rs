pub(crate) mod account;
mod failure;
mod http;
mod kugou;
pub mod media_session;
mod netease;
mod qqmusic;
/* 官方音乐通道：网易云 / 酷狗 / QQ音乐。凭证及媒体真实地址保留在 Rust，
前端通过可撤销的 loopback 媒体会话播放；本地曲库仍走独立 asset 协议。 */

use serde::Serialize;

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

/* ---- cookie 分平台持久化（music.cookie 为 JSON {netease,kugou,qqmusic}，兼容旧单值） ---- */

#[tauri::command]
pub async fn set_music_cookie(
    app: tauri::AppHandle,
    platform: String,
    cookie: String,
) -> Result<(), String> {
    account::set_music_cookie_impl(app, platform, cookie)
        .await
        .map_err(failure::public)
}
#[tauri::command]
pub async fn has_music_cookie(app: tauri::AppHandle, platform: String) -> Result<bool, String> {
    account::has_music_cookie_impl(app, platform).await
}
async fn music_search_impl(
    app: tauri::AppHandle,
    source: String,
    keyword: String,
) -> Result<Vec<MusicItem>, String> {
    match source.as_str() {
        "netease" => netease::netease_search(&app, &keyword).await,
        "kugou" => kugou::kugou_search(&keyword).await,
        "qqmusic" => qqmusic::search(&app, &keyword).await,
        _ => Err("未知音源".into()),
    }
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
        .run(window.label(), request_id, async {
            music_search_impl(app, source, keyword)
                .await
                .map_err(failure::public)
        })
        .await
}

#[tauri::command]
pub async fn music_play_url(
    window: tauri::Window,
    requests: tauri::State<'_, crate::requests::Requests>,
    request_id: Option<String>,
    source: String,
    id: String,
    media_session_id: Option<String>,
) -> Result<String, String> {
    use tauri::Manager;
    let app = window.app_handle().clone();
    let session_id = media_session_id.unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
    requests
        .run(window.label(), request_id, async {
            let url = tokio::time::timeout(
                std::time::Duration::from_secs(5),
                music_play_url_impl(app.clone(), source.clone(), id),
            )
            .await
            .map_err(|_| "[NETWORK_TIMEOUT] 官方音频解析超时，请稍后重试".to_string())?
            .map_err(failure::public)?;
            media_session::open(&app, window.label(), &session_id, &source, url)
                .await
                .map_err(failure::public)
        })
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
        .run(window.label(), request_id, async {
            music_lyric_impl(app, source, id)
                .await
                .map_err(failure::public)
        })
        .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use account::parse_cookie_map;
    use http::mclient;
    use kugou::{resolve_kugou_with, KUGOU_INTERFACE_TIMEOUT, KUGOU_TOTAL_BUDGET};
    use std::time::Duration;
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
        .run(
            window.label(),
            request_id,
            netease::music_my_playlists_impl(app),
        )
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
            netease::music_playlist_songs_impl(app, pid),
        )
        .await
}

async fn music_play_url_impl(
    app: tauri::AppHandle,
    source: String,
    id: String,
) -> Result<String, String> {
    match source.as_str() {
        "netease" => netease::netease_play_url(&app, &id).await,
        "kugou" => kugou::kugou_play_url(&app, &id).await,
        "qqmusic" => qqmusic::play_url(&app, &id).await,
        _ => Err("未知音源".into()),
    }
}

async fn music_lyric_impl(
    app: tauri::AppHandle,
    source: String,
    id: String,
) -> Result<String, String> {
    match source.as_str() {
        "netease" => netease::netease_lyric(&app, &id).await,
        "qqmusic" => qqmusic::lyric(&app, &id).await,
        "kugou" => kugou::lyric(&id).await,
        _ => Ok(String::new()),
    }
}
