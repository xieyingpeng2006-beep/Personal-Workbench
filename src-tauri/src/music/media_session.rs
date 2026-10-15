//! Loopback-only leases. Upstream URLs and credentials never cross the IPC boundary.
use super::{account::read_cookie, http::mclient};
use futures_util::stream;
use http_body_util::{combinators::UnsyncBoxBody, BodyExt, Full, StreamBody};
use hyper::{
    body::{Bytes, Frame, Incoming},
    server::conn::http1,
    service::service_fn,
    Request, Response,
};
use hyper_util::rt::{TokioIo, TokioTimer};
use std::{
    collections::HashMap,
    convert::Infallible,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    time::{Duration, Instant},
};
use tokio::{
    net::TcpListener,
    sync::{watch, OnceCell, Semaphore},
};

type Body = UnsyncBoxBody<Bytes, Box<dyn std::error::Error + Send + Sync>>;
struct PluginMedia {
    source: String,
    broker: crate::lx_source::broker::Broker,
}
struct Lease {
    owner: String,
    url: reqwest::Url,
    source: String,
    cookie: Option<String>,
    plugin: Option<PluginMedia>,
    cancelled: watch::Sender<u64>,
    touched: Mutex<Instant>,
    revoked: AtomicBool,
}
#[derive(Default)]
pub struct MediaSessions {
    port: OnceCell<u16>,
    leases: Arc<Mutex<HashMap<String, Arc<Lease>>>>,
    closed: Mutex<HashMap<(String, String), Instant>>,
    listener: Mutex<Option<tauri::async_runtime::JoinHandle<()>>>,
}

impl Lease {
    fn revoke(&self) {
        self.revoked.store(true, Ordering::SeqCst);
        self.cancelled.send_modify(|value| *value += 1);
    }
    fn expired(&self) -> bool {
        self.touched
            .lock()
            .map_or(true, |time| time.elapsed() >= Duration::from_secs(86400))
    }
}
impl Drop for MediaSessions {
    fn drop(&mut self) {
        if let Ok(mut handle) = self.listener.lock() {
            if let Some(handle) = handle.take() {
                handle.abort();
            }
        }
        if let Ok(leases) = self.leases.lock() {
            for lease in leases.values() {
                lease.revoke();
            }
        }
    }
}
fn cdn(source: &str, host: &str) -> bool {
    let suffixes: &[&str] = match source {
        "netease" => &["music.126.net", "music.163.com"],
        "qqmusic" => &["stream.qqmusic.qq.com", "qqmusic.tc.qq.com"],
        "kugou" => &["kugou.com", "kugou.com.cn", "kgimg.com"],
        _ => &[],
    };
    suffixes
        .iter()
        .any(|suffix| host == *suffix || host.ends_with(&format!(".{suffix}")))
}
fn validate_url(source: &str, url: &reqwest::Url) -> Result<(), String> {
    #[cfg(test)]
    if source == "fixture" && url.scheme() == "http" && url.host_str() == Some("127.0.0.1") {
        return Ok(());
    }
    if !matches!(url.scheme(), "http" | "https")
        || !url.username().is_empty()
        || url.password().is_some()
        || url.port().is_some()
        || !url.host_str().is_some_and(|host| cdn(source, host))
    {
        return Err("[permission] 音频地址不属于受信任的平台 CDN".into());
    }
    Ok(())
}
fn referer(source: &str) -> &'static str {
    match source {
        "netease" => "https://music.163.com/",
        "qqmusic" => "https://y.qq.com/",
        _ => "https://www.kugou.com/",
    }
}
// Platform cookies belong to API origins; signed CDN URLs normally authenticate themselves.
fn cookie_host(source: &str, host: &str) -> bool {
    #[cfg(test)]
    if source == "fixture" && host == "127.0.0.1" {
        return true;
    }
    matches!(
        (source, host),
        ("netease", "music.163.com") | ("qqmusic", "u.y.qq.com") | ("kugou", "wwwapi.kugou.com")
    )
}
fn reply(status: u16) -> Response<Body> {
    Response::builder()
        .status(status)
        .header("Cache-Control", "no-store")
        .body(
            Full::new(Bytes::new())
                .map_err(|e: Infallible| match e {})
                .boxed_unsync(),
        )
        .unwrap()
}
fn valid_range(value: &str) -> bool {
    let Some(value) = value.strip_prefix("bytes=") else {
        return false;
    };
    let Some((start, end)) = value.split_once('-') else {
        return false;
    };
    if start.is_empty() {
        return end.parse::<u64>().is_ok_and(|n| n > 0);
    }
    let Ok(start) = start.parse::<u64>() else {
        return false;
    };
    end.is_empty() || end.parse::<u64>().is_ok_and(|end| end >= start)
}

