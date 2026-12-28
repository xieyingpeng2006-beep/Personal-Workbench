//! The official website owns its login/session. No cookies, page contents or tokens are extracted.
use serde::Deserialize;
use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex as SyncMutex,
    },
    time::{Duration, Instant},
};
use tauri::webview::{DownloadEvent, NewWindowFeatures, NewWindowResponse};
use tauri::{
    AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, Url, Webview, WebviewBuilder,
    WebviewUrl, WebviewWindowBuilder,
};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;
use tokio::io::AsyncReadExt;
use tokio::sync::Mutex;
pub const LABEL: &str = "deepseek-web-chat";
#[cfg(target_os = "macos")]
const WEB_DATA_STORE: [u8; 16] = *b"hourchord-chat01";
const DOWNLOAD_LABEL: &str = "deepseek-web-download-";
const ARCHIVE_LIMIT: u64 = 128 * 1024 * 1024;
#[derive(Default)]
pub struct ChatWeb {
    active: Mutex<Option<String>>,
    downloads: SyncMutex<HashMap<PathBuf, Instant>>,
    archives: SyncMutex<HashMap<String, PathBuf>>,
}

pub fn owns_webview(label: &str) -> bool {
    label == LABEL || label.starts_with(DOWNLOAD_LABEL)
}
#[derive(Deserialize)]
pub struct Bounds {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}
fn allowed(url: &tauri::Url) -> bool {
    secure_https(url)
        && url
            .host_str()
            .is_some_and(|h| h == "deepseek.com" || h.ends_with(".deepseek.com"))
}
fn secure_https(url: &Url) -> bool {
    url.scheme() == "https"
        && url.port_or_known_default() == Some(443)
        && url.username().is_empty()
        && url.password().is_none()
}
fn allowed_blob(url: &Url) -> bool {
    url.scheme() == "blob" && Url::parse(url.path()).is_ok_and(|origin| allowed(&origin))
}
fn export_link(url: &Url) -> bool {
    if !secure_https(url) {
        return false;
    }
    let Some(host) = url.host_str() else {
        return false;
    };
    let bare = host.trim_matches(['[', ']']);
    if let Ok(ip) = bare.parse::<std::net::IpAddr>() {
        if !crate::public_web::public_ip(ip) {
            return false;
        }
    } else {
        let lower = bare.trim_end_matches('.').to_ascii_lowercase();
        if !lower.contains('.')
            || lower == "localhost"
            || [".local", ".localhost", ".internal", ".home.arpa"]
                .iter()
                .any(|tail| lower.ends_with(tail))
        {
            return false;
        }
    }
    url.path().to_ascii_lowercase().ends_with(".zip")
        || url.query_pairs().any(|(key, value)| {
            matches!(key.as_ref(), "filename" | "response-content-disposition")
                && value.to_ascii_lowercase().contains("deepseek_data")
                && value.to_ascii_lowercase().contains(".zip")
        })
}
fn page_navigation(url: &Url) -> bool {
    allowed(url) || allowed_blob(url)
}
fn download_allowed(url: &Url) -> bool {
    page_navigation(url) || export_link(url)
}

