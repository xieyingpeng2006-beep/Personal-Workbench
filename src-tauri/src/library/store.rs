use super::{
    scan::{check_cancel, ScanPreview},
    tasks::Registration,
};
use serde::Serialize;
use sqlx::{Row, Sqlite, SqlitePool, Transaction};
use std::{
    path::Path,
    time::{SystemTime, UNIX_EPOCH},
};

#[derive(Serialize)]
pub struct LibraryRoot {
    pub id: String,
    pub canonical_path: String,
    pub recursive: bool,
    pub last_scan_at: Option<i64>,
    pub track_count: i64,
}
#[derive(Serialize)]
pub struct LibraryTrack {
    pub id: String,
    pub canonical_path: String,
    pub title: String,
    pub artists: Vec<String>,
    pub album: Option<String>,
    pub duration_ms: Option<i64>,
    pub added_at: i64,
    pub availability: String,
    pub lyric_path: Option<String>,
    pub cover_key: Option<String>,
    pub cover_source: String,
    pub cover_edited: bool,
}
#[derive(Serialize)]
pub struct LibrarySnapshot {
    pub roots: Vec<LibraryRoot>,
    pub tracks: Vec<LibraryTrack>,
}
#[derive(Serialize)]
pub struct ImportResult {
    pub root_id: String,
    pub track_count: usize,
    pub persisted: bool,
    pub added_count: usize,
    pub updated_count: usize,
    pub duplicate_count: usize,
    pub deduplicated_count: usize,
    pub remapped_ids: std::collections::HashMap<String, String>,
    pub cover_warning_count: usize,
    pub warnings: Vec<String>,
    pub skipped_count: usize,
}

#[derive(Default)]
struct ImportCounts {
    added: usize,
    updated: usize,
    duplicate: usize,
    deduplicated: usize,
    remapped_ids: std::collections::HashMap<String, String>,
}

#[derive(serde::Deserialize)]
pub struct MetadataInput {
    pub title: String,
    pub artists: Vec<String>,
    pub album: Option<String>,
}

impl MetadataInput {
    fn normalized(self) -> Result<Self, String> {
        fn text(value: &str, limit: usize) -> Result<String, String> {
            let value = value.trim();
            if value.chars().count() > limit || value.chars().any(char::is_control) {
                return Err("[invalid_response] 元数据过长或含有控制字符".into());
            }
            Ok(value.to_string())
        }
        let title = text(&self.title, 512)?;
        if title.is_empty() {
            return Err("[invalid_response] 歌曲标题不能为空".into());
        }
        if self.artists.len() > 32 {
            return Err("[invalid_response] 歌手数量不能超过32项".into());
        }
        let mut artists = Vec::new();
        for artist in self.artists {
            let artist = text(&artist, 256)?;
            if !artist.is_empty() && !artists.contains(&artist) {
                artists.push(artist);
            }
        }
        let album = self
            .album
            .map(|value| text(&value, 512))
            .transpose()?
            .filter(|value| !value.is_empty());
        Ok(Self {
            title,
            artists,
            album,
        })
    }
}

pub async fn update_metadata(
    pool: &SqlitePool,
    id: &str,
    input: MetadataInput,
) -> Result<LibraryTrack, String> {
    update_metadata_cover(pool, id, input, None).await
}

