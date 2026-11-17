//! Native chooser is the only source of new paths. URLs/grants never enter the config.
use crate::{
    files,
    library::{asset, LibraryState},
};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    fs,
    io::{self, Read},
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
    #[serde(rename = "player_fullscreen")]
    PlayerFullscreen,
}
impl Target {
    fn slot(self) -> &'static str {
        match self {
            Self::App => "app",
            Self::Player => "player",
            Self::PlayerFullscreen => "player_fullscreen",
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
    #[serde(default, skip_serializing_if = "Option::is_none")]
    backup_id: Option<String>,
}
#[derive(Deserialize, Serialize)]
struct Config {
    version: u8,
    app: Option<Entry>,
    player: Option<Entry>,
    player_fullscreen: Option<Entry>,
    #[serde(default)]
    history: History,
}
const HISTORY_LIMIT: usize = 20;

#[derive(Default, Deserialize, Serialize)]
struct History {
    app: Vec<Entry>,
    player: Vec<Entry>,
    player_fullscreen: Vec<Entry>,
}
impl History {
    fn get_mut(&mut self, target: Target) -> &mut Vec<Entry> {
        match target {
            Target::App => &mut self.app,
            Target::Player => &mut self.player,
            Target::PlayerFullscreen => &mut self.player_fullscreen,
        }
    }
    fn find(&self, target: Target, path: &str) -> Option<&Entry> {
        let entries = match target {
            Target::App => &self.app,
            Target::Player => &self.player,
            Target::PlayerFullscreen => &self.player_fullscreen,
        };
        entries.iter().find(|entry| entry.path == path)
    }
    fn remember(&mut self, target: Target, entry: &Entry) {
        let entries = self.get_mut(target);
        entries.retain(|old| old.path != entry.path);
        entries.insert(0, entry.clone());
        entries.truncate(HISTORY_LIMIT);
    }
}
impl Default for Config {
    fn default() -> Self {
        Self {
            version: 3,
            app: None,
            player: None,
            player_fullscreen: None,
            history: History::default(),
        }
    }
}
impl Config {
    fn get(&self, target: Target) -> &Option<Entry> {
        match target {
            Target::App => &self.app,
            Target::Player => &self.player,
            Target::PlayerFullscreen => &self.player_fullscreen,
        }
    }
    fn set(&mut self, target: Target, entry: Option<Entry>) {
        match target {
            Target::App => self.app = entry,
            Target::Player => self.player = entry,
            Target::PlayerFullscreen => self.player_fullscreen = entry,
        }
    }
}
struct Pending {
    owner: String,
    target: Target,
    entry: Entry,
    expires: Instant,
    from_history: bool,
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
    player_fullscreen: Option<Resource>,
    history: History,
}
#[derive(Serialize)]
pub struct SavedBackground {
    #[serde(flatten)]
    resource: Resource,
    history: Vec<Entry>,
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
        backup_id: None,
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
fn upgrade_motion_photo(entry: Entry) -> Entry {
    if entry.backup_id.is_none() && entry.kind == Kind::Image && entry.motion_photo.is_none() {
        if let Ok(current) = inspect(Path::new(&entry.path)) {
            if current.motion_photo.is_some()
                && current.bytes == entry.bytes
                && current.modified == entry.modified
            {
                return current;
            }
        }
    }
    entry
}
fn backup_dir(config_path: &Path) -> PathBuf {
    config_path.with_file_name("background-backups")
}

fn backup_path(config_path: &Path, entry: &Entry) -> Result<PathBuf, String> {
    let id = entry.backup_id.as_deref().ok_or("此背景暂无副本")?;
    let uuid = uuid::Uuid::parse_str(id).map_err(|_| "背景副本编号无效")?;
    let extension = Path::new(&entry.path)
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    if !["jpg", "jpeg", "png", "gif", "mp4"].contains(&extension.as_str()) {
        return Err("背景副本格式无效".into());
    }
    Ok(backup_dir(config_path).join(format!("{uuid}.{extension}")))
}

fn media_path(config_path: &Path, entry: &Entry) -> Result<PathBuf, String> {
    if entry.backup_id.is_none() {
        unchanged(entry)?;
        return Ok(PathBuf::from(&entry.path));
    }
    let path = backup_path(config_path, entry)?;
    let metadata = fs::symlink_metadata(&path).map_err(|_| "背景副本已丢失，请重新选择原文件")?;
    if !metadata.is_file() || metadata.len() != entry.bytes {
        return Err("背景副本已损坏，请重新选择原文件".into());
    }
    let expected = fs::canonicalize(config_path.parent().ok_or("背景配置目录无效")?)
        .map_err(|e| e.to_string())?
        .join("background-backups")
        .join(path.file_name().ok_or("背景副本文件名无效")?);
    let actual = fs::canonicalize(&path).map_err(|e| e.to_string())?;
    if actual != expected {
        return Err("背景副本路径无效".into());
    }
    Ok(actual)
}

fn create_backup(config_path: &Path, entry: &mut Entry) -> Result<(), String> {
    if entry.backup_id.is_some() {
        return media_path(config_path, entry).map(|_| ());
    }
    unchanged(entry)?;
    let dir = backup_dir(config_path);
    fs::create_dir_all(&dir).map_err(|e| format!("无法创建背景副本目录：{e}"))?;
    let parent = fs::canonicalize(config_path.parent().ok_or("背景配置目录无效")?)
        .map_err(|e| e.to_string())?;
    if fs::canonicalize(&dir).map_err(|e| e.to_string())? != parent.join("background-backups") {
        return Err("背景副本目录无效".into());
    }
    let mut snapshot = entry.clone();
    snapshot.backup_id = Some(uuid::Uuid::new_v4().to_string());
    let path = backup_path(config_path, &snapshot)?;
    let input = fs::File::open(&entry.path).map_err(|e| format!("无法读取原背景：{e}"))?;
    let mut output = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&path)
        .map_err(|e| format!("无法创建背景副本：{e}"))?;
    let result = (|| {
        let bytes = io::copy(&mut input.take(entry.bytes + 1), &mut output)
            .map_err(|e| format!("保存背景副本失败：{e}"))?;
        if bytes != entry.bytes {
            return Err("复制期间背景文件已改变".into());
        }
        unchanged(entry)?;
        let copied = inspect(&path)?;
        if copied.kind != entry.kind
            || copied.motion_photo != entry.motion_photo
            || (entry.kind != Kind::Video
                && (copied.width, copied.height) != (entry.width, entry.height))
        {
            return Err("背景副本校验失败".into());
        }
        output
            .sync_all()
            .map_err(|e| format!("保存背景副本失败：{e}"))
    })();
    drop(output);
    if let Err(error) = result {
        let _ = fs::remove_file(path);
        return Err(error);
    }
    entry.backup_id = snapshot.backup_id;
    Ok(())
}
fn load(path: &Path) -> Result<Config, String> {
    let Some(text) = files::read_optional(path)? else {
        return Ok(Config::default());
    };
    let mut config: Config =
        serde_json::from_str(&text).map_err(|e| format!("背景配置损坏，原文件已保留：{e}"))?;
    if config.version == 1 {
        config.player_fullscreen = config.player.clone();
    }
    match config.version {
        1 | 2 => {
            for target in [Target::App, Target::Player, Target::PlayerFullscreen] {
                if let Some(entry) = config.get(target).clone() {
                    let entry = upgrade_motion_photo(entry);
                    config.history.remember(target, &entry);
                    config.set(target, Some(entry));
                }
            }
            config.version = 3;
        }
        3 => {}
        _ => return Err("不支持的背景配置版本，原文件已保留".into()),
    }
    Ok(config)
}
fn save(path: &Path, target: Target, entry: Option<Entry>) -> Result<Vec<Entry>, String> {
    let mut config = load(path)?;
    if let Some(entry) = &entry {
        config.history.remember(target, entry);
    }
    config.set(target, entry);
    write_config(path, &config)?;
    Ok(std::mem::take(config.history.get_mut(target)))
}
fn write_config(path: &Path, config: &Config) -> Result<(), String> {
    files::atomic_write(
        path,
        &serde_json::to_vec(config).map_err(|e| e.to_string())?,
    )
}
fn prune_backups(path: &Path, config: &Config) {
    let mut retained = std::collections::HashSet::new();
    for target in [Target::App, Target::Player, Target::PlayerFullscreen] {
        let history = match target {
            Target::App => &config.history.app,
            Target::Player => &config.history.player,
            Target::PlayerFullscreen => &config.history.player_fullscreen,
        };
        for entry in config.get(target).iter().chain(history) {
            if let Ok(path) = backup_path(path, entry) {
                if let Some(name) = path.file_name() {
                    retained.insert(name.to_os_string());
                }
            }
        }
    }
    let dir = backup_dir(path);
    let Some(parent) = path
        .parent()
        .and_then(|parent| fs::canonicalize(parent).ok())
    else {
        return;
    };
    if fs::canonicalize(&dir).ok().as_ref() != Some(&parent.join("background-backups")) {
        return;
    }
    if let Ok(entries) = fs::read_dir(dir) {
        for file in entries.flatten() {
            let file_path = file.path();
            let managed = file_path
                .file_stem()
                .and_then(|stem| stem.to_str())
                .is_some_and(|stem| uuid::Uuid::parse_str(stem).is_ok())
                && file_path
                    .extension()
                    .and_then(|ext| ext.to_str())
                    .is_some_and(|ext| ["jpg", "jpeg", "png", "gif", "mp4"].contains(&ext));
            if managed && !retained.contains(&file.file_name()) {
                let _ = fs::remove_file(file_path);
            }
        }
    }
}

fn backfill_backups(path: &Path, config: &mut Config) -> Result<(), String> {
    let mut changed = false;
    let mut copies: HashMap<String, Entry> = HashMap::new();
    let mut backfill = |entry: &mut Entry| {
        if entry.backup_id.is_some() {
            return;
        }
        if let Some(copy) = copies.get(&entry.path).filter(|copy| {
            copy.bytes == entry.bytes && copy.modified == entry.modified && copy.kind == entry.kind
        }) {
            entry.backup_id.clone_from(&copy.backup_id);
            changed = true;
        } else if create_backup(path, entry).is_ok() {
            copies.insert(entry.path.clone(), entry.clone());
            changed = true;
        }
    };
    for target in [Target::App, Target::Player, Target::PlayerFullscreen] {
        if let Some(mut entry) = config.get(target).clone() {
            backfill(&mut entry);
            config.set(target, Some(entry));
        }
        for entry in config.history.get_mut(target) {
            backfill(entry);
        }
    }
    if changed {
        write_config(path, config)?;
    }
    prune_backups(path, config);
    Ok(())
}

fn remove_history(path: &Path, target: Target, entry_path: &str) -> Result<Vec<Entry>, String> {
    let mut config = load(path)?;
    config
        .history
        .get_mut(target)
        .retain(|entry| entry.path != entry_path);
    write_config(path, &config)?;
    prune_backups(path, &config);
    Ok(std::mem::take(config.history.get_mut(target)))
}
fn config_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let directory = app.path().app_config_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&directory).map_err(|e| e.to_string())?;
    Ok(directory.join("backgrounds.json"))
}
fn grant(
    window: &tauri::Webview,
    library: &LibraryState,
    slot: &str,
    entry: &Entry,
) -> Result<String, String> {
    let (path, url) = prepare_grant(window, entry)?;
    library
        .grants
        .background(window.label(), slot, Some(path))?;
    prune_motion_cache(window.app_handle(), library);
    Ok(url)
}
fn prepare_grant(window: &tauri::Webview, entry: &Entry) -> Result<(PathBuf, String), String> {
    let path = media_path(&config_path(window.app_handle())?, entry)?;
    let path = if let Some(clip) = &entry.motion_photo {
        crate::motion_photo::extract(
            &path,
            clip,
            &window
                .app_handle()
                .path()
                .app_cache_dir()
                .map_err(|e| e.to_string())?
                .join("background-motion"),
        )?
    } else {
        path
    };
    window
        .asset_protocol_scope()
        .allow_file(&path)
        .map_err(|e| e.to_string())?;
    let url = window
        .convert_file_src(&path, None)
        .map_err(|e| e.to_string())?;
    Ok((path, url))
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
    window: &tauri::Webview,
    library: &LibraryState,
    target: Target,
    entry: Option<Entry>,
) -> Option<Resource> {
    entry.map(|entry| {
        // Existing JPG preferences predate motion-photo support. Upgrade the
        // returned resource only when the original file is still unchanged.
        let entry = upgrade_motion_photo(entry);
        let result = grant(window, library, target.slot(), &entry);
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
    window: tauri::Webview,
    app: tauri::AppHandle,
    state: tauri::State<'_, BackgroundState>,
    library: tauri::State<'_, LibraryState>,
) -> Result<Backgrounds, String> {
    let _guard = state.0.lock().await;
    let path = config_path(&app)?;
    let config = tauri::async_runtime::spawn_blocking(move || {
        let mut config = load(&path)?;
        backfill_backups(&path, &mut config)?;
        Ok::<_, String>(config)
    })
    .await
    .map_err(|e| e.to_string())??;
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
        player_fullscreen: resource(
            &window,
            &library,
            Target::PlayerFullscreen,
            config.get(Target::PlayerFullscreen).clone(),
        ),
        history: config.history,
    })
}
#[tauri::command]
pub async fn backgrounds_pick(
    window: tauri::Webview,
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
    preview(&window, &library, &mut pending, target, entry, false).map(Some)
}

