use super::{candidate_cookie, read_cookie_map};
use serde::Serialize;
use sqlx::{Row, SqlitePool};
use std::collections::HashMap;
use tauri::Manager;

#[derive(Default)]
pub struct AccountTasks {
    membership: super::membership::Cache,
    jobs: tokio::sync::Mutex<HashMap<String, (String, tokio::task::JoinHandle<()>)>>,
}
impl Drop for AccountTasks {
    fn drop(&mut self) {
        for (_, handle) in self.jobs.get_mut().values() {
            handle.abort();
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
    result: Result<(), String>,
) -> Result<(), String> {
    let code = result.as_ref().err().map(|error| {
        let public = super::super::failure::public(error.clone());
        public
            .strip_prefix('[')
            .and_then(|s| s.split_once(']'))
            .map(|(kind, _)| kind.to_owned())
            .unwrap_or("UNAVAILABLE".into())
    });
    sqlx::query("UPDATE music_accounts SET status=?,checked_at=?,failure_code=? WHERE platform=? AND revision=? AND cookie<>''")
        .bind(if result.is_ok(){"verified"}else{"unverified"})
        .bind(std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_millis() as i64)
        .bind(code).bind(platform).bind(revision).execute(pool).await.map_err(storage)?;
    Ok(())
}
async fn verify(platform: &str, cookie: &str) -> Result<(), String> {
    let candidate = candidate_cookie(platform, cookie)?;
    match platform {
        "netease" => super::super::netease::validate_account_cookie(&candidate).await,
        "kugou" => super::super::kugou_account::validate_account_cookie(&candidate).await,
        "qqmusic" => super::super::qqmusic::validate_account_cookie(&candidate).await,
        _ => Err("[unsupported] 未知音源".into()),
    }
}
fn launch(
    pool: SqlitePool,
    platform: String,
    revision: String,
    cookie: String,
) -> tokio::task::JoinHandle<()> {
    tokio::spawn(async move {
        let result = verify(&platform, &cookie).await;
        if finish(&pool, &platform, &revision, result).await.is_err() {
            eprintln!("[music.account] verification result could not be persisted");
        }
    })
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
    if let Some((_, old)) = jobs.remove(platform) {
        old.abort();
    }
    if !cookie.trim().is_empty() {
        jobs.insert(
            platform.into(),
            (
                revision.clone(),
                launch(pool, platform.into(), revision, cookie.trim().into()),
            ),
        );
    }
    Ok(())
}
#[tauri::command]
pub async fn music_account_status(
    app: tauri::AppHandle,
    platform: String,
) -> Result<AccountStatus, String> {
    let (pool, row) = ensure(&app, &platform).await?;
    let tasks = app.state::<AccountTasks>();
    let mut jobs = tasks.jobs.lock().await;
    let configured = !row.cookie.trim().is_empty();
    // Upgrade sessions saved before supported official verification, once per revision.
    // A completed job is retained so an overlapping stale status read cannot restart it.
    if matches!(platform.as_str(), "kugou" | "qqmusic")
        && configured
        && row.status == "unverified"
        && row.failure_code.as_deref() == Some("UNSUPPORTED_CAPABILITY")
        && !jobs
            .get(&platform)
            .is_some_and(|(revision, _)| revision == &row.revision)
    {
        jobs.insert(
            platform.clone(),
            (
                row.revision.clone(),
                launch(
                    pool,
                    platform.clone(),
                    row.revision.clone(),
                    row.cookie.clone(),
                ),
            ),
        );
    }
    let verifying = jobs
        .get(&platform)
        .is_some_and(|(revision, task)| revision == &row.revision && !task.is_finished());
    drop(jobs);
    let membership = tasks
        .membership
        .read(
            &platform,
            &row.revision,
            &row.cookie,
            configured && row.status == "verified" && !verifying,
        )
        .await;
    Ok(AccountStatus {
        membership,
        platform,
        configured,
        status: if !configured {
            "unconfigured".into()
        } else if verifying {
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
    if let Some((_, old)) = jobs.remove(&platform) {
        old.abort();
    }
    jobs.insert(
        platform.clone(),
        (
            revision.clone(),
            launch(pool, platform, revision, row.cookie),
        ),
    );
    Ok(())
}

#[cfg(test)]
mod tests;
