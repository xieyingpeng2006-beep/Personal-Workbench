//! Local playlists own stable identities and metadata snapshots, never media URLs.
use crate::{persistence::database_pool, requests::Requests};
use serde::{Deserialize, Serialize};
use sqlx::{Row, SqlitePool};
use std::{
    collections::HashMap,
    sync::Mutex,
    time::{Instant, SystemTime, UNIX_EPOCH},
};
use tauri_plugin_sql::DbInstances;
pub(crate) mod m3u;
const MAX_TRACKS: usize = 10_000;
fn error(e: impl std::fmt::Display) -> String {
    format!("[storage] 歌单操作失败：{e}")
}
fn now() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as i64
}
fn name(value: &str) -> Result<String, String> {
    let value = value.trim();
    if value.is_empty() || value.chars().count() > 100 || value.chars().any(char::is_control) {
        return Err("[invalid_response] 歌单名称需为 1–100 个有效字符".into());
    }
    Ok(value.into())
}
#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Song {
    source: String,
    id: String,
    name: String,
    #[serde(default)]
    artist: String,
    #[serde(default)]
    album: String,
    #[serde(default)]
    duration_ms: i64,
    // Only public artwork URLs may enter snapshots; never audio/asset paths.
    #[serde(default)]
    pic: String,
}
impl Song {
    fn validate(&mut self) -> Result<(), String> {
        let cloud_track = self.source == "kugou"
            && self
                .id
                .strip_prefix("mix_")
                .and_then(|s| s.split_once('_'))
                .is_some_and(|(id, hash)| {
                    !id.is_empty()
                        && id.len() <= 20
                        && id.bytes().all(|b| b.is_ascii_digit())
                        && hash.len() == 32
                        && hash.bytes().all(|b| b.is_ascii_hexdigit())
                });
        if matches!(self.source.as_str(), "kugou" | "qqmusic")
            && (self.id.len() > 96
                || (!self.id.bytes().all(|b| b.is_ascii_alphanumeric()) && !cloud_track))
        {
            return Err("[invalid_response] 无效的酷狗歌曲标识".into());
        }
        if !["local", "netease", "kugou", "qqmusic"].contains(&self.source.as_str())
            || self.id.trim().is_empty()
            || self.id.len() > 512
            || self.id.chars().any(char::is_control)
            || self.name.trim().is_empty()
            || self.name.chars().count() > 512
            || self.artist.chars().count() > 4096
            || self.album.chars().count() > 512
            || [&self.name, &self.artist, &self.album]
                .iter()
                .any(|v| v.chars().any(char::is_control))
            || self.duration_ms < 0
        {
            return Err("[invalid_response] 无效的歌曲快照，不支持会话文件或临时音频地址".into());
        }
        self.pic = artwork_url(&self.pic).unwrap_or_default();
        Ok(())
    }
}
fn artwork_url(value: &str) -> Option<String> {
    if value.len() > 4096 {
        return None;
    }
    crate::system_media::online_url(value).ok().map(Into::into)
}
#[derive(Serialize)]
pub struct Playlist {
    id: String,
    name: String,
    track_count: i64,
    artwork: Option<Song>,
    combined: bool,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    sources: Vec<String>,
}
#[derive(Serialize)]
pub struct Item {
    id: String,
    song: Song,
    valid: bool,
    reason: Option<String>,
    /// Addition timestamp used by the "by added time" sort modes.
    added_at: i64,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ArtworkRepair {
    song_id: String,
    pic: String,
}
const MAX_ARTWORK_REPAIRS: usize = 24;
#[derive(Clone)]
struct Entry {
    song: Song,
    path: Option<String>,
}
#[derive(Serialize)]
pub struct CommitResult {
    id: String,
    added: usize,
    duplicates: usize,
    skipped: usize,
    persisted: bool,
}
struct Draft {
    entries: Vec<Entry>,
    skipped: usize,
    created: Instant,
}
#[derive(Default)]
pub struct Drafts(Mutex<HashMap<(String, String), Draft>>);
#[derive(Serialize)]
pub struct Preview {
    token: String,
    name: String,
    valid_count: usize,
    invalid_count: usize,
    issues: Vec<String>,
}

async fn list(pool: &SqlitePool) -> Result<Vec<Playlist>, String> {
    // Retired QQ rows may contain invalid legacy snapshots. Keep them on disk,
    // but only re-enable readable QQ entries (the same filter is used by items).
    let rows=sqlx::query("SELECT p.id,p.name,p.combined,COUNT(t.id) AS track_count,GROUP_CONCAT(DISTINCT t.source) AS sources,(SELECT snapshot_json FROM playlist_tracks a WHERE a.playlist_id=p.id AND (a.source IN ('local','netease','kugou') OR (a.source='qqmusic' AND json_valid(a.snapshot_json))) ORDER BY a.position,a.id LIMIT 1) AS artwork FROM playlists p LEFT JOIN playlist_tracks t ON t.playlist_id=p.id AND (t.source IN ('local','netease','kugou') OR (t.source='qqmusic' AND json_valid(t.snapshot_json))) GROUP BY p.id ORDER BY p.created_at,p.id").fetch_all(pool).await.map_err(error)?;
    rows.into_iter()
        .map(|row| {
            let snapshot: Option<String> = row.try_get("artwork").map_err(error)?;
            let mut artwork: Option<Song> = snapshot
                .as_deref()
                .map(serde_json::from_str)
                .transpose()
                .map_err(error)?;
            if let Some(song) = &mut artwork {
                song.validate()?;
            }
            let raw_sources: Option<String> = row.try_get("sources").map_err(error)?;
            let sources: Vec<String> = raw_sources
                .map(|s| {
                    s.split(',')
                        .map(str::trim)
                        .filter(|v| matches!(*v, "local" | "netease" | "kugou" | "qqmusic"))
                        .map(String::from)
                        .collect()
                })
                .unwrap_or_default();
            Ok(Playlist {
                id: row.try_get("id").map_err(error)?,
                name: row.try_get("name").map_err(error)?,
                track_count: row.try_get("track_count").map_err(error)?,
                artwork,
                combined: row.try_get("combined").map_err(error)?,
                sources,
            })
        })
        .collect()
}
async fn local(pool: &SqlitePool, id: &str) -> Result<Option<Entry>, String> {
    let row=sqlx::query("SELECT id,title,artists_json,album,duration_ms,canonical_path,availability FROM music_local_track WHERE id=?").bind(id).fetch_optional(pool).await.map_err(error)?;
    let Some(row) = row else { return Ok(None) };
    let path: String = row.try_get("canonical_path").map_err(error)?;
    let readable_path = path.clone();
    if row.try_get::<String, _>("availability").map_err(error)? != "available"
        || !tauri::async_runtime::spawn_blocking(move || {
            crate::library::asset::readable(&readable_path).is_ok()
        })
        .await
        .map_err(error)?
    {
        return Ok(None);
    }
    let artists: Vec<String> =
        serde_json::from_str(row.try_get("artists_json").map_err(error)?).map_err(error)?;
    Ok(Some(Entry {
        song: Song {
            source: "local".into(),
            id: id.into(),
            name: row.try_get("title").map_err(error)?,
            artist: artists.join("/"),
            album: row
                .try_get::<Option<String>, _>("album")
                .map_err(error)?
                .unwrap_or_default(),
            duration_ms: row
                .try_get::<Option<i64>, _>("duration_ms")
                .map_err(error)?
                .unwrap_or_default(),
            pic: String::new(),
        },
        path: Some(path),
    }))
}
async fn items(pool: &SqlitePool, id: &str) -> Result<Vec<Item>, String> {
    let rows=sqlx::query("SELECT id,source,source_id,local_track_id,snapshot_json,added_at FROM playlist_tracks WHERE playlist_id=? AND (source IN ('local','netease','kugou') OR (source='qqmusic' AND json_valid(snapshot_json))) ORDER BY position,id").bind(id).fetch_all(pool).await.map_err(error)?;
    let mut out = Vec::new();
    for row in rows {
        let mut song: Song =
            serde_json::from_str(row.try_get("snapshot_json").map_err(error)?).map_err(error)?;
        song.validate()?;
        let source: String = row.try_get("source").map_err(error)?;
        let source_id: String = row.try_get("source_id").map_err(error)?;
        if song.source != source || song.id != source_id {
            return Err("[invalid_response] 歌单快照与歌曲身份不一致".into());
        }
        let mut valid = true;
        if source == "local" {
            let linked: Option<String> = row.try_get("local_track_id").map_err(error)?;
            if linked.as_deref() == Some(source_id.as_str()) {
                if let Some(current) = local(pool, &source_id).await? {
                    song = current.song;
                } else {
                    valid = false;
                }
            } else {
                valid = false;
            }
        }
        out.push(Item {
            id: row.try_get("id").map_err(error)?,
            song,
            valid,
            reason: (!valid).then(|| "失效：文件缺失或曲目已移除".into()),
            added_at: row.try_get("added_at").map_err(error)?,
        });
    }
    Ok(out)
}
/// Best-effort repair of missing Kugou artwork in existing snapshots. Only
/// fills an empty `pic` on a validated, identity-matching Kugou snapshot; any
/// malformed, foreign or already-filled row is left untouched.
async fn update_artwork(
    pool: &SqlitePool,
    playlist_id: &str,
    repairs: &[ArtworkRepair],
) -> Result<u64, String> {
    if repairs.len() > MAX_ARTWORK_REPAIRS {
        return Err("[invalid_response] 封面修复条目过多".into());
    }
    let mut updated = 0u64;
    let mut tx = pool.begin().await.map_err(error)?;
    for repair in repairs {
        let Some(pic) = artwork_url(&repair.pic) else {
            continue;
        };
        let row: Option<(String, String)> = sqlx::query_as(
            "SELECT id,snapshot_json FROM playlist_tracks WHERE playlist_id=? AND source='kugou' AND source_id=? AND json_valid(snapshot_json)",
        )
        .bind(playlist_id)
        .bind(&repair.song_id)
        .fetch_optional(&mut *tx)
        .await
        .map_err(error)?;
        let Some((item_id, raw)) = row else {
            continue;
        };
        let Ok(mut song) = serde_json::from_str::<Song>(&raw) else {
            continue;
        };
        if song.source != "kugou" || song.id != repair.song_id || !song.pic.is_empty() {
            continue;
        }
        song.pic = pic;
        if song.validate().is_err() {
            continue;
        }
        let snapshot = serde_json::to_string(&song).map_err(error)?;
        let changed = sqlx::query(
            "UPDATE playlist_tracks SET snapshot_json=? WHERE id=? AND playlist_id=? AND source='kugou'",
        )
        .bind(snapshot)
        .bind(&item_id)
        .bind(playlist_id)
        .execute(&mut *tx)
        .await
        .map_err(error)?
        .rows_affected();
        updated += changed;
    }
    tx.commit().await.map_err(error)?;
    Ok(updated)
}
async fn save(pool: &SqlitePool, id: Option<String>, title: String, combined: bool) -> Result<String, String> {
    let title = name(&title)?;
    let time = now();
    let mut tx = pool.begin().await.map_err(error)?;
    let id = if let Some(id) = id {
        let changed = sqlx::query("UPDATE playlists SET name=?,updated_at=? WHERE id=?")
            .bind(title)
            .bind(time)
            .bind(&id)
            .execute(&mut *tx)
            .await
            .map_err(error)?
            .rows_affected();
        if changed != 1 {
            return Err("[unavailable] 歌单已删除".into());
        }
        id
    } else {
        let id = uuid::Uuid::new_v4().to_string();
        sqlx::query("INSERT INTO playlists(id,name,created_at,updated_at,combined) VALUES(?,?,?,?,?)")
            .bind(&id)
            .bind(title)
            .bind(time)
            .bind(time)
            .bind(combined)
            .execute(&mut *tx)
            .await
            .map_err(error)?;
        id
    };
    tx.commit().await.map_err(error)?;
    Ok(id)
}
async fn commit(
    pool: &SqlitePool,
    id: Option<String>,
    title: Option<String>,
    entries: Vec<Entry>,
    mut skipped: usize,
    combined: bool,
) -> Result<CommitResult, String> {
    if entries.len() > MAX_TRACKS {
        return Err("[invalid_response] 单次添加不能超过 10000 首".into());
    }
    // Refresh local identities immediately before committing. A preview never
    // grants new paths or inserts arbitrary files into the library.
    let mut ready = Vec::new();
    for mut entry in entries {
        entry.song.validate()?;
        if entry.song.source == "local" {
            if let Some(current) = local(pool, &entry.song.id).await? {
                ready.push(current)
            } else {
                skipped += 1;
            }
        } else {
            entry.path = None;
            ready.push(entry);
        }
    }
    if ready.is_empty() {
        return Err("[unavailable] 没有可添加的有效歌曲，原歌单保持不变".into());
    }
    let combined = combined || ready.iter().any(|entry| entry.song.source != "local");
    let time = now();
    let mut tx = pool.begin().await.map_err(error)?;
    let id = if let Some(id) = id {
        if sqlx::query("UPDATE playlists SET updated_at=? WHERE id=?")
            .bind(time)
            .bind(&id)
            .execute(&mut *tx)
            .await
            .map_err(error)?
            .rows_affected()
            != 1
        {
            return Err("[unavailable] 歌单已删除".into());
        }
        id
    } else {
        let id = uuid::Uuid::new_v4().to_string();
        sqlx::query("INSERT INTO playlists(id,name,created_at,updated_at,combined) VALUES(?,?,?,?,?)")
            .bind(&id)
            .bind(name(&title.unwrap_or_default())?)
            .bind(time)
            .bind(time)
            .bind(combined)
            .execute(&mut *tx)
            .await
            .map_err(error)?;
        id
    };
    let count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM playlist_tracks WHERE playlist_id=?")
        .bind(&id)
        .fetch_one(&mut *tx)
        .await
        .map_err(error)?;
    let mut existing_keys: std::collections::HashSet<(String, String)> = sqlx::query_as(
        "SELECT source,source_id FROM playlist_tracks WHERE playlist_id=?",
    )
    .bind(&id)
    .fetch_all(&mut *tx)
    .await
    .map_err(error)?
    .into_iter()
    .collect();
    let mut fresh = Vec::new();
    let mut duplicates = 0usize;
    for entry in ready {
        if existing_keys.insert((entry.song.source.clone(), entry.song.id.clone())) {
            fresh.push(entry);
        } else {
            duplicates += 1;
        }
    }
    if count + fresh.len() as i64 > MAX_TRACKS as i64 {
        return Err("[invalid_response] 歌单最多保存 10000 首歌曲".into());
    }
    if fresh.iter().any(|entry| entry.song.source != "local") {
        sqlx::query("UPDATE playlists SET combined=1 WHERE id=?")
            .bind(&id)
            .execute(&mut *tx)
            .await
            .map_err(error)?;
    }
    let added = fresh.len();
    let max_added_at: i64 = sqlx::query_scalar(
        "SELECT COALESCE(MAX(added_at),0) FROM playlist_tracks WHERE playlist_id=?",
    )
    .bind(&id)
    .fetch_one(&mut *tx)
    .await
    .map_err(error)?;
    let base_added_at = time.max(max_added_at.saturating_add(1));
    if added > 0 {
        // New entries go above the existing manual order, while every existing
        // row keeps its relative order (matching Android's new-add-at-top rule).
        sqlx::query("UPDATE playlist_tracks SET position=position+? WHERE playlist_id=?")
            .bind(added as i64)
            .bind(&id)
            .execute(&mut *tx)
            .await
            .map_err(error)?;
    }
    for (position, entry) in fresh.iter().enumerate() {
        let local_id = (entry.song.source == "local").then_some(&entry.song.id);
        // FK rechecks concurrent library removal on this transaction connection.
        let changed=sqlx::query("INSERT INTO playlist_tracks(id,playlist_id,source,source_id,local_track_id,snapshot_json,local_path_snapshot,position,added_at) VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(playlist_id,source,source_id) DO NOTHING")
            .bind(uuid::Uuid::new_v4().to_string()).bind(&id).bind(&entry.song.source).bind(&entry.song.id).bind(local_id).bind(serde_json::to_string(&entry.song).map_err(error)?).bind(&entry.path).bind(position as i64).bind(base_added_at + (added - 1 - position) as i64).execute(&mut *tx).await.map_err(error)?.rows_affected();
        if changed != 1 {
            return Err("[storage] 歌单添加发生冲突，原歌单保持不变".into());
        }
    }
    tx.commit().await.map_err(error)?;
    Ok(CommitResult {
        id,
        added,
        duplicates,
        skipped,
        persisted: true,
    })
}

#[tauri::command]
pub async fn playlist_list(
    window: tauri::Window,
    requests: tauri::State<'_, Requests>,
    databases: tauri::State<'_, DbInstances>,
    request_id: String,
) -> Result<Vec<Playlist>, String> {
    requests
        .run(window.label(), Some(request_id), async {
            list(&database_pool(&databases).await?).await
        })
        .await
}
#[tauri::command]
pub async fn playlist_items(
    window: tauri::Window,
    requests: tauri::State<'_, Requests>,
    databases: tauri::State<'_, DbInstances>,
    id: String,
    request_id: String,
) -> Result<Vec<Item>, String> {
    requests
        .run(window.label(), Some(request_id), async {
            items(&database_pool(&databases).await?, &id).await
        })
        .await
}
#[tauri::command]
pub async fn playlist_update_artwork(
    window: tauri::Window,
    requests: tauri::State<'_, Requests>,
    databases: tauri::State<'_, DbInstances>,
    request_id: String,
    id: String,
    repairs: Vec<ArtworkRepair>,
) -> Result<u64, String> {
    requests
        .run(window.label(), Some(request_id), async {
            update_artwork(&database_pool(&databases).await?, &id, &repairs).await
        })
        .await
}
async fn upgrade(pool: &SqlitePool, id: &str) -> Result<(), String> {
    // An atomic flag change preserves even unavailable tracks, IDs and order.
    let changed = sqlx::query("UPDATE playlists SET combined=1,updated_at=? WHERE id=? AND combined=0")
        .bind(now())
        .bind(id)
        .execute(pool)
        .await
        .map_err(error)?
        .rows_affected();
    if changed != 1 {
        return Err("[unavailable] 歌单已删除或已升级，请刷新".into());
    }
    Ok(())
}

#[tauri::command]
pub async fn playlist_upgrade(
    databases: tauri::State<'_, DbInstances>,
    id: String,
) -> Result<(), String> {
    upgrade(&database_pool(&databases).await?, &id).await
}

#[tauri::command]
pub async fn playlist_save(
    databases: tauri::State<'_, DbInstances>,
    id: Option<String>,
    name: String,
    combined: Option<bool>,
) -> Result<String, String> {
    save(&database_pool(&databases).await?, id, name, combined.unwrap_or(false)).await
}
#[tauri::command]
pub async fn playlist_delete(
    databases: tauri::State<'_, DbInstances>,
    id: String,
) -> Result<(), String> {
    sqlx::query("DELETE FROM playlists WHERE id=?")
        .bind(id)
        .execute(&database_pool(&databases).await?)
        .await
        .map_err(error)?;
    Ok(())
}
#[tauri::command]
pub async fn playlist_remove(
    databases: tauri::State<'_, DbInstances>,
    id: String,
    item_id: String,
) -> Result<(), String> {
    sqlx::query("DELETE FROM playlist_tracks WHERE playlist_id=? AND id=?")
        .bind(id)
        .bind(item_id)
        .execute(&database_pool(&databases).await?)
        .await
        .map_err(error)?;
    Ok(())
}
async fn move_items(pool: &SqlitePool, id: &str, item_ids: &[String], up: bool) -> Result<(), String> {
    let selected: std::collections::HashSet<_> = item_ids.iter().map(String::as_str).collect();
    let mut tx = pool.begin().await.map_err(error)?;
    // Claim the write transaction before reading positions for the whole selection.
    sqlx::query("UPDATE playlists SET updated_at=? WHERE id=?")
        .bind(now())
        .bind(id)
        .execute(&mut *tx)
        .await
        .map_err(error)?;
    let rows: Vec<(String, i64)> = sqlx::query_as(
        "SELECT id,position FROM playlist_tracks WHERE playlist_id=? AND json_valid(snapshot_json) ORDER BY position,id",
    )
    .bind(id)
    .fetch_all(&mut *tx)
    .await
    .map_err(error)?;
    let mut order: Vec<usize> = (0..rows.len()).collect();
    let is_selected = |i: usize| selected.contains(rows[i].0.as_str());
    if up {
        for i in 1..order.len() {
            if is_selected(order[i]) && !is_selected(order[i - 1]) { order.swap(i, i - 1); }
        }
    } else {
        for i in (1..order.len()).rev() {
            if is_selected(order[i - 1]) && !is_selected(order[i]) { order.swap(i - 1, i); }
        }
    }
    for (position, index) in order.into_iter().enumerate() {
        if position != index {
            sqlx::query("UPDATE playlist_tracks SET position=? WHERE playlist_id=? AND id=?")
                .bind(rows[position].1)
                .bind(id)
                .bind(&rows[index].0)
                .execute(&mut *tx)
                .await
                .map_err(error)?;
        }
    }
    tx.commit().await.map_err(error)?;
    Ok(())
}
#[tauri::command]
pub async fn playlist_move(
    databases: tauri::State<'_, DbInstances>,
    id: String,
    item_ids: Vec<String>,
    up: bool,
) -> Result<(), String> {
    move_items(&database_pool(&databases).await?, &id, &item_ids, up).await
}
async fn reorder_items(pool: &SqlitePool, id: &str, ordered_ids: &[String]) -> Result<(), String> {
    let mut tx = pool.begin().await.map_err(error)?;
    sqlx::query("UPDATE playlists SET updated_at=? WHERE id=?")
        .bind(now())
        .bind(id)
        .execute(&mut *tx)
        .await
        .map_err(error)?;
    let rows: Vec<(String, i64)> = sqlx::query_as(
        "SELECT id,position FROM playlist_tracks WHERE playlist_id=? AND json_valid(snapshot_json) ORDER BY position,id",
    )
    .bind(id)
    .fetch_all(&mut *tx)
    .await
    .map_err(error)?;
    if rows.len() <= 1 {
        tx.commit().await.map_err(error)?;
        return Ok(());
    }
    let existing: std::collections::HashSet<&str> = rows.iter().map(|(row_id, _)| row_id.as_str()).collect();
    let mut seen: std::collections::HashSet<&str> = std::collections::HashSet::new();
    let mut final_ids: Vec<&str> = Vec::with_capacity(rows.len());
    for item_id in ordered_ids {
        let key = item_id.as_str();
        if existing.contains(key) && seen.insert(key) {
            final_ids.push(key);
        }
    }
    for (row_id, _) in &rows {
        let key = row_id.as_str();
        if seen.insert(key) {
            final_ids.push(key);
        }
    }
    for (position, item_id) in final_ids.into_iter().enumerate() {
        sqlx::query("UPDATE playlist_tracks SET position=? WHERE playlist_id=? AND id=?")
            .bind(rows[position].1)
            .bind(id)
            .bind(item_id)
            .execute(&mut *tx)
            .await
            .map_err(error)?;
    }
    tx.commit().await.map_err(error)?;
    Ok(())
}
#[tauri::command]
pub async fn playlist_reorder(
    databases: tauri::State<'_, DbInstances>,
    id: String,
    ordered_ids: Vec<String>,
) -> Result<(), String> {
    reorder_items(&database_pool(&databases).await?, &id, &ordered_ids).await
}
#[tauri::command]
pub async fn playlist_remove_many(
    databases: tauri::State<'_, DbInstances>,
    id: String,
    item_ids: Vec<String>,
) -> Result<u64, String> {
    let encoded = serde_json::to_string(&item_ids).map_err(error)?;
    let result = sqlx::query("DELETE FROM playlist_tracks WHERE playlist_id=? AND id IN (SELECT value FROM json_each(?))")
        .bind(id)
        .bind(encoded)
        .execute(&database_pool(&databases).await?)
        .await
        .map_err(error)?;
    Ok(result.rows_affected())
}
#[tauri::command]
pub async fn playlist_add(
    databases: tauri::State<'_, DbInstances>,
    id: Option<String>,
    name: Option<String>,
    songs: Vec<Song>,
    combined: Option<bool>,
) -> Result<CommitResult, String> {
    commit(
        &database_pool(&databases).await?,
        id,
        name,
        songs
            .into_iter()
            .map(|song| Entry { song, path: None })
            .collect(),
        0,
        combined.unwrap_or(false),
    )
    .await
}

#[tauri::command]
pub async fn playlist_pick_import(
    folder: Option<bool>,
    window: tauri::Window,
    app: tauri::AppHandle,
    databases: tauri::State<'_, DbInstances>,
    drafts: tauri::State<'_, Drafts>,
) -> Result<Option<Preview>, String> {
    use tauri_plugin_dialog::DialogExt;
    let path = tauri::async_runtime::spawn_blocking(move || {
        if folder.unwrap_or(false) {
            return app
                .dialog()
                .file()
                .set_title("选择包含 M3U 的文件夹")
                .blocking_pick_folder();
        }
        app.dialog()
            .file()
            .set_title("导入 M3U 歌单")
            .add_filter("M3U 歌单", &["m3u", "m3u8"])
            .blocking_pick_file()
    })
    .await
    .map_err(error)?;
    let Some(path) = path else { return Ok(None) };
    let path = path.into_path().map_err(error)?;
    let pool = database_pool(&databases).await?;
    let records = sqlx::query("SELECT id,canonical_path FROM music_local_track")
        .fetch_all(&pool)
        .await
        .map_err(error)?;
    let known: HashMap<String, String> = records
        .into_iter()
        .map(|row| {
            Ok((
                row.try_get("canonical_path").map_err(error)?,
                row.try_get("id").map_err(error)?,
            ))
        })
        .collect::<Result<_, String>>()?;
    let (title, entries, issues) = tauri::async_runtime::spawn_blocking(move || {
        let path = m3u::import_path(&path)?;
        m3u::read(&path, &known)
    })
    .await
    .map_err(error)??;
    let token = uuid::Uuid::new_v4().to_string();
    let invalid_count = issues.len();
    let valid_count = entries.len();
    let mut state = drafts.0.lock().map_err(error)?;
    state.retain(|_, draft| draft.created.elapsed().as_secs() < 900);
    if state.len() >= 16 {
        return Err("[storage] 导入预览过多，请稍后重试".into());
    }
    state.insert(
        (window.label().into(), token.clone()),
        Draft {
            entries,
            skipped: invalid_count,
            created: Instant::now(),
        },
    );
    Ok(Some(Preview {
        token,
        name: title,
        valid_count,
        invalid_count,
        issues: issues.into_iter().take(100).collect(),
    }))
}
#[tauri::command]
pub fn playlist_discard_import(
    window: tauri::Window,
    drafts: tauri::State<'_, Drafts>,
    token: String,
) -> Result<(), String> {
    drafts
        .0
        .lock()
        .map_err(error)?
        .remove(&(window.label().into(), token));
    Ok(())
}
#[tauri::command]
pub async fn playlist_commit_import(
    window: tauri::Window,
    databases: tauri::State<'_, DbInstances>,
    drafts: tauri::State<'_, Drafts>,
    token: String,
    id: Option<String>,
    name: Option<String>,
) -> Result<CommitResult, String> {
    let draft = drafts
        .0
        .lock()
        .map_err(error)?
        .remove(&(window.label().into(), token))
        .ok_or("[unavailable] 导入预览已失效，请重新选择文件")?;
    if draft.created.elapsed().as_secs() >= 900 {
        return Err("[unavailable] 导入预览已过期，请重新选择文件".into());
    }
    commit(
        &database_pool(&databases).await?,
        id,
        name,
        draft.entries,
        draft.skipped,
        false,
    )
    .await
}
#[derive(Serialize)]
pub struct ExportResult {
    written: usize,
    skipped: usize,
}
#[tauri::command]
pub async fn playlist_export(
    app: tauri::AppHandle,
    databases: tauri::State<'_, DbInstances>,
    id: String,
    format: String,
) -> Result<Option<ExportResult>, String> {
    use tauri_plugin_dialog::DialogExt;
    if !["m3u", "m3u8"].contains(&format.as_str()) {
        return Err("[invalid_response] 不支持的歌单格式".into());
    }
    let pool = database_pool(&databases).await?;
    let title: String = sqlx::query_scalar("SELECT name FROM playlists WHERE id=?")
        .bind(&id)
        .fetch_one(&pool)
        .await
        .map_err(error)?;
    let songs = items(&pool, &id).await?;
    let mut entries = Vec::new();
    let mut skipped = 0;
    for item in songs {
        if !item.valid {
            skipped += 1;
            continue;
        }
        let path = if item.song.source == "local" {
            local(&pool, &item.song.id)
                .await?
                .and_then(|entry| entry.path)
        } else {
            None
        };
        if item.song.source == "local" && path.is_none() {
            skipped += 1;
            continue;
        }
        entries.push(Entry {
            song: item.song,
            path,
        });
    }
    if entries.is_empty() {
        return Err("[unavailable] 歌单没有可导出的有效歌曲".into());
    }
    let filename = format!(
        "{}.{}",
        title.replace(['<', '>', ':', '"', '/', '\\', '|', '?', '*'], "_"),
        format
    );
    let path = tauri::async_runtime::spawn_blocking(move || {
        app.dialog()
            .file()
            .set_title("导出歌单")
            .set_file_name(filename)
            .add_filter("M3U 歌单", &["m3u", "m3u8"])
            .blocking_save_file()
    })
    .await
    .map_err(error)?;
    let Some(path) = path else { return Ok(None) };
    let path = path.into_path().map_err(error)?;
    let written = entries.len();
    tauri::async_runtime::spawn_blocking(move || m3u::write(&path, &entries))
        .await
        .map_err(error)??;
    Ok(Some(ExportResult { written, skipped }))
}

#[cfg(test)]
mod tests;
