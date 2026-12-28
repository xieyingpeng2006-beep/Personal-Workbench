pub(crate) mod account;
mod failure;
mod http;
mod kugou;
mod kugou_account;
mod kugou_artist;
pub(crate) mod kugou_login;
pub(crate) mod login;
pub mod media_session;
mod netease;
mod qqmusic;
pub(crate) mod qqmusic_login;
/* 网易云官方免费通道；本地曲库通过受控 asset 播放。 */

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
    pub fee: i64, // 网易云：1=VIP
}

/* ---- 网易云账号本地持久化 ---- */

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
        "kugou" => kugou::search(&app, &keyword).await,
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

#[derive(Serialize)]
pub struct PlaybackReply {
    pub audio_url_present: bool,
    pub url: Option<String>,
}

#[tauri::command]
pub async fn netease_search_artists(
    window: tauri::Window,
    requests: tauri::State<'_, crate::requests::Requests>,
    request_id: Option<String>,
    keyword: String,
) -> Result<Vec<netease::artist::Artist>, String> {
    use tauri::Manager;
    requests
        .run(window.label(), request_id, async {
            netease::artist::search(window.app_handle(), &keyword)
                .await
                .map_err(failure::public)
        })
        .await
}

#[tauri::command]
pub async fn netease_get_artist_detail(
    window: tauri::Window,
    requests: tauri::State<'_, crate::requests::Requests>,
    request_id: Option<String>,
    artist_id: String,
) -> Result<netease::artist::Artist, String> {
    use tauri::Manager;
    requests
        .run(window.label(), request_id, async {
            netease::artist::detail(window.app_handle(), &artist_id)
                .await
                .map_err(failure::public)
        })
        .await
}

