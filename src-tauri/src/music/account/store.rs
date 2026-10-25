use super::{candidate_cookie, read_cookie_map};
use serde::Serialize;
use sqlx::{Row, SqlitePool};
use std::collections::HashMap;
use tauri::Manager;

#[derive(Default)]
pub struct AccountTasks {
    membership: super::membership::Cache,
    jobs: tokio::sync::Mutex<HashMap<String, Job>>,
}
struct Job {
    revision: String,
    started_at: i64,
    task: tokio::task::JoinHandle<()>,
}
impl Drop for AccountTasks {
    fn drop(&mut self) {
        for job in self.jobs.get_mut().values() {
            job.task.abort();
        }
    }
}
struct Account {
    cookie: String,
    status: String,
    revision: String,
    checked_at: Option<i64>,
    failure_code: Option<String>,
}
impl<'r> sqlx::FromRow<'r, sqlx::sqlite::SqliteRow> for Account {
    fn from_row(row: &'r sqlx::sqlite::SqliteRow) -> Result<Self, sqlx::Error> {
        Ok(Self {
            cookie: row.try_get("cookie")?,
            status: row.try_get("status")?,
            revision: row.try_get("revision")?,
            checked_at: row.try_get("checked_at")?,
            failure_code: row.try_get("failure_code")?,
        })
    }
}
#[derive(Serialize)]
pub struct AccountStatus {
    membership: Option<super::membership::Membership>,
    platform: String,
    status: String,
    configured: bool,
    revision: String,
    checked_at: Option<i64>,
    failure_code: Option<String>,
}
fn storage(_: sqlx::Error) -> String {
    "[storage] 账号数据库读写失败，请稍后重试".into()
}
fn platform_valid(platform: &str) -> Result<(), String> {
    if matches!(platform, "netease" | "kugou" | "qqmusic") {
        Ok(())
    } else {
        Err("[unsupported] 未知音源".into())
    }
}
async fn pool(app: &tauri::AppHandle) -> Result<SqlitePool, String> {
    crate::persistence::database_pool(&app.state::<tauri_plugin_sql::DbInstances>())
        .await
        .map_err(|_| "[storage] 数据库尚未就绪，请稍后重试".into())
}
async fn account(pool: &SqlitePool, platform: &str) -> Result<Option<Account>, String> {
    sqlx::query_as("SELECT cookie,status,revision,checked_at,failure_code FROM music_accounts WHERE platform=?")
        .bind(platform).fetch_optional(pool).await.map_err(storage)
}
async fn import_legacy(pool: &SqlitePool, platform: &str, cookie: &str) -> Result<(), String> {
    sqlx::query("INSERT INTO music_accounts(platform,cookie,revision) VALUES(?,?,?) ON CONFLICT(platform) DO NOTHING")
        .bind(platform).bind(cookie).bind(uuid::Uuid::new_v4().to_string()).execute(pool).await.map_err(storage)?;
    Ok(())
}
async fn ensure(app: &tauri::AppHandle, platform: &str) -> Result<(SqlitePool, Account), String> {
    platform_valid(platform)?;
    let pool = pool(app).await?;
    if let Some(row) = account(&pool, platform).await? {
        return Ok((pool, row));
    }
    // Copy only when no SQLite row exists. A cleared row prevents legacy resurrection.
    // Corrupt legacy data propagates; it is never overwritten or logged.
    let map = read_cookie_map(app)?;
    import_legacy(&pool, platform, map[platform].as_str().unwrap_or("")).await?;
    let row = account(&pool, platform)
        .await?
        .ok_or("[storage] 账号读取失败")?;
    Ok((pool, row))
}
pub(super) async fn read(app: &tauri::AppHandle, platform: &str) -> Result<String, String> {
    Ok(ensure(app, platform).await?.1.cookie)
}
async fn commit(pool: &SqlitePool, platform: &str, cookie: &str) -> Result<String, String> {
    platform_valid(platform)?;
    let revision = uuid::Uuid::new_v4().to_string();
    sqlx::query("INSERT INTO music_accounts(platform,cookie,status,revision) VALUES(?,?,'unverified',?) ON CONFLICT(platform) DO UPDATE SET cookie=excluded.cookie,status='unverified',revision=excluded.revision,checked_at=NULL,failure_code=NULL")
        .bind(platform).bind(cookie.trim()).bind(&revision).execute(pool).await.map_err(storage)?;
    Ok(revision)
}
async fn finish(
    pool: &SqlitePool,
    platform: &str,
    revision: &str,
    result: Result<Option<String>, String>,
) -> Result<(), String> {
    let code = result.as_ref().err().map(|error| {
        let public = super::super::failure::public(error.clone());
        public
            .strip_prefix('[')
            .and_then(|s| s.split_once(']'))
            .map(|(kind, _)| kind.to_owned())
            .unwrap_or("UNAVAILABLE".into())
    });
    sqlx::query("UPDATE music_accounts SET status=?,checked_at=?,failure_code=?,cookie=COALESCE(?,cookie) WHERE platform=? AND revision=? AND cookie<>''")
        .bind(if result.is_ok(){"verified"}else{"unverified"})
        .bind(std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_millis() as i64)
        .bind(code).bind(result.ok().flatten()).bind(platform).bind(revision).execute(pool).await.map_err(storage)?;
    Ok(())
}
async fn verify(platform: &str, cookie: &str) -> Result<Option<String>, String> {
    let candidate = candidate_cookie(platform, cookie)?;
    match platform {
        "netease" => super::super::netease::validate_account_cookie(&candidate)
            .await
            .map(Some),
        "kugou" => super::super::kugou_account::validate_account_cookie(&candidate)
            .await
            .map(Some),
        "qqmusic" => super::super::qqmusic::validate_account_cookie(&candidate)
            .await
            .map(Some),
        _ => Err("[unsupported] 未知音源".into()),
    }
}
fn launch(pool: SqlitePool, platform: String, revision: String, cookie: String) -> Job {
    let job_revision = revision.clone();
    let task = tokio::spawn(async move {
        let result = verify(&platform, &cookie).await;
        if finish(&pool, &platform, &revision, result).await.is_err() {
            eprintln!("[music.account] verification result could not be persisted");
        }
    });
    Job {
        revision: job_revision,
        started_at: super::session::now_ms(),
        task,
    }
}

