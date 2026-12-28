pub(crate) mod artist;
#[cfg(debug_assertions)]
mod diagnostics;
pub(crate) mod playlist;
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
    operation: Option<&str>,
) -> Result<Value, String> {
    #[cfg(debug_assertions)]
    let trace = operation.and_then(|operation| {
        request
            .try_clone()?
            .build()
            .ok()
            .map(|request| (operation, diagnostics::request(operation, &request)))
    });
    let resp = request.send().await.map_err(|error| {
        let message = request_error(error);
        #[cfg(debug_assertions)]
        if let Some((operation, id)) = trace {
            diagnostics::failure(operation, id, &message);
        }
        message
    })?;
    let status = resp.status();
    // Read rejected search responses too, so a 403 can be diagnosed. Account
    // endpoints are never traced; diagnostic headers redact credentials.
    if operation.is_none() {
        response::status(status)?;
    }
    #[cfg(debug_assertions)]
    let final_url = resp.url().clone();
    let body = match crate::requests::read_limited_bytes(resp, 8 * 1024 * 1024).await {
        Ok(body) => body,
        Err(error) => {
            #[cfg(debug_assertions)]
            if let Some((operation, id)) = trace {
                diagnostics::failure(operation, id, "响应体读取失败或超限");
            }
            response::status(status)?;
            return Err(response::error("invalid_response", &error));
        }
    };
    #[cfg(debug_assertions)]
    if let Some((operation, id)) = trace {
        diagnostics::response(operation, id, status, &final_url, Some(&body));
    }
    response::status(status)?;
    serde_json::from_slice(&body)
        .map_err(|_| response::error("invalid_response", "响应不是有效 JSON"))
}

pub(super) async fn validate_account_cookie(cookie: &str) -> Result<String, String> {
    tokio::time::timeout(std::time::Duration::from_secs(8), async {
        let response = mclient()?
            .post("https://music.163.com/api/nuser/account/get")
            .header("Referer", "https://music.163.com")
            .header("Cookie", cookie)
            .send()
            .await
            .map_err(request_error)?;
        let (headers, data) = super::account::session::body(response).await?;
        response::account(&data)?;
        Ok(super::account::session::merge(
            cookie,
            &headers,
            &["music.163.com", "163.com"],
            &["MUSIC_U", "__csrf"],
        ))
    })
    .await
    .map_err(|_| "[timeout] 账号验证超时，请稍后重试".to_string())?
}

pub(super) async fn membership(
    cookie: &str,
) -> Result<Option<super::account::membership::Membership>, String> {
    let data = json(
        mclient()?
            .post("https://music.163.com/api/nuser/account/get")
            .header("Referer", "https://music.163.com")
            .header("Cookie", cookie),
    )
    .await?;
    response::account(&data)?;
    Ok(super::account::membership::netease(&data))
}

#[cfg(test)]
pub(super) async fn validate_account_request(
    request: reqwest::RequestBuilder,
) -> Result<(), String> {
    // Includes body decoding; credential validation never holds the file-write mutex.
    let data = tokio::time::timeout(std::time::Duration::from_secs(5), json(request))
        .await
        .map_err(|_| "[timeout] 账号验证超时，请稍后重试".to_string())??;
    response::account(&data).map(|_| ())
}

pub(super) async fn netease_search(
    app: &tauri::AppHandle,
    kw: &str,
) -> Result<Vec<MusicItem>, String> {
    let mut req = mclient()?
        .post("https://music.163.com/api/cloudsearch/pc")
        .header("Referer", "https://music.163.com")
        .form(&[
            ("s", kw.to_string()),
            ("type", "1".to_string()),
            ("offset", "0".to_string()),
            ("limit", "30".to_string()),
        ]);
    if let Some(ck) = read_cookie(app, "netease")
        .await
        .map_err(|message| response::error("storage", &message))?
    {
        req = req.header("Cookie", ck);
    }
    response::search(&json_with_trace(req, Some("search")).await?)
}

