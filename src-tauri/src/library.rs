//! Local library: stage first, publish once, serve only registered media.
pub mod asset;
pub(crate) mod covers;
mod dedup;
#[cfg(test)]
mod experience_tests;
#[cfg(test)]
mod file_import_tests;
mod lyrics;
mod metadata;
#[cfg(any(target_os = "macos", test))]
mod ogg_compat;
#[cfg(test)]
mod recovery_tests;
pub mod refresh;
mod scan;
mod store;
mod tasks;
#[cfg(test)]
mod test_support;

use crate::persistence::database_pool;
pub use tasks::ScanTasks;
use tauri::{Emitter, Manager};
use tauri_plugin_sql::DbInstances;

#[derive(Default)]
pub struct LibraryState {
    mutation: tokio::sync::Mutex<()>,
    pub grants: asset::AssetGrants,
    pending_covers: std::sync::Mutex<std::collections::HashMap<String, PendingCover>>,
    #[cfg(target_os = "macos")]
    ogg_cache: tokio::sync::Mutex<Option<ogg_compat::CachedAudio>>,
}

struct PendingCover {
    window: String,
    track: String,
    key: String,
    created: std::time::Instant,
}

async fn collect_covers(
    app: &tauri::AppHandle,
    pool: &sqlx::SqlitePool,
    state: &LibraryState,
) -> Result<(), String> {
    let mut keys: std::collections::HashSet<String> =
        sqlx::query_scalar("SELECT cover_key FROM music_local_track WHERE cover_key IS NOT NULL")
            .fetch_all(pool)
            .await
            .map_err(store::storage)?
            .into_iter()
            .collect();
    {
        let mut pending = state.pending_covers.lock().map_err(store::storage)?;
        let expired: Vec<_> = pending
            .iter()
            .filter(|(_, item)| item.created.elapsed().as_secs() > 3600)
            .map(|(token, _)| token.clone())
            .collect();
        for token in expired {
            pending.remove(&token);
            state.grants.revoke(&format!("preview:{token}"))?;
        }
        keys.extend(pending.values().map(|item| item.key.clone()));
    }
    let directory = covers::directory(app)?;
    tauri::async_runtime::spawn_blocking(move || covers::collect(&directory, &keys))
        .await
        .map_err(store::storage)?
}
fn report_cleanup(result: Result<(), String>) {
    if let Err(error) = result {
        eprintln!("封面清理失败：{error}");
    }
}

pub(crate) async fn system_cover_path(
    app: &tauri::AppHandle,
    id: &str,
) -> Result<Option<std::path::PathBuf>, String> {
    let state = app.state::<LibraryState>();
    let _guard = state.mutation.lock().await;
    let databases = app.state::<DbInstances>();
    let track = store::find(&database_pool(&databases).await?, id).await?;
    let Some(key) = track.cover_key else {
        return Ok(None);
    };
    let directory = covers::directory(app)?;
    tauri::async_runtime::spawn_blocking(move || covers::readable(&directory, &key).map(Some))
        .await
        .map_err(store::storage)?
}

#[derive(serde::Serialize)]
pub struct CoverPreview {
    token: String,
    url: String,
}

#[tauri::command]
pub async fn library_pick_cover(
    window: tauri::Webview,
    app: tauri::AppHandle,
    databases: tauri::State<'_, DbInstances>,
    state: tauri::State<'_, LibraryState>,
    track_id: String,
) -> Result<Option<CoverPreview>, String> {
    use tauri_plugin_dialog::DialogExt;
    let pool = database_pool(&databases).await?;
    store::find(&pool, &track_id).await?;
    let chooser = app.clone();
    let selected = tauri::async_runtime::spawn_blocking(move || {
        chooser
            .dialog()
            .file()
            .set_title("选择专辑封面")
            .add_filter("封面图片", &["jpg", "jpeg", "png"])
            .blocking_pick_file()
    })
    .await
    .map_err(store::storage)?;
    let Some(selected) = selected else {
        return Ok(None);
    };
    let selected = selected
        .into_path()
        .map_err(|_| "[unsupported] 不支持该图片地址")?;
    let directory = covers::directory(&app)?;
    let (key, mut staged) =
        tauri::async_runtime::spawn_blocking(move || covers::manual(&directory, &selected))
            .await
            .map_err(store::storage)??;
    let _guard = state.mutation.lock().await;
    store::find(&pool, &track_id).await?;
    report_cleanup(collect_covers(&app, &pool, &state).await);
    if state.pending_covers.lock().map_err(store::storage)?.len() >= 16 {
        return Err("[storage] 待保存封面过多，请关闭其他编辑窗口".into());
    }
    let path = covers::readable(&covers::directory(&app)?, &key)?;
    window
        .asset_protocol_scope()
        .allow_file(&path)
        .map_err(store::storage)?;
    let url = window
        .convert_file_src(&path, None)
        .map_err(store::storage)?;
    let token = uuid::Uuid::new_v4().to_string();
    state
        .grants
        .allow_cover(window.label(), &format!("preview:{token}"), path)?;
    state.pending_covers.lock().map_err(store::storage)?.insert(
        token.clone(),
        PendingCover {
            window: window.label().into(),
            track: track_id,
            key,
            created: std::time::Instant::now(),
        },
    );
    staged.commit();
    Ok(Some(CoverPreview { token, url }))
}

