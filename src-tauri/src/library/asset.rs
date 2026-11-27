use super::scan::{canonical, io_error};
use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    sync::Mutex,
};
use tauri::{
    http::{Request, Response, StatusCode},
    Manager,
};
use tokio::io::{AsyncReadExt, AsyncSeekExt};

type Grants = HashMap<(String, String, &'static str), PathBuf>;
#[derive(Default)]
pub struct AssetGrants(Mutex<Grants>);
impl AssetGrants {
    pub fn background_paths(&self) -> Result<Vec<PathBuf>, String> {
        Ok(self
            .0
            .lock()
            .map_err(|_| "背景授权状态不可用")?
            .iter()
            .filter(|((_, _, kind), _)| *kind == "background")
            .map(|(_, path)| path.clone())
            .collect())
    }
    pub fn allow(&self, window: &str, id: &str, path: PathBuf) -> Result<(), String> {
        self.allow_kind(window, id, "audio", path)
    }
    pub fn allow_cover(&self, window: &str, id: &str, path: PathBuf) -> Result<(), String> {
        self.allow_kind(window, id, "cover", path)
    }
    #[cfg(any(target_os = "macos", test))]
    pub fn allow_compatible_audio(&self, window: &str, id: &str, path: PathBuf) -> Result<(), String> {
        let mut grants = self.0.lock().map_err(|_| "[service] 音频授权状态不可用")?;
        grants.retain(|(owner, _, kind), _| owner != window || *kind != "compatible-audio");
        grants.insert((window.to_owned(), id.to_owned(), "compatible-audio"), path);
        Ok(())
    }
    pub fn background(
        &self,
        window: &str,
        slot: &str,
        path: Option<PathBuf>,
    ) -> Result<(), String> {
        let mut grants = self.0.lock().map_err(|_| "背景授权状态不可用")?;
        let key = (window.to_string(), slot.to_string(), "background");
        if let Some(path) = path {
            grants.insert(key, path);
        } else {
            grants.remove(&key);
        }
        Ok(())
    }
    fn allow_kind(
        &self,
        window: &str,
        id: &str,
        kind: &'static str,
        path: PathBuf,
    ) -> Result<(), String> {
        self.0
            .lock()
            .map_err(|_| "[service] 音频授权状态不可用")?
            .insert((window.to_string(), id.to_string(), kind), path);
        Ok(())
    }
    pub fn revoke(&self, id: &str) -> Result<(), String> {
        self.0
            .lock()
            .map_err(|_| "[service] 音频授权状态不可用")?
            .retain(|(_, track, kind), _| track != id || *kind == "background");
        Ok(())
    }
    fn permits(&self, window: &str, path: &Path) -> bool {
        self.granted_path(window, path).is_some()
    }
    fn granted_path(&self, window: &str, path: &Path) -> Option<PathBuf> {
        self.0
            .lock()
            .ok()?
            .iter()
            .find_map(|((owner, _, _), granted)| {
                // convert_file_src uses dunce::simplified on Windows (removes \\?\).
                // Match only that exact URL spelling or the stored canonical path;
                // keep the canonical spelling for scope and filesystem checks.
                (owner == window && (granted == path || dunce::simplified(granted) == path))
                    .then(|| granted.clone())
            })
    }
}

pub fn readable(path: &str) -> Result<PathBuf, String> {
    let (resolved, key) = canonical(Path::new(path))?;
    if key != path || !std::fs::metadata(&resolved).map_err(io_error)?.is_file() {
        return Err("[permission] 文件路径已改变，请重新扫描曲库".into());
    }
    std::fs::File::open(&resolved).map_err(io_error)?;
    Ok(resolved)
}

fn byte_range(header: &str, len: u64) -> Option<(u64, u64)> {
    let spec = header.strip_prefix("bytes=")?;
    if spec.contains(',') || len == 0 {
        return None;
    }
    let (start, end) = spec.split_once('-')?;
    if start.is_empty() {
        let suffix: u64 = end.parse().ok()?;
        if suffix == 0 {
            return None;
        }
        Some((len.saturating_sub(suffix), len - 1))
    } else {
        let start: u64 = start.parse().ok()?;
        let end = if end.is_empty() {
            len - 1
        } else {
            end.parse::<u64>().ok()?.min(len - 1)
        };
        if start >= len || start > end {
            None
        } else {
            Some((start, end))
        }
    }
}

fn mime(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_ascii_lowercase()
        .as_str()
    {
        "mp3" => "audio/mpeg",
        "flac" => "audio/flac",
        "wav" => "audio/wav",
        "m4a" => "audio/mp4",
        "aac" => "audio/aac",
        "ogg" | "opus" => "audio/ogg",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "mp4" => "video/mp4",
        _ => "application/octet-stream",
    }
}

fn empty(status: StatusCode, origin: &str) -> Response<Vec<u8>> {
    Response::builder()
        .status(status)
        .header("Access-Control-Allow-Origin", origin)
        .header("Cache-Control", "no-store")
        .body(Vec::new())
        .expect("valid static response")
}

pub async fn serve(
    request: Request<Vec<u8>>,
    grants: &AssetGrants,
    window: &str,
    origin: &str,
    scope_allows: impl Fn(&Path) -> bool,
) -> Response<Vec<u8>> {
    if request.method() != "GET" && request.method() != "HEAD" {
        return empty(StatusCode::METHOD_NOT_ALLOWED, origin);
    }
    if request
        .headers()
        .get("Origin")
        .is_some_and(|value| value != origin)
    {
        return empty(StatusCode::FORBIDDEN, origin);
    }
    let encoded = request.uri().path().strip_prefix('/').unwrap_or("");
    let Ok(decoded) = percent_encoding::percent_decode_str(encoded).decode_utf8() else {
        return empty(StatusCode::BAD_REQUEST, origin);
    };
    let path = Path::new(decoded.as_ref());
    if !path.is_absolute()
        || path
            .components()
            .any(|part| matches!(part, std::path::Component::ParentDir))
    {
        return empty(StatusCode::FORBIDDEN, origin);
    }
    // Require both the core scope and the revocable database-derived grant.
    // We never use forbid_file; it cannot be undone by allow_file in Tauri 2.12.
    let Some(granted) = grants.granted_path(window, path) else {
        return empty(StatusCode::FORBIDDEN, origin);
    };
    if !scope_allows(&granted) {
        return empty(StatusCode::FORBIDDEN, origin);
    }
    let resolved = match readable(granted.to_str().expect("registered UTF-8 path")) {
        Ok(path) => path,
        Err(error) => {
            return empty(
                if error.starts_with("[file_missing]") {
                    StatusCode::NOT_FOUND
                } else {
                    StatusCode::FORBIDDEN
                },
                origin,
            )
        }
    };
    let mut file = match tokio::fs::File::open(&resolved).await {
        Ok(file) => file,
        Err(_) => return empty(StatusCode::NOT_FOUND, origin),
    };
    let Ok(metadata) = file.metadata().await else {
        return empty(StatusCode::INTERNAL_SERVER_ERROR, origin);
    };
    let len = metadata.len();
    let range = request.headers().get("Range");
    let bounds = if let Some(range) = range {
        let Some((start, end)) = range.to_str().ok().and_then(|range| byte_range(range, len))
        else {
            let mut response = empty(StatusCode::RANGE_NOT_SATISFIABLE, origin);
            response.headers_mut().insert(
                "Content-Range",
                format!("bytes */{len}").parse().expect("numeric header"),
            );
            return response;
        };
        Some((start, end.min(start.saturating_add(1024 * 1024 - 1))))
    } else {
        None
    };
    let (start, count) = bounds.map_or((0, len), |(start, end)| (start, end - start + 1));
    // WebView media uses Range. A full-body request must not allocate an entire
    // multi-gigabyte track; preserve HTTP semantics by rejecting, never truncating 200.
    const MAX_FULL_BODY: u64 = 32 * 1024 * 1024;
    if request.method() != "HEAD" && count > MAX_FULL_BODY {
        let mut response = empty(StatusCode::PAYLOAD_TOO_LARGE, origin);
        response
            .headers_mut()
            .insert("Accept-Ranges", "bytes".parse().expect("static header"));
        return response;
    }
    static READS: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(4);
    let Ok(_permit) = READS.acquire().await else {
        return empty(StatusCode::SERVICE_UNAVAILABLE, origin);
    };
    let mut response = Response::builder()
        .status(if bounds.is_some() {
            StatusCode::PARTIAL_CONTENT
        } else {
            StatusCode::OK
        })
        .header("Access-Control-Allow-Origin", origin)
        .header(
            "Access-Control-Expose-Headers",
            "Content-Range, Accept-Ranges, Content-Length",
        )
        .header("Cache-Control", "no-store")
        .header("Accept-Ranges", "bytes")
        .header("Content-Type", mime(&resolved))
        .header("Content-Length", count);
    if let Some((start, end)) = bounds {
        response = response.header("Content-Range", format!("bytes {start}-{end}/{len}"));
    }
    let mut body = Vec::new();
    if request.method() != "HEAD"
        && (file.seek(std::io::SeekFrom::Start(start)).await.is_err()
            || file.take(count).read_to_end(&mut body).await.is_err()
            || body.len() as u64 != count)
    {
        return empty(StatusCode::INTERNAL_SERVER_ERROR, origin);
    }
    // Revocation during disk I/O must also discard the pending response.
    if !grants.permits(window, &resolved) {
        return empty(StatusCode::FORBIDDEN, origin);
    }
    response.body(body).expect("valid media response")
}

pub fn register(builder: tauri::Builder<tauri::Wry>) -> tauri::Builder<tauri::Wry> {
    builder.register_asynchronous_uri_scheme_protocol("asset", |context, request, responder| {
        let app = context.app_handle().clone();
        let label = context.webview_label().to_string();
        let origin = app
            .get_webview(&label)
            .and_then(|view| view.url().ok())
            .map(|url| asset_origin(&url))
            .unwrap_or_default();
        tauri::async_runtime::spawn(async move {
            let scope = app.asset_protocol_scope();
            let response = serve(
                request,
                &app.state::<super::LibraryState>().grants,
                &label,
                &origin,
                |path| scope.is_allowed(path),
            )
            .await;
            responder.respond(response);
        });
    })
}

fn asset_origin(url: &tauri::Url) -> String {
    // Tauri and WKWebView use this concrete origin for custom-protocol IPC.
    if url.scheme() == "tauri" && url.host_str() == Some("localhost")
        && url.port().is_none() && url.username().is_empty() && url.password().is_none()
    {
        return "tauri://localhost".into();
    }
    url.origin().ascii_serialization()
}

#[cfg(test)]
#[test]
fn asset_origin_matches_the_packaged_webview_and_dev_server() {
    for (url, expected) in [
        ("tauri://localhost/index.html", "tauri://localhost"),
        ("http://tauri.localhost/index.html", "http://tauri.localhost"),
        ("http://localhost:1420/", "http://localhost:1420"),
        ("tauri://elsewhere/index.html", "null"),
    ] {
        assert_eq!(asset_origin(&tauri::Url::parse(url).unwrap()), expected);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn large_media_requires_ranges_and_head_never_reads_the_body() {
        tauri::async_runtime::block_on(async {
            let folder = Folder::new();
            let path = folder.0.join("large.mp4");
            std::fs::File::create(&path)
                .unwrap()
                .set_len(64 * 1024 * 1024)
                .unwrap();
            let path = std::fs::canonicalize(path).unwrap();
            let grants = AssetGrants::default();
            grants.allow("main", "large", path.clone()).unwrap();
            assert_eq!(
                serve(request(&path, "GET", None), &grants, "main", "", |_| true)
                    .await
                    .status(),
                413
            );
            let head = serve(request(&path, "HEAD", None), &grants, "main", "", |_| true).await;
            assert_eq!(head.status(), 200);
            assert!(head.body().is_empty());
            assert_eq!(
                head.headers()["Content-Length"],
                (64 * 1024 * 1024).to_string()
            );
            let partial = serve(
                request(&path, "GET", Some("bytes=0-")),
                &grants,
                "main",
                "",
                |_| true,
            )
            .await;
            assert_eq!(partial.status(), 206);
            assert_eq!(partial.body().len(), 1024 * 1024);
        });
    }
    #[test]
    fn background_slots_replace_revoke_and_remain_independent_of_music_grants() {
        tauri::async_runtime::block_on(async {
            let folder = Folder::new();
            let first = folder.0.join("first.gif");
            let second = folder.0.join("second.mp4");
            std::fs::write(&first, b"gif").unwrap();
            std::fs::write(&second, b"video").unwrap();
            let first = std::fs::canonicalize(first).unwrap();
            let second = std::fs::canonicalize(second).unwrap();
            let grants = AssetGrants::default();
            grants
                .background("main", "app", Some(first.clone()))
                .unwrap();
            assert_eq!(
                serve(request(&first, "GET", None), &grants, "main", "", |_| true)
                    .await
                    .headers()["Content-Type"],
                "image/gif"
            );
            assert_eq!(
                serve(request(&first, "GET", None), &grants, "other", "", |_| true)
                    .await
                    .status(),
                403
            );
            grants
                .background("main", "app", Some(second.clone()))
                .unwrap();
            assert!(!grants.permits("main", &first));
            assert_eq!(
                serve(
                    request(&second, "GET", Some("bytes=1-3")),
                    &grants,
                    "main",
                    "",
                    |_| true
                )
                .await
                .body(),
                b"ide"
            );
            grants.revoke("app").unwrap();
            assert!(grants.permits("main", &second));
            grants.allow("main", "song", first.clone()).unwrap();
            grants.background("main", "app", None).unwrap();
            assert!(!grants.permits("main", &second));
            assert!(grants.permits("main", &first));
        });
    }

    #[test]
    fn audio_and_artwork_grants_are_independent_and_track_removal_revokes_both() {
        tauri::async_runtime::block_on(async {
            let folder = Folder::new();
            wav(&folder.0.join("song.wav"));
            std::fs::write(folder.0.join("cover.png"), b"image").unwrap();
            let audio = std::fs::canonicalize(folder.0.join("song.wav")).unwrap();
            let cover = std::fs::canonicalize(folder.0.join("cover.png")).unwrap();
            let grants = AssetGrants::default();
            grants.allow("main", "id", audio.clone()).unwrap();
            grants.allow_cover("main", "id", cover.clone()).unwrap();
            assert_eq!(
                serve(request(&audio, "GET", None), &grants, "main", "", |_| true)
                    .await
                    .status(),
                200
            );
            let response = serve(request(&cover, "GET", None), &grants, "main", "", |_| true).await;
            assert_eq!(response.status(), 200);
            assert_eq!(response.headers()["Content-Type"], "image/png");
            assert_eq!(
                serve(request(&cover, "GET", None), &grants, "other", "", |_| true)
                    .await
                    .status(),
                403
            );
            grants.revoke("id").unwrap();
            for path in [&audio, &cover] {
                assert_eq!(
                    serve(request(path, "GET", None), &grants, "main", "", |_| true)
                        .await
                        .status(),
                    403
                );
            }
        });
    }
    use crate::library::test_support::{wav, Folder};
    fn request(path: &Path, method: &str, range: Option<&str>) -> Request<Vec<u8>> {
        let encoded = percent_encoding::utf8_percent_encode(
            path.to_str().unwrap(),
            percent_encoding::NON_ALPHANUMERIC,
        );
        let mut request = Request::builder()
            .uri(format!("http://asset.localhost/{encoded}"))
            .method(method);
        if let Some(range) = range {
            request = request.header("Range", range);
        }
        request.body(Vec::new()).unwrap()
    }

    #[test]
    fn compatible_audio_ranges_follow_the_active_track_and_window_grant() {
        tauri::async_runtime::block_on(async {
            let folder = Folder::new();
            let first = folder.0.join("first.wav");
            let second = folder.0.join("second.wav");
            wav(&first);
            wav(&second);
            let first = std::fs::canonicalize(first).unwrap();
            let second = std::fs::canonicalize(second).unwrap();
            let grants = AssetGrants::default();
            grants.allow_compatible_audio("main", "one", first.clone()).unwrap();
            let response = serve(
                request(&first, "GET", Some("bytes=44-63")),
                &grants,
                "main",
                "",
                |_| true,
            ).await;
            assert_eq!(response.status(), 206);
            assert_eq!(response.headers()["Content-Type"], "audio/wav");
            assert_eq!(response.body().as_slice(), &std::fs::read(&first).unwrap()[44..64]);
            assert!(!grants.permits("other", &first));

            grants.allow_compatible_audio("main", "two", second.clone()).unwrap();
            assert!(!grants.permits("main", &first));
            assert!(grants.permits("main", &second));
            grants.revoke("two").unwrap();
            assert!(!grants.permits("main", &second));
        });
    }

    #[test]
    fn scoped_registered_audio_supports_get_head_ranges_and_seek() {
        tauri::async_runtime::block_on(async {
            let folder = Folder::new();
            wav(&folder.0.join("中文 空格.wav"));
            let path = std::fs::canonicalize(folder.0.join("中文 空格.wav")).unwrap();
            let bytes = std::fs::read(&path).unwrap();
            let grants = AssetGrants::default();
            grants.allow("main", "id", path.clone()).unwrap();
            let full = serve(
                request(&path, "GET", None),
                &grants,
                "main",
                "http://localhost:1420",
                |_| true,
            )
            .await;
            assert_eq!(full.status(), 200);
            assert_eq!(full.body(), &bytes);
            let partial = serve(
                request(&path, "GET", Some("bytes=100-199")),
                &grants,
                "main",
                "",
                |_| true,
            )
            .await;
            assert_eq!(partial.status(), 206);
            assert_eq!(partial.body(), &bytes[100..200]);
            assert_eq!(
                partial.headers()["Content-Range"],
                format!("bytes 100-199/{}", bytes.len())
            );
            let suffix = serve(
                request(&path, "GET", Some("bytes=-20")),
                &grants,
                "main",
                "",
                |_| true,
            )
            .await;
            assert_eq!(suffix.body(), &bytes[bytes.len() - 20..]);
            let head = serve(request(&path, "HEAD", None), &grants, "main", "", |_| true).await;
            assert_eq!(head.status(), 200);
            assert!(head.body().is_empty());
            assert_eq!(head.headers()["Content-Length"], bytes.len().to_string());
            let invalid = serve(
                request(&path, "GET", Some("bytes=999999-")),
                &grants,
                "main",
                "",
                |_| true,
            )
            .await;
            assert_eq!(invalid.status(), 416);
            assert_eq!(
                serve(
                    request(&path, "GET", Some("bytes=9-1")),
                    &grants,
                    "main",
                    "",
                    |_| true
                )
                .await
                .status(),
                416
            );
        });
    }

    #[test]
    fn unregistered_wrong_window_core_scope_and_cross_origin_requests_are_denied() {
        tauri::async_runtime::block_on(async {
            let folder = Folder::new();
            wav(&folder.0.join("song.wav"));
            let path = std::fs::canonicalize(folder.0.join("song.wav")).unwrap();
            let grants = AssetGrants::default();
            assert_eq!(
                serve(request(&path, "GET", None), &grants, "main", "", |_| true)
                    .await
                    .status(),
                403
            );
            grants.allow("main", "id", path.clone()).unwrap();
            assert_eq!(
                serve(request(&path, "GET", None), &grants, "other", "", |_| true)
                    .await
                    .status(),
                403
            );
            assert_eq!(
                serve(request(&path, "GET", None), &grants, "main", "", |_| false)
                    .await
                    .status(),
                403
            );
            let mut foreign = request(&path, "GET", None);
            foreign
                .headers_mut()
                .insert("Origin", "https://example.com".parse().unwrap());
            assert_eq!(
                serve(foreign, &grants, "main", "http://localhost:1420", |_| true)
                    .await
                    .status(),
                403
            );
            assert_eq!(
                serve(request(&path, "POST", None), &grants, "main", "", |_| true)
                    .await
                    .status(),
                405
            );
        });
    }

    #[test]
    fn revocation_denies_old_url_and_reimport_can_grant_same_path_again() {
        tauri::async_runtime::block_on(async {
            let folder = Folder::new();
            wav(&folder.0.join("song.wav"));
            let path = std::fs::canonicalize(folder.0.join("song.wav")).unwrap();
            let grants = AssetGrants::default();
            grants.allow("main", "old-id", path.clone()).unwrap();
            grants.revoke("old-id").unwrap();
            assert_eq!(
                serve(request(&path, "GET", None), &grants, "main", "", |_| true)
                    .await
                    .status(),
                403
            );
            grants.allow("main", "new-id", path.clone()).unwrap();
            assert_eq!(
                serve(
                    request(&path, "GET", Some("bytes=0-43")),
                    &grants,
                    "main",
                    "",
                    |_| true
                )
                .await
                .status(),
                206
            );
            std::fs::remove_file(&path).unwrap();
            assert_eq!(
                serve(request(&path, "GET", None), &grants, "main", "", |_| true)
                    .await
                    .status(),
                404
            );
        });
    }

    #[cfg(windows)]
    #[test]
    fn convert_file_src_simplified_windows_path_matches_canonical_grant() {
        tauri::async_runtime::block_on(async {
            let folder = Folder::new();
            wav(&folder.0.join("中文 空格.wav"));
            let canonical = std::fs::canonicalize(folder.0.join("中文 空格.wav")).unwrap();
            let simplified = dunce::simplified(&canonical);
            assert_ne!(canonical, simplified);
            let grants = AssetGrants::default();
            grants.allow("main", "id", canonical.clone()).unwrap();
            let response = serve(
                request(simplified, "GET", Some("bytes=0-43")),
                &grants,
                "main",
                "http://localhost:1420",
                |path| path == canonical,
            )
            .await;
            assert_eq!(response.status(), 206);
            assert_eq!(response.body().len(), 44);
            std::fs::remove_file(&canonical).unwrap();
            assert_eq!(
                serve(
                    request(simplified, "GET", None),
                    &grants,
                    "main",
                    "",
                    |_| true
                )
                .await
                .status(),
                404
            );
            grants.revoke("id").unwrap();
            assert_eq!(
                serve(
                    request(simplified, "GET", None),
                    &grants,
                    "main",
                    "",
                    |_| true
                )
                .await
                .status(),
                403
            );
        });
    }
}