#[tauri::command]
pub async fn backgrounds_revisit(
    window: tauri::Webview,
    state: tauri::State<'_, BackgroundState>,
    library: tauri::State<'_, LibraryState>,
    target: Target,
    path: String,
) -> Result<Selection, String> {
    let mut pending = state.0.lock().await;
    let config = load(&config_path(window.app_handle())?)?;
    let entry = config
        .history
        .find(target, &path)
        .ok_or("这条背景历史已不存在")?
        .clone();
    preview(&window, &library, &mut pending, target, entry, true)
}

#[tauri::command]
pub async fn backgrounds_forget(
    window: tauri::Webview,
    state: tauri::State<'_, BackgroundState>,
    library: tauri::State<'_, LibraryState>,
    target: Target,
    path: String,
) -> Result<Vec<Entry>, String> {
    let mut pending = state.0.lock().await;
    let history = remove_history(&config_path(window.app_handle())?, target, &path)?;
    let stale: Vec<_> = pending
        .iter()
        .filter(|(_, entry)| {
            entry.from_history && entry.target == target && entry.entry.path == path
        })
        .map(|(token, entry)| (token.clone(), entry.owner.clone()))
        .collect();
    for (token, owner) in stale {
        library
            .grants
            .background(&owner, &format!("preview:{token}"), None)?;
        pending.remove(&token);
    }
    prune_motion_cache(window.app_handle(), &library);
    Ok(history)
}

