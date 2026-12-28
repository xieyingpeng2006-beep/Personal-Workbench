//! Optional, bounded response cache. Always obtain a fresh, authorized upstream
//! response first. Only its body can be reused, never the URL or credentials.
use sha2::{Digest, Sha256};
use std::{
    fs,
    path::{Path, PathBuf},
    time::{Duration, SystemTime},
};
use tauri::Manager;
use tokio::sync::{Mutex, Semaphore};

static DISK: Mutex<()> = Mutex::const_new(());
static WRITERS: Semaphore = Semaphore::const_new(2);
const LIMIT: u64 = 128 * 1024 * 1024;
const ENTRY: u64 = 24 * 1024 * 1024;
const TTL: u64 = 86400;

pub(super) struct Scope {
    pub dir: PathBuf,
    pub revision: String,
}

pub(super) fn directory(app: &tauri::AppHandle) -> Option<PathBuf> {
    Some(app.path().app_cache_dir().ok()?.join("music-responses-v1"))
}

fn lifetime(headers: &reqwest::header::HeaderMap) -> Option<u64> {
    let mut public = false;
    let mut seconds = None;
    for value in headers.get_all("cache-control") {
        for part in value.to_str().ok()?.split(',') {
            let part = part.trim().to_ascii_lowercase();
            match part.as_str() {
                "public" => public = true,
                "no-store" | "no-cache" | "private" => return None,
                _ if part.starts_with("max-age=") && seconds.is_none() => {
                    seconds = Some(part[8..].parse::<u64>().ok()?)
                }
                _ => return None,
            }
        }
    }
    if !public || headers.contains_key("set-cookie") || headers.contains_key("vary") {
        return None;
    }
    let age = headers
        .get("age")
        .map_or(Some(0), |v| v.to_str().ok()?.parse().ok())?;
    let ttl = seconds?.saturating_sub(age).min(TTL);
    (ttl > 0).then_some(ttl)
}

// Only delete files created by this cache. Never follow links or touch other entries.
fn prune(dir: &Path, budget: u64) -> std::io::Result<u64> {
    let mut entries = Vec::new();
    for row in fs::read_dir(dir)? {
        let row = row?;
        let name = row.file_name();
        let Some(name) = name.to_str().and_then(|n| n.strip_suffix(".audio")) else {
            continue;
        };
        if name.len() != 64
            || !name.bytes().all(|b| b.is_ascii_hexdigit())
            || !row.file_type()?.is_file()
        {
            continue;
        }
        let meta = row.metadata()?;
        entries.push((meta.modified()?, meta.len(), row.path()));
    }
    entries.sort_by_key(|entry| std::cmp::Reverse(entry.0));
    let mut used = 0;
    for (time, size, path) in entries {
        if size == 0 || size > budget - used || time.elapsed().map_or(true, |v| v.as_secs() >= TTL)
        {
            fs::remove_file(path)?;
        } else {
            used += size;
        }
    }
    Ok(used)
}

#[derive(serde::Serialize)]
pub struct Status {
    enabled: bool,
    bytes: u64,
}
fn configure(dir: &Path, action: &str) -> std::io::Result<Status> {
    if !dir.exists() && action != "enable" {
        return Ok(Status {
            enabled: false,
            bytes: 0,
        });
    }
    fs::create_dir_all(dir)?;
    if fs::symlink_metadata(dir)?.file_type().is_symlink() {
        return Err(std::io::ErrorKind::PermissionDenied.into());
    }
    let flag = dir.join("enabled");
    if action == "enable" && !flag.exists() {
        fs::File::create_new(&flag)?;
    }
    if action == "disable" && flag.exists() {
        fs::remove_file(&flag)?;
    }
    let enabled = flag.is_file();
    let bytes = prune(
        dir,
        if action == "clear" || !enabled {
            0
        } else {
            LIMIT
        },
    )?;
    Ok(Status { enabled, bytes })
}