#[tauri::command]
pub async fn netease_get_artist_songs(
    window: tauri::Window,
    requests: tauri::State<'_, crate::requests::Requests>,
    request_id: Option<String>,
    artist_id: String,
) -> Result<Vec<MusicItem>, String> {
    use tauri::Manager;
    requests
        .run(window.label(), request_id, async {
            netease::artist::songs(window.app_handle(), &artist_id)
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
) -> Result<PlaybackReply, String> {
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
            let Some(url) = url else {
                return Ok(PlaybackReply {
                    audio_url_present: false,
                    url: None,
                });
            };
            let url = media_session::open(&app, window.label(), &session_id, &source, url)
                .await
                .map_err(failure::public)?;
            Ok(PlaybackReply {
                audio_url_present: true,
                url: Some(url),
            })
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

#[tauri::command]
pub async fn netease_get_playlist_detail(
    window: tauri::Window,
    requests: tauri::State<'_, crate::requests::Requests>,
    request_id: Option<String>,
    pid: String,
) -> Result<netease::playlist::Detail, String> {
    use tauri::Manager;
    requests
        .run(window.label(), request_id, async {
            netease::playlist::detail(window.app_handle(), &pid)
                .await
                .map_err(failure::public)
        })
        .await
}

async fn music_play_url_impl(
    app: tauri::AppHandle,
    source: String,
    id: String,
) -> Result<Option<String>, String> {
    match source.as_str() {
        "netease" => netease::netease_play_url(&app, &id).await,
        "kugou" => kugou::play(&app, &id).await,
        "qqmusic" => qqmusic::play_url(&app, &id).await.map(Some),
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
        "kugou" => kugou::lyric(&app, &id).await,
        "qqmusic" => qqmusic::lyric(&app, &id).await,
        _ => Ok(String::new()),
    }
}

#[tauri::command]
pub async fn kugou_search_artists(
    window: tauri::Window,
    requests: tauri::State<'_, crate::requests::Requests>,
    request_id: Option<String>,
    keyword: String,
) -> Result<Vec<netease::artist::Artist>, String> {
    use tauri::Manager;
    requests
        .run(window.label(), request_id, async {
            kugou::artists(window.app_handle(), &keyword)
                .await
                .map_err(failure::public)
        })
        .await
}

#[tauri::command]
pub async fn kugou_get_artist_detail(
    window: tauri::Window,
    requests: tauri::State<'_, crate::requests::Requests>,
    request_id: Option<String>,
    artist_id: String,
    name: String,
) -> Result<netease::artist::Artist, String> {
    use tauri::Manager;
    requests
        .run(window.label(), request_id, async {
            kugou::artist_detail(window.app_handle(), &artist_id, &name)
                .await
                .map_err(failure::public)
        })
        .await
}

#[tauri::command]
pub async fn kugou_get_artist_songs(
    window: tauri::Window,
    requests: tauri::State<'_, crate::requests::Requests>,
    request_id: Option<String>,
    artist_id: String,
    name: String,
) -> Result<Vec<MusicItem>, String> {
    use tauri::Manager;
    requests
        .run(window.label(), request_id, async {
            kugou::artist_songs(window.app_handle(), &artist_id, &name)
                .await
                .map_err(failure::public)
        })
        .await
}

#[tauri::command]
pub async fn kugou_search_playlists(
    window: tauri::Window,
    requests: tauri::State<'_, crate::requests::Requests>,
    request_id: Option<String>,
    keyword: String,
) -> Result<Vec<kugou::Playlist>, String> {
    use tauri::Manager;
    requests
        .run(window.label(), request_id, async {
            kugou::playlists(window.app_handle(), &keyword)
                .await
                .map_err(failure::public)
        })
        .await
}

#[tauri::command]
pub async fn kugou_my_playlists(
    window: tauri::Window,
    requests: tauri::State<'_, crate::requests::Requests>,
    request_id: Option<String>,
) -> Result<Vec<kugou::Playlist>, String> {
    use tauri::Manager;
    requests
        .run(window.label(), request_id, async {
            kugou::my_playlists(window.app_handle())
                .await
                .map_err(failure::public)
        })
        .await
}

#[tauri::command]
pub async fn kugou_get_playlist_detail(
    window: tauri::Window,
    requests: tauri::State<'_, crate::requests::Requests>,
    request_id: Option<String>,
    pid: String,
    total: Option<u64>,
) -> Result<kugou::Detail, String> {
    use tauri::Manager;
    requests
        .run(window.label(), request_id, async {
            kugou::detail(window.app_handle(), &pid, total.unwrap_or(0))
                .await
                .map_err(failure::public)
        })
        .await
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ResolvedArtwork {
    pub id: String,
    pub pic: String,
}

/// Best-effort cover lookup for saved Kugou snapshots that lost their pic.
/// Bounded by `kugou::resolve_covers`; individual failures are simply omitted.
#[tauri::command]
pub async fn music_resolve_kugou_covers(
    app: tauri::AppHandle,
    window: tauri::Window,
    requests: tauri::State<'_, crate::requests::Requests>,
    request_id: Option<String>,
    ids: Vec<String>,
) -> Result<Vec<ResolvedArtwork>, String> {
    requests
        .run(window.label(), request_id, async {
            Ok(kugou::resolve_covers(&app, ids).await)
        })
        .await
}

#[tauri::command]
pub async fn qqmusic_search_artists(
    window: tauri::Window,
    requests: tauri::State<'_, crate::requests::Requests>,
    request_id: Option<String>,
    keyword: String,
) -> Result<Vec<netease::artist::Artist>, String> {
    requests
        .run(window.label(), request_id, async {
            qqmusic::browse::artists(&keyword)
                .await
                .map_err(failure::public)
        })
        .await
}

#[tauri::command]
pub async fn qqmusic_get_artist_detail(
    window: tauri::Window,
    requests: tauri::State<'_, crate::requests::Requests>,
    request_id: Option<String>,
    artist_id: String,
) -> Result<netease::artist::Artist, String> {
    use tauri::Manager;
    requests
        .run(window.label(), request_id, async {
            qqmusic::browse::artist_detail(window.app_handle(), &artist_id)
                .await
                .map_err(failure::public)
        })
        .await
}

#[tauri::command]
pub async fn qqmusic_get_artist_songs(
    window: tauri::Window,
    requests: tauri::State<'_, crate::requests::Requests>,
    request_id: Option<String>,
    artist_id: String,
) -> Result<Vec<MusicItem>, String> {
    use tauri::Manager;
    requests
        .run(window.label(), request_id, async {
            qqmusic::browse::artist_songs(window.app_handle(), &artist_id)
                .await
                .map_err(failure::public)
        })
        .await
}

#[tauri::command]
pub async fn qqmusic_my_playlists(
    window: tauri::Window,
    requests: tauri::State<'_, crate::requests::Requests>,
    request_id: Option<String>,
) -> Result<Vec<qqmusic::browse::Playlist>, String> {
    use tauri::Manager;
    requests
        .run(window.label(), request_id, async {
            qqmusic::browse::playlists(window.app_handle())
                .await
                .map_err(failure::public)
        })
        .await
}

#[tauri::command]
pub async fn qqmusic_get_playlist_detail(
    window: tauri::Window,
    requests: tauri::State<'_, crate::requests::Requests>,
    request_id: Option<String>,
    pid: String,
) -> Result<qqmusic::browse::Detail, String> {
    use tauri::Manager;
    requests
        .run(window.label(), request_id, async {
            qqmusic::browse::detail(window.app_handle(), &pid)
                .await
                .map_err(failure::public)
        })
        .await
}