fn download_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let path = app
        .path()
        .app_local_data_dir()
        .map_err(|_| "无法访问工作台数据目录")?
        .join("deepseek-web-downloads");
    std::fs::create_dir_all(&path).map_err(|_| "无法创建工作台下载文件夹")?;
    Ok(path)
}
fn download_name(destination: &Path) -> String {
    let raw = destination
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or("DeepSeek 下载");
    let trimmed = raw.trim_matches(|c| c == ' ' || c == '.');
    let path = Path::new(trimmed);
    // Preserve the extension when shortening a display name.
    let clean = |value: &str, limit: usize| {
        value
            .chars()
            .take(limit)
            .map(|ch| {
                if ch.is_control()
                    || matches!(ch, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|')
                {
                    '_'
                } else {
                    ch
                }
            })
            .collect::<String>()
    };
    let stem = clean(
        path.file_stem()
            .and_then(|value| value.to_str())
            .unwrap_or("DeepSeek 下载"),
        96,
    );
    let system_name = stem.split('.').next().unwrap_or("").to_ascii_uppercase();
    let stem = if matches!(system_name.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        || system_name.starts_with("COM") && system_name.len() == 4
        || system_name.starts_with("LPT") && system_name.len() == 4
    {
        format!("DeepSeek-{stem}")
    } else {
        stem
    };
    match path.extension().and_then(|value| value.to_str()) {
        Some(ext) => format!("{stem}.{}", clean(ext, 12)),
        None => stem,
    }
}
fn reserve_destination(app: &AppHandle, filename: &str) -> Result<PathBuf, String> {
    let dir = download_dir(app)?;
    let state = app.state::<ChatWeb>();
    let mut pending = state.downloads.lock().map_err(|_| "无法准备下载路径")?;
    let now = Instant::now();
    pending.retain(|_, started| now.duration_since(*started) < Duration::from_secs(3600));
    let mut path = dir.join(filename);
    if path.exists() || pending.contains_key(&path) {
        let name = Path::new(filename);
        let stem = name
            .file_stem()
            .and_then(|x| x.to_str())
            .unwrap_or("DeepSeek");
        let extension = name
            .extension()
            .and_then(|x| x.to_str())
            .map(|ext| format!(".{ext}"))
            .unwrap_or_default();
        let id = uuid::Uuid::new_v4().simple().to_string();
        path = dir.join(format!("{stem}-{}{extension}", &id[..12]));
    }
    pending.insert(path.clone(), now);
    Ok(path)
}
fn is_deepseek_archive(name: &str) -> bool {
    let name = name.to_ascii_lowercase();
    name.starts_with("deepseek_data") && name.ends_with(".zip")
}
fn handle_download(webview: Webview, event: DownloadEvent<'_>) -> bool {
    let app = webview.app_handle();
    let notify = |message: &str| {
        let _ = app.emit_to("main", "agent-web-download", message);
    };
    match event {
        DownloadEvent::Requested { url, destination } => {
            let name = download_name(destination);
            if !(download_allowed(&url) || secure_https(&url) && is_deepseek_archive(&name)) {
                notify("无法确认官网文件的下载来源。");
                return false;
            }
            match reserve_destination(app, &name) {
                Ok(path) => {
                    *destination = path;
                    notify("正在下载官网文件…");
                }
                Err(message) => {
                    notify(&message);
                    return false;
                }
            }
        }
        DownloadEvent::Finished { path, success, .. } => {
            let state = app.state::<ChatWeb>();
            let managed = path.as_ref().is_some_and(|path| {
                state
                    .downloads
                    .lock()
                    .is_ok_and(|mut pending| pending.remove(path).is_some())
            });
            if success {
                let name = path
                    .as_deref()
                    .and_then(Path::file_name)
                    .and_then(|name| name.to_str())
                    .unwrap_or("官网文件");
                if managed && is_deepseek_archive(name) {
                    if let (Some(path), Ok(mut archives)) = (path.as_ref(), state.archives.lock()) {
                        archives.insert(uuid::Uuid::new_v4().to_string(), path.clone());
                        drop(archives);
                        let _ = app.emit_to("main", "agent-web-archive-ready", ());
                        return true;
                    }
                }
                notify(&format!("已下载到工作台：{name}"));
            } else {
                notify("官网下载未完成，可以在官网重试。");
            }
        }
        _ => {}
    }
    true
}

fn download_popup(
    app: &AppHandle,
    url: Url,
    features: NewWindowFeatures,
) -> NewWindowResponse<tauri::Wry> {
    if url.as_str() != "about:blank" && !download_allowed(&url) {
        return NewWindowResponse::Deny;
    }
    let started = Arc::new(AtomicBool::new(false));
    let flag = started.clone();
    let label = format!("{DOWNLOAD_LABEL}{}", uuid::Uuid::new_v4());
    let popup = WebviewWindowBuilder::new(
        app,
        label,
        WebviewUrl::External("about:blank".parse().expect("constant URL")),
    )
    .window_features(features)
    .visible(false)
    .on_navigation(|url| url.as_str() == "about:blank" || page_navigation(url))
    .on_new_window(|_, _| NewWindowResponse::Deny)
    .on_download(move |webview, event| {
        let finished = matches!(event, DownloadEvent::Finished { .. });
        let accepted = handle_download(webview.clone(), event);
        flag.store(accepted, Ordering::Relaxed);
        if finished || !accepted {
            let window = webview.window();
            let _ = webview.run_on_main_thread(move || {
                let _ = window.close();
            });
        }
        accepted
    });
    #[cfg(target_os = "macos")]
    let popup = popup.data_store_identifier(WEB_DATA_STORE);
    let Ok(window) = popup.build() else {
        return NewWindowResponse::Deny;
    };
    let idle = window.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_secs(60)).await;
        if !started.load(Ordering::Relaxed) {
            let _ = idle.close();
        }
    });
    NewWindowResponse::Create { window }
}
pub(crate) fn main_only(webview: &Webview) -> Result<(), String> {
    if webview.label() != "main" {
        return Err("仅主界面可以管理 Chat".into());
    }
    Ok(())
}
impl Bounds {
    pub(crate) fn geometry(
        self,
        webview: &Webview,
    ) -> Result<(PhysicalPosition<f64>, PhysicalSize<f64>), String> {
        let size = webview.window().inner_size().map_err(|e| e.to_string())?;
        let bounds = self;
        if ![bounds.x, bounds.y, bounds.width, bounds.height]
            .iter()
            .all(|v| v.is_finite())
            || bounds.x < 0.0
            || bounds.y < 0.0
            || bounds.width < 100.0
            || bounds.height < 100.0
            || bounds.x + bounds.width > size.width as f64 + 2.0
            || bounds.y + bounds.height > size.height as f64 + 2.0
        {
            return Err("网页显示区域无效".into());
        }
        Ok((
            PhysicalPosition::new(bounds.x, bounds.y),
            PhysicalSize::new(bounds.width, bounds.height),
        ))
    }
}
#[tauri::command]
pub async fn agent_web_show(webview: Webview, owner: String, bounds: Bounds) -> Result<(), String> {
    main_only(&webview)?;
    if owner.len() > 100 || owner.is_empty() {
        return Err("无效会话".into());
    }
    let (position, size) = bounds.geometry(&webview)?;
    let window = webview.window();
    let app = webview.app_handle();
    let state = app.state::<ChatWeb>();
    let mut active = state.active.lock().await;
    let child = if let Some(child) = app.get_webview(LABEL) {
        child
    } else {
        let opener = app.clone();
        let builder = WebviewBuilder::new(
            LABEL,
            WebviewUrl::External("https://chat.deepseek.com/".parse().expect("constant URL")),
        )
        .disable_drag_drop_handler()
        .on_navigation(page_navigation)
        .on_new_window(move |url, features| download_popup(&opener, url, features))
        .on_download(handle_download);
        #[cfg(target_os = "macos")]
        let builder = builder.data_store_identifier(WEB_DATA_STORE);
        #[cfg(not(target_os = "macos"))]
        let builder = {
            let profile = app.path().app_local_data_dir().map_err(|e| e.to_string())?
                .join("deepseek-web-profile");
            std::fs::create_dir_all(&profile).map_err(|e| e.to_string())?;
            builder.data_directory(profile)
        };
        // Async command runs off the UI thread; add_child dispatches creation to it.
        window
            .add_child(builder, position, size)
            .map_err(|e| format!("官方网页打开失败：{e}"))?
    };
    child.set_position(position).map_err(|e| e.to_string())?;
    child.set_size(size).map_err(|e| e.to_string())?;
    child.show().map_err(|e| e.to_string())?;
    *active = Some(owner);
    Ok(())
}
#[tauri::command]
pub async fn agent_web_hide(webview: Webview, owner: String) -> Result<(), String> {
    main_only(&webview)?;
    let state = webview.state::<ChatWeb>();
    let mut active = state.active.lock().await;
    if active.as_deref() == Some(&owner) {
        if let Some(child) = webview.app_handle().get_webview(LABEL) {
            child.hide().map_err(|e| e.to_string())?;
        }
        *active = None;
    }
    Ok(())
}
#[tauri::command]
pub async fn agent_web_reload(webview: Webview) -> Result<(), String> {
    main_only(&webview)?;
    if let Some(child) = webview.app_handle().get_webview(LABEL) {
        child.reload().map_err(|e| e.to_string())?;
    }
    Ok(())
}
#[tauri::command]
pub async fn agent_web_open_downloads(webview: Webview) -> Result<(), String> {
    main_only(&webview)?;
    let app = webview.app_handle();
    let path = download_dir(app)?;
    app.opener()
        .open_path(path.to_string_lossy(), None::<String>)
        .map_err(|_| "无法打开工作台下载文件夹".into())
}

