mod response;

use super::{account::read_cookie, http::mclient, MusicItem};
use serde_json::Value;

fn request_error(error: reqwest::Error) -> String {
    let kind = if error.is_timeout() {
        "timeout"
    } else {
        "network"
    };
    // Never include request headers, cookies or raw response bodies in errors.
    response::error(
        kind,
        if error.is_timeout() {
            "请求超时，请稍后重试"
        } else {
            "网络请求失败，请检查网络"
        },
    )
}

async fn json(request: reqwest::RequestBuilder) -> Result<Value, String> {
    json_with_trace(request, None).await
}

async fn json_with_trace(
    request: reqwest::RequestBuilder,
    search_keyword: Option<&str>,
) -> Result<Value, String> {
    #[cfg(debug_assertions)]
    if let Some(keyword) = search_keyword {
        println!("[netease.search] keyword={keyword:?}");
    }
    let resp = request.send().await.map_err(request_error)?;
    let status = resp.status();
    // Read rejected search responses too, so a 403 can be diagnosed. Never
    // trace account endpoints or request headers/cookies.
    if search_keyword.is_none() {
        response::status(status)?;
    }
    let body = match resp.bytes().await {
        Ok(body) => body,
        Err(error) => {
            response::status(status)?;
            return Err(request_error(error));
        }
    };
    #[cfg(debug_assertions)]
    if search_keyword.is_some() {
        println!(
            "[netease.search] HTTP={} raw_body={}",
            status.as_u16(),
            String::from_utf8_lossy(&body)
        );
    }
    response::status(status)?;
    serde_json::from_slice(&body)
        .map_err(|_| response::error("invalid_response", "响应不是有效 JSON"))
}

pub(super) async fn validate_account_cookie(cookie: &str) -> Result<(), String> {
    validate_account_request(
        mclient()?
            .post("https://music.163.com/api/nuser/account/get")
            .header("Referer", "https://music.163.com")
            .header("Cookie", cookie),
    )
    .await
}

pub(super) async fn validate_account_request(
    request: reqwest::RequestBuilder,
) -> Result<(), String> {
    // Includes body decoding; credential validation never holds the file-write mutex.
    let data = tokio::time::timeout(std::time::Duration::from_secs(5), json(request))
        .await
        .map_err(|_| "[timeout] 账号验证超时，请稍后重试，未保存".to_string())??;
    response::account(&data).map(|_| ())
}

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
    if let Some(ck) =
        read_cookie(app, "netease").map_err(|message| response::error("storage", &message))?
    {
        req = req.header("Cookie", ck);
    }
    response::search(&json_with_trace(req, Some(kw)).await?)
}

pub(super) async fn netease_play_url(app: &tauri::AppHandle, id: &str) -> Result<String, String> {
    let id = response::input_id(id)?;
    if let Some(ck) =
        read_cookie(app, "netease").map_err(|message| response::error("storage", &message))?
    {
        let data = json(
            mclient()?
                .post("https://music.163.com/api/song/enhance/player/url")
                .header("Referer", "https://music.163.com")
                .header("Cookie", ck)
                .form(&[("ids", format!("[{id}]")), ("br", "320000".to_string())]),
        )
        .await?;
        if let Some(url) = response::playback(&data)? {
            return Ok(url);
        }
    }
    let resp = mclient()?
        .get(format!(
            "https://music.163.com/song/media/outer/url?id={id}.mp3"
        ))
        .header("Referer", "https://music.163.com")
        .send()
        .await
        .map_err(request_error)?;
    response::outer_url(
        resp.status(),
        resp.url().as_str(),
        resp.headers()
            .get(reqwest::header::CONTENT_TYPE)
            .and_then(|value| value.to_str().ok()),
    )
}

pub(super) async fn netease_lyric(app: &tauri::AppHandle, id: &str) -> Result<String, String> {
    let id = response::input_id(id)?;
    let mut req = mclient()?
        .get(format!(
            "https://music.163.com/api/song/lyric?id={id}&lv=1&kv=1&tv=-1"
        ))
        .header("Referer", "https://music.163.com");
    if let Some(ck) =
        read_cookie(app, "netease").map_err(|message| response::error("storage", &message))?
    {
        req = req.header("Cookie", ck);
    }
    let data = json(req).await?;
    let lyric = response::lyric(&data)?;
    #[cfg(debug_assertions)]
    println!(
        "[netease.lyric] id={id} code={} lyric_chars={}",
        data["code"],
        lyric.chars().count()
    );
    Ok(lyric)
}

