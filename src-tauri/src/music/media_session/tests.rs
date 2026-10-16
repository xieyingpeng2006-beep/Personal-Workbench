use super::*;
use tokio::io::{AsyncReadExt, AsyncWriteExt};

#[test]
#[ignore = "requires local Node/Playwright/Edge; isolated generated WAV, no external music account"]
fn loopback_real_html_audio_play_pause_seek() {
    tauri::async_runtime::block_on(real_audio_case(false));
}
#[test]
#[ignore = "requires local Node/Playwright/Edge; generated WAV through plugin Broker"]
fn lx_real_html_audio_play_pause_seek() {
    tauri::async_runtime::block_on(real_audio_case(true));
}
async fn real_audio_case(plugin: bool) {
    let size = 8000u32 * 2 * 10;
    let mut wav = b"RIFF".to_vec();
    wav.extend((size + 36).to_le_bytes());
    wav.extend(b"WAVEfmt ");
    wav.extend(16u32.to_le_bytes());
    wav.extend(1u16.to_le_bytes());
    wav.extend(1u16.to_le_bytes());
    wav.extend(8000u32.to_le_bytes());
    wav.extend(16000u32.to_le_bytes());
    wav.extend(2u16.to_le_bytes());
    wav.extend(16u16.to_le_bytes());
    wav.extend(b"data");
    wav.extend(size.to_le_bytes());
    wav.resize(size as usize + 44, 0);
    let wav = Arc::new(wav);
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    let upstream = format!("http://{address}/audio.wav");
    let server = tokio::spawn(async move {
        loop {
            let Ok((mut socket, _)) = listener.accept().await else {
                break;
            };
            let wav = wav.clone();
            tokio::spawn(async move {
                let mut buffer = vec![0; 8192];
                let n = socket.read(&mut buffer).await.unwrap();
                let request = String::from_utf8_lossy(&buffer[..n]);
                let range = request.lines().find_map(|line| {
                    line.to_ascii_lowercase()
                        .strip_prefix("range: bytes=")
                        .map(str::to_string)
                });
                let start = range
                    .as_ref()
                    .and_then(|r| r.split('-').next()?.parse::<usize>().ok())
                    .unwrap_or(0);
                let end = range
                    .as_ref()
                    .and_then(|r| r.split_once('-')?.1.parse::<usize>().ok())
                    .unwrap_or(wav.len() - 1)
                    .min(wav.len() - 1);
                if start > end {
                    return;
                }
                let status = if range.is_some() { 206 } else { 200 };
                let content_range = if range.is_some() {
                    format!("Content-Range: bytes {start}-{end}/{}\r\n", wav.len())
                } else {
                    String::new()
                };
                let header = format!("HTTP/1.1 {status} OK\r\nContent-Type: audio/wav\r\nContent-Length: {}\r\nAccept-Ranges: bytes\r\n{content_range}Connection: close\r\n\r\n", end-start+1);
                let _ = socket.write_all(header.as_bytes()).await;
                if !request.starts_with("HEAD") {
                    let _ = socket.write_all(&wav[start..=end]).await;
                }
            });
        }
    });
    let sessions = MediaSessions::default();
    let id = uuid::Uuid::new_v4().to_string();
    let url = if plugin {
        let broker = crate::lx_source::broker::Broker::fixture(
            crate::lx_source::broker::Policy::new(vec!["example.com".into()]).unwrap(),
            address,
        );
        sessions
            .create_plugin(
                "fixture-window",
                &id,
                "fixture-source",
                "https://example.com/audio.wav".into(),
                broker,
            )
            .await
            .unwrap()
    } else {
        sessions
            .create("fixture-window", &id, "fixture", upstream, None)
            .await
            .unwrap()
    };
    let output = tokio::task::spawn_blocking(move || {
        std::process::Command::new("node")
            .arg(
                std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
                    .join("../scripts/media-proxy-browser-smoke.mjs"),
            )
            .env("WB_MEDIA_FIXTURE_URL", url)
            .output()
            .unwrap()
    })
    .await
    .unwrap();
    server.abort();
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    println!(
        "plugin={plugin} {}",
        String::from_utf8_lossy(&output.stdout)
    );
}