impl MediaSessions {
    async fn port(&self) -> Result<u16, String> {
        self.port
            .get_or_try_init(|| async {
                let listener = TcpListener::bind((std::net::Ipv4Addr::LOCALHOST, 0))
                    .await
                    .map_err(|_| "[service] 媒体代理启动失败")?;
                let port = listener
                    .local_addr()
                    .map_err(|_| "[service] 媒体代理地址不可用")?
                    .port();
                let leases = self.leases.clone();
                let handle = tauri::async_runtime::spawn(async move {
                    let limit = Arc::new(Semaphore::new(16));
                    let mut cleanup = tokio::time::interval(Duration::from_secs(30));
                    loop {
                        let incoming = tokio::select! {
                            result = listener.accept() => result,
                            _ = cleanup.tick() => {
                                if let Ok(mut map) = leases.lock() { map.retain(|_, lease| { if lease.expired() { lease.revoke(); false } else { true } }); }
                                continue;
                            }
                        };
                        let Ok((socket, peer)) = incoming else {
                            break;
                        };
                        if !peer.ip().is_loopback() {
                            continue;
                        }
                        let Ok(permit) = limit.clone().try_acquire_owned() else {
                            continue;
                        };
                        let leases = leases.clone();
                        tauri::async_runtime::spawn(async move {
                            let _permit = permit;
                            let service =
                                service_fn(move |request| serve(request, leases.clone(), port));
                            let _ = tokio::time::timeout(
                                Duration::from_secs(86400),
                                http1::Builder::new()
                                    .max_buf_size(8192)
                                    .timer(TokioTimer::new()).header_read_timeout(Duration::from_secs(10))
                                    .keep_alive(false)
                                    .serve_connection(TokioIo::new(socket), service),
                            )
                            .await;
                        });
                    }
                });
                *self.listener.lock().map_err(|_| "[service] 媒体代理状态不可用")? = Some(handle);
                Ok(port)
            })
            .await
            .copied()
    }
    pub async fn create(
        &self,
        owner: &str,
        id: &str,
        source: &str,
        url: String,
        cookie: Option<String>,
    ) -> Result<String, String> {
        uuid::Uuid::parse_str(id).map_err(|_| "[invalid_response] 媒体会话 ID 无效")?;
        let url = reqwest::Url::parse(&url).map_err(|_| "[invalid_response] 音频地址无效")?;
        validate_url(source, &url)?;
        self.create_record(owner, id, source, url, (cookie, None))
            .await
    }
    pub async fn create_plugin(
        &self,
        owner: &str,
        id: &str,
        source: &str,
        url: String,
        broker: crate::lx_source::broker::Broker,
    ) -> Result<String, String> {
        uuid::Uuid::parse_str(id).map_err(|_| "invalid_session")?;
        broker.validate_url(&url)?;
        let url = reqwest::Url::parse(&url).map_err(|_| "url_forbidden")?;
        self.create_record(
            owner,
            id,
            "lx",
            url,
            (
                None,
                Some(PluginMedia {
                    source: source.into(),
                    broker,
                }),
            ),
        )
        .await
    }
    async fn create_record(
        &self,
        owner: &str,
        id: &str,
        source: &str,
        url: reqwest::Url,
        authority: (Option<String>, Option<PluginMedia>),
    ) -> Result<String, String> {
        let (cookie, plugin) = authority;
        let port = self.port().await?;
        let mut closed = self
            .closed
            .lock()
            .map_err(|_| "[service] 媒体会话状态不可用")?;
        closed.retain(|_, time| time.elapsed() < Duration::from_secs(120));
        if closed.contains_key(&(owner.into(), id.into())) {
            return Err("[cancelled] 请求已取消".into());
        }
        let mut leases = self
            .leases
            .lock()
            .map_err(|_| "[service] 媒体会话状态不可用")?;
        leases.retain(|_, lease| {
            let keep = lease
                .touched
                .lock()
                .is_ok_and(|time| time.elapsed() < Duration::from_secs(86400));
            if !keep {
                lease.revoke();
            }
            keep
        });
        if (plugin.is_some()
            && leases
                .values()
                .filter(|lease| lease.plugin.is_some())
                .count()
                >= 8)
            || leases.len() >= 64
            || leases.contains_key(id)
        {
            return Err("[service] 媒体会话数量超限或 ID 重复".into());
        }
        let (cancelled, _) = watch::channel(0);
        leases.insert(
            id.into(),
            Arc::new(Lease {
                owner: owner.into(),
                url,
                source: source.into(),
                cookie,
                plugin,
                cancelled,
                touched: Mutex::new(Instant::now() - Duration::from_secs(86400 - 120)),
                revoked: AtomicBool::new(false),
            }),
        );
        Ok(format!("http://127.0.0.1:{port}/media/{id}"))
    }
    pub fn release_plugin(&self, source: &str) {
        if let Ok(mut leases) = self.leases.lock() {
            leases.retain(|_, lease| {
                if lease.plugin.as_ref().is_some_and(|p| p.source == source) {
                    lease.revoke();
                    false
                } else {
                    true
                }
            });
        }
    }
    pub fn release(&self, owner: &str, id: &str) -> Result<(), String> {
        uuid::Uuid::parse_str(id).map_err(|_| "[invalid_response] 媒体会话 ID 无效")?;
        let mut closed = self
            .closed
            .lock()
            .map_err(|_| "[service] 媒体会话状态不可用")?;
        let mut leases = self
            .leases
            .lock()
            .map_err(|_| "[service] 媒体会话状态不可用")?;
        if leases.get(id).is_some_and(|lease| lease.owner != owner) {
            return Err("[permission] 媒体会话不属于当前窗口".into());
        }
        if let Some(lease) = leases.remove(id) {
            lease.revoke();
        }
        closed.retain(|_, time| time.elapsed() < Duration::from_secs(120));
        if closed.len() < 1024 {
            closed.insert((owner.into(), id.into()), Instant::now());
        }
        Ok(())
    }
    pub fn release_owner(&self, owner: &str) {
        if let Ok(mut map) = self.leases.lock() {
            map.retain(|_, lease| {
                if lease.owner == owner {
                    lease.revoke();
                    false
                } else {
                    true
                }
            });
        }
    }
    pub fn suspend(&self, owner: &str, id: &str) -> Result<(), String> {
        let leases = self
            .leases
            .lock()
            .map_err(|_| "[service] 媒体会话状态不可用")?;
        if let Some(lease) = leases.get(id) {
            if lease.owner != owner {
                return Err("[permission] 媒体会话不属于当前窗口".into());
            }
            lease.cancelled.send_modify(|value| *value += 1);
            // Keep the URL reusable for the existing 60-second MusicService cache.
            if let Ok(mut time) = lease.touched.lock() {
                *time = Instant::now() - Duration::from_secs(86400 - 65);
            }
        }
        Ok(())
    }
}