pub async fn update_metadata_cover(
    pool: &SqlitePool,
    id: &str,
    input: MetadataInput,
    cover: Option<&str>,
) -> Result<LibraryTrack, String> {
    let input = input.normalized()?;
    let mut transaction = pool.begin().await.map_err(storage)?;
    let artists = serde_json::to_string(&input.artists).map_err(storage)?;
    let row = sqlx::query("UPDATE music_local_track SET metadata_edited=CASE WHEN title<>? OR artists_json<>? OR album IS NOT ? THEN 1 ELSE metadata_edited END,title=?,artists_json=?,album=? WHERE id=? RETURNING *")
        .bind(&input.title).bind(&artists).bind(&input.album)
        .bind(&input.title).bind(&artists)
        .bind(&input.album).bind(id).fetch_optional(&mut *transaction).await.map_err(storage)?
        .ok_or("[file_missing] 曲目已从曲库移除")?;
    let mut updated = track(&row)?;
    if let Some(key) = cover {
        let row = sqlx::query("UPDATE music_local_track SET cover_key=?,cover_source='manual',cover_edited=1 WHERE id=? RETURNING *")
            .bind(key).bind(id).fetch_one(&mut *transaction).await.map_err(storage)?;
        updated = track(&row)?;
    }
    transaction.commit().await.map_err(storage)?;
    Ok(updated)
}
pub(super) fn storage(error: impl std::fmt::Display) -> String {
    format!("[storage] 曲库数据库操作失败: {error}")
}

pub fn track(row: &sqlx::sqlite::SqliteRow) -> Result<LibraryTrack, String> {
    let artists: String = row.try_get("artists_json").map_err(storage)?;
    Ok(LibraryTrack {
        id: row.try_get("id").map_err(storage)?,
        canonical_path: row.try_get("canonical_path").map_err(storage)?,
        title: row.try_get("title").map_err(storage)?,
        artists: serde_json::from_str::<Vec<String>>(&artists).map_err(storage)?,
        album: row.try_get("album").map_err(storage)?,
        duration_ms: row.try_get("duration_ms").map_err(storage)?,
        added_at: row.try_get("added_at").map_err(storage)?,
        availability: row.try_get("availability").map_err(storage)?,
        lyric_path: row.try_get("lyric_path").map_err(storage)?,
        cover_key: row.try_get("cover_key").map_err(storage)?,
        cover_source: row.try_get("cover_source").map_err(storage)?,
        cover_edited: row.try_get("cover_edited").map_err(storage)?,
    })
}

pub async fn find(pool: &SqlitePool, id: &str) -> Result<LibraryTrack, String> {
    let row = sqlx::query("SELECT * FROM music_local_track WHERE id=?")
        .bind(id)
        .fetch_optional(pool)
        .await
        .map_err(storage)?
        .ok_or("[file_missing] 曲目已从曲库移除")?;
    track(&row)
}

pub async fn list(pool: &SqlitePool) -> Result<LibrarySnapshot, String> {
    let mut transaction = pool.begin().await.map_err(storage)?;
    let roots = sqlx::query("SELECT r.*,COUNT(m.track_id) AS track_count FROM music_library_root r LEFT JOIN music_library_membership m ON m.root_id=r.id GROUP BY r.id ORDER BY r.created_at,r.id")
        .fetch_all(&mut *transaction).await.map_err(storage)?;
    let roots = roots
        .iter()
        .map(|row| {
            Ok(LibraryRoot {
                id: row.try_get("id").map_err(storage)?,
                canonical_path: row.try_get("canonical_path").map_err(storage)?,
                recursive: row.try_get("recursive").map_err(storage)?,
                last_scan_at: row.try_get("last_scan_at").map_err(storage)?,
                track_count: row.try_get("track_count").map_err(storage)?,
            })
        })
        .collect::<Result<Vec<_>, String>>()?;
    let tracks = sqlx::query("SELECT * FROM music_local_track ORDER BY title,id")
        .fetch_all(&mut *transaction)
        .await
        .map_err(storage)?
        .iter()
        .map(track)
        .collect::<Result<Vec<_>, _>>()?;
    transaction.commit().await.map_err(storage)?;
    Ok(LibrarySnapshot { roots, tracks })
}

