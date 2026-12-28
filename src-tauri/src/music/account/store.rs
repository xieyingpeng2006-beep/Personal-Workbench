use super::{candidate_cookie, cookie_file, parse_cookie_map};
use base64::{engine::general_purpose::STANDARD, Engine};
use serde::Serialize;
use sqlx::{Row, SqlitePool};
use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    sync::Mutex as SyncMutex,
};
use tauri::Manager;

const ENC_PREFIX: &str = "__enc__:";
static SECRET_IO_LOCK: SyncMutex<()> = SyncMutex::new(());

fn secret_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_config_dir()
        .map_err(|e| format!("配置目录不可用: {e}"))?;
    std::fs::create_dir_all(&dir).map_err(|e| format!("无法创建配置目录: {e}"))?;
    Ok(dir)
}

fn secret_file(dir: &Path, platform: &str) -> PathBuf {
    dir.join(format!("music-account-{platform}.enc"))
}

fn read_secret_map(dir: &Path, platform: &str) -> Result<HashMap<String, String>, String> {
    let path = secret_file(dir, platform);
    match crate::files::read_optional(&path)? {
        None => Ok(HashMap::new()),
        Some(raw) if raw.trim().is_empty() => Ok(HashMap::new()),
        Some(raw) => serde_json::from_str(&raw).map_err(|_| "[storage] 账号密钥文件损坏".into()),
    }
}