#[tauri::command]
pub async fn music_cache(app: tauri::AppHandle, action: String) -> Result<Status, String> {
    if !matches!(action.as_str(), "status" | "enable" | "disable" | "clear") {
        return Err("[unsupported] 无效缓存操作".into());
    }
    let dir = directory(&app).ok_or("[storage] 缓存目录不可用")?;
    tokio::task::spawn_blocking(move || {
        let _guard = DISK.blocking_lock();
        if matches!(action.as_str(), "disable" | "clear") {
            GENERATION.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        }
        configure(&dir, &action)
    })
    .await
    .map_err(|_| "[storage] 缓存任务失败")?
    .map_err(|_| "[storage] 缓存操作失败，请检查磁盘空间和目录权限".into())
}
static GENERATION: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
pub(super) struct Capture {
    path: PathBuf,
    size: u64,
    data: Vec<u8>,
    generation: u64,
    permit: Option<tokio::sync::SemaphorePermit<'static>>,
}

impl Capture {
    pub(super) fn push(&mut self, bytes: &[u8]) {
        if self.data.len().saturating_add(bytes.len()) as u64 > self.size {
            self.size = 0;
            self.data.clear();
            self.data.shrink_to_fit();
            self.permit.take();
            return;
        }
        self.data.extend_from_slice(bytes);
        if self.size == 0 || self.data.len() as u64 != self.size {
            return;
        }
        let path = self.path.clone();
        let data = std::mem::take(&mut self.data);
        let generation = self.generation;
        self.size = 0;
        let Some(permit) = self.permit.take() else {
            return;
        };
        tokio::task::spawn_blocking(move || {
            let _permit = permit;
            let _guard = DISK.blocking_lock();
            let Some(dir) = path.parent() else { return };
            if GENERATION.load(std::sync::atomic::Ordering::SeqCst) != generation
                || !dir.join("enabled").is_file()
            {
                return;
            }
            if prune(dir, LIMIT - data.len() as u64).is_err() {
                return;
            }
            use std::io::Write;
            if let Ok(mut file) = fs::File::create_new(&path) {
                if file.write_all(&data).is_err() {
                    drop(file);
                    let _ = fs::remove_file(path);
                }
            }
        });
    }
}