#[tauri::command]
pub async fn library_discard_cover(
    window: tauri::Webview,
    app: tauri::AppHandle,
    databases: tauri::State<'_, DbInstances>,
    state: tauri::State<'_, LibraryState>,
    token: String,
) -> Result<(), String> {
    let _guard = state.mutation.lock().await;
    let pool = database_pool(&databases).await?;
    {
        let mut pending = state.pending_covers.lock().map_err(store::storage)?;
        if pending
            .get(&token)
            .is_some_and(|item| item.window == window.label())
        {
            pending.remove(&token);
            state.grants.revoke(&format!("preview:{token}"))?;
        }
    }
    collect_covers(&app, &pool, &state).await
}

#[tauri::command]
pub async fn library_resolve_cover(
    window: tauri::Webview,
    databases: tauri::State<'_, DbInstances>,
    state: tauri::State<'_, LibraryState>,
    requests: tauri::State<'_, crate::requests::Requests>,
    track_id: String,
    request_id: String,
    refresh_missing: Option<bool>,
) -> Result<Option<String>, String> {
    let app = window.app_handle().clone();
    requests
        .run(window.label(), Some(request_id), async {
            let _guard = state.mutation.lock().await;
            let pool = database_pool(&databases).await?;
            let track = store::find(&pool, &track_id).await?;
            let directory = covers::directory(&app)?;
            let Some(path) =
                resolve_cover_path(&pool, &track, directory, refresh_missing.unwrap_or(false))
                    .await?
            else {
                return Ok(None);
            };
            window
                .asset_protocol_scope()
                .allow_file(&path)
                .map_err(store::storage)?;
            let url = window
                .convert_file_src(&path, None)
                .map_err(store::storage)?;
            state.grants.allow_cover(window.label(), &track.id, path)?;
            Ok(Some(url))
        })
        .await
}

async fn resolve_cover_path(
    pool: &sqlx::SqlitePool,
    track: &store::LibraryTrack,
    directory: std::path::PathBuf,
    refresh: bool,
) -> Result<Option<std::path::PathBuf>, String> {
    if let Some(key) = &track.cover_key {
        let dir = directory.clone();
        let key = key.clone();
        match tauri::async_runtime::spawn_blocking(move || covers::readable(&dir, &key))
            .await
            .map_err(store::storage)?
        {
            Ok(path) => return Ok(Some(path)),
            Err(error) if refresh && !track.cover_edited && error.starts_with("[file_missing]") => {
            }
            Err(error) => return Err(error),
        }
    }
    if !refresh || track.cover_edited {
        return Ok(None);
    }
    let audio = track.canonical_path.clone();
    let dir = directory.clone();
    let recovered = tauri::async_runtime::spawn_blocking(move || covers::recover(&audio, dir))
        .await
        .map_err(store::storage)??;
    let Some((key, source, mut staged)) = recovered else {
        return Ok(None);
    };
    let changed = sqlx::query(
        "UPDATE music_local_track SET cover_key=?,cover_source=? WHERE id=? AND cover_edited=0",
    )
    .bind(&key)
    .bind(source)
    .bind(&track.id)
    .execute(pool)
    .await
    .map_err(store::storage)?;
    if changed.rows_affected() == 0 {
        return Ok(None);
    }
    staged.commit();
    covers::readable(&directory, &key).map(Some)
}

