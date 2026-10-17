//! Rebuildable lyric cache and explicit, persistent user choices. No audio access.
use crate::{persistence::database_pool, requests::Requests};
use serde::{Deserialize, Serialize};
use sqlx::{FromRow, SqlitePool};
use std::{
    io::Read,
    path::Path,
    time::{SystemTime, UNIX_EPOCH},
};
use tauri_plugin_sql::DbInstances;

const EPOCH: &str = "wb_music_lyric_epoch";
const TTL: i64 = 7 * 24 * 60 * 60 * 1000;
fn storage(error: impl std::fmt::Display) -> String {
    format!("[storage] 歌词存储失败：{error}")
}
fn now() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as i64
}

#[derive(Clone, Deserialize, Serialize)]
pub struct Target {
    source: String,
    id: String,
}
impl Target {
    fn validate(&self) -> Result<(), String> {
        if !["local", "netease"].contains(&self.source.as_str())
            || self.id.trim().is_empty()
            || self.id.len() > 512
        {
            return Err("[invalid_response] 无效的歌词目标".into());
        }
        Ok(())
    }
}
#[derive(Deserialize, Serialize, FromRow)]
pub struct Binding {
    kind: String,
    lrc: String,
    selected_source: Option<String>,
    selected_id: Option<String>,
}
#[derive(Serialize, FromRow)]
pub struct Cached {
    lrc: String,
    expires_at: i64,
}
#[derive(Serialize)]
pub struct LyricState {
    binding: Option<Binding>,
    cache: Option<Cached>,
    generation: i64,
}
#[derive(Deserialize)]
pub struct CacheWrite {
    target: Target,
    cache_key: String,
    metadata_key: String,
    matched: Target,
    lrc: String,
    expires_at: i64,
    generation: i64,
}
fn validate_key(key: &str) -> Result<(), String> {
    if key.is_empty() || key.len() > 4096 {
        Err("[invalid_response] 歌词缓存标识过长或为空".into())
    } else {
        Ok(())
    }
}
fn timed_text(lrc: &str) -> bool {
    lrc.lines().any(|line| {
        let mut rest = line.trim();
        let mut timed = false;
        while let Some(end) = rest
            .strip_prefix('[')
            .and_then(|s| s.find(']').map(|i| i + 1))
        {
            let stamp = &rest[1..end];
            let mut parts = stamp.split([':', '.']);
            if let (Some(m), Some(s), fraction, None) =
                (parts.next(), parts.next(), parts.next(), parts.next())
            {
                timed |= (1..=2).contains(&m.len())
                    && m.bytes().all(|c| c.is_ascii_digit())
                    && (1..=2).contains(&s.len())
                    && s.parse::<u8>().is_ok_and(|s| s < 60)
                    && fraction.is_none_or(|f| {
                        (1..=3).contains(&f.len()) && f.bytes().all(|c| c.is_ascii_digit())
                    });
            }
            rest = rest[end + 1..].trim();
        }
        timed
            && !rest.is_empty()
            && !rest
                .chars()
                .all(|c| c == '.' || c == '…' || c.is_whitespace())
    })
}
fn validate_lrc(lrc: &str) -> Result<(), String> {
    if lrc.chars().count() > 128_000 || !timed_text(lrc) {
        return Err("[invalid_response] 歌词需包含有效时间标记和正文，且不超过 128000 字符".into());
    }
    Ok(())
}
async fn read_state(
    pool: &SqlitePool,
    target: &Target,
    key: &str,
    metadata: &str,
) -> Result<LyricState, String> {
    target.validate()?;
    validate_key(key)?;
    validate_key(metadata)?;
    let mut tx = pool.begin().await.map_err(storage)?;
    let generation = sqlx::query_scalar::<_, String>("SELECT value FROM meta WHERE key=?")
        .bind(EPOCH)
        .fetch_optional(&mut *tx)
        .await
        .map_err(storage)?
        .unwrap_or_else(|| "0".into())
        .parse()
        .map_err(storage)?;
    let binding = sqlx::query_as("SELECT kind,lrc,selected_source,selected_id FROM music_lyric_overrides WHERE target_source=? AND target_id=?").bind(&target.source).bind(&target.id).fetch_optional(&mut *tx).await.map_err(storage)?;
    let cache = sqlx::query_as("SELECT lrc,expires_at FROM music_lyric_cache WHERE cache_key=? AND target_source=? AND target_id=? AND metadata_key=? AND expires_at>? AND matched_source IN ('local','netease')").bind(key).bind(&target.source).bind(&target.id).bind(metadata).bind(now()).fetch_optional(&mut *tx).await.map_err(storage)?;
    tx.commit().await.map_err(storage)?;
    Ok(LyricState {
        binding,
        cache,
        generation,
    })
}
async fn epoch_lock(tx: &mut sqlx::Transaction<'_, sqlx::Sqlite>) -> Result<i64, String> {
    // Acquire the SQLite write lock before checking the generation. An account
    // reset and a late cache write cannot race past one another.
    sqlx::query(
        "INSERT INTO meta(key,value) VALUES (?, '0') ON CONFLICT(key) DO UPDATE SET value=value",
    )
    .bind(EPOCH)
    .execute(&mut **tx)
    .await
    .map_err(storage)?;
    sqlx::query_scalar::<_, String>("SELECT value FROM meta WHERE key=?")
        .bind(EPOCH)
        .fetch_one(&mut **tx)
        .await
        .map_err(storage)?
        .parse()
        .map_err(storage)
}
async fn write_cache(pool: &SqlitePool, row: CacheWrite) -> Result<bool, String> {
    row.target.validate()?;
    row.matched.validate()?;
    validate_key(&row.cache_key)?;
    validate_key(&row.metadata_key)?;
    validate_lrc(&row.lrc)?;
    let time = now();
    if row.expires_at <= time || row.expires_at > time + TTL {
        return Err("[invalid_response] 无效的歌词缓存有效期".into());
    }
    let mut tx = pool.begin().await.map_err(storage)?;
    if epoch_lock(&mut tx).await? != row.generation {
        tx.rollback().await.map_err(storage)?;
        return Ok(false);
    }
    sqlx::query("INSERT INTO music_lyric_cache(cache_key,target_source,target_id,metadata_key,matched_source,matched_id,lrc,fetched_at,expires_at) VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(cache_key) DO UPDATE SET target_source=excluded.target_source,target_id=excluded.target_id,metadata_key=excluded.metadata_key,matched_source=excluded.matched_source,matched_id=excluded.matched_id,lrc=excluded.lrc,fetched_at=excluded.fetched_at,expires_at=excluded.expires_at")
        .bind(row.cache_key).bind(row.target.source).bind(row.target.id).bind(row.metadata_key).bind(row.matched.source).bind(row.matched.id).bind(row.lrc).bind(time).bind(row.expires_at).execute(&mut *tx).await.map_err(storage)?;
    sqlx::query("DELETE FROM music_lyric_cache WHERE expires_at<=? OR cache_key IN (SELECT cache_key FROM music_lyric_cache ORDER BY fetched_at DESC,cache_key DESC LIMIT -1 OFFSET 64)").bind(time).execute(&mut *tx).await.map_err(storage)?;
    loop {
        let total: i64 =
            sqlx::query_scalar("SELECT COALESCE(SUM(length(lrc)),0) FROM music_lyric_cache")
                .fetch_one(&mut *tx)
                .await
                .map_err(storage)?;
        if total <= 1_000_000 {
            break;
        }
        sqlx::query("DELETE FROM music_lyric_cache WHERE cache_key=(SELECT cache_key FROM music_lyric_cache ORDER BY fetched_at,cache_key LIMIT 1)").execute(&mut *tx).await.map_err(storage)?;
    }
    tx.commit().await.map_err(storage)?;
    Ok(true)
}
async fn clear_cache(pool: &SqlitePool) -> Result<(), String> {
    let mut tx = pool.begin().await.map_err(storage)?;
    let epoch = epoch_lock(&mut tx).await?;
    sqlx::query("UPDATE meta SET value=? WHERE key=?")
        .bind((epoch + 1).to_string())
        .bind(EPOCH)
        .execute(&mut *tx)
        .await
        .map_err(storage)?;
    sqlx::query("DELETE FROM music_lyric_cache")
        .execute(&mut *tx)
        .await
        .map_err(storage)?;
    tx.commit().await.map_err(storage)
}
async fn bind(pool: &SqlitePool, target: &Target, binding: Option<Binding>) -> Result<(), String> {
    target.validate()?;
    if let Some(row) = &binding {
        validate_lrc(&row.lrc)?;
        if !((row.kind == "imported_lrc"
            && row.selected_source.is_none()
            && row.selected_id.is_none())
            || (row.kind == "manual_search"
                && row.selected_source.as_deref() == Some("netease")
                && row
                    .selected_id
                    .as_ref()
                    .is_some_and(|id| !id.trim().is_empty() && id.len() <= 512)))
        {
            return Err("[invalid_response] 无效的手动歌词绑定".into());
        }
    }
    let mut tx = pool.begin().await.map_err(storage)?;
    epoch_lock(&mut tx).await?;
    if target.source == "local" && binding.is_some() {
        let exists: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM music_local_track WHERE id=?")
            .bind(&target.id)
            .fetch_one(&mut *tx)
            .await
            .map_err(storage)?;
        if exists == 0 {
            return Err("[unavailable] 曲目已从曲库移除".into());
        }
    }
    if let Some(row) = binding {
        sqlx::query("INSERT INTO music_lyric_overrides(target_source,target_id,kind,lrc,selected_source,selected_id,updated_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT(target_source,target_id) DO UPDATE SET kind=excluded.kind,lrc=excluded.lrc,selected_source=excluded.selected_source,selected_id=excluded.selected_id,updated_at=excluded.updated_at")
            .bind(&target.source).bind(&target.id).bind(row.kind).bind(row.lrc).bind(row.selected_source).bind(row.selected_id).bind(now()).execute(&mut *tx).await.map_err(storage)?;
    } else {
        sqlx::query("DELETE FROM music_lyric_overrides WHERE target_source=? AND target_id=?")
            .bind(&target.source)
            .bind(&target.id)
            .execute(&mut *tx)
            .await
            .map_err(storage)?;
    }
    tx.commit().await.map_err(storage)
}
fn read_import(path: &Path) -> Result<String, String> {
    let meta = std::fs::symlink_metadata(path).map_err(storage)?;
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if meta.file_attributes() & 0x400 != 0 {
            return Err("[permission] 不支持链接文件".into());
        }
    }
    if !meta.is_file()
        || meta.file_type().is_symlink()
        || !path
            .extension()
            .is_some_and(|ext| ext.eq_ignore_ascii_case("lrc"))
        || meta.len() > 1_048_576
    {
        return Err("[invalid_response] 请选择不超过 1 MiB 的普通 .lrc 文件".into());
    }
    let mut bytes = Vec::new();
    std::fs::File::open(path)
        .map_err(storage)?
        .take(1_048_577)
        .read_to_end(&mut bytes)
        .map_err(storage)?;
    if bytes.len() > 1_048_576 {
        return Err("[invalid_response] LRC 文件过大".into());
    }
    let lrc = crate::library::decode_lyric(&bytes)?;
    validate_lrc(&lrc)?;
    Ok(lrc)
}