pub async fn import(
    pool: &SqlitePool,
    preview: &ScanPreview,
    registration: &Registration,
    mut after_write: impl FnMut(usize) -> Result<(), String>,
) -> Result<ImportResult, String> {
    check_cancel(registration.cancelled())?;
    if preview
        .candidates
        .iter()
        .any(|candidate| candidate.metadata_pending)
    {
        return Err("[invalid_response] 音频元数据尚未解析完成".into());
    }
    let stamp = i64::try_from(
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_err(storage)?
            .as_millis(),
    )
    .map_err(storage)?;
    let mut transaction = pool.begin().await.map_err(storage)?;
    let result = merge(
        &mut transaction,
        preview,
        registration,
        stamp,
        &mut after_write,
    )
    .await;
    match result {
        Ok((root_id, counts)) => {
            if let Err(error) = registration.begin_commit() {
                transaction.rollback().await.map_err(storage)?;
                return Err(error);
            }
            transaction.commit().await.map_err(storage)?;
            Ok(ImportResult {
                root_id,
                track_count: preview.candidates.len(),
                persisted: true,
                added_count: counts.added,
                updated_count: counts.updated,
                duplicate_count: counts.duplicate,
                deduplicated_count: counts.deduplicated,
                remapped_ids: counts.remapped_ids,
                warnings: if preview.progress.encrypted_skipped > 0 {
                    vec![super::scan::ENCRYPTED_MESSAGE.into()]
                } else {
                    vec![]
                },
                skipped_count: preview.progress.encrypted_skipped
                    + preview.progress.unsupported_skipped,
                cover_warning_count: preview
                    .candidates
                    .iter()
                    .map(|candidate| candidate.cover_warning_count)
                    .sum(),
            })
        }
        Err(error) => {
            transaction
                .rollback()
                .await
                .map_err(|rollback| format!("{error}; {}", storage(rollback)))?;
            Err(error)
        }
    }
}