async fn upstream(
    lease: &Lease,
    method: reqwest::Method,
    range: Option<&str>,
) -> Result<reqwest::Response, String> {
    if let Some(plugin) = &lease.plugin {
        let response = plugin
            .broker
            .open_media(lease.url.as_str(), method, range)
            .await?;
        if matches!(response.status().as_u16(), 200 | 206) {
            let mime = response
                .headers()
                .get("content-type")
                .and_then(|v| v.to_str().ok())
                .unwrap_or("")
                .split(';')
                .next()
                .unwrap_or("")
                .trim();
            if !(mime.starts_with("audio/")
                || matches!(
                    mime,
                    "application/octet-stream" | "application/ogg" | "video/mp4"
                ))
            {
                return Err("media_type_forbidden".into());
            }
        }
        return Ok(response);
    }
    let mut url = lease.url.clone();
    for _ in 0..5 {
        validate_url(&lease.source, &url)?;
        let mut request = mclient()?
            .request(method.clone(), url.clone())
            .timeout(Duration::from_secs(86400))
            .header("Referer", referer(&lease.source))
            .header("Accept-Encoding", "identity");
        if cookie_host(&lease.source, url.host_str().unwrap_or_default()) {
            if let Some(cookie) = &lease.cookie {
                request = request.header("Cookie", cookie);
            }
        }
        if let Some(range) = range {
            request = request.header("Range", range);
        }
        let response = tokio::time::timeout(Duration::from_secs(10), request.send())
            .await
            .map_err(|_| "[timeout] 音频连接超时")?
            .map_err(|_| "[network] 音频连接失败")?;
        if !response.status().is_redirection() {
            return Ok(response);
        }
        let next = response
            .headers()
            .get("location")
            .and_then(|value| value.to_str().ok())
            .ok_or("[invalid_response] 音频重定向缺少地址")?;
        let mut next = url
            .join(next)
            .map_err(|_| "[invalid_response] 音频重定向地址无效")?;
        if next.scheme() == "http" {
            let _ = next.set_scheme("https");
        }
        url = next;
    }
    Err("[service] 音频重定向次数超限".into())
}

pub(super) async fn public_outer(
    url: String,
    cookie: Option<String>,
) -> Result<reqwest::Response, String> {
    let (cancelled, _) = watch::channel(0);
    let lease = Lease {
        owner: String::new(),
        url: reqwest::Url::parse(&url).map_err(|_| "[invalid_response] 音频地址无效")?,
        source: "netease".into(),
        cookie,
        plugin: None,
        cancelled,
        touched: Mutex::new(Instant::now()),
        revoked: AtomicBool::new(false),
    };
    upstream(&lease, reqwest::Method::GET, None).await
}