#[tauri::command]
pub async fn lyric_state(
    window: tauri::Window,
    requests: tauri::State<'_, Requests>,
    databases: tauri::State<'_, DbInstances>,
    target: Target,
    cache_key: String,
    metadata_key: String,
    request_id: String,
) -> Result<LyricState, String> {
    requests
        .run(window.label(), Some(request_id), async {
            read_state(
                &database_pool(&databases).await?,
                &target,
                &cache_key,
                &metadata_key,
            )
            .await
        })
        .await
}
#[tauri::command]
pub async fn lyric_cache_put(
    databases: tauri::State<'_, DbInstances>,
    row: CacheWrite,
) -> Result<bool, String> {
    write_cache(&database_pool(&databases).await?, row).await
}
#[tauri::command]
pub async fn lyric_cache_clear(databases: tauri::State<'_, DbInstances>) -> Result<(), String> {
    clear_cache(&database_pool(&databases).await?).await
}
#[tauri::command]
pub async fn lyric_bind(
    databases: tauri::State<'_, DbInstances>,
    target: Target,
    binding: Option<Binding>,
) -> Result<(), String> {
    bind(&database_pool(&databases).await?, &target, binding).await
}
#[tauri::command]
pub async fn lyric_pick_lrc(app: tauri::AppHandle) -> Result<Option<String>, String> {
    use tauri_plugin_dialog::DialogExt;
    tauri::async_runtime::spawn_blocking(move || {
        let Some(file) = app
            .dialog()
            .file()
            .set_title("导入歌词")
            .add_filter("LRC 歌词", &["lrc"])
            .blocking_pick_file()
        else {
            return Ok(None);
        };
        let path = file.into_path().map_err(storage)?;
        read_import(&path).map(Some)
    })
    .await
    .map_err(storage)?
}

#[cfg(test)]
mod tests;
