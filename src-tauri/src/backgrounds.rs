//! Native chooser is the only source of new paths. URLs/grants never enter the config.
use crate::{
    files,
    library::{asset, LibraryState},
};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    io::Read,
    path::{Path, PathBuf},
    time::{Duration, Instant, UNIX_EPOCH},
};
use tauri::Manager;
use tauri_plugin_dialog::DialogExt;

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Target {
    App,
    Player,
}
impl Target {
    fn slot(self) -> &'static str {
        match self {
            Self::App => "app",
            Self::Player => "player",
        }
    }
}
#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Image,
    Gif,
    Video,
}
#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
pub struct Entry {
    path: String,
    kind: Kind,
    bytes: u64,
    modified: u64,
    width: u32,
    height: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    motion_photo: Option<crate::motion_photo::Clip>,
}
#[derive(Deserialize, Serialize)]
struct Config {
    version: u8,
    app: Option<Entry>,
    player: Option<Entry>,
}
impl Default for Config {
    fn default() -> Self {
        Self {
            version: 1,
            app: None,
            player: None,
        }
    }
}
impl Config {
    fn get(&self, target: Target) -> &Option<Entry> {
        match target {
            Target::App => &self.app,
            Target::Player => &self.player,
        }
    }
    fn set(&mut self, target: Target, entry: Option<Entry>) {
        match target {
            Target::App => self.app = entry,
            Target::Player => self.player = entry,
        }
    }
}
struct Pending {
    owner: String,
    target: Target,
    entry: Entry,
    expires: Instant,
}
#[derive(Default)]
pub struct BackgroundState(tokio::sync::Mutex<HashMap<String, Pending>>);
#[derive(Serialize)]
pub struct Resource {
    entry: Entry,
    url: Option<String>,
    error: Option<String>,
}
#[derive(Serialize)]
pub struct Backgrounds {
    app: Option<Resource>,
    player: Option<Resource>,
}
#[derive(Serialize)]
pub struct Selection {
    token: String,
    entry: Entry,
    url: String,
}