async fn fixture() -> (String, tokio::task::JoinHandle<()>, Arc<Mutex<Vec<String>>>) {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}/song", listener.local_addr().unwrap());
    let seen = Arc::new(Mutex::new(Vec::new()));
    let records = seen.clone();
    let task = tokio::spawn(async move {
        loop {
            let Ok((mut socket, _)) = listener.accept().await else {
                break;
            };
            let records = records.clone();
            tokio::spawn(async move {
                let mut buffer = vec![0; 8192];
                let n = socket.read(&mut buffer).await.unwrap();
                let request = String::from_utf8_lossy(&buffer[..n]).to_string();
                records.lock().unwrap().push(request.clone());
                if request.starts_with("POST /api/song/enhance/player/url ") {
                    let body = r#"{"code":200,"data":[{"id":123,"code":200,"url":"http://m1.music.126.net/song"}]}"#;
                    let response = format!("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",body.len());
                    let _ = socket.write_all(response.as_bytes()).await;
                    return;
                }
                if request.starts_with("POST /api ") {
                    let body = r#"{"url":"https://example.com/song"}"#;
                    let response = format!("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nSet-Cookie: never=expose\r\nConnection: close\r\n\r\n{body}",body.len());
                    let _ = socket.write_all(response.as_bytes()).await;
                    return;
                }
                if request.contains("/slow") {
                    let mut b = [0];
                    let _ = socket.read(&mut b).await;
                    return;
                }
                if request.contains("/redirect") {
                    let _ = socket.write_all(b"HTTP/1.1 302 Found\r\nLocation: http://192.168.1.1/private\r\nContent-Length: 0\r\n\r\n").await;
                    return;
                }
                let range = request.lines().find_map(|line| {
                    line.to_ascii_lowercase()
                        .strip_prefix("range: ")
                        .map(str::to_string)
                });
                let (status, content_range, data) = match range.as_deref() {
                    Some("bytes=3-6") => (206, "Content-Range: bytes 3-6/10\r\n", "3456"),
                    Some("bytes=7-") | Some("bytes=-3") => {
                        (206, "Content-Range: bytes 7-9/10\r\n", "789")
                    }
                    Some("bytes=99-") => (416, "Content-Range: bytes */10\r\n", "range error"),
                    _ => (200, "", "0123456789"),
                };
                let head = format!("HTTP/1.1 {status} Response\r\nContent-Type: audio/mpeg\r\nContent-Length: {}\r\nAccept-Ranges: bytes\r\n{content_range}Set-Cookie: private=never-forward\r\nConnection: close\r\n\r\n", data.len());
                let _ = socket.write_all(head.as_bytes()).await;
                if request.contains("/stream") {
                    let _ = socket.write_all(b"01").await;
                    let mut b = [0];
                    let _ = socket.read(&mut b).await;
                    return;
                }
                if !request.starts_with("HEAD") {
                    let _ = socket.write_all(data.as_bytes()).await;
                }
            });
        }
    });
    (url, task, seen)
}