pub(super) async fn music_my_playlists_impl(app: tauri::AppHandle) -> Result<Vec<Value>, String> {
    let ck = read_cookie(&app, "netease")
        .map_err(|message| response::error("storage", &message))?
        .ok_or_else(|| response::error("auth_required", "请先在「账号」里配置 cookie"))?;
    let acc = json(
        mclient()?
            .post("https://music.163.com/api/nuser/account/get")
            .header("Referer", "https://music.163.com")
            .header("Cookie", ck.clone()),
    )
    .await?;
    let uid = response::account(&acc)?;
    let data = json(
        mclient()?
            .get(format!(
                "https://music.163.com/api/user/playlist?uid={uid}&limit=40"
            ))
            .header("Referer", "https://music.163.com")
            .header("Cookie", ck),
    )
    .await?;
    response::playlists(&data)
}

pub(super) async fn music_playlist_songs_impl(
    app: tauri::AppHandle,
    pid: String,
) -> Result<Vec<MusicItem>, String> {
    let pid = response::input_id(&pid)?;
    let ck = read_cookie(&app, "netease")
        .map_err(|message| response::error("storage", &message))?
        .ok_or_else(|| response::error("auth_required", "请先在「账号」里配置 cookie"))?;
    let data = json(
        mclient()?
            .get(format!(
                "https://music.163.com/api/playlist/detail?id={pid}"
            ))
            .header("Referer", "https://music.163.com")
            .header("Cookie", ck),
    )
    .await?;
    response::playlist_tracks(&data)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn traced_search_preserves_http_rejection_and_invalid_json_without_leaking_body_into_errors() {
        use std::{
            io::{BufRead, BufReader, Write},
            net::TcpListener,
        };
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        let server = std::thread::spawn(move || {
            for status in ["403 Forbidden", "200 OK"] {
                let (mut stream, _) = listener.accept().unwrap();
                stream
                    .set_read_timeout(Some(std::time::Duration::from_secs(3)))
                    .unwrap();
                let mut reader = BufReader::new(stream.try_clone().unwrap());
                loop {
                    let mut line = String::new();
                    assert!(reader.read_line(&mut line).unwrap() > 0);
                    if line == "\r\n" {
                        break;
                    }
                }
                let body = "diagnostic-test-body";
                write!(
                    stream,
                    "HTTP/1.1 {status}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                )
                .unwrap();
            }
        });
        tauri::async_runtime::block_on(async {
            for kind in ["permission", "invalid_response"] {
                let error = json_with_trace(
                    mclient().unwrap().get(format!("http://{address}/")),
                    Some("Good Things NINE PERCENT"),
                )
                .await
                .unwrap_err();
                assert!(error.starts_with(&format!("[{kind}]")));
                assert!(!error.contains("diagnostic-test-body"));
            }
        });
        server.join().unwrap();
    }

    #[test]
    fn http_and_json_failures_keep_categories_and_do_not_echo_response_bodies() {
        use std::{
            io::{BufRead, BufReader, Write},
            net::TcpListener,
            time::Duration,
        };
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        let server = std::thread::spawn(move || {
            for (status, body) in [
                ("503 Service Unavailable", "test-only-secret"),
                ("200 OK", "broken-test-only-secret"),
                ("200 OK", "{\"code\":200,\"result\":{\"songs\":[]}}"),
            ] {
                let (mut stream, _) = listener.accept().unwrap();
                stream.set_nonblocking(false).unwrap();
                stream
                    .set_read_timeout(Some(Duration::from_secs(3)))
                    .unwrap();
                let mut reader = BufReader::new(stream.try_clone().unwrap());
                loop {
                    let mut line = String::new();
                    assert!(reader.read_line(&mut line).unwrap() > 0);
                    if line == "\r\n" {
                        break;
                    }
                }
                write!(stream, "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len()).unwrap();
            }
        });
        tauri::async_runtime::block_on(async {
            for kind in ["service", "invalid_response"] {
                let error = json(mclient().unwrap().get(format!("http://{address}/")))
                    .await
                    .unwrap_err();
                assert!(error.starts_with(&format!("[{kind}]")));
                assert!(!error.contains("test-only-secret"));
            }
            let data = json(mclient().unwrap().get(format!("http://{address}/")))
                .await
                .unwrap();
            assert!(response::search(&data).unwrap().is_empty());
        });
        server.join().unwrap();
    }
}