const CHECK_INTERVAL: i64 = 6 * 60 * 60 * 1000;
const RETRY_INTERVAL: i64 = 30 * 60 * 1000;
fn due(row: &Account, now: i64) -> bool {
    if row.cookie.trim().is_empty() || row.failure_code.as_deref() == Some("NOT_LOGGED_IN") {
        return false;
    }
    let delay = if row.failure_code.is_some() {
        RETRY_INTERVAL
    } else {
        CHECK_INTERVAL
    };
    row.checked_at
        .is_none_or(|checked| now.saturating_sub(checked) >= delay)
}

// Lock before reading the revision: a concurrent manual save must not be displaced
// by a scheduled job created from a stale row. Failed writes also have a retry floor.
async fn maintain(app: &tauri::AppHandle, platform: &str) -> Result<(), String> {
    let tasks = app.state::<AccountTasks>();
    let mut jobs = tasks.jobs.lock().await;
    let (pool, row) = ensure(app, platform).await?;
    let now = super::session::now_ms();
    if !due(&row, now)
        || jobs.get(platform).is_some_and(|job| {
            job.revision == row.revision
                && (!job.task.is_finished() || now.saturating_sub(job.started_at) < RETRY_INTERVAL)
        })
    {
        return Ok(());
    }
    if let Some(old) = jobs.remove(platform) {
        old.task.abort();
    }
    jobs.insert(
        platform.into(),
        launch(pool, platform.into(), row.revision, row.cookie),
    );
    Ok(())
}

pub(crate) fn start_maintenance(app: tauri::AppHandle) {
    tauri::async_runtime::spawn(async move {
        // The SQL plugin initializes after setup. Retry quietly until ready, and
        // resume within a minute after sleep; network work is independently bounded.
        loop {
            tokio::time::sleep(std::time::Duration::from_secs(60)).await;
            for platform in ["netease", "kugou", "qqmusic"] {
                let _ = maintain(&app, platform).await;
            }
        }
    });
}
pub(crate) async fn save(
    app: &tauri::AppHandle,
    platform: &str,
    cookie: &str,
) -> Result<(), String> {
    platform_valid(platform)?;
    let pool = pool(app).await?;
    let tasks = app.state::<AccountTasks>();
    let mut jobs = tasks.jobs.lock().await;
    // No parsing or network before this durable commit. Nonempty malformed input is saved too.
    let revision = commit(&pool, platform, cookie).await?;
    if let Some(old) = jobs.remove(platform) {
        old.task.abort();
    }
    if !cookie.trim().is_empty() {
        jobs.insert(
            platform.into(),
            launch(pool, platform.into(), revision, cookie.trim().into()),
        );
    }
    Ok(())
}
#[tauri::command]
pub async fn music_account_status(
    app: tauri::AppHandle,
    platform: String,
) -> Result<AccountStatus, String> {
    maintain(&app, &platform).await?;
    let tasks = app.state::<AccountTasks>();
    let jobs = tasks.jobs.lock().await;
    let (_, row) = ensure(&app, &platform).await?;
    let configured = !row.cookie.trim().is_empty();
    let verifying = jobs
        .get(&platform)
        .is_some_and(|job| job.revision == row.revision && !job.task.is_finished());
    drop(jobs);
    let membership = tasks
        .membership
        .read(
            &platform,
            &row.revision,
            &row.cookie,
            configured && row.status == "verified",
        )
        .await;
    Ok(AccountStatus {
        membership,
        platform,
        configured,
        status: if !configured {
            "unconfigured".into()
        } else if verifying && row.status != "verified" {
            "verifying".into()
        } else {
            row.status
        },
        revision: row.revision,
        checked_at: row.checked_at,
        failure_code: row.failure_code,
    })
}
#[tauri::command]
pub async fn music_verify_account(app: tauri::AppHandle, platform: String) -> Result<(), String> {
    let tasks = app.state::<AccountTasks>();
    let mut jobs = tasks.jobs.lock().await;
    let (pool, row) = ensure(&app, &platform).await?;
    if row.cookie.trim().is_empty() {
        return Err("[auth_required] 请先保存账号".into());
    }
    let revision = commit(&pool, &platform, &row.cookie).await?;
    if let Some(old) = jobs.remove(&platform) {
        old.task.abort();
    }
    jobs.insert(
        platform.clone(),
        launch(pool, platform, revision, row.cookie),
    );
    Ok(())
}

#[cfg(test)]
mod tests;