async fn merge(
    transaction: &mut Transaction<'_, Sqlite>,
    preview: &ScanPreview,
    registration: &Registration,
    stamp: i64,
    after_write: &mut impl FnMut(usize) -> Result<(), String>,
) -> Result<(String, ImportCounts), String> {
    let mut counts = ImportCounts::default();
    let fingerprints = super::dedup::Index::load(transaction, preview, registration.flag()).await?;
    counts.deduplicated = fingerprints.merged;
    counts.remapped_ids = fingerprints.remapped_ids.clone();
    let root_id: (String,) = if preview.path_key.is_empty() {
        (String::new(),)
    } else {
        sqlx::query_as("INSERT INTO music_library_root (id,canonical_path,path_key,recursive,enabled,created_at,last_scan_at) VALUES (?,?,?,?,1,?,?) ON CONFLICT(path_key) DO UPDATE SET canonical_path=excluded.canonical_path,recursive=excluded.recursive,enabled=1,last_scan_at=excluded.last_scan_at RETURNING id")
        .bind(uuid::Uuid::new_v4().to_string()).bind(&preview.canonical_path).bind(&preview.path_key)
        .bind(preview.recursive).bind(stamp).bind(stamp).fetch_one(&mut **transaction).await.map_err(storage)?
    };
    // Retain missing members so the directory still explains their origin.
    // Existing but no-longer-included files lose membership, not their index.
    let old: Vec<(String, String)> = sqlx::query_as("SELECT t.id,t.canonical_path FROM music_local_track t JOIN music_library_membership m ON m.track_id=t.id WHERE m.root_id=?")
        .bind(&root_id.0).fetch_all(&mut **transaction).await.map_err(storage)?;
    sqlx::query("DELETE FROM music_library_membership WHERE root_id=?")
        .bind(&root_id.0)
        .execute(&mut **transaction)
        .await
        .map_err(storage)?;
    for (index, candidate) in preview.candidates.iter().enumerate() {
        check_cancel(registration.cancelled())?;
        if fingerprints.contains(&candidate.canonical_path) {
            counts.duplicate += 1;
            counts.deduplicated += 1;
            after_write(index + 1)?;
            continue;
        }
        // The final canonical path is the identity. Matching size + mtime
        // skips new-record creation, while still healing availability,
        // refreshing LRC and attaching overlapping directory membership.
        let existing: Option<(i64, i64)> =
            sqlx::query_as("SELECT file_size,mtime FROM music_local_track WHERE path_key=?")
                .bind(&candidate.path_key)
                .fetch_optional(&mut **transaction)
                .await
                .map_err(storage)?;
        match existing {
            None => counts.added += 1,
            Some((size, mtime)) if size == candidate.file_size && mtime == candidate.mtime => {
                counts.duplicate += 1;
            }
            Some(_) => counts.updated += 1,
        }
        let id: (String,) = sqlx::query_as("INSERT INTO music_local_track (id,canonical_path,path_key,title,artists_json,album,duration_ms,file_size,mtime,availability,added_at,last_seen_at,lyric_path,cover_key,cover_source) VALUES (?,?,?,?,?,?,?,?,?,'available',?,?,?,?,?) ON CONFLICT(path_key) DO UPDATE SET canonical_path=excluded.canonical_path,title=CASE WHEN music_local_track.metadata_edited=1 THEN music_local_track.title ELSE excluded.title END,artists_json=CASE WHEN music_local_track.metadata_edited=1 THEN music_local_track.artists_json ELSE excluded.artists_json END,album=CASE WHEN music_local_track.metadata_edited=1 THEN music_local_track.album ELSE excluded.album END,duration_ms=excluded.duration_ms,file_size=excluded.file_size,mtime=excluded.mtime,availability='available',last_seen_at=excluded.last_seen_at,lyric_path=excluded.lyric_path,cover_key=CASE WHEN music_local_track.cover_edited=1 THEN music_local_track.cover_key ELSE excluded.cover_key END,cover_source=CASE WHEN music_local_track.cover_edited=1 THEN music_local_track.cover_source ELSE excluded.cover_source END RETURNING id")
            .bind(uuid::Uuid::new_v4().to_string()).bind(&candidate.canonical_path).bind(&candidate.path_key)
            .bind(&candidate.title).bind(serde_json::to_string(&candidate.artists).map_err(storage)?)
            .bind(&candidate.album).bind(candidate.duration_ms).bind(candidate.file_size).bind(candidate.mtime)
            .bind(stamp).bind(stamp).bind(&candidate.lyric_path).bind(&candidate.cover_key).bind(&candidate.cover_source)
            .fetch_one(&mut **transaction).await.map_err(storage)?;
        if !root_id.0.is_empty() {
            sqlx::query("INSERT INTO music_library_membership (root_id,track_id) VALUES (?,?) ON CONFLICT DO NOTHING")
            .bind(&root_id.0).bind(id.0).execute(&mut **transaction).await.map_err(storage)?;
        }
        after_write(index + 1)?;
    }
    let included: std::collections::HashSet<_> = preview
        .candidates
        .iter()
        .map(|candidate| candidate.canonical_path.as_str())
        .collect();
    for (id, path) in old {
        check_cancel(registration.cancelled())?;
        if included.contains(path.as_str()) {
            continue;
        }
        let in_scope = Path::new(&path).starts_with(&preview.canonical_path)
            && (preview.recursive
                || Path::new(&path).parent() == Some(Path::new(&preview.canonical_path)));
        if !in_scope {
            continue;
        }
        let path_copy = path.clone();
        let status =
            tauri::async_runtime::spawn_blocking(move || match std::fs::File::open(path_copy) {
                Ok(_) => Ok("available"),
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok("missing"),
                Err(error) if error.kind() == std::io::ErrorKind::PermissionDenied => {
                    Ok("unreadable")
                }
                Err(error) => Err(super::scan::io_error(error)),
            })
            .await
            .map_err(storage)??;
        sqlx::query("UPDATE music_local_track SET availability=? WHERE id=?")
            .bind(status)
            .bind(&id)
            .execute(&mut **transaction)
            .await
            .map_err(storage)?;
        if status != "available" {
            sqlx::query("INSERT INTO music_library_membership VALUES (?,?) ON CONFLICT DO NOTHING")
                .bind(&root_id.0)
                .bind(&id)
                .execute(&mut **transaction)
                .await
                .map_err(storage)?;
        }
    }
    check_cancel(registration.cancelled())?;
    Ok((root_id.0, counts))
}