#[tauri::command]
pub async fn agent_web_pick_archive(
    webview: Webview,
    filename: tauri::ipc::Channel<String>,
) -> Result<tauri::ipc::Response, String> {
    main_only(&webview)?;
    let directory = download_dir(webview.app_handle())?;
    let window = webview.window();
    let picker = webview
        .app_handle()
        .dialog()
        .file()
        .set_title("选择 DeepSeek 官网导出 ZIP")
        .set_parent(&window)
        .set_directory(directory)
        .add_filter("ZIP 文件", &["zip"]);
    let selected = tauri::async_runtime::spawn_blocking(move || picker.blocking_pick_file())
        .await
        .map_err(|_| "无法打开 ZIP 文件选择器")?;
    let Some(selected) = selected else {
        return Ok(tauri::ipc::Response::new(Vec::<u8>::new()));
    };
    let path = selected.into_path().map_err(|_| "无法读取所选文件")?;
    if !path
        .extension()
        .is_some_and(|ext| ext.eq_ignore_ascii_case("zip"))
    {
        return Err("请选择 ZIP 文件".into());
    }
    let data = read_archive_bytes(&path).await?;
    if data.is_empty() {
        return Err("所选 ZIP 文件为空".into());
    }
    let name = path.file_name().ok_or("无法读取所选文件名")?;
    filename
        .send(name.to_string_lossy().into_owned())
        .map_err(|_| "无法返回所选文件名")?;
    Ok(tauri::ipc::Response::new(data))
}