pub(super) enum Entry {
    Hit(Vec<u8>),
    Miss(Capture),
}
pub(super) async fn lookup(
    scope: &Scope,
    source: &str,
    response: &reqwest::Response,
) -> Option<Entry> {
    let size = response.content_length()?;
    if size == 0 || size > ENTRY {
        return None;
    }
    let headers = response.headers();
    let ttl = lifetime(headers)?;
    let tag = headers.get("etag")?.to_str().ok()?;
    if !tag.starts_with('"') || !tag.ends_with('"') || tag.len() < 3 {
        return None;
    }
    let mime = headers.get("content-type")?.to_str().ok()?;
    if !mime.starts_with("audio/") {
        return None;
    }
    let range = if response.status() == 206 {
        headers.get("content-range")?.to_str().ok()?
    } else {
        ""
    };
    let identity = (
        source,
        &scope.revision,
        response.url().as_str(),
        tag,
        range,
        mime,
        size,
    );
    let key = Sha256::digest(serde_json::to_vec(&identity).ok()?);
    let path = scope.dir.join(format!("{key:x}.audio"));
    // 先无信号量检查磁盘命中，避免 2 个在途未缓存流阻塞已缓存音频的读取。
    let hit_check = path.clone();
    if let Ok(Some(hit)) = tokio::task::spawn_blocking(move || {
        let _guard = DISK.blocking_lock();
        let dir = hit_check.parent()?;
        if !dir.join("enabled").is_file()
            || fs::symlink_metadata(dir).ok()?.file_type().is_symlink()
        {
            return None;
        }
        let meta = fs::symlink_metadata(&hit_check).ok()?;
        if !meta.is_file() {
            return None;
        }
        if meta.len() == size
            && SystemTime::now()
                .duration_since(meta.modified().ok()?)
                .ok()?
                < Duration::from_secs(ttl)
        {
            let data = fs::read(&hit_check).ok()?;
            if data.len() as u64 == size {
                return Some(data);
            }
        }
        fs::remove_file(&hit_check).ok()?;
        None
    })
    .await
    {
        return Some(Entry::Hit(hit));
    }
    let permit = WRITERS.try_acquire().ok()?;
    tokio::task::spawn_blocking(move || {
        let _guard = DISK.blocking_lock();
        let dir = path.parent()?;
        if !dir.join("enabled").is_file()
            || fs::symlink_metadata(dir).ok()?.file_type().is_symlink()
        {
            return None;
        }
        Some(Entry::Miss(Capture {
            path,
            size,
            data: Vec::new(),
            generation: GENERATION.load(std::sync::atomic::Ordering::SeqCst),
            permit: Some(permit),
        }))
    })
    .await
    .ok()?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn restrictive_headers_and_clear_are_respected() {
        let mut headers = reqwest::header::HeaderMap::new();
        for value in [
            "private, max-age=60",
            "public, max-age=60, no-store",
            "public, no-cache",
            "public, max-age=0",
            "public",
        ] {
            headers.insert("cache-control", value.parse().unwrap());
            assert!(lifetime(&headers).is_none());
        }
        headers.insert("cache-control", "public, max-age=60".parse().unwrap());
        assert_eq!(lifetime(&headers), Some(60));
        let dir = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        assert!(configure(&dir, "enable").unwrap().enabled);
        fs::write(dir.join("a".repeat(64) + ".audio"), b"abc").unwrap();
        assert_eq!(configure(&dir, "status").unwrap().bytes, 3);
        assert_eq!(configure(&dir, "clear").unwrap().bytes, 0);
        assert!(!configure(&dir, "disable").unwrap().enabled);
        fs::remove_dir(dir).unwrap();
    }

    #[test]
    fn cache_hit_does_not_block_when_writer_permits_are_exhausted() {
        use std::io::{Read, Write};
        tauri::async_runtime::block_on(async {
            let dir = std::env::temp_dir().join(format!("wb-cache-hit-{}", uuid::Uuid::new_v4()));
            configure(&dir, "enable").unwrap();
            let payload = b"synthetic-audio-bytes-0123456789";
            let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
            let addr = listener.local_addr().unwrap();
            let server = std::thread::spawn(move || {
                for _ in 0..2 {
                    let (mut socket, _) = listener.accept().unwrap();
                    let mut req = [0u8; 1024];
                    let _ = socket.read(&mut req);
                    write!(
                        socket,
                        "HTTP/1.1 200 OK\r\nContent-Type: audio/mpeg\r\nCache-Control: public, max-age=300\r\nETag: \"v1\"\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                        payload.len()
                    )
                    .unwrap();
                    socket.write_all(payload).unwrap();
                }
            });
            let url = format!("http://{addr}/track.mp3");
            let scope = Scope {
                dir: dir.clone(),
                revision: "rev-1".into(),
            };
            let client = reqwest::Client::new();
            let resp1 = client.get(&url).send().await.unwrap();
            match lookup(&scope, "netease", &resp1).await.unwrap() {
                Entry::Miss(mut cap) => {
                    cap.push(payload);
                }
                Entry::Hit(_) => panic!("first lookup must miss"),
            }
            tokio::time::sleep(Duration::from_millis(120)).await;
            // 耗尽全部写信号量，命中路径仍应直接返回 Entry::Hit
            let _p1 = WRITERS.try_acquire().unwrap();
            let _p2 = WRITERS.try_acquire().unwrap();
            assert!(WRITERS.try_acquire().is_err());
            let resp2 = client.get(&url).send().await.unwrap();
            match lookup(&scope, "netease", &resp2).await.unwrap() {
                Entry::Hit(bytes) => assert_eq!(bytes, payload),
                Entry::Miss(_) => panic!("second lookup must hit cache"),
            }
            server.join().unwrap();
            let _ = fs::remove_dir_all(&dir);
        });
    }
}
