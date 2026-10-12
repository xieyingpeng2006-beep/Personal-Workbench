use super::{account::read_cookie, http::mclient, MusicItem};
use std::{future::Future, time::Duration};
mod credentials;
mod lyrics;
pub(super) use lyrics::lyric;
pub(super) fn validate_cookie_format(cookie: &str) -> Result<(), String> {
    credentials::Credentials::parse(cookie).map(|_| ())
}
pub(super) async fn validate_account_cookie(cookie: &str) -> Result<(), String> {
    credentials::verify(cookie).await
}
fn validate_hash(hash: &str) -> Result<(), String> {
    if hash.len() == 32 && hash.bytes().all(|b| b.is_ascii_hexdigit()) {
        Ok(())
    } else {
        Err("[invalid_response] 酷狗歌曲 hash 无效".into())
    }
}
async fn json(request: reqwest::RequestBuilder) -> Result<serde_json::Value, String> {
    json_with_timeout(request, KUGOU_INTERFACE_TIMEOUT).await
}
async fn json_with_timeout(
    request: reqwest::RequestBuilder,
    timeout: Duration,
) -> Result<serde_json::Value, String> {
    let started = std::time::Instant::now();
    let mut response = request
        .header("Referer", "https://www.kugou.com/")
        .timeout(timeout)
        .send()
        .await
        .map_err(|error| {
            if error.is_timeout() {
                "[timeout] 酷狗请求超时"
            } else {
                "[network] 酷狗网络请求失败"
            }
        })?;
    if !response.status().is_success() {
        return Err(format!(
            "[service] 酷狗服务 HTTP {}",
            response.status().as_u16()
        ));
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|error| {
        eprintln!(
            "[music:kugou] stage=body elapsed_ms={} timeout={}",
            started.elapsed().as_millis(),
            error.is_timeout()
        );
        if error.is_timeout() {
            "[timeout] 酷狗响应读取超时"
        } else {
            "[network] 酷狗响应读取失败"
        }
    })? {
        if bytes.len() + chunk.len() > 2 * 1024 * 1024 {
            return Err("[invalid_response] 酷狗响应超过限制".into());
        }
        bytes.extend_from_slice(&chunk);
    }
    serde_json::from_slice(&bytes).map_err(|_| "[invalid_response] 酷狗响应不是有效 JSON".into())
}
pub(super) const KUGOU_INTERFACE_TIMEOUT: Duration = Duration::from_secs(2);
pub(super) const KUGOU_TOTAL_BUDGET: Duration = Duration::from_secs(5);

#[test]
fn stalled_search_response_body_is_a_bounded_timeout() {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    tauri::async_runtime::block_on(async {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let server = tokio::spawn(async move {
            let (mut socket, _) = listener.accept().await.unwrap();
            let mut request = [0; 4096];
            assert!(socket.read(&mut request).await.unwrap() > 0);
            socket
                .write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 100\r\n\r\n{")
                .await
                .unwrap();
            tokio::time::sleep(Duration::from_secs(2)).await;
        });
        let result =
            json_with_timeout(mclient().unwrap().get(url), Duration::from_millis(100)).await;
        assert!(result.unwrap_err().starts_with("[timeout]"));
        server.abort();
    });
}

pub(super) async fn kugou_search(kw: &str) -> Result<Vec<MusicItem>, String> {
    if kw.trim().is_empty() || kw.chars().count() > 256 {
        return Err("[invalid_response] 请输入1–256字的搜索关键词".into());
    }
    let data = json_with_timeout(
        mclient()?
            .get("http://mobilecdn.kugou.com/api/v3/search/song")
            .query(&[
                ("format", "json"),
                ("keyword", kw),
                ("page", "1"),
                ("pagesize", "30"),
            ]),
        KUGOU_TOTAL_BUDGET,
    )
    .await?;
    let info = data["data"]["info"]
        .as_array()
        .ok_or("[invalid_response] 酷狗搜索未返回有效歌曲列表")?;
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
    let mut failure = "[unavailable] 该歌曲暂无版权/需VIP，或解析失败".to_string();
    for index in 0..3 {
        let now = tokio::time::Instant::now();
        if now >= deadline {
            break;
        }
        let attempt_deadline = deadline.min(now + per_attempt);
        match tokio::time::timeout_at(attempt_deadline, attempt(index)).await {
            Ok(Ok(url)) if !url.trim().is_empty() => return Ok(url),
            Err(_) => failure = "[timeout] 酷狗直链请求超时，请稍后重试".into(),
            Ok(Err(error)) if error.starts_with('[') => failure = error,
            _ => {}
        }
    }
    Err(failure)
}

pub(super) async fn kugou_play_url(app: &tauri::AppHandle, hash: &str) -> Result<String, String> {
    validate_hash(hash)?;
    let cookie = read_cookie(app, "kugou").await?;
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
            let value = json(request).await?;
            let url = if index == 0 {
                value["url"]
                    .as_array()
                    .and_then(|a| a.first())
                    .and_then(|s| s.as_str())
            } else {
                value["data"]["play_url"]
                    .as_str()
                    .or_else(|| value["url"].as_str())
            };
            url.filter(|url| !url.is_empty())
                .map(str::to_string)
                .ok_or_else(|| "[unavailable] 该歌曲暂无版权/需VIP，或解析失败".into())
        }
    })
    .await
}
