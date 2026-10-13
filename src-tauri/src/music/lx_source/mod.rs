pub mod broker;
#[cfg(windows)]
pub mod job;
pub mod protocol;
pub mod store;
#[cfg(windows)]
pub mod supervisor;
#[cfg(not(windows))]
pub mod supervisor {
    #[derive(Default)]
    pub struct Supervisor;
}

use tauri::Manager;
#[derive(Default)]
pub struct RegistryLock(tokio::sync::Mutex<()>);
fn root(app: &tauri::AppHandle) -> Result<std::path::PathBuf, String> {
    Ok(app
        .path()
        .app_data_dir()
        .map_err(|_| "source_directory")?
        .join("lx-sources"))
}

#[tauri::command]
pub async fn lx_import_source(
    app: tauri::AppHandle,
    source_id: Option<String>,
    name: String,
    script: String,
    allowed_domains: Vec<String>,
) -> Result<store::Source, String> {
    let policy = broker::Policy::new(allowed_domains)?;
    let lock = app.state::<RegistryLock>();
    // Bounded admission to storage; no queue of large scripts waiting on a lock.
    let _guard = lock.0.try_lock().map_err(|_| "registry_busy")?;
    let pool = crate::persistence::database_pool(&app.state()).await?;
    let result = store::import(&pool, &root(&app)?, source_id, name, script, policy).await?;
    #[cfg(windows)]
    app.state::<supervisor::Supervisor>()
        .cancel_source(&result.id);
    Ok(result)
}
#[tauri::command]
pub async fn lx_list_sources(app: tauri::AppHandle) -> Result<Vec<store::Source>, String> {
    let pool = crate::persistence::database_pool(&app.state()).await?;
    store::list(&pool).await
}

/// Explicit diagnostic execution only. Import never runs third-party code and
/// no plugin is automatically enabled or added to a playback queue in this step.
#[tauri::command]
pub async fn lx_test_source(
    app: tauri::AppHandle,
    window: tauri::Window,
    source_id: String,
    request_id: String,
) -> Result<String, String> {
    #[cfg(not(windows))]
    {
        let _ = (app, window, source_id, request_id);
        Err("sandbox_unavailable".into())
    }
    #[cfg(windows)]
    {
        let requests = app.state::<crate::requests::Requests>();
        requests
            .run(window.label(), Some(request_id), async {
                let pool = crate::persistence::database_pool(&app.state()).await?;
                let (version, script, policy) =
                    store::load(&pool, &root(&app)?, &source_id).await?;
                let result = app
                    .state::<supervisor::Supervisor>()
                    .execute(
                        std::env::current_exe().map_err(|_| "worker_path")?,
                        window.label().into(),
                        source_id.clone(),
                        script,
                        policy,
                        std::time::Duration::from_secs(5),
                    )
                    .await?;
                store::is_current(&pool, &source_id, &version).await?;
                Ok(result)
            })
            .await
    }
}

#[cfg(test)]
mod tests;