fn playback_request(id: &str, cookie: &str) -> Result<reqwest::RequestBuilder, String> {
    let request = mclient()?
        .post("https://music.163.com/api/song/enhance/player/url")
        .header("Referer", "https://music.163.com")
        .form(&[("ids", format!("[{id}]")), ("br", "128000".to_string())]);
    Ok(if cookie.is_empty() {
        request
    } else {
        // The official API uses client context when selecting signed CDN URLs.
        // MUSIC_U-only web sessions can receive unusable URLs (200 API, 403 CDN).
        // Supply the desktop hint for this request, without mutating saved credentials
        // or sending account cookies to the CDN. Override stale/duplicate os fields.
        let mut fields: Vec<_> = cookie
            .split(';')
            .map(str::trim)
            .filter(|field| !field.is_empty())
            .filter(|field| {
                !field
                    .split_once('=')
                    .is_some_and(|(name, _)| name.trim().eq_ignore_ascii_case("os"))
            })
            .collect();
        fields.push("os=pc");
        request.header("Cookie", fields.join("; "))
    })
}

pub(super) async fn netease_play_url(
    app: &tauri::AppHandle,
    id: &str,
) -> Result<Option<String>, String> {
    let id = response::input_id(id)?;
    let cookie = read_cookie(app, "netease")
        .await
        .map_err(|message| response::error("storage", &message))?;
    // Free tracks use the same official API without requiring a configured account.
    #[cfg(debug_assertions)]
    diagnostics::playback_id(&id);
    let data = json_with_trace(
        playback_request(&id, cookie.as_deref().unwrap_or(""))?,
        Some("playback"),
    )
    .await?;
    response::playback(&data)
}

pub(super) async fn netease_lyric(app: &tauri::AppHandle, id: &str) -> Result<String, String> {
    let id = response::input_id(id)?;
    let mut req = mclient()?
        .get(format!(
            "https://music.163.com/api/song/lyric?id={id}&lv=1&kv=1&tv=-1"
        ))
        .header("Referer", "https://music.163.com");
    if let Some(ck) = read_cookie(app, "netease")
        .await
        .map_err(|message| response::error("storage", &message))?
    {
        req = req.header("Cookie", ck);
    }
    response::lyric(&json_with_trace(req, Some("lyric")).await?)
}

pub(super) async fn music_my_playlists_impl(app: tauri::AppHandle) -> Result<Vec<Value>, String> {
    let ck = read_cookie(&app, "netease")
        .await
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
    Ok(playlist::detail(&app, &pid).await?.songs)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn free_playback_request_does_not_require_or_fabricate_a_cookie() {
        let request = playback_request("123", "").unwrap().build().unwrap();
        assert!(!request.headers().contains_key("cookie"));
        assert!(request.headers().contains_key("referer"));
    }

    #[test]
    fn playback_request_uses_standard_bitrate_and_candidate_credentials() {
        let request = playback_request("3398250080", "MUSIC_U=test-only; __csrf=test-only")
            .unwrap()
            .build()
            .unwrap();
        assert_eq!(request.method(), reqwest::Method::POST);
        assert_eq!(
            request.url().as_str(),
            "https://music.163.com/api/song/enhance/player/url"
        );
        assert_eq!(
            request.headers()["cookie"],
            "MUSIC_U=test-only; __csrf=test-only; os=pc"
        );
        assert_eq!(request.headers()["referer"], "https://music.163.com");
        let body = std::str::from_utf8(request.body().unwrap().as_bytes().unwrap()).unwrap();
        assert!(body.contains("ids=%5B3398250080%5D"));
        assert!(body.contains("br=128000"));
        assert!(!body.contains("320000"));
    }

    #[test]
    fn playback_desktop_context_replaces_only_os_without_mutating_saved_cookie() {
        let saved = "MUSIC_U=test-only; os=web; __csrf=csrf-test; os=android; appver=existing";
        let request = playback_request("123", saved).unwrap().build().unwrap();
        assert_eq!(
            request.headers()["cookie"],
            "MUSIC_U=test-only; __csrf=csrf-test; appver=existing; os=pc"
        );
        assert!(saved.contains("os=web;"));
        assert!(saved.contains("os=android;"));
        assert_eq!(request.url().host_str(), Some("music.163.com"));
    }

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