fn dimensions(kind: Kind, width: u32, height: u32) -> Result<(), String> {
    let pixels = u64::from(width) * u64::from(height);
    let valid = width > 0
        && height > 0
        && match kind {
            Kind::Image => width <= 8192 && height <= 8192 && pixels <= 16_000_000,
            _ => width <= 1920 && height <= 1920 && pixels <= 2_073_600,
        };
    if valid {
        Ok(())
    } else {
        Err(
            "背景分辨率超限：静态图片最多1600万像素，动态背景最多1920×1080等量像素（支持竖屏）"
                .into(),
        )
    }
}
fn inspect(path: &Path) -> Result<Entry, String> {
    let path = std::fs::canonicalize(path).map_err(|e| format!("背景文件无法读取：{e}"))?;
    let path_text = path.to_str().ok_or("背景路径不是有效Unicode")?.to_string();
    let path = asset::readable(&path_text)?;
    let meta = std::fs::metadata(&path).map_err(|e| e.to_string())?;
    let ext = path
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    let (mut kind, limit) = match ext.as_str() {
        "jpg" | "jpeg" | "png" => (Kind::Image, 25 * 1024 * 1024),
        "gif" => (Kind::Gif, 16 * 1024 * 1024),
        "mp4" => (Kind::Video, 256 * 1024 * 1024),
        _ => return Err("只支持JPG、PNG、GIF和MP4背景".into()),
    };
    if meta.len() == 0 || meta.len() > limit {
        return Err("背景文件过大或为空：图片25MiB / GIF16MiB / MP4 256MiB".into());
    }
    let mut header = [0u8; 12];
    let read = std::fs::File::open(&path)
        .and_then(|mut f| f.read(&mut header))
        .map_err(|e| e.to_string())?;
    let (mut width, mut height) = match kind {
        Kind::Image => {
            if !(ext == "png" && header.starts_with(b"\x89PNG\r\n\x1a\n")
                || (ext == "jpg" || ext == "jpeg") && header.starts_with(b"\xff\xd8\xff"))
            {
                return Err("图片内容与扩展名不符".into());
            }
            image::image_dimensions(&path).map_err(|e| format!("图片格式无效：{e}"))?
        }
        Kind::Gif => {
            if read < 10 || !(header.starts_with(b"GIF87a") || header.starts_with(b"GIF89a")) {
                return Err("GIF格式无效".into());
            }
            (
                u32::from(u16::from_le_bytes([header[6], header[7]])),
                u32::from(u16::from_le_bytes([header[8], header[9]])),
            )
        }
        Kind::Video => {
            if read < 12 || &header[4..8] != b"ftyp" {
                return Err("MP4格式无效".into());
            }
            (0, 0)
        }
    };
    let motion_photo = if ext == "jpg" || ext == "jpeg" {
        crate::motion_photo::inspect(
            &mut std::fs::File::open(&path).map_err(|e| e.to_string())?,
            meta.len(),
        )?
    } else {
        None
    };
    if let Some(clip) = &motion_photo {
        kind = Kind::Video;
        (width, height) = crate::motion_photo::dimensions(
            &mut std::fs::File::open(&path).map_err(|e| e.to_string())?,
            clip,
        )?;
    }
    if kind != Kind::Video || motion_photo.is_some() {
        dimensions(kind, width, height)?;
    }
    let modified = meta
        .modified()
        .map_err(|e| e.to_string())?
        .duration_since(UNIX_EPOCH)
        .map_err(|e| e.to_string())?
        .as_millis()
        .try_into()
        .map_err(|_| "背景修改时间无效")?;
    Ok(Entry {
        path: path_text,
        kind,
        bytes: meta.len(),
        modified,
        width,
        height,
        motion_photo,
    })
}
fn unchanged(entry: &Entry) -> Result<(), String> {
    let current = inspect(Path::new(&entry.path))?;
    if current.path != entry.path
        || current.kind != entry.kind
        || current.bytes != entry.bytes
        || current.modified != entry.modified
        || current.motion_photo != entry.motion_photo
    {
        return Err("背景文件已改变，请重新选择".into());
    }
    dimensions(entry.kind, entry.width, entry.height)
}
fn load(path: &Path) -> Result<Config, String> {
    let Some(text) = files::read_optional(path)? else {
        return Ok(Config::default());
    };
    let config: Config =
        serde_json::from_str(&text).map_err(|e| format!("背景配置损坏，原文件已保留：{e}"))?;
    if config.version != 1 {
        return Err("不支持的背景配置版本，原文件已保留".into());
    }
    Ok(config)
}
fn save(path: &Path, target: Target, entry: Option<Entry>) -> Result<(), String> {
    let mut config = load(path)?;
    config.set(target, entry);
    files::atomic_write(
        path,
        &serde_json::to_vec(&config).map_err(|e| e.to_string())?,
    )
}
fn config_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let directory = app.path().app_config_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&directory).map_err(|e| e.to_string())?;
    Ok(directory.join("backgrounds.json"))
}
fn grant(
    window: &tauri::WebviewWindow,
    library: &LibraryState,
    slot: &str,
    entry: &Entry,
) -> Result<String, String> {
    let path = if let Some(clip) = &entry.motion_photo {
        crate::motion_photo::extract(
            Path::new(&entry.path),
            clip,
            &window
                .app_handle()
                .path()
                .app_cache_dir()
                .map_err(|e| e.to_string())?
                .join("background-motion"),
        )?
    } else {
        PathBuf::from(&entry.path)
    };
    window
        .asset_protocol_scope()
        .allow_file(&path)
        .map_err(|e| e.to_string())?;
    let url = window
        .convert_file_src(&path, None)
        .map_err(|e| e.to_string())?;
    library
        .grants
        .background(window.label(), slot, Some(path))?;
    prune_motion_cache(window.app_handle(), library);
    Ok(url)
}
fn prune_motion_cache(app: &tauri::AppHandle, library: &LibraryState) {
    if let Err(error) = try_prune_motion_cache(app, library) {
        eprintln!("背景视频缓存清理失败：{error}");
    }
}
fn try_prune_motion_cache(app: &tauri::AppHandle, library: &LibraryState) -> Result<(), String> {
    let directory = app
        .path()
        .app_cache_dir()
        .map_err(|e| e.to_string())?
        .join("background-motion");
    let active = library.grants.background_paths()?;
    crate::motion_photo::prune(&directory, &active)
}
fn resource(
    window: &tauri::WebviewWindow,
    library: &LibraryState,
    target: Target,
    entry: Option<Entry>,
) -> Option<Resource> {
    entry.map(|mut entry| {
        // Existing JPG preferences predate motion-photo support. Upgrade the
        // returned resource only when the original file is still unchanged.
        if entry.kind == Kind::Image && entry.motion_photo.is_none() {
            if let Ok(current) = inspect(Path::new(&entry.path)) {
                if current.motion_photo.is_some()
                    && current.bytes == entry.bytes
                    && current.modified == entry.modified
                {
                    entry = current;
                }
            }
        }
        let result = unchanged(&entry).and_then(|()| grant(window, library, target.slot(), &entry));
        match result {
            Ok(url) => Resource {
                entry,
                url: Some(url),
                error: None,
            },
            Err(error) => Resource {
                entry,
                url: None,
                error: Some(error),
            },
        }
    })
}
#[tauri::command]
pub async fn backgrounds_read(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
    state: tauri::State<'_, BackgroundState>,
    library: tauri::State<'_, LibraryState>,
) -> Result<Backgrounds, String> {
    let _guard = state.0.lock().await;
    let config = load(&config_path(&app)?)?;
    Ok(Backgrounds {
        app: resource(
            &window,
            &library,
            Target::App,
            config.get(Target::App).clone(),
        ),
        player: resource(
            &window,
            &library,
            Target::Player,
            config.get(Target::Player).clone(),
        ),
    })
}
#[tauri::command]
pub async fn backgrounds_pick(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
    state: tauri::State<'_, BackgroundState>,
    library: tauri::State<'_, LibraryState>,
    target: Target,
) -> Result<Option<Selection>, String> {
    let entry = tauri::async_runtime::spawn_blocking(move || {
        app.dialog()
            .file()
            .set_title("选择背景（JPG / PNG / GIF / MP4）")
            .add_filter("背景", &["jpg", "jpeg", "png", "gif", "mp4"])
            .blocking_pick_file()
            .map(|file| {
                file.into_path()
                    .map_err(|e| e.to_string())
                    .and_then(|path| inspect(&path))
            })
            .transpose()
    })
    .await
    .map_err(|e| e.to_string())??;
    let Some(entry) = entry else {
        return Ok(None);
    };
    let mut pending = state.0.lock().await;
    let expired: Vec<_> = pending
        .iter()
        .filter(|(_, p)| p.expires <= Instant::now())
        .map(|(key, p)| (key.clone(), p.owner.clone()))
        .collect();
    for (key, owner) in expired {
        library
            .grants
            .background(&owner, &format!("preview:{key}"), None)?;
        pending.remove(&key);
    }
    if pending.len() >= 16 {
        return Err("待保存背景过多，请关闭预览后重试".into());
    }
    let token = uuid::Uuid::new_v4().to_string();
    let url = grant(&window, &library, &format!("preview:{token}"), &entry)?;
    pending.insert(
        token.clone(),
        Pending {
            owner: window.label().into(),
            target,
            entry: entry.clone(),
            expires: Instant::now() + Duration::from_secs(900),
        },
    );
    Ok(Some(Selection { token, entry, url }))
}
#[tauri::command]
pub async fn backgrounds_commit(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, BackgroundState>,
    library: tauri::State<'_, LibraryState>,
    target: Target,
    token: String,
    width: u32,
    height: u32,
) -> Result<Resource, String> {
    let mut pending = state.0.lock().await;
    let selected = pending
        .get(&token)
        .filter(|p| p.owner == window.label() && p.target == target && p.expires > Instant::now())
        .ok_or("背景选择已过期，请重新选择")?;
    let mut entry = selected.entry.clone();
    dimensions(entry.kind, width, height)?;
    if entry.kind == Kind::Video {
        entry.width = width;
        entry.height = height;
    } else if entry.width != width || entry.height != height {
        return Err("图片尺寸校验不一致".into());
    }
    unchanged(&entry)?;
    save(
        &config_path(window.app_handle())?,
        target,
        Some(entry.clone()),
    )?;
    let url = grant(&window, &library, target.slot(), &entry)?;
    library
        .grants
        .background(window.label(), &format!("preview:{token}"), None)?;
    pending.remove(&token);
    Ok(Resource {
        entry,
        url: Some(url),
        error: None,
    })
}
#[tauri::command]
pub async fn backgrounds_reset(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
    state: tauri::State<'_, BackgroundState>,
    library: tauri::State<'_, LibraryState>,
    target: Target,
) -> Result<(), String> {
    let _guard = state.0.lock().await;
    save(&config_path(&app)?, target, None)?;
    library
        .grants
        .background(window.label(), target.slot(), None)?;
    prune_motion_cache(&app, &library);
    Ok(())
}
#[tauri::command]
pub async fn backgrounds_discard(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, BackgroundState>,
    library: tauri::State<'_, LibraryState>,
    token: String,
) -> Result<(), String> {
    let mut pending = state.0.lock().await;
    if pending
        .get(&token)
        .is_some_and(|p| p.owner == window.label())
    {
        library
            .grants
            .background(window.label(), &format!("preview:{token}"), None)?;
        pending.remove(&token);
        prune_motion_cache(window.app_handle(), &library);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    struct Folder(PathBuf);
    impl Folder {
        fn new() -> Self {
            let path =
                std::env::temp_dir().join(format!("wb-background-test-{}", uuid::Uuid::new_v4()));
            std::fs::create_dir(&path).unwrap();
            Self(path)
        }
    }
    impl Drop for Folder {
        fn drop(&mut self) {
            std::fs::remove_dir_all(&self.0).unwrap();
        }
    }
    fn picture(folder: &Folder) -> Entry {
        let path = folder.0.join("中文 背景.png");
        image::RgbImage::new(20, 10).save(&path).unwrap();
        inspect(&path).unwrap()
    }
    #[test]
    fn paths_survive_reopen_and_reset_preserves_other_target() {
        let folder = Folder::new();
        let entry = picture(&folder);
        let path = folder.0.join("backgrounds.json");
        save(&path, Target::App, Some(entry.clone())).unwrap();
        save(&path, Target::Player, Some(entry.clone())).unwrap();
        assert_eq!(load(&path).unwrap().get(Target::App), &Some(entry.clone()));
        save(&path, Target::App, None).unwrap();
        let reopened = load(&path).unwrap();
        assert!(reopened.app.is_none());
        assert_eq!(reopened.player, Some(entry));
        assert!(!std::fs::read_to_string(path).unwrap().contains("asset"));
    }
    #[test]
    fn corrupt_config_and_failed_save_preserve_original() {
        let folder = Folder::new();
        let path = folder.0.join("backgrounds.json");
        std::fs::write(&path, b"broken").unwrap();
        assert!(save(&path, Target::App, None).is_err());
        assert_eq!(std::fs::read(&path).unwrap(), b"broken");
        let config = Config::default();
        let text = serde_json::to_vec(&config).unwrap();
        std::fs::write(&path, &text).unwrap();
        assert!(save(
            &folder.0.join("missing").join("config.json"),
            Target::App,
            None
        )
        .is_err());
        assert_eq!(std::fs::read(path).unwrap(), text);
    }
    #[test]
    fn changed_missing_fake_and_oversized_files_are_rejected() {
        let folder = Folder::new();
        let entry = picture(&folder);
        unchanged(&entry).unwrap();
        std::fs::write(&entry.path, b"not png").unwrap();
        assert!(unchanged(&entry).is_err());
        std::fs::remove_file(&entry.path).unwrap();
        assert!(unchanged(&entry).is_err());
        let fake = folder.0.join("fake.mp4");
        std::fs::write(&fake, b"wrong file header").unwrap();
        assert!(inspect(&fake).is_err());
        let large = folder.0.join("large.gif");
        let file = std::fs::File::create(&large).unwrap();
        file.set_len(17 * 1024 * 1024).unwrap();
        assert!(inspect(&large).is_err());
    }
    #[test]
    fn dynamic_and_static_resolution_budgets_are_distinct() {
        assert!(dimensions(Kind::Image, 4000, 4000).is_ok());
        assert!(dimensions(Kind::Image, 4001, 4000).is_err());
        for kind in [Kind::Gif, Kind::Video] {
            assert!(dimensions(kind, 1920, 1080).is_ok());
            assert!(dimensions(kind, 1080, 1920).is_ok());
            assert!(dimensions(kind, 1920, 1081).is_err());
            assert!(dimensions(kind, 0, 0).is_err());
        }
    }
}