#[derive(Clone, serde::Serialize)]
struct ImportProgress<'a> {
    request_id: &'a str,
    phase: &'a str,
    completed: usize,
    total: usize,
}

#[tauri::command]
pub async fn library_pick_folder(app: tauri::AppHandle) -> Result<Option<String>, String> {
    use tauri_plugin_dialog::DialogExt;
    tauri::async_runtime::spawn_blocking(move || {
        app.dialog()
            .file()
            .set_title("选择音乐文件夹")
            .blocking_pick_folder()
            .map(|path| {
                path.into_path()
                    .map_err(|_| "[unsupported] 不支持该目录地址".to_string())
                    .and_then(|path| {
                        path.to_str()
                            .map(str::to_string)
                            .ok_or("[unsupported] 目录路径不能转换为 UTF-8".into())
                    })
            })
            .transpose()
    })
    .await
    .map_err(store::storage)?
}

#[tauri::command]
pub async fn library_list(
    verify_ids: Option<Vec<String>>,
    app: tauri::AppHandle,
    state: tauri::State<'_, LibraryState>,
    databases: tauri::State<'_, DbInstances>,
) -> Result<store::LibrarySnapshot, String> {
    let _guard = state.mutation.lock().await;
    let pool = database_pool(&databases).await?;
    report_cleanup(collect_covers(&app, &pool, &state).await);
    let mut snapshot = store::list(&pool).await?;
    drop(_guard);
    let Some(ids) = verify_ids else {
        return Ok(snapshot);
    };
    let ids: std::collections::HashSet<_> = ids.into_iter().collect();
    tauri::async_runtime::spawn_blocking(move || {
        verify_availability(&mut snapshot, &ids);
        snapshot
    })
    .await
    .map_err(store::storage)
}