fn preview(
    window: &tauri::Webview,
    library: &LibraryState,
    pending: &mut HashMap<String, Pending>,
    target: Target,
    entry: Entry,
    from_history: bool,
) -> Result<Selection, String> {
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
    let url = grant(window, library, &format!("preview:{token}"), &entry)?;
    pending.insert(
        token.clone(),
        Pending {
            owner: window.label().into(),
            target,
            entry: entry.clone(),
            expires: Instant::now() + Duration::from_secs(900),
            from_history,
        },
    );
    Ok(Selection { token, entry, url })
}
#[tauri::command]
pub async fn backgrounds_commit(
    window: tauri::Webview,
    state: tauri::State<'_, BackgroundState>,
    library: tauri::State<'_, LibraryState>,
    target: Target,
    token: String,
    width: u32,
    height: u32,
) -> Result<SavedBackground, String> {
    let mut pending = state.0.lock().await;
    let selected = pending
        .get(&token)
        .filter(|p| p.owner == window.label() && p.target == target && p.expires > Instant::now())
        .ok_or("背景选择已过期，请重新选择")?;
    let mut entry = selected.entry.clone();
    let path = config_path(window.app_handle())?;
    if selected.from_history && load(&path)?.history.find(target, &entry.path) != Some(&entry) {
        return Err("这条背景历史已更改，请重新选择".into());
    }
    dimensions(entry.kind, width, height)?;
    if entry.kind == Kind::Video {
        entry.width = width;
        entry.height = height;
    } else if entry.width != width || entry.height != height {
        return Err("图片尺寸校验不一致".into());
    }
    let config_file = path.clone();
    let app_window = window.clone();
    let entry = tauri::async_runtime::spawn_blocking(move || {
        create_backup(&config_file, &mut entry)?;
        let (media, url) = prepare_grant(&app_window, &entry)?;
        Ok::<_, String>((entry, media, url))
    })
    .await
    .map_err(|e| e.to_string())??;
    let (entry, media, url) = entry;
    let history = save(&path, target, Some(entry.clone()))?;
    library
        .grants
        .background(window.label(), target.slot(), Some(media))?;
    library
        .grants
        .background(window.label(), &format!("preview:{token}"), None)?;
    pending.remove(&token);
    prune_motion_cache(window.app_handle(), &library);
    prune_backups(&path, &load(&path)?);
    Ok(SavedBackground {
        resource: Resource {
            entry,
            url: Some(url),
            error: None,
        },
        history,
    })
}
#[tauri::command]
pub async fn backgrounds_reset(
    window: tauri::Webview,
    app: tauri::AppHandle,
    state: tauri::State<'_, BackgroundState>,
    library: tauri::State<'_, LibraryState>,
    target: Target,
) -> Result<(), String> {
    let _guard = state.0.lock().await;
    let path = config_path(&app)?;
    save(&path, target, None)?;
    library
        .grants
        .background(window.label(), target.slot(), None)?;
    prune_motion_cache(&app, &library);
    prune_backups(&path, &load(&path)?);
    Ok(())
}
#[tauri::command]
pub async fn backgrounds_discard(
    window: tauri::Webview,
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
    fn legacy_player_is_copied_once_and_modes_can_be_reset_separately() {
        let folder = Folder::new();
        let entry = picture(&folder);
        let path = folder.0.join("backgrounds.json");
        let legacy = serde_json::to_vec(&serde_json::json!({
            "version": 1, "app": null, "player": &entry
        }))
        .unwrap();
        std::fs::write(&path, &legacy).unwrap();
        let loaded = load(&path).unwrap();
        assert_eq!(loaded.player, Some(entry.clone()));
        assert_eq!(loaded.player_fullscreen, Some(entry.clone()));
        assert_eq!(
            loaded.history.find(Target::PlayerFullscreen, &entry.path),
            Some(&entry)
        );
        assert_eq!(std::fs::read(&path).unwrap(), legacy);

        save(&path, Target::PlayerFullscreen, None).unwrap();
        let reopened = load(&path).unwrap();
        assert_eq!(reopened.player, Some(entry.clone()));
        assert!(reopened.player_fullscreen.is_none());
        save(&path, Target::PlayerFullscreen, Some(entry.clone())).unwrap();
        save(&path, Target::Player, None).unwrap();
        let reopened = load(&path).unwrap();
        assert!(reopened.player.is_none());
        assert_eq!(reopened.player_fullscreen, Some(entry));
    }
    #[test]
    fn history_reorders_and_forgets_without_changing_the_active_background_or_other_slots() {
        let folder = Folder::new();
        let first = picture(&folder);
        let second_path = folder.0.join("second.png");
        image::RgbImage::new(20, 10).save(&second_path).unwrap();
        let second = inspect(&second_path).unwrap();
        let path = folder.0.join("backgrounds.json");
        save(&path, Target::App, Some(first.clone())).unwrap();
        save(&path, Target::Player, Some(first.clone())).unwrap();
        save(&path, Target::App, Some(second.clone())).unwrap();
        save(&path, Target::App, None).unwrap();
        let saved = load(&path).unwrap();
        assert_eq!(saved.history.app, [second.clone(), first.clone()]);
        assert!(saved.app.is_none());
        assert_eq!(
            save(&path, Target::App, Some(first.clone())).unwrap(),
            [first.clone(), second.clone()],
        );
        assert_eq!(
            remove_history(&path, Target::App, &first.path).unwrap(),
            [second]
        );
        let saved = load(&path).unwrap();
        assert_eq!(saved.app, Some(first.clone()));
        assert_eq!(saved.history.player, std::slice::from_ref(&first));
        assert!(saved.history.find(Target::App, &first.path).is_none());
        assert!(Path::new(&first.path).is_file());
    }
    #[test]
    fn backed_up_history_works_after_source_removal_and_prunes_only_unused_copies() {
        let folder = Folder::new();
        let entry = picture(&folder);
        let path = folder.0.join("backgrounds.json");
        save(&path, Target::App, Some(entry.clone())).unwrap();
        let mut config = load(&path).unwrap();
        backfill_backups(&path, &mut config).unwrap();
        let mut archived = load(&path).unwrap().history.app.remove(0);
        let backup = media_path(&path, &archived).unwrap();
        assert_eq!(fs::read(&backup).unwrap(), fs::read(&entry.path).unwrap());
        fs::remove_file(&entry.path).unwrap();
        save(&path, Target::App, None).unwrap();
        let restored = load(&path).unwrap();
        assert_eq!(media_path(&path, &restored.history.app[0]).unwrap(), backup);
        create_backup(&path, &mut archived).unwrap();
        save(&path, Target::App, Some(archived)).unwrap();
        remove_history(&path, Target::App, &entry.path).unwrap();
        assert!(backup.is_file());
        save(&path, Target::App, None).unwrap();
        prune_backups(&path, &load(&path).unwrap());
        assert!(!backup.exists());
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