fn write_secret_map(
    dir: &Path,
    platform: &str,
    map: &HashMap<String, String>,
) -> Result<(), String> {
    let path = secret_file(dir, platform);
    if map.is_empty() {
        match std::fs::remove_file(&path) {
            Ok(()) => return Ok(()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(()),
            Err(_) => return Err("[storage] 清理账号密钥文件失败".into()),
        }
    }
    std::fs::create_dir_all(dir).map_err(|_| "[storage] 无法创建配置目录".to_string())?;
    let bytes = serde_json::to_vec(map).map_err(|_| "[storage] 账号密钥序列化失败".to_string())?;
    crate::files::atomic_write(&path, &bytes)
        .map_err(|_| "[storage] 账号密钥写入失败".to_string())
}

fn protect_cookie(bytes: &[u8], encrypt: bool) -> Result<Vec<u8>, String> {
    #[cfg(all(test, not(any(windows, target_os = "macos"))))]
    {
        let _ = encrypt;
        return Ok(bytes.to_vec());
    }
    #[cfg(not(all(test, not(any(windows, target_os = "macos")))))]
    {
        crate::llm_providers::protect(bytes, encrypt)
    }
}

/// 将明文 Cookie 加密追加到独立 `.enc` 文件并返回 SQLite 占位引用 `"__enc__:<token>"`。
/// 不会提前删除旧 token，确保后续 SQLite 提交失败时旧凭据不受损。
fn stage_secret(dir: &Path, platform: &str, cookie: &str) -> Result<String, String> {
    let trimmed = cookie.trim();
    if trimmed.is_empty() {
        return Ok(String::new());
    }
    let encrypted = protect_cookie(trimmed.as_bytes(), true)?;
    let encoded = STANDARD.encode(encrypted);
    let token = uuid::Uuid::new_v4().to_string();
    let _guard = SECRET_IO_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let mut map = read_secret_map(dir, platform)?;
    map.insert(token.clone(), encoded);
    write_secret_map(dir, platform, &map)?;
    Ok(format!("{ENC_PREFIX}{token}"))
}

fn remove_secret_token(dir: &Path, platform: &str, token: &str) {
    let _guard = SECRET_IO_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    if let Ok(mut map) = read_secret_map(dir, platform) {
        if map.remove(token).is_some() {
            let _ = write_secret_map(dir, platform, &map);
        }
    }
}

fn prune_secrets(dir: &Path, platform: &str, keep_token: Option<&str>) {
    let _guard = SECRET_IO_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    if let Ok(mut map) = read_secret_map(dir, platform) {
        let before = map.len();
        map.retain(|k, _| keep_token == Some(k.as_str()));
        if map.len() != before {
            let _ = write_secret_map(dir, platform, &map);
        }
    }
}

fn resolve_secret(dir: &Path, platform: &str, stored: &str) -> Result<String, String> {
    let trimmed = stored.trim();
    if trimmed.is_empty() {
        return Ok(String::new());
    }
    let Some(token) = trimmed.strip_prefix(ENC_PREFIX) else {
        // 兼容升级前存放在 SQLite 中的旧明文行，由 ensure_at 负责原地升级。
        return Ok(trimmed.to_string());
    };
    let _guard = SECRET_IO_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let map = read_secret_map(dir, platform)?;
    let encoded = map
        .get(token)
        .ok_or_else(|| "[storage] 账号密钥缺失，请重新登录".to_string())?;
    let cipher = STANDARD
        .decode(encoded)
        .map_err(|_| "[storage] 账号密钥文件损坏".to_string())?;
    let plain = protect_cookie(&cipher, false)?;
    String::from_utf8(plain).map_err(|_| "[storage] 账号密钥解码失败".to_string())
}

fn remove_legacy_platform(legacy_path: &Path, platform: &str) {
    let _guard = SECRET_IO_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let Ok(Some(raw)) = crate::files::read_optional(legacy_path) else {
        return;
    };
    let Ok(mut value) = parse_cookie_map(&raw) else {
        return;
    };
    if let Some(obj) = value.as_object_mut() {
        if obj.remove(platform).is_some() {
            if obj.is_empty() {
                let _ = std::fs::remove_file(legacy_path);
            } else if let Ok(bytes) = serde_json::to_vec(&value) {
                let _ = crate::files::atomic_write(legacy_path, &bytes);
            }
        }
    }
}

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
async fn import_legacy_at(
    pool: &SqlitePool,
    dir: &Path,
    platform: &str,
    cookie: &str,
) -> Result<(), String> {
    let stored = stage_secret(dir, platform, cookie)?;
    let res = sqlx::query("INSERT INTO music_accounts(platform,cookie,revision) VALUES(?,?,?) ON CONFLICT(platform) DO NOTHING")
        .bind(platform)
        .bind(&stored)
        .bind(uuid::Uuid::new_v4().to_string())
        .execute(pool)
        .await
        .map_err(storage);
    match res {
        Ok(done) => {
            if done.rows_affected() == 0 {
                if let Some(token) = stored.strip_prefix(ENC_PREFIX) {
                    remove_secret_token(dir, platform, token);
                }
            }
            Ok(())
        }
        Err(e) => {
            if let Some(token) = stored.strip_prefix(ENC_PREFIX) {
                remove_secret_token(dir, platform, token);
            }
            Err(e)
        }
    }
}
// One credential update spans two stores. The short per-file mutex alone cannot
// protect a staged token while SQLite is awaiting commit. Serialize the entire
// operation across app instances, including legacy migration and token pruning.
async fn account_guard(dir: &Path) -> Result<std::fs::File, String> {
    let file = std::fs::OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(dir.join("music-accounts.lock"))
        .map_err(|_| "[storage] 无法打开账号存储锁")?;
    let deadline = tokio::time::Instant::now() + std::time::Duration::from_secs(5);
    loop {
        match file.try_lock() {
            Ok(()) => return Ok(file),
            Err(std::fs::TryLockError::WouldBlock) if tokio::time::Instant::now() < deadline => {
                tokio::time::sleep(std::time::Duration::from_millis(10)).await;
            }
            Err(_) => return Err("[storage] 账号存储暂时不可用，请重试".into()),
        }
    }
}

async fn ensure_at(
    pool: &SqlitePool,
    dir: &Path,
    legacy_path: Option<&Path>,
    platform: &str,
) -> Result<Account, String> {
    let _guard = account_guard(dir).await?;
    ensure_locked(pool, dir, legacy_path, platform).await
}

async fn ensure_locked(
    pool: &SqlitePool,
    dir: &Path,
    legacy_path: Option<&Path>,
    platform: &str,
) -> Result<Account, String> {
    platform_valid(platform)?;
    let mut row = match account(pool, platform).await? {
        Some(row) => {
            if let Some(path) = legacy_path {
                remove_legacy_platform(path, platform);
            }
            row
        }
        None => {
            // Copy only when no SQLite row exists. A cleared row prevents legacy resurrection.
            // Corrupt legacy data propagates; it is never overwritten or logged.
            let legacy_cookie = if let Some(path) = legacy_path {
                let raw = crate::files::read_optional(path)?.unwrap_or_default();
                let map = parse_cookie_map(&raw)?;
                map[platform].as_str().unwrap_or("").to_string()
            } else {
                String::new()
            };
            import_legacy_at(pool, dir, platform, &legacy_cookie).await?;
            if let Some(path) = legacy_path {
                remove_legacy_platform(path, platform);
            }
            account(pool, platform)
                .await?
                .ok_or("[storage] 账号读取失败")?
        }
    };
    if !row.cookie.trim().is_empty() && !row.cookie.starts_with(ENC_PREFIX) {
        let plain = row.cookie.trim().to_string();
        let staged = stage_secret(dir, platform, &plain)?;
        let updated = sqlx::query(
            "UPDATE music_accounts SET cookie=? WHERE platform=? AND revision=? AND cookie=?",
        )
        .bind(&staged)
        .bind(platform)
        .bind(&row.revision)
        .bind(&row.cookie)
        .execute(pool)
        .await;
        match updated {
            Ok(done) if done.rows_affected() == 1 => {
                prune_secrets(dir, platform, staged.strip_prefix(ENC_PREFIX));
            }
            other => {
                if let Some(token) = staged.strip_prefix(ENC_PREFIX) {
                    remove_secret_token(dir, platform, token);
                }
                other.map_err(storage)?;
                return Err("[storage] 账号已变化，请重新读取".into());
            }
        }
        row.cookie = plain;
    } else {
        row.cookie = resolve_secret(dir, platform, &row.cookie)?;
    }
    Ok(row)
}
async fn ensure(app: &tauri::AppHandle, platform: &str) -> Result<(SqlitePool, Account), String> {
    platform_valid(platform)?;
    let pool = pool(app).await?;
    let dir = secret_dir(app)?;
    let legacy = cookie_file(app).ok();
    let row = ensure_at(&pool, &dir, legacy.as_deref(), platform).await?;
    Ok((pool, row))
}
pub(crate) async fn media_identity(app: &tauri::AppHandle, platform: &str) -> Result<(String, String), String> {
    let (_, account) = ensure(app, platform).await?;
    Ok((account.cookie, account.revision))
}

pub(super) async fn read(app: &tauri::AppHandle, platform: &str) -> Result<String, String> {
    Ok(ensure(app, platform).await?.1.cookie)
}
async fn commit_at(
    pool: &SqlitePool,
    dir: &Path,
    platform: &str,
    cookie: &str,
) -> Result<String, String> {
    platform_valid(platform)?;
    let _guard = account_guard(dir).await?;
    let revision = uuid::Uuid::new_v4().to_string();
    let stored = stage_secret(dir, platform, cookie)?;
    let res = sqlx::query("INSERT INTO music_accounts(platform,cookie,status,revision) VALUES(?,?,'unverified',?) ON CONFLICT(platform) DO UPDATE SET cookie=excluded.cookie,status='unverified',revision=excluded.revision,checked_at=NULL,failure_code=NULL")
        .bind(platform)
        .bind(&stored)
        .bind(&revision)
        .execute(pool)
        .await
        .map_err(storage);
    match res {
        Ok(_) => {
            prune_secrets(dir, platform, stored.strip_prefix(ENC_PREFIX));
            Ok(revision)
        }
        Err(e) => {
            if let Some(token) = stored.strip_prefix(ENC_PREFIX) {
                remove_secret_token(dir, platform, token);
            }
            Err(e)
        }
    }
}
async fn finish_at(
    pool: &SqlitePool,
    dir: &Path,
    platform: &str,
    revision: &str,
    result: Result<Option<String>, String>,
) -> Result<(), String> {
    platform_valid(platform)?;
    let _guard = account_guard(dir).await?;
    let code = result.as_ref().err().map(|error| {
        let public = super::super::failure::public(error.clone());
        public
            .strip_prefix('[')
            .and_then(|s| s.split_once(']'))
            .map(|(kind, _)| kind.to_owned())
            .unwrap_or("UNAVAILABLE".into())
    });
    let new_cookie = result.as_ref().ok().and_then(|opt| opt.as_deref());
    let staged = match new_cookie {
        Some(value) if !value.trim().is_empty() => Some(stage_secret(dir, platform, value)?),
        Some(_) => Some(String::new()),
        None => None,
    };
    let done = sqlx::query("UPDATE music_accounts SET status=?,checked_at=?,failure_code=?,cookie=COALESCE(?,cookie) WHERE platform=? AND revision=? AND cookie<>''")
        .bind(if result.is_ok() { "verified" } else { "unverified" })
        .bind(std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_millis() as i64)
        .bind(code)
        .bind(staged.as_deref())
        .bind(platform)
        .bind(revision)
        .execute(pool)
        .await;
    match done {
        Ok(res) => {
            if let Some(ref stored) = staged {
                if res.rows_affected() == 1 {
                    prune_secrets(dir, platform, stored.strip_prefix(ENC_PREFIX));
                } else if let Some(token) = stored.strip_prefix(ENC_PREFIX) {
                    remove_secret_token(dir, platform, token);
                }
            }
            Ok(())
        }
        Err(e) => {
            if let Some(ref stored) = staged {
                if let Some(token) = stored.strip_prefix(ENC_PREFIX) {
                    remove_secret_token(dir, platform, token);
                }
            }
            Err(storage(e))
        }
    }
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
fn launch(
    pool: SqlitePool,
    dir: PathBuf,
    platform: String,
    revision: String,
    cookie: String,
) -> Job {
    let job_revision = revision.clone();
    let task = tokio::spawn(async move {
        let result = verify(&platform, &cookie).await;
        if finish_at(&pool, &dir, &platform, &revision, result)
            .await
            .is_err()
        {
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
    let dir = secret_dir(app)?;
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
        launch(pool, dir, platform.into(), row.revision, row.cookie),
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
    let dir = secret_dir(app)?;
    let tasks = app.state::<AccountTasks>();
    let mut jobs = tasks.jobs.lock().await;
    // No parsing or network before this durable commit. Nonempty malformed input is saved too.
    let revision = commit_at(&pool, &dir, platform, cookie).await?;
    if let Some(old) = jobs.remove(platform) {
        old.task.abort();
    }
    if !cookie.trim().is_empty() {
        jobs.insert(
            platform.into(),
            launch(pool, dir, platform.into(), revision, cookie.trim().into()),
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
    let dir = secret_dir(&app)?;
    let pool = pool(&app).await?;
    let (row, revision) = {
        let _guard = account_guard(&dir).await?;
        let legacy = cookie_file(&app).ok();
        let row = ensure_locked(&pool, &dir, legacy.as_deref(), &platform).await?;
        if row.cookie.trim().is_empty() {
            return Err("[auth_required] 请先保存账号".into());
        }
        // Reverification changes job identity, never rewrites a possibly stale cookie.
        let revision = uuid::Uuid::new_v4().to_string();
        let result = sqlx::query("UPDATE music_accounts SET status='unverified',revision=?,checked_at=NULL,failure_code=NULL WHERE platform=? AND revision=?")
            .bind(&revision)
            .bind(&platform)
            .bind(&row.revision)
            .execute(&pool)
            .await
            .map_err(storage)?;
        if result.rows_affected() != 1 {
            return Err("[storage] 账号已变化，请重试".into());
        }
        (row, revision)
    };
    if let Some(old) = jobs.remove(&platform) {
        old.task.abort();
    }
    jobs.insert(
        platform.clone(),
        launch(pool, dir, platform, revision, row.cookie),
    );
    Ok(())
}

#[cfg(test)]
mod tests;