/// Re-check the real file for every explicitly requested track. The stored
/// availability can be stale in both directions: a file may have moved away
/// while the database still says available, or come back after a rescan marked
/// it missing. Only the requested ids are touched so a favorites/queue check
/// never has to touch the whole library.
fn verify_availability(
    snapshot: &mut store::LibrarySnapshot,
    ids: &std::collections::HashSet<String>,
) {
    for track in &mut snapshot.tracks {
        if !ids.contains(&track.id) {
            continue;
        }
        track.availability = match std::fs::metadata(&track.canonical_path) {
            Ok(meta) if meta.is_file() && std::fs::File::open(&track.canonical_path).is_ok() => {
                "available"
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => "missing",
            _ => "unreadable",
        }
        .into();
    }
}

#[tauri::command]
pub async fn library_import_folder(
    window: tauri::Window,
    databases: tauri::State<'_, DbInstances>,
    tasks: tauri::State<'_, ScanTasks>,
    state: tauri::State<'_, LibraryState>,
    path: String,
    recursive: bool,
    request_id: String,
) -> Result<store::ImportResult, String> {
    import_selected(
        window,
        databases,
        tasks,
        state,
        ImportSelection::Folder(path, recursive),
        request_id,
    )
    .await
}

enum ImportSelection {
    Folder(String, bool),
    Files(Vec<String>),
}

#[tauri::command]
pub async fn library_pick_files(app: tauri::AppHandle) -> Result<Option<Vec<String>>, String> {
    use tauri_plugin_dialog::DialogExt;
    tauri::async_runtime::spawn_blocking(move || {
        app.dialog()
            .file()
            .set_title("导入歌曲（支持多选）")
            .add_filter(
                "音频文件",
                &[
                    "mp3", "flac", "ogg", "wav", "m4a", "aac", "opus", "ncm", "mflac", "qmcflac",
                    "kgm",
                ],
            )
            .blocking_pick_files()
            .map(|files| {
                files
                    .into_iter()
                    .map(|file| {
                        let path = file.into_path().map_err(|_| "[unsupported] 文件地址无效")?;
                        path.to_str()
                            .map(str::to_owned)
                            .ok_or_else(|| "[unsupported] 文件路径无效".to_string())
                    })
                    .collect()
            })
            .transpose()
    })
    .await
    .map_err(store::storage)?
}

#[tauri::command]
pub async fn library_import_files(
    window: tauri::Window,
    databases: tauri::State<'_, DbInstances>,
    tasks: tauri::State<'_, ScanTasks>,
    state: tauri::State<'_, LibraryState>,
    paths: Vec<String>,
    request_id: String,
) -> Result<store::ImportResult, String> {
    import_selected(
        window,
        databases,
        tasks,
        state,
        ImportSelection::Files(paths),
        request_id,
    )
    .await
}

async fn import_selected(
    window: tauri::Window,
    databases: tauri::State<'_, DbInstances>,
    tasks: tauri::State<'_, ScanTasks>,
    state: tauri::State<'_, LibraryState>,
    selection: ImportSelection,
    request_id: String,
) -> Result<store::ImportResult, String> {
    let app = window.app_handle().clone();
    let pool = database_pool(&databases).await?;
    let registration = tasks.begin(window.label(), &request_id)?;
    let scan_window = window.clone();
    let scan_id = request_id.clone();
    let (registration, preview) = tauri::async_runtime::spawn_blocking(move || {
        let result = (|| {
            let mut preview = match selection {
                ImportSelection::Files(paths) => {
                    scan::scan_files(&paths, registration.cancelled())?
                }
                ImportSelection::Folder(path, recursive) => scan::scan_folder(
                    std::path::Path::new(&path),
                    recursive,
                    registration.cancelled(),
                    scan::ScanLimits::default(),
                    |progress| {
                        scan_window
                            .emit(
                                "library_import_progress",
                                ImportProgress {
                                    request_id: &scan_id,
                                    phase: "scanning",
                                    completed: progress.files_visited,
                                    total: 0,
                                },
                            )
                            .map_err(|_| "[service] 无法发送导入进度".to_string())
                    },
                )?,
            };
            let total = preview.candidates.len();
            metadata::enrich(&mut preview, registration.cancelled(), |completed| {
                scan_window
                    .emit(
                        "library_import_progress",
                        ImportProgress {
                            request_id: &scan_id,
                            phase: "metadata",
                            completed,
                            total,
                        },
                    )
                    .map_err(|_| "[service] 无法发送导入进度".to_string())
            })?;
            Ok(preview)
        })();
        (registration, result)
    })
    .await
    .map_err(store::storage)?;
    let result = match preview {
        Err(error) => Err(error),
        Ok(preview) => {
            scan::check_cancel(registration.cancelled())?;
            let flag = registration.flag();
            let protected: Vec<String> =
                sqlx::query_scalar("SELECT path_key FROM music_local_track WHERE cover_edited=1")
                    .fetch_all(&pool)
                    .await
                    .map_err(store::storage)?;
            let protected = protected.into_iter().collect();
            let directory = covers::directory(&app)?;
            let (preview, mut staged) = tauri::async_runtime::spawn_blocking(move || {
                let mut preview = preview;
                metadata::validate_staged(&preview, &flag)?;
                let staged = covers::stage(&mut preview, directory, &protected, &flag)?;
                metadata::validate_staged(&preview, &flag)?;
                Ok::<_, String>((preview, staged))
            })
            .await
            .map_err(store::storage)??;
            // Cover parsing/decoding never holds the playback resolver's lock.
            // Recheck under the mutation lock before publishing staged results.
            let _guard = state.mutation.lock().await;
            let flag = registration.flag();
            let preview = tauri::async_runtime::spawn_blocking(move || {
                metadata::validate_staged(&preview, &flag)?;
                Ok::<_, String>(preview)
            })
            .await
            .map_err(store::storage)??;
            let total = preview.candidates.len();
            let imported = store::import(&pool, &preview, &registration, |completed| {
                if completed.is_multiple_of(32) || completed == total {
                    window
                        .emit(
                            "library_import_progress",
                            ImportProgress {
                                request_id: &request_id,
                                phase: "merging",
                                completed,
                                total,
                            },
                        )
                        .map_err(|_| "[service] 无法发送导入进度".to_string())?;
                }
                Ok(())
            })
            .await;
            if imported.is_ok() {
                staged.commit();
            }
            drop(staged);
            report_cleanup(collect_covers(&app, &pool, &state).await);
            imported
        }
    };
    registration.finish(result)
}

#[tauri::command]
pub async fn library_update_metadata(
    app: tauri::AppHandle,
    window: tauri::Webview,
    databases: tauri::State<'_, DbInstances>,
    state: tauri::State<'_, LibraryState>,
    track_id: String,
    metadata: store::MetadataInput,
    cover_token: Option<String>,
) -> Result<store::LibraryTrack, String> {
    let _guard = state.mutation.lock().await;
    let pool = database_pool(&databases).await?;
    let key = if let Some(token) = &cover_token {
        let pending = state.pending_covers.lock().map_err(store::storage)?;
        let item = pending
            .get(token)
            .filter(|item| {
                item.window == window.label()
                    && item.track == track_id
                    && item.created.elapsed().as_secs() <= 3600
            })
            .ok_or("[permission] 封面选择已失效，请重新选择")?;
        covers::readable(&covers::directory(&app)?, &item.key)?;
        Some(item.key.clone())
    } else {
        None
    };
    let track = if key.is_some() {
        store::update_metadata_cover(&pool, &track_id, metadata, key.as_deref()).await?
    } else {
        store::update_metadata(&pool, &track_id, metadata).await?
    };
    if let Some(token) = cover_token {
        state
            .pending_covers
            .lock()
            .map_err(store::storage)?
            .remove(&token);
        report_cleanup(state.grants.revoke(&format!("preview:{token}")));
    }
    report_cleanup(collect_covers(&app, &pool, &state).await);
    Ok(track)
}

#[tauri::command]
pub async fn library_reveal_track(
    databases: tauri::State<'_, DbInstances>,
    state: tauri::State<'_, LibraryState>,
    track_id: String,
) -> Result<(), String> {
    let _guard = state.mutation.lock().await;
    let path = reveal_track_path(&database_pool(&databases).await?, &track_id).await?;
    tauri::async_runtime::spawn_blocking(move || {
        tauri_plugin_opener::reveal_item_in_dir(path)
            .map_err(|error| format!("[storage] 无法在文件夹中打开曲目: {error}"))
    })
    .await
    .map_err(store::storage)?
}

async fn reveal_track_path(
    pool: &sqlx::SqlitePool,
    id: &str,
) -> Result<std::path::PathBuf, String> {
    let track = store::find(pool, id).await?;
    tauri::async_runtime::spawn_blocking(move || asset::readable(&track.canonical_path))
        .await
        .map_err(store::storage)?
}

#[tauri::command]
pub async fn library_remove_track(
    app: tauri::AppHandle,
    databases: tauri::State<'_, DbInstances>,
    state: tauri::State<'_, LibraryState>,
    track_id: String,
) -> Result<(), String> {
    let _guard = state.mutation.lock().await;
    let pool = database_pool(&databases).await?;
    store::remove_track(&pool, &track_id).await?;
    state.grants.revoke(&track_id)?;
    report_cleanup(collect_covers(&app, &pool, &state).await);
    Ok(())
}

#[tauri::command]
pub async fn library_remove_tracks(
    app: tauri::AppHandle,
    databases: tauri::State<'_, DbInstances>,
    state: tauri::State<'_, LibraryState>,
    track_ids: Vec<String>,
) -> Result<(), String> {
    let _guard = state.mutation.lock().await;
    let pool = database_pool(&databases).await?;
    store::remove_tracks(&pool, &track_ids).await?;
    for id in &track_ids {
        report_cleanup(state.grants.revoke(id));
    }
    report_cleanup(collect_covers(&app, &pool, &state).await);
    Ok(())
}
#[tauri::command]
pub async fn library_remove_root(
    databases: tauri::State<'_, DbInstances>,
    state: tauri::State<'_, LibraryState>,
    root_id: String,
) -> Result<(), String> {
    let _guard = state.mutation.lock().await;
    store::remove_root(&database_pool(&databases).await?, &root_id).await
}

#[derive(serde::Serialize)]
pub struct LocalPlayback {
    pub url: String,
    pub track: store::LibraryTrack,
}

#[tauri::command]
pub async fn library_resolve_playback(
    window: tauri::Webview,
    databases: tauri::State<'_, DbInstances>,
    state: tauri::State<'_, LibraryState>,
    requests: tauri::State<'_, crate::requests::Requests>,
    track_id: String,
    request_id: String,
    ogg_compatibility: Option<bool>,
) -> Result<LocalPlayback, String> {
    requests
        .run(window.label(), Some(request_id), async {
            #[cfg(target_os = "macos")]
            if ogg_compatibility.unwrap_or(true) {
                let pool = database_pool(&databases).await?;
                let track = store::find(&pool, &track_id).await?;
                if ogg_compat::is_ogg(&track.canonical_path) {
                    return ogg_compat::resolve(&window, &pool, &state, track).await;
                }
            }
            #[cfg(not(target_os = "macos"))]
            let _ = ogg_compatibility;
            let _guard = state.mutation.lock().await;
            let track = store::find(&database_pool(&databases).await?, &track_id).await?;
            if !scan::audio_extension(std::path::Path::new(&track.canonical_path)) {
                return Err("[permission] 曲目路径不是支持的音频文件".into());
            }
            let text = track.canonical_path.clone();
            let path = tauri::async_runtime::spawn_blocking(move || asset::readable(&text))
                .await
                .map_err(store::storage)??;
            window
                .asset_protocol_scope()
                .allow_file(&path)
                .map_err(store::storage)?;
            let url = window
                .convert_file_src(&path, None)
                .map_err(store::storage)?;
            state.grants.allow(window.label(), &track.id, path)?;
            Ok(LocalPlayback { url, track })
        })
        .await
}

#[derive(serde::Serialize)]
pub struct LocalLyric {
    pub status: &'static str,
    pub lrc: String,
}

fn read_lyric(track: &store::LibraryTrack) -> Result<LocalLyric, String> {
    use std::io::Read;
    let none = || LocalLyric {
        status: "none",
        lrc: String::new(),
    };
    let audio = std::path::Path::new(&track.canonical_path);
    if !audio.is_absolute() {
        return Err("[permission] 音频路径必须是已登记的绝对路径".into());
    }
    let directory = audio.parent().ok_or("[permission] 音频目录无效")?;
    let resolved = (|| {
        // Fresh bounded lookup discovers sidecars created after import and
        // renamed/stale paths. It does not write the database during playback.
        let index = lyrics::SiblingLyrics::read(directory)?;
        index
            .find_with_title(audio, Some(&track.title))?
            .map(|path| asset::readable(&path))
            .transpose()
    })();
    let fallback = || {
        lyrics::embedded(audio).map(|lrc| {
            lrc.map_or_else(none, |lrc| LocalLyric {
                status: "available",
                lrc,
            })
        })
    };
    let resolved = match resolved {
        Ok(Some(path)) => path,
        Ok(None) => return fallback(),
        Err(error) if error.starts_with("[file_missing]") => return fallback(),
        Err(error) => return Err(error),
    };
    let mut bytes = Vec::new();
    let file = match std::fs::File::open(resolved) {
        Ok(file) => file,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return fallback(),
        Err(error) => return Err(scan::io_error(error)),
    };
    file.take(1024 * 1024 + 1)
        .read_to_end(&mut bytes)
        .map_err(scan::io_error)?;
    if bytes.len() > 1024 * 1024 {
        return Err("[unsupported] 歌词文件超过 1 MiB".into());
    }
    let lrc = decode_lyric(&bytes)?;
    if lrc.trim().is_empty() {
        fallback()
    } else {
        Ok(LocalLyric {
            status: "available",
            lrc,
        })
    }
}

pub(crate) fn decode_lyric(bytes: &[u8]) -> Result<String, String> {
    let (encoding, skip) = if bytes.starts_with(&[0xff, 0xfe]) {
        (encoding_rs::UTF_16LE, 2)
    } else if bytes.starts_with(&[0xfe, 0xff]) {
        (encoding_rs::UTF_16BE, 2)
    } else if bytes.starts_with(&[0xef, 0xbb, 0xbf]) {
        (encoding_rs::UTF_8, 3)
    } else if let Ok(text) = std::str::from_utf8(bytes) {
        return Ok(text.to_string());
    } else {
        (encoding_rs::GBK, 0)
    };
    encoding
        .decode_without_bom_handling_and_without_replacement(&bytes[skip..])
        .map(|text| text.into_owned())
        .ok_or("[invalid_response] 无法解析歌词文件编码".into())
}

#[tauri::command]
pub async fn library_lyric(
    window: tauri::Window,
    requests: tauri::State<'_, crate::requests::Requests>,
    databases: tauri::State<'_, DbInstances>,
    track_id: String,
    request_id: String,
) -> Result<LocalLyric, String> {
    requests
        .run(window.label(), Some(request_id), async {
            let track = store::find(&database_pool(&databases).await?, &track_id).await?;
            tauri::async_runtime::spawn_blocking(move || read_lyric(&track))
                .await
                .map_err(store::storage)?
        })
        .await
}

#[tauri::command]
pub async fn library_scan_folder(
    window: tauri::Window,
    tasks: tauri::State<'_, ScanTasks>,
    path: String,
    recursive: bool,
    request_id: String,
) -> Result<scan::ScanPreview, String> {
    let registration = tasks.begin(window.label(), &request_id)?;
    // The worker owns registration: dropping the command future cannot allow a
    // second job to reuse the ID while this blocking worker is still running.
    tauri::async_runtime::spawn_blocking(move || {
        let result = scan::scan_folder(
            std::path::Path::new(&path),
            recursive,
            registration.cancelled(),
            scan::ScanLimits::default(),
            |progress| {
                window
                    .emit(
                        "library_scan_progress",
                        scan::ScanProgressEvent {
                            request_id: &request_id,
                            progress,
                        },
                    )
                    .map_err(|_| "[service] 无法发送扫描进度".to_string())
            },
        );
        registration.finish(result)
    })
    .await
    .map_err(|_| "[service] 扫描任务异常结束".to_string())?
}

#[tauri::command]
pub fn library_cancel_scan(
    window: tauri::Window,
    tasks: tauri::State<'_, ScanTasks>,
    request_id: String,
) -> Result<(), String> {
    tasks.cancel(window.label(), &request_id)
}

#[cfg(test)]
mod tests {
    use super::*;
    use test_support::{wav, Folder};
    fn lyric_track(folder: &Folder) -> store::LibraryTrack {
        wav(&folder.0.join("中文.wav"));
        std::fs::write(folder.0.join("中文.lrc"), "[00:00]第一行\n[00:01]第二行").unwrap();
        store::LibraryTrack {
            id: "track".into(),
            canonical_path: scan::canonical(&folder.0.join("中文.wav")).unwrap().1,
            title: "中文".into(),
            artists: Vec::new(),
            album: None,
            duration_ms: Some(1000),
            added_at: 1,
            availability: "available".into(),
            lyric_path: Some(scan::canonical(&folder.0.join("中文.lrc")).unwrap().1),
            cover_key: None,
            cover_source: "none".into(),
            cover_edited: false,
        }
    }
    fn verified_track(id: &str, canonical_path: &str, availability: &str) -> store::LibraryTrack {
        store::LibraryTrack {
            id: id.into(),
            canonical_path: canonical_path.into(),
            title: id.into(),
            artists: Vec::new(),
            album: None,
            duration_ms: Some(1000),
            added_at: 1,
            availability: availability.into(),
            lyric_path: None,
            cover_key: None,
            cover_source: "none".into(),
            cover_edited: false,
        }
    }
    #[test]
    fn verify_ids_recheck_real_files_and_heal_missing_rows() {
        use std::collections::HashSet;
        let folder = Folder::new();
        let audio = folder.0.join("song.wav");
        wav(&audio);
        let canonical = scan::canonical(&audio).unwrap().1;
        let missing_path = folder.0.join("gone.wav").to_string_lossy().into_owned();
        let mut snapshot = store::LibrarySnapshot {
            roots: Vec::new(),
            tracks: vec![
                verified_track("audio", &canonical, "available"),
                verified_track("untouched", &canonical, "missing"),
                verified_track("gone", &missing_path, "available"),
            ],
        };
        let ids: HashSet<String> = ["audio".to_string(), "gone".to_string(), "absent".to_string()]
            .into_iter()
            .collect();
        verify_availability(&mut snapshot, &ids);
        assert_eq!(snapshot.tracks[0].availability, "available");
        // 未请求的条目保留数据库状态：核验不会顺带扫描整个曲库。
        assert_eq!(snapshot.tracks[1].availability, "missing");
        assert_eq!(snapshot.tracks[2].availability, "missing");

        std::fs::remove_file(&audio).unwrap();
        verify_availability(&mut snapshot, &ids);
        assert_eq!(snapshot.tracks[0].availability, "missing");

        // 数据库中已记为 missing 的曲目，在文件被外部移回后也能于核验时恢复。
        snapshot.tracks[0].availability = "missing".into();
        wav(&audio);
        verify_availability(&mut snapshot, &ids);
        assert_eq!(snapshot.tracks[0].availability, "available");

        // 目录或不可打开的目标不能冒充可播文件。
        std::fs::remove_file(&audio).unwrap();
        std::fs::create_dir(&audio).unwrap();
        verify_availability(&mut snapshot, &ids);
        assert_eq!(snapshot.tracks[0].availability, "unreadable");
    }
    #[test]
    fn registered_sibling_lyrics_load_and_missing_lyrics_are_graceful() {
        let folder = Folder::new();
        let mut track = lyric_track(&folder);
        let result = read_lyric(&track).unwrap();
        assert_eq!(result.status, "available");
        assert!(result.lrc.contains("第二行"));
        std::fs::remove_file(track.lyric_path.as_ref().unwrap()).unwrap();
        assert_eq!(read_lyric(&track).unwrap().status, "none");
        track.lyric_path = None;
        assert_eq!(read_lyric(&track).unwrap().status, "none");
    }

    #[test]
    fn null_and_empty_paths_discover_lrc_created_after_import_with_mixed_case() {
        let folder = Folder::new();
        wav(&folder.0.join("中文 Track 01.wav"));
        let mut track = lyric_track(&folder);
        track.canonical_path = scan::canonical(&folder.0.join("中文 Track 01.wav"))
            .unwrap()
            .1;
        track.title = "中文 Track 01".into();
        track.lyric_path = None;
        assert_eq!(read_lyric(&track).unwrap().status, "none");
        std::fs::write(folder.0.join("中文 tRACK 01.LrC"), "[00:00]后加歌词").unwrap();
        let result = read_lyric(&track).unwrap();
        assert_eq!(result.status, "available");
        assert!(result.lrc.contains("后加歌词"));
        track.lyric_path = Some(" ".into());
        assert_eq!(read_lyric(&track).unwrap().lrc, result.lrc);
    }

    #[test]
    fn stale_lyric_path_rediscovers_sibling_and_missing_directory_is_graceful() {
        let folder = Folder::new();
        let mut track = lyric_track(&folder);
        std::fs::rename(folder.0.join("中文.lrc"), folder.0.join("中文.LrC")).unwrap();
        assert_eq!(read_lyric(&track).unwrap().status, "available");
        std::fs::remove_file(folder.0.join("中文.LrC")).unwrap();
        assert_eq!(read_lyric(&track).unwrap().status, "none");
        track.lyric_path = None;
        track.canonical_path = folder.0.join("removed/song.wav").to_str().unwrap().into();
        assert_eq!(read_lyric(&track).unwrap().status, "none");
        track.canonical_path = "relative/song.wav".into();
        assert!(read_lyric(&track)
            .err()
            .unwrap()
            .starts_with("[permission]"));
    }
    #[test]
    fn lyric_decoder_supports_utf8_bom_utf16_and_gbk() {
        let text = "[00:00]中文歌词";
        let mut utf8 = vec![0xef, 0xbb, 0xbf];
        utf8.extend(text.as_bytes());
        assert_eq!(decode_lyric(&utf8).unwrap(), text);
        let mut utf16 = vec![0xff, 0xfe];
        for unit in text.encode_utf16() {
            utf16.extend(unit.to_le_bytes());
        }
        assert_eq!(decode_lyric(&utf16).unwrap(), text);
        let (gbk, _, errors) = encoding_rs::GBK.encode(text);
        assert!(!errors);
        assert_eq!(decode_lyric(&gbk).unwrap(), text);
        assert!(decode_lyric(&[0xff, 0xfe, 1]).is_err());
    }
    #[test]
    fn forged_lyric_path_and_oversize_or_empty_content_are_handled() {
        let folder = Folder::new();
        let mut track = lyric_track(&folder);
        std::fs::write(folder.0.join("other.lrc"), "secret").unwrap();
        track.lyric_path = Some(scan::canonical(&folder.0.join("other.lrc")).unwrap().1);
        assert!(read_lyric(&track).unwrap().lrc.contains("第一行"));
        track.lyric_path = Some(scan::canonical(&folder.0.join("中文.lrc")).unwrap().1);
        std::fs::write(
            track.lyric_path.as_ref().unwrap(),
            vec![b'x'; 1024 * 1024 + 1],
        )
        .unwrap();
        assert!(read_lyric(&track)
            .err()
            .unwrap()
            .starts_with("[unsupported]"));
        std::fs::write(track.lyric_path.as_ref().unwrap(), " ").unwrap();
        assert_eq!(read_lyric(&track).unwrap().status, "none");
    }
}
