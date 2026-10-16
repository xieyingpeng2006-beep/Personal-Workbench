use super::{
    broker::{Broker, Policy},
    importer::{self, ImportInput, Imports},
    protocol::Operation,
    store,
    supervisor::Supervisor,
    RegistryLock,
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    collections::{BTreeMap, HashMap},
    sync::Mutex,
};
use tauri::Manager;

#[derive(Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Catalog {
    pub name: Option<String>,
    pub r#type: String,
    pub actions: Vec<String>,
    pub qualitys: Vec<String>,
}
#[derive(Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Capabilities {
    pub sources: BTreeMap<String, Catalog>,
    pub extensions: Vec<String>,
}
pub fn capabilities(raw: &str) -> Result<Capabilities, String> {
    let caps: Capabilities = serde_json::from_str(raw).map_err(|_| "invalid_capabilities")?;
    if caps.sources.is_empty()
        || caps.sources.len() > 6
        || caps.extensions.iter().any(|e| e != "wb.search.v1")
    {
        return Err("invalid_capabilities".into());
    }
    for (id, catalog) in &caps.sources {
        if !["kw", "kg", "tx", "wy", "mg", "local"].contains(&id.as_str())
            || catalog.r#type != "music"
            || catalog.name.as_ref().is_some_and(|n| n.len() > 128)
            || !catalog.actions.iter().any(|a| a == "musicUrl")
            || catalog.actions.len() > 3
            || catalog
                .actions
                .iter()
                .any(|a| !matches!(a.as_str(), "musicUrl" | "lyric" | "pic"))
            || catalog.qualitys.len() > 4
            || catalog
                .qualitys
                .iter()
                .any(|q| !["128k", "320k", "flac", "flac24bit"].contains(&q.as_str()))
        {
            return Err("invalid_capabilities".into());
        }
    }
    Ok(caps)
}
#[derive(Default)]
pub struct RuntimeState {
    epochs: Mutex<HashMap<String, u64>>,
    caps: Mutex<HashMap<String, Capabilities>>,
}
impl RuntimeState {
    fn epoch(&self, id: &str) -> Result<u64, String> {
        Ok(*self
            .epochs
            .lock()
            .map_err(|_| "source_state")?
            .get(id)
            .unwrap_or(&0))
    }
    pub(super) fn invalidate(&self, id: &str) -> Result<(), String> {
        let mut epochs = self.epochs.lock().map_err(|_| "source_state")?;
        let e = epochs.entry(id.into()).or_default();
        *e = e.checked_add(1).ok_or("source_state")?;
        self.caps.lock().map_err(|_| "source_state")?.remove(id);
        Ok(())
    }
}
fn root(app: &tauri::AppHandle) -> Result<std::path::PathBuf, String> {
    Ok(app
        .path()
        .app_data_dir()
        .map_err(|_| "source_directory")?
        .join("lx-sources"))
}
fn invalidate(app: &tauri::AppHandle, id: &str) -> Result<(), String> {
    app.state::<RuntimeState>().invalidate(id)?;
    app.state::<Supervisor>().cancel_source(id);
    app.state::<crate::music::media_session::MediaSessions>()
        .release_plugin(id);
    Ok(())
}
#[derive(Serialize)]
pub struct SourceView {
    #[serde(flatten)]
    source: store::Source,
    capabilities: Option<Capabilities>,
}
#[tauri::command]
pub async fn lx_list_sources(app: tauri::AppHandle) -> Result<Vec<SourceView>, String> {
    let pool = crate::persistence::database_pool(&app.state()).await?;
    let gate = app.state::<RegistryLock>();
    let _guard = gate.0.lock().await;
    store::retry_removed_files(&pool, &root(&app)?).await;
    let list = store::list(&pool).await?;
    let runtime = app.state::<RuntimeState>();
    let caps = runtime.caps.lock().map_err(|_| "source_state")?;
    Ok(list
        .into_iter()
        .map(|source| SourceView {
            capabilities: caps.get(&source.id).cloned(),
            source,
        })
        .collect())
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ImportArgs {
    pub source_id: Option<String>,
    pub name: String,
    pub input: Option<ImportInput>,
    pub script: Option<String>,
    pub allowed_domains: Vec<String>,
}
// Raw script input is retained for controlled test fixtures; production UI uses input.
#[tauri::command]
pub async fn lx_import_source(
    app: tauri::AppHandle,
    window: tauri::Window,
    args: ImportArgs,
) -> Result<store::Source, String> {
    static IMPORT_LIMIT: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(2);
    let _permit = IMPORT_LIMIT.try_acquire().map_err(|_| "import_busy")?;
    let ImportArgs {
        source_id,
        name,
        script,
        input,
        allowed_domains,
    } = args;
    let policy = Policy::new(allowed_domains)?;
    let content = match (script, input) {
        (Some(script), None) => script,
        (None, Some(input)) => {
            importer::read(&app.state::<Imports>(), window.label(), input).await?
        }
        _ => return Err("invalid_import".into()),
    };
    let lock = app.state::<RegistryLock>();
    let _guard = lock.0.try_lock().map_err(|_| "registry_busy")?;
    let pool = crate::persistence::database_pool(&app.state()).await?;
    let saved = store::import(&pool, &root(&app)?, source_id, name, content, policy).await?;
    invalidate(&app, &saved.id)?;
    Ok(saved)
}
#[tauri::command]
pub async fn lx_set_source_domains(
    app: tauri::AppHandle,
    source_id: String,
    expected_version: String,
    allowed_domains: Vec<String>,
) -> Result<(), String> {
    let policy = Policy::new(allowed_domains)?;
    let pool = crate::persistence::database_pool(&app.state()).await?;
    let gate = app.state::<RegistryLock>();
    let _guard = gate.0.lock().await;
    let (version, _, _) = store::load(&pool, &root(&app)?, &source_id).await?;
    if version != expected_version {
        return Err("source_version_changed".into());
    }
    store::set_domains(&pool, &source_id, &version, policy).await?;
    invalidate(&app, &source_id)
}

#[tauri::command]
pub async fn lx_remove_source(
    app: tauri::AppHandle,
    id: String,
    expected_version: Option<String>,
) -> Result<store::RemoveResult, String> {
    let id = uuid::Uuid::parse_str(&id)
        .map_err(|_| "source_id_invalid")?
        .to_string();
    let pool = crate::persistence::database_pool(&app.state()).await?;
    let gate = app.state::<RegistryLock>();
    let _guard = gate.0.lock().await;
    store::disable_for_removal(&pool, &id, expected_version.as_deref()).await?;
    invalidate(&app, &id)?;
    app.state::<Supervisor>()
        .cancel_source_and_wait(&id)
        .await?;
    store::remove(&pool, &root(&app)?, &id).await
}

#[tauri::command]
pub async fn lx_set_source_status(
    app: tauri::AppHandle,
    window: tauri::Window,
    source_id: String,
    expected_version: String,
    enabled: bool,
    request_id: String,
) -> Result<Option<Capabilities>, String> {
    let pool = crate::persistence::database_pool(&app.state()).await?;
    if !enabled {
        let lock = app.state::<RegistryLock>();
        let _guard = lock.0.lock().await;
        store::set_enabled(&pool, &source_id, &expected_version, false).await?;
        invalidate(&app, &source_id)?;
        return Ok(None);
    }
    app.state::<crate::requests::Requests>()
        .run(window.label(), Some(request_id), async {
            let gate = app.state::<RegistryLock>();
            let guard = gate.0.lock().await;
            let (version, epoch, script, policy) = snapshot(&app, &pool, &source_id, false).await?;
            if version != expected_version {
                return Err("source_version_changed".into());
            }
            let pending = app.state::<Supervisor>().start_lx(
                std::env::current_exe().map_err(|_| "worker_path")?,
                window.label().into(),
                source_id.clone(),
                script,
                policy,
                Operation::Probe,
            )?;
            drop(guard);
            let result = pending.wait().await?;
            let caps = capabilities(&result)?;
            let lock = app.state::<RegistryLock>();
            let _guard = lock.0.lock().await;
            current(&app, &pool, &source_id, &version, epoch, false).await?;
            store::set_enabled(&pool, &source_id, &version, true).await?;
            invalidate(&app, &source_id)?;
            app.state::<RuntimeState>()
                .caps
                .lock()
                .map_err(|_| "source_state")?
                .insert(source_id, caps.clone());
            Ok(Some(caps))
        })
        .await
}
async fn snapshot(
    app: &tauri::AppHandle,
    pool: &sqlx::SqlitePool,
    id: &str,
    enabled: bool,
) -> Result<(String, u64, String, Policy), String> {
    let (version, script, policy) = store::load(pool, &root(app)?, id).await?;
    if enabled && !store::enabled(pool, id).await? {
        return Err("source_disabled".into());
    }
    Ok((
        version,
        app.state::<RuntimeState>().epoch(id)?,
        script,
        policy,
    ))
}
async fn current(
    app: &tauri::AppHandle,
    pool: &sqlx::SqlitePool,
    id: &str,
    version: &str,
    epoch: u64,
    enabled: bool,
) -> Result<(), String> {
    store::is_current(pool, id, version).await?;
    if epoch != app.state::<RuntimeState>().epoch(id)?
        || (enabled && !store::enabled(pool, id).await?)
    {
        return Err("source_state_changed".into());
    }
    Ok(())
}
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SearchTrack {
    pub id: String,
    pub title: String,
    pub artist: String,
    #[serde(default)]
    pub album: String,
    #[serde(default)]
    pub duration_ms: u64,
    pub music_info: Value,
}
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SearchPage {
    pub items: Vec<SearchTrack>,
    pub next_cursor: Option<String>,
}
fn validate_catalog(catalog: &str) -> Result<(), String> {
    if ["kw", "kg", "tx", "wy", "mg", "local"].contains(&catalog) {
        Ok(())
    } else {
        Err("unsupported_capability".into())
    }
}
pub fn clean_info(info: Value) -> Result<Value, String> {
    let object = info.as_object().ok_or("invalid_music_info")?;
    let mut clean = serde_json::Map::new();
    for key in [
        "id",
        "songmid",
        "hash",
        "name",
        "singer",
        "artist",
        "albumName",
        "albumId",
        "interval",
        "duration",
        "strMediaMid",
        "albumMid",
    ] {
        if let Some(value) = object.get(key) {
            if !(value.is_string() || value.is_number()) || value.to_string().len() > 1024 {
                return Err("invalid_music_info".into());
            }
            clean.insert(key.into(), value.clone());
        }
    }
    if clean.is_empty() {
        return Err("invalid_music_info".into());
    }
    Ok(Value::Object(clean))
}
pub fn search_page(raw: &str) -> Result<SearchPage, String> {
    let mut page: SearchPage = serde_json::from_str(raw).map_err(|_| "invalid_search_result")?;
    if page.items.len() > 50 || page.next_cursor.as_ref().is_some_and(|c| c.len() > 256) {
        return Err("result_limit".into());
    }
    let mut ids = std::collections::HashSet::new();
    for item in &mut page.items {
        if item.id.is_empty()
            || item.id.len() > 128
            || item.title.is_empty()
            || item.title.len() > 512
            || item.artist.len() > 512
            || item.album.len() > 512
            || item.duration_ms > 86400000
            || !ids.insert(item.id.clone())
        {
            return Err("invalid_search_result".into());
        }
        item.music_info = clean_info(item.music_info.take())?;
    }
    Ok(page)
}
#[tauri::command]
pub async fn lx_search(
    app: tauri::AppHandle,
    window: tauri::Window,
    source_id: String,
    catalog_id: String,
    query: String,
    cursor: Option<String>,
    request_id: String,
) -> Result<SearchPage, String> {
    validate_catalog(&catalog_id)?;
    if query.trim().is_empty()
        || query.len() > 256
        || cursor.as_ref().is_some_and(|c| c.len() > 256)
    {
        return Err("invalid_query".into());
    }
    app.state::<crate::requests::Requests>()
        .run(window.label(), Some(request_id), async {
            let pool = crate::persistence::database_pool(&app.state()).await?;
            let gate = app.state::<RegistryLock>();
            let guard = gate.0.lock().await;
            let (version, epoch, script, policy) = snapshot(&app, &pool, &source_id, true).await?;
            let pending = app.state::<Supervisor>().start_lx(
                std::env::current_exe().map_err(|_| "worker_path")?,
                window.label().into(),
                source_id.clone(),
                script,
                policy,
                Operation::Search {
                    catalog: catalog_id,
                    query,
                    cursor,
                },
            )?;
            drop(guard);
            let result = pending.wait().await?;
            let page = search_page(&result)?;
            let lock = app.state::<RegistryLock>();
            let _guard = lock.0.lock().await;
            current(&app, &pool, &source_id, &version, epoch, true).await?;
            Ok(page)
        })
        .await
}
#[derive(Serialize)]
pub struct Playback {
    url: String,
    session_id: String,
    version: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PlayArgs {
    source_id: String,
    catalog_id: String,
    music_info: Value,
    quality: String,
    request_id: String,
}
#[tauri::command]
pub async fn lx_get_play_url(
    app: tauri::AppHandle,
    window: tauri::Window,
    args: PlayArgs,
) -> Result<Playback, String> {
    let PlayArgs {
        source_id,
        catalog_id,
        music_info,
        quality,
        request_id,
    } = args;
    validate_catalog(&catalog_id)?;
    if !["128k", "320k", "flac", "flac24bit", ""].contains(&quality.as_str()) {
        return Err("unsupported_quality".into());
    }
    let music_info = clean_info(music_info)?;
    app.state::<crate::requests::Requests>()
        .run(window.label(), Some(request_id.clone()), async {
            let pool = crate::persistence::database_pool(&app.state()).await?;
            let gate = app.state::<RegistryLock>();
            let guard = gate.0.lock().await;
            let (version, epoch, script, policy) = snapshot(&app, &pool, &source_id, true).await?;
            let pending = app.state::<Supervisor>().start_lx(
                std::env::current_exe().map_err(|_| "worker_path")?,
                window.label().into(),
                source_id.clone(),
                script,
                policy.clone(),
                Operation::Resolve {
                    catalog: catalog_id,
                    music_info,
                    quality,
                },
            )?;
            drop(guard);
            let result = pending.wait().await?;
            let url: String = serde_json::from_str(&result).map_err(|_| "invalid_play_url")?;
            let broker = Broker::new(policy)?;
            if let Err(error) = broker.validate_url(&url) {
                eprintln!("[lx-media {request_id}] stage=proxy_validation outcome={error}; check saved source domains");
                return Err(error);
            }
            let lock = app.state::<RegistryLock>();
            let _guard = lock.0.lock().await;
            current(&app, &pool, &source_id, &version, epoch, true).await?;
            let sessions = app.state::<crate::music::media_session::MediaSessions>();
            // requestId is a caller-known UUID so a cancelled late IPC can release
            // a session even if its success response never reaches the frontend.
            let url = sessions
                .create_plugin(
                    window.label(),
                    &request_id,
                    &source_id,
                    url,
                    broker,
                )
                .await?;
            if cfg!(debug_assertions) {
                eprintln!("[lx-media {request_id}] stage=proxy_ready url={url}");
            }
            Ok(Playback {
                url,
                session_id: request_id,
                version,
            })
        })
        .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn search_metadata_drops_paths_cookies_urls_and_rejects_duplicates() {
        let info=clean_info(json!({"songmid":"id","name":"song","path":"C:/secret","cookie":"secret","url":"https://secret"})).unwrap();
        assert_eq!(info, json!({"songmid":"id","name":"song"}));
        assert!(clean_info(json!({"path":"C:/secret"})).is_err());
        assert!(clean_info(json!({"songmid":{"nested":true}})).is_err());
        let item = json!({"id":"id","title":"song","artist":"artist","musicInfo":{"songmid":"id"}});
        assert!(
            search_page(&json!({"items":[item.clone()],"nextCursor":null}).to_string()).is_ok()
        );
        assert!(
            search_page(&json!({"items":[item.clone(),item],"nextCursor":null}).to_string())
                .is_err()
        );
    }
    #[test]
    fn capabilities_are_bounded_and_epochs_do_not_allow_disable_enable_aba() {
        let state = RuntimeState::default();
        let before = state.epoch("id").unwrap();
        state.invalidate("id").unwrap();
        state.invalidate("id").unwrap();
        assert_ne!(state.epoch("id").unwrap(), before);
        assert_eq!(state.epoch("other").unwrap(), 0);
        for raw in [
            json!({"sources":{},"extensions":[]}),
            json!({"sources":{"evil":{"type":"music","actions":["musicUrl"],"qualitys":["128k"]}},"extensions":[]}),
        ] {
            assert!(capabilities(&raw.to_string()).is_err());
        }
    }
}