#[tauri::command]
pub fn agent_web_pending_archives(webview: Webview) -> Result<Vec<String>, String> {
    main_only(&webview)?;
    let state = webview.state::<ChatWeb>();
    let archives = state
        .archives
        .lock()
        .map_err(|_| "无法读取待导入的官网 ZIP")?;
    Ok(archives.keys().cloned().collect())
}

#[tauri::command]
pub async fn agent_web_read_archive(
    webview: Webview,
    id: String,
) -> Result<tauri::ipc::Response, String> {
    main_only(&webview)?;
    let app = webview.app_handle();
    let path = app
        .state::<ChatWeb>()
        .archives
        .lock()
        .map_err(|_| "无法读取待导入的官网 ZIP")?
        .get(&id)
        .cloned()
        .ok_or("该官网下载已处理或不存在")?;
    let canonical = tokio::fs::canonicalize(&path)
        .await
        .map_err(|_| "官网下载文件已移动或删除")?;
    let directory = tokio::fs::canonicalize(download_dir(app)?)
        .await
        .map_err(|_| "无法读取工作台下载目录")?;
    if canonical.parent() != Some(directory.as_path()) {
        return Err("官网下载文件位于工作台下载目录之外".into());
    }
    read_archive_bytes(&canonical)
        .await
        .map(tauri::ipc::Response::new)
}

async fn read_archive_bytes(path: &Path) -> Result<Vec<u8>, String> {
    let file = tokio::fs::File::open(path)
        .await
        .map_err(|_| "无法读取 ZIP 文件")?;
    let metadata = file.metadata().await.map_err(|_| "无法读取 ZIP 文件信息")?;
    if !metadata.is_file() {
        return Err("请选择 ZIP 文件".into());
    }
    let bytes = metadata.len();
    if bytes > ARCHIVE_LIMIT {
        return Err("导出 ZIP 的大小不得超过 128 MiB".into());
    }
    let mut data = Vec::with_capacity(bytes as usize);
    file.take(ARCHIVE_LIMIT + 1)
        .read_to_end(&mut data)
        .await
        .map_err(|_| "无法读取 ZIP 文件")?;
    if data.len() as u64 > ARCHIVE_LIMIT {
        return Err("导出 ZIP 的大小不得超过 128 MiB".into());
    }
    Ok(data)
}

#[tauri::command]
pub fn agent_web_finish_archive(webview: Webview, id: String) -> Result<(), String> {
    main_only(&webview)?;
    let state = webview.state::<ChatWeb>();
    state
        .archives
        .lock()
        .map_err(|_| "无法更新导入状态")?
        .remove(&id);
    Ok(())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_official_https_navigation() {
        for url in [
            "https://chat.deepseek.com/",
            "https://accounts.deepseek.com/login",
        ] {
            assert!(allowed(&url.parse().unwrap()));
        }
        for url in [
            "https://deepseek.com.evil.test/",
            "http://chat.deepseek.com/",
            "file:///C:/Windows",
            "https://user@chat.deepseek.com/",
            "https://chat.deepseek.com:8443/",
        ] {
            assert!(!allowed(&url.parse().unwrap()));
        }
    }

    #[test]
    fn accepts_official_blobs_and_https_export_links() {
        for value in [
            "blob:https://chat.deepseek.com/123",
            "https://cdn.deepseek.com/deepseek_data-test.zip",
            "https://storage.example/archive?response-content-disposition=attachment%3Bfilename%3Ddeepseek_data-test.zip",
        ] {
            assert!(download_allowed(&Url::parse(value).unwrap()));
        }
        for value in [
            "blob:https://chat.deepseek.com.evil.test/123",
            "http://storage.example/archive.zip",
            "https://storage.example/other",
            "https://127.0.0.1/deepseek_data-test.zip",
            "https://internal.local/deepseek_data-test.zip",
            "file:///C:/archive.zip",
        ] {
            assert!(!download_allowed(&Url::parse(value).unwrap()));
        }
        assert!(!page_navigation(&Url::parse("https://attacker.example/login.zip").unwrap()));
        assert!(page_navigation(&Url::parse("https://chat.deepseek.com/").unwrap()));
        assert!(page_navigation(&Url::parse("blob:https://chat.deepseek.com/123").unwrap()));
    }

    #[test]
    fn removes_path_components_and_preserves_zip_extension() {
        assert_eq!(
            download_name(Path::new("outer/deepseek_data-文件.zip")),
            "deepseek_data-文件.zip"
        );
        assert_eq!(download_name(Path::new("CON.zip")), "DeepSeek-CON.zip");
        assert!(download_name(Path::new(&format!("{}.zip", "档".repeat(140)))).ends_with(".zip"));
    }
}