#[cfg(windows)]
#[test]
fn official_example_worker_and_media_proxy_keep_manual_cookie_off_cdn() {
    use crate::lx_source::{
        broker::{Broker, Policy},
        protocol::Operation,
        supervisor::Supervisor,
    };
    tauri::async_runtime::block_on(async {
        let (upstream, server, seen) = fixture().await;
        let address = reqwest::Url::parse(&upstream)
            .unwrap()
            .socket_addrs(|| None)
            .unwrap()[0];
        let broker = Broker::fixture(
            Policy::new(vec!["music.163.com".into(), "m1.music.126.net".into()]).unwrap(),
            address,
        );
        let script = include_str!("../../../../examples/lx/netease-official-test.js").replace(
            "const MUSIC_U = '';",
            "const MUSIC_U = 'tracking=discard; MUSIC_U=fixture-only; __csrf=discard;';",
        );
        let raw = Supervisor::default()
            .start_fixture(
                script,
                Operation::Resolve {
                    catalog: "wy".into(),
                    music_info: serde_json::json!({"songmid":"123"}),
                    quality: "128k".into(),
                },
                broker.clone(),
            )
            .unwrap()
            .wait()
            .await
            .unwrap();
        let url: String = serde_json::from_str(&raw).unwrap();
        assert_eq!(url, "https://m1.music.126.net/song");
        let sessions = MediaSessions::default();
        let local = sessions
            .create_plugin(
                "main",
                &uuid::Uuid::new_v4().to_string(),
                "fixture-official",
                url,
                broker,
            )
            .await
            .unwrap();
        let response = reqwest::Client::builder()
            .no_proxy()
            .build()
            .unwrap()
            .get(local)
            .header("Range", "bytes=3-6")
            .send()
            .await
            .unwrap();
        assert_eq!(response.status(), 206);
        assert_eq!(response.text().await.unwrap(), "3456");
        {
            let records = seen.lock().unwrap();
            assert_eq!(records.len(), 2);
            assert!(records[0]
                .to_ascii_lowercase()
                .contains("cookie: music_u=fixture-only\r\n"));
            assert!(!records[0].contains("tracking=") && !records[0].contains("__csrf="));
            assert!(!records[1].to_ascii_lowercase().contains("cookie:"));
            assert!(records[1]
                .to_ascii_lowercase()
                .contains("referer: https://music.163.com/\r\n"));
        }
        server.abort();
        let _ = server.await;
    });
}

#[cfg(windows)]
#[test]
fn lx_worker_broker_proxy_range_and_revocation_preserve_official_session() {
    use crate::lx_source::{
        broker::{Broker, Policy},
        protocol::Operation,
        supervisor::Supervisor,
    };
    tauri::async_runtime::block_on(async {
        let (upstream, server, seen) = fixture().await;
        let address = reqwest::Url::parse(&upstream)
            .unwrap()
            .socket_addrs(|| None)
            .unwrap()[0];
        let broker = Broker::fixture(Policy::new(vec!["example.com".into()]).unwrap(), address);
        let supervisor = Supervisor::default();
        let script = r#"
            lx.on('request',()=>new Promise((resolve,reject)=>lx.request('https://example.com/api',
              {method:'POST',form:{id:'fixture'}},(err,response,body)=>{
                if(err)return reject(err);
                if(response.headers['set-cookie'])return reject(Error('leak'));
                resolve(body.url);
              })));
            lx.send('inited',{status:true,sources:{tx:{type:'music',actions:['musicUrl'],qualitys:['128k']}}});
        "#;
        let raw = supervisor
            .start_fixture(
                script.into(),
                Operation::Resolve {
                    catalog: "tx".into(),
                    music_info: serde_json::json!({"songmid":"fixture"}),
                    quality: "128k".into(),
                },
                broker.clone(),
            )
            .unwrap()
            .wait()
            .await
            .unwrap();
        let resolved: String = serde_json::from_str(&raw).unwrap();
        assert_eq!(resolved, "https://example.com/song");
        let sessions = MediaSessions::default();
        let official = sessions
            .create(
                "main",
                &uuid::Uuid::new_v4().to_string(),
                "fixture",
                upstream,
                None,
            )
            .await
            .unwrap();
        let source = uuid::Uuid::new_v4().to_string();
        let url = sessions
            .create_plugin(
                "main",
                &uuid::Uuid::new_v4().to_string(),
                &source,
                resolved,
                broker.clone(),
            )
            .await
            .unwrap();
        let client = reqwest::Client::builder().no_proxy().build().unwrap();
        assert_eq!(
            client.head(&url).send().await.unwrap().headers()["content-length"],
            "10"
        );
        for (range, expected) in [("bytes=3-6", "3456"), ("bytes=7-", "789")] {
            let response = client
                .get(&url)
                .header("Range", range)
                .send()
                .await
                .unwrap();
            assert_eq!(response.status(), 206);
            assert!(!response.headers().contains_key("set-cookie"));
            assert_eq!(response.text().await.unwrap(), expected);
        }
        assert_eq!(
            client
                .get(&url)
                .header("Range", "bytes=99-")
                .send()
                .await
                .unwrap()
                .status(),
            416
        );
        assert!(seen
            .lock()
            .unwrap()
            .iter()
            .all(|r| !r.to_lowercase().contains("cookie:")
                && !r.to_lowercase().contains("authorization:")));
        let bad = sessions
            .create_plugin(
                "main",
                &uuid::Uuid::new_v4().to_string(),
                &source,
                "https://example.com/redirect".into(),
                broker,
            )
            .await
            .unwrap();
        assert_eq!(client.get(bad).send().await.unwrap().status(), 502);
        sessions.release_plugin(&source);
        assert_eq!(client.get(url).send().await.unwrap().status(), 404);
        assert_eq!(
            client
                .get(official)
                .send()
                .await
                .unwrap()
                .text()
                .await
                .unwrap(),
            "0123456789"
        );
        sessions.release_owner("main");
        server.abort();
    });
}