pub async fn remove_track(pool: &SqlitePool, id: &str) -> Result<(), String> {
    let mut transaction = pool.begin().await.map_err(storage)?;
    sqlx::query("DELETE FROM music_local_track WHERE id=?")
        .bind(id)
        .execute(&mut *transaction)
        .await
        .map_err(storage)?;
    transaction.commit().await.map_err(storage)
}
pub async fn remove_tracks(pool: &SqlitePool, ids: &[String]) -> Result<(), String> {
    let encoded = serde_json::to_string(ids).map_err(storage)?;
    sqlx::query("DELETE FROM music_local_track WHERE id IN (SELECT value FROM json_each(?))")
        .bind(encoded)
        .execute(pool)
        .await
        .map_err(storage)?;
    Ok(())
}
pub async fn remove_root(pool: &SqlitePool, id: &str) -> Result<(), String> {
    let mut transaction = pool.begin().await.map_err(storage)?;
    sqlx::query("DELETE FROM music_library_root WHERE id=?")
        .bind(id)
        .execute(&mut *transaction)
        .await
        .map_err(storage)?;
    transaction.commit().await.map_err(storage)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::library::{
        test_support::{database, staged, wav, Folder},
        ScanTasks,
    };

    async fn commit(pool: &SqlitePool, preview: &ScanPreview) -> ImportResult {
        let tasks = ScanTasks::default();
        let registration = tasks.begin("main", "import").unwrap();
        let result = import(pool, preview, &registration, |_| Ok(())).await;
        registration.finish(result).unwrap()
    }
    async fn contents(
        pool: &SqlitePool,
    ) -> (String, Vec<(String, i64, i64)>, Vec<(String, String)>) {
        let snapshot = serde_json::to_string(&list(pool).await.unwrap()).unwrap();
        let stamps =
            sqlx::query_as("SELECT id,added_at,last_seen_at FROM music_local_track ORDER BY id")
                .fetch_all(pool)
                .await
                .unwrap();
        let membership = sqlx::query_as(
            "SELECT root_id,track_id FROM music_library_membership ORDER BY root_id,track_id",
        )
        .fetch_all(pool)
        .await
        .unwrap();
        (snapshot, stamps, membership)
    }

    #[test]
    fn committed_library_survives_database_close_and_reopen() {
        tauri::async_runtime::block_on(async {
            let folder = Folder::new();
            wav(&folder.0.join("persistent.wav"));
            std::fs::write(folder.0.join("persistent.lrc"), "[00:00]persisted lyric").unwrap();
            let options = sqlx::sqlite::SqliteConnectOptions::new()
                .filename(folder.0.join("library.db"))
                .create_if_missing(true)
                .foreign_keys(true);
            let pool = sqlx::sqlite::SqlitePoolOptions::new()
                .max_connections(1)
                .connect_with(options.clone())
                .await
                .unwrap();
            for migration in crate::migrations::migrations() {
                sqlx::raw_sql(migration.sql).execute(&pool).await.unwrap();
            }
            commit(&pool, &staged(&folder.0)).await;
            let before = contents(&pool).await;
            pool.close().await;
            let reopened = sqlx::sqlite::SqlitePoolOptions::new()
                .max_connections(1)
                .connect_with(options)
                .await
                .unwrap();
            assert_eq!(before, contents(&reopened).await);
            let snapshot = list(&reopened).await.unwrap();
            assert_eq!(snapshot.roots.len(), 1);
            assert_eq!(snapshot.tracks.len(), 1);
            assert!(snapshot.tracks[0].lyric_path.is_some());
            assert!(std::path::Path::new(&snapshot.tracks[0].canonical_path).is_file());
            reopened.close().await;
        });
    }

    #[test]
    fn duplicate_import_preserves_uuid_and_added_time_and_updates_metadata() {
        tauri::async_runtime::block_on(async {
            let folder = Folder::new();
            wav(&folder.0.join("song.wav"));
            std::fs::write(folder.0.join("song.lrc"), "[00:00]lyrics").unwrap();
            let pool = database().await;
            let mut preview = staged(&folder.0);
            let first = commit(&pool, &preview).await;
            let before = contents(&pool).await;
            preview.candidates[0].title = "updated".into();
            let second = commit(&pool, &preview).await;
            assert_eq!(first.root_id, second.root_id);
            let after = contents(&pool).await;
            assert_eq!(before.1[0].0, after.1[0].0);
            assert_eq!(before.1[0].1, after.1[0].1);
            assert_eq!(before.2, after.2);
            let snapshot = list(&pool).await.unwrap();
            assert_eq!(snapshot.roots.len(), 1);
            assert_eq!(snapshot.tracks.len(), 1);
            assert_eq!(snapshot.tracks[0].title, "updated");
            assert!(snapshot.tracks[0].lyric_path.is_some());
            assert!(uuid::Uuid::parse_str(&snapshot.tracks[0].id).is_ok());
        });
    }

    #[test]
    fn rescan_commits_later_added_mixed_case_lrc_and_clears_removed_lrc_without_new_uuid() {
        tauri::async_runtime::block_on(async {
            let folder = Folder::new();
            wav(&folder.0.join("中文 Track 01.wav"));
            let pool = database().await;
            commit(&pool, &staged(&folder.0)).await;
            let first = list(&pool).await.unwrap();
            assert!(first.tracks[0].lyric_path.is_none());
            std::fs::write(folder.0.join("中文 tRACK 01.LrC"), "[00:00]后加歌词").unwrap();
            commit(&pool, &staged(&folder.0)).await;
            let second = list(&pool).await.unwrap();
            assert_eq!(second.tracks[0].id, first.tracks[0].id);
            assert!(second.tracks[0]
                .lyric_path
                .as_ref()
                .unwrap()
                .ends_with("中文 tRACK 01.LrC"));
            std::fs::remove_file(folder.0.join("中文 tRACK 01.LrC")).unwrap();
            commit(&pool, &staged(&folder.0)).await;
            let third = list(&pool).await.unwrap();
            assert_eq!(third.tracks[0].id, first.tracks[0].id);
            assert!(third.tracks[0].lyric_path.is_none());
            assert_eq!(third.tracks.len(), 1);
            pool.close().await;
        });
    }

    #[test]
    fn overlapping_directories_share_tracks_and_removals_only_delete_indexes() {
        tauri::async_runtime::block_on(async {
            let folder = Folder::new();
            std::fs::create_dir(folder.0.join("child")).unwrap();
            wav(&folder.0.join("song.wav"));
            wav(&folder.0.join("child/song.wav"));
            let pool = database().await;
            let parent = commit(&pool, &staged(&folder.0)).await;
            commit(&pool, &staged(&folder.0.join("child"))).await;
            let before = list(&pool).await.unwrap();
            assert_eq!(before.roots.len(), 2);
            assert_eq!(before.tracks.len(), 2);
            assert_eq!(contents(&pool).await.2.len(), 3);
            remove_root(&pool, &parent.root_id).await.unwrap();
            assert_eq!(list(&pool).await.unwrap().tracks.len(), 2);
            assert_eq!(contents(&pool).await.2.len(), 1);
            let child = before
                .tracks
                .iter()
                .find(|track| {
                    Path::new(&track.canonical_path)
                        .parent()
                        .unwrap()
                        .ends_with("child")
                })
                .unwrap();
            remove_track(&pool, &child.id).await.unwrap();
            assert!(contents(&pool).await.2.is_empty());
            assert!(folder.0.join("song.wav").is_file());
            assert!(folder.0.join("child/song.wav").is_file());
        });
    }

    #[test]
    fn real_sql_failure_rolls_back_root_track_updates_and_memberships() {
        tauri::async_runtime::block_on(async {
            let folder = Folder::new();
            wav(&folder.0.join("old.wav"));
            let pool = database().await;
            commit(&pool, &staged(&folder.0)).await;
            let before = contents(&pool).await;
            wav(&folder.0.join("new.wav"));
            let mut preview = staged(&folder.0);
            preview.candidates[0].title = "would-update".into();
            preview.candidates[1].title = "fail".into();
            sqlx::raw_sql("CREATE TRIGGER fail_import BEFORE INSERT ON music_local_track WHEN NEW.title='fail' BEGIN SELECT RAISE(FAIL,'injected failure'); END;")
                .execute(&pool).await.unwrap();
            let tasks = ScanTasks::default();
            let registration = tasks.begin("main", "fail").unwrap();
            let result = import(&pool, &preview, &registration, |_| Ok(())).await;
            assert!(registration.finish(result).is_err());
            assert_eq!(before, contents(&pool).await);
        });
    }

    #[test]
    fn cancellation_after_sql_writes_rolls_back_every_table() {
        tauri::async_runtime::block_on(async {
            let folder = Folder::new();
            wav(&folder.0.join("old.wav"));
            let pool = database().await;
            commit(&pool, &staged(&folder.0)).await;
            let before = contents(&pool).await;
            wav(&folder.0.join("new.wav"));
            let preview = staged(&folder.0);
            let tasks = ScanTasks::default();
            let registration = tasks.begin("main", "cancel").unwrap();
            let result = import(&pool, &preview, &registration, |_| {
                tasks.cancel("main", "cancel")?;
                Ok(())
            })
            .await;
            assert!(registration
                .finish(result)
                .err()
                .unwrap()
                .starts_with("[cancelled]"));
            assert_eq!(before, contents(&pool).await);
        });
    }

    #[test]
    fn successful_rescan_marks_missing_but_failed_scan_keeps_the_library() {
        tauri::async_runtime::block_on(async {
            let folder = Folder::new();
            wav(&folder.0.join("song.wav"));
            let pool = database().await;
            commit(&pool, &staged(&folder.0)).await;
            let id = list(&pool).await.unwrap().tracks[0].id.clone();
            std::fs::remove_file(folder.0.join("song.wav")).unwrap();
            commit(&pool, &staged(&folder.0)).await;
            assert_eq!(find(&pool, &id).await.unwrap().availability, "missing");
            assert_eq!(list(&pool).await.unwrap().roots[0].track_count, 1);
            let before = contents(&pool).await;
            let flag = std::sync::atomic::AtomicBool::new(false);
            assert!(super::super::scan::scan_folder(
                &folder.0.join("absent"),
                true,
                &flag,
                super::super::scan::ScanLimits::default(),
                |_| Ok(())
            )
            .is_err());
            assert_eq!(before, contents(&pool).await);
            wav(&folder.0.join("song.wav"));
            commit(&pool, &staged(&folder.0)).await;
            assert_eq!(find(&pool, &id).await.unwrap().availability, "available");
        });
    }

    #[test]
    fn unfinished_metadata_never_creates_any_root_or_track() {
        tauri::async_runtime::block_on(async {
            let folder = Folder::new();
            wav(&folder.0.join("song.wav"));
            let pool = database().await;
            let mut preview = staged(&folder.0);
            preview.candidates[0].metadata_pending = true;
            let tasks = ScanTasks::default();
            let registration = tasks.begin("main", "preview").unwrap();
            assert!(import(&pool, &preview, &registration, |_| Ok(()))
                .await
                .is_err());
            let snapshot = list(&pool).await.unwrap();
            assert!(snapshot.roots.is_empty());
            assert!(snapshot.tracks.is_empty());
        });
    }
}