async fn serve(
    request: Request<Incoming>,
    leases: Arc<Mutex<HashMap<String, Arc<Lease>>>>,
    port: u16,
) -> Result<Response<Body>, Infallible> {
    if request.headers().get("host").and_then(|v| v.to_str().ok())
        != Some(format!("127.0.0.1:{port}").as_str())
    {
        return Ok(reply(403));
    }
    if request.method() != "GET" && request.method() != "HEAD" {
        return Ok(reply(405));
    }
    if request.uri().query().is_some() {
        return Ok(reply(400));
    }
    let Some(id) = request.uri().path().strip_prefix("/media/") else {
        return Ok(reply(404));
    };
    let lease = leases.lock().ok().and_then(|map| map.get(id).cloned());
    let Some(lease) = lease else {
        return Ok(reply(404));
    };
    let mut cancel = lease.cancelled.subscribe();
    if lease.revoked.load(Ordering::SeqCst) || lease.expired() {
        return Ok(reply(410));
    }
    if let Ok(mut time) = lease.touched.lock() {
        *time = Instant::now();
    }
    let range = request.headers().get("range").and_then(|v| v.to_str().ok());
    if range.is_some_and(|value| !valid_range(value)) {
        return Ok(reply(400));
    }
    static PLUGIN_STREAMS: std::sync::OnceLock<Arc<Semaphore>> = std::sync::OnceLock::new();
    let permit = if lease.plugin.is_some() {
        match PLUGIN_STREAMS
            .get_or_init(|| Arc::new(Semaphore::new(4)))
            .clone()
            .try_acquire_owned()
        {
            Ok(permit) => Some(permit),
            Err(_) => return Ok(reply(429)),
        }
    } else {
        None
    };
    let method = request.method().clone();
    let upstream = tokio::select! {
        _ = cancel.changed() => return Ok(reply(410)),
        response = upstream(&lease, method.clone(), range) => response,
    };
    let response = match upstream {
        Ok(response) => response,
        Err(error) => {
            if lease.plugin.is_some() && cfg!(debug_assertions) {
                eprintln!("[lx-media] upstream_failed outcome={error}");
            }
            return Ok(reply(502));
        }
    };
    let status = response.status();
    if !matches!(status.as_u16(), 200 | 206 | 416) {
        return Ok(reply(status.as_u16()));
    }
    let mut builder = Response::builder()
        .status(status)
        .header("Cache-Control", "no-store")
        .header("Access-Control-Allow-Origin", "*")
        .header("X-Content-Type-Options", "nosniff");
    for name in [
        "content-type",
        "content-length",
        "content-range",
        "accept-ranges",
        "etag",
        "last-modified",
    ] {
        if status == 416 && name == "content-length" {
            continue;
        }
        if let Some(value) = response.headers().get(name) {
            builder = builder.header(name, value);
        }
    }
    if method == "HEAD" || status == 416 {
        return Ok(builder.body(reply(200).into_body()).unwrap());
    }
    let body = stream::unfold(
        (response, cancel, permit),
        |(mut response, mut cancel, permit)| async move {
            if cancel.has_changed().unwrap_or(true) {
                return None;
            }
            let chunk = tokio::select! {
                _ = cancel.changed() => return None,
                chunk = tokio::time::timeout(Duration::from_secs(30), response.chunk()) => chunk,
            };
            match chunk {
                Ok(Ok(Some(bytes))) => Some((
                    Ok::<_, Box<dyn std::error::Error + Send + Sync>>(Frame::data(bytes)),
                    (response, cancel, permit),
                )),
                Ok(Ok(None)) => None,
                _ => Some((
                    Err(std::io::Error::new(
                        std::io::ErrorKind::TimedOut,
                        "media stream interrupted",
                    )
                    .into()),
                    (response, cancel, permit),
                )),
            }
        },
    );
    Ok(builder.body(StreamBody::new(body).boxed_unsync()).unwrap())
}

pub(super) async fn open(
    app: &tauri::AppHandle,
    owner: &str,
    id: &str,
    source: &str,
    url: String,
) -> Result<String, String> {
    use tauri::Manager;
    app.state::<MediaSessions>()
        .create(owner, id, source, url, read_cookie(app, source).await?)
        .await
}
#[tauri::command]
pub fn music_release_session(
    window: tauri::Window,
    sessions: tauri::State<'_, MediaSessions>,
    session_id: String,
) -> Result<(), String> {
    sessions.release(window.label(), &session_id)
}
#[tauri::command]
pub fn music_suspend_session(
    window: tauri::Window,
    sessions: tauri::State<'_, MediaSessions>,
    session_id: String,
) -> Result<(), String> {
    sessions.suspend(window.label(), &session_id)
}

#[cfg(test)]
mod tests;