#[test]
fn loopback_streaming_get_head_range_seek_and_416_preserve_http_semantics() {
    tauri::async_runtime::block_on(async {
        let (upstream, task, seen) = fixture().await;
        let sessions = MediaSessions::default();
        let id = uuid::Uuid::new_v4().to_string();
        let url = sessions
            .create(
                "main",
                &id,
                "fixture",
                upstream,
                Some("token=test-only".into()),
            )
            .await
            .unwrap();
        assert!(url.starts_with("http://127.0.0.1:"));
        assert!(!url.contains("token"));
        let head = mclient().unwrap().head(&url).send().await.unwrap();
        assert_eq!(head.status(), 200);
        assert_eq!(head.headers()["content-length"], "10");
        assert!(head.bytes().await.unwrap().is_empty());
        for (range, expected) in [
            ("bytes=3-6", "3456"),
            ("bytes=7-", "789"),
            ("bytes=-3", "789"),
        ] {
            let response = mclient()
                .unwrap()
                .get(&url)
                .header("Range", range)
                .send()
                .await
                .unwrap();
            assert_eq!(response.status(), 206);
            assert!(!response.headers().contains_key("set-cookie"));
            assert_eq!(response.text().await.unwrap(), expected);
        }
        let response = mclient()
            .unwrap()
            .get(&url)
            .header("Range", "bytes=99-")
            .send()
            .await
            .unwrap();
        assert_eq!(response.status(), 416);
        assert_eq!(response.headers()["content-range"], "bytes */10");
        assert!(response.bytes().await.unwrap().is_empty());
        assert_eq!(
            mclient()
                .unwrap()
                .get(&url)
                .send()
                .await
                .unwrap()
                .text()
                .await
                .unwrap(),
            "0123456789"
        );
        let records = seen.lock().unwrap();
        assert!(records.iter().all(|r| r
            .to_ascii_lowercase()
            .contains("referer: https://www.kugou.com/")
            && r.contains("token=test-only")));
        drop(records);
        sessions.release("main", &id).unwrap();
        task.abort();
    });
}

#[test]
fn opaque_leases_reject_wrong_owner_early_cancel_bad_methods_hosts_ranges_and_expiry() {
    tauri::async_runtime::block_on(async {
        let (upstream, task, _) = fixture().await;
        let sessions = MediaSessions::default();
        let id = uuid::Uuid::new_v4().to_string();
        sessions.release("main", &id).unwrap();
        assert!(sessions
            .create("main", &id, "fixture", upstream.clone(), None)
            .await
            .unwrap_err()
            .starts_with("[cancelled]"));
        let id = uuid::Uuid::new_v4().to_string();
        let url = sessions
            .create("main", &id, "fixture", upstream, None)
            .await
            .unwrap();
        assert!(sessions.release("other", &id).is_err());
        for (method, host, range, status) in [
            ("POST", None, None, 405),
            ("GET", Some("evil.example"), None, 403),
            ("GET", None, Some("bytes=1-2,4-6"), 400),
        ] {
            let mut request = mclient().unwrap().request(method.parse().unwrap(), &url);
            if let Some(host) = host {
                request = request.header("Host", host);
            }
            if let Some(range) = range {
                request = request.header("Range", range);
            }
            assert_eq!(request.send().await.unwrap().status().as_u16(), status);
        }
        assert_eq!(
            mclient()
                .unwrap()
                .get(format!("{url}?url=https://evil.example"))
                .send()
                .await
                .unwrap()
                .status(),
            400
        );
        sessions.suspend("main", &id).unwrap();
        assert_eq!(
            mclient().unwrap().get(&url).send().await.unwrap().status(),
            200
        );
        *sessions.leases.lock().unwrap()[&id].touched.lock().unwrap() =
            Instant::now() - Duration::from_secs(86401);
        assert_eq!(
            mclient().unwrap().get(&url).send().await.unwrap().status(),
            410
        );
        sessions.release_owner("main");
        assert_eq!(
            mclient().unwrap().get(&url).send().await.unwrap().status(),
            404
        );
        task.abort();
    });
}

#[test]
fn cancel_interrupts_pending_upstream_headers_and_stream_body_without_waiting_for_timeout() {
    tauri::async_runtime::block_on(async {
        let (upstream, task, seen) = fixture().await;
        let sessions = MediaSessions::default();
        for path in ["slow", "stream"] {
            let id = uuid::Uuid::new_v4().to_string();
            let url = sessions
                .create("main", &id, "fixture", upstream.replace("song", path), None)
                .await
                .unwrap();
            let pending = tokio::spawn(async move { mclient().unwrap().get(url).send().await });
            tokio::time::timeout(Duration::from_secs(2), async {
                loop {
                    if seen
                        .lock()
                        .unwrap()
                        .iter()
                        .any(|r| r.contains(&format!("/{path}")))
                    {
                        break;
                    }
                    tokio::task::yield_now().await;
                }
            })
            .await
            .unwrap();
            if path == "slow" {
                sessions.release("main", &id).unwrap();
                assert_eq!(
                    tokio::time::timeout(Duration::from_secs(1), pending)
                        .await
                        .unwrap()
                        .unwrap()
                        .unwrap()
                        .status(),
                    410
                );
            } else {
                let response = pending.await.unwrap().unwrap();
                sessions.release("main", &id).unwrap();
                assert!(
                    tokio::time::timeout(Duration::from_secs(1), response.bytes())
                        .await
                        .unwrap()
                        .is_err()
                );
            }
        }
        task.abort();
    });
}

#[test]
fn redirects_and_cdn_policy_never_turn_proxy_into_arbitrary_fetch_or_cookie_forwarder() {
    for url in [
        "file:///secret",
        "http://127.0.0.1/a",
        "https://isure.stream.qqmusic.qq.com.evil.test/a",
        "https://user:password@isure.stream.qqmusic.qq.com/a",
        "https://isure.stream.qqmusic.qq.com:8443/a",
    ] {
        assert!(validate_url("qqmusic", &reqwest::Url::parse(url).unwrap()).is_err());
    }
    assert!(validate_url(
        "qqmusic",
        &reqwest::Url::parse("https://isure.stream.qqmusic.qq.com/a").unwrap()
    )
    .is_ok());
    assert!(!cookie_host("qqmusic", "isure.stream.qqmusic.qq.com"));
    assert!(!cookie_host("netease", "m701.music.126.net"));
    tauri::async_runtime::block_on(async {
        let (upstream, task, _) = fixture().await;
        let sessions = MediaSessions::default();
        let id = uuid::Uuid::new_v4().to_string();
        let url = sessions
            .create(
                "main",
                &id,
                "fixture",
                upstream.replace("song", "redirect"),
                None,
            )
            .await
            .unwrap();
        assert_eq!(
            mclient().unwrap().get(url).send().await.unwrap().status(),
            502
        );
        task.abort();
    });
}
