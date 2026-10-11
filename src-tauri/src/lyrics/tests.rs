use super::*;
use sqlx::sqlite::{SqliteConnectOptions, SqlitePoolOptions};
use std::path::PathBuf;

struct Folder(PathBuf);
impl Folder {
    fn new() -> Self {
        let path = std::env::temp_dir().join(format!("wb-lyrics-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir(&path).unwrap();
        Self(path)
    }
}
impl Drop for Folder {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}
async fn open(path: Option<&Path>) -> SqlitePool {
    let options = match path {
        Some(path) => SqliteConnectOptions::new()
            .filename(path)
            .create_if_missing(true),
        None => SqliteConnectOptions::new().in_memory(true),
    }
    .foreign_keys(true);
    SqlitePoolOptions::new()
        .max_connections(if path.is_some() { 2 } else { 1 })
        .connect_with(options)
        .await
        .unwrap()
}
async fn schema(pool: &SqlitePool) {
    for m in crate::migrations::migrations() {
        sqlx::raw_sql(m.sql).execute(pool).await.unwrap();
    }
}
fn target(id: &str) -> Target {
    Target {
        source: "netease".into(),
        id: id.into(),
    }
}
fn row(id: &str) -> CacheWrite {
    CacheWrite {
        target: target(id),
        cache_key: id.into(),
        metadata_key: "metadata".into(),
        matched: target("matched"),
        lrc: "[00:00]缓存歌词".into(),
        expires_at: now() + TTL - 1000,
        generation: 0,
    }
}
fn manual() -> Binding {
    Binding {
        kind: "imported_lrc".into(),
        lrc: "[00:00]手动歌词".into(),
        selected_source: None,
        selected_id: None,
    }
}
async fn state(pool: &SqlitePool, id: &str) -> LyricState {
    read_state(pool, &target(id), id, "metadata").await.unwrap()
}

#[test]
fn qq_targets_cache_and_bind_independently_from_same_id_on_other_sources() {
    tauri::async_runtime::block_on(async {
        let pool = open(None).await;
        schema(&pool).await;
        let qq = Target {
            source: "qqmusic".into(),
            id: "same".into(),
        };
        let mut cached = row("qq-cache");
        cached.target = qq.clone();
        cached.matched = qq.clone();
        assert!(write_cache(&pool, cached).await.unwrap());
        assert!(read_state(&pool, &qq, "qq-cache", "metadata")
            .await
            .unwrap()
            .cache
            .is_some());
        assert!(read_state(&pool, &target("same"), "qq-cache", "metadata")
            .await
            .unwrap()
            .cache
            .is_none());
        bind(&pool, &qq, Some(manual())).await.unwrap();
        assert!(read_state(&pool, &qq, "qq-cache", "metadata")
            .await
            .unwrap()
            .binding
            .is_some());
        assert!(read_state(&pool, &target("same"), "qq-cache", "metadata")
            .await
            .unwrap()
            .binding
            .is_none());
    });
}

#[test]
fn v12_preserves_business_and_library_and_enforces_snapshot_lifecycle() {
    tauri::async_runtime::block_on(async {
        let pool = open(None).await;
        let all = crate::migrations::migrations();
        assert_eq!(
            all.iter().take(12).map(|m| m.version).collect::<Vec<_>>(),
            (1..=12).collect::<Vec<_>>()
        );
        for m in all.iter().take(11) {
            sqlx::raw_sql(m.sql).execute(&pool).await.unwrap();
        }
        sqlx::raw_sql("INSERT INTO todo_item(id,title) VALUES('old','原待办'); INSERT INTO music_local_track(id,canonical_path,path_key,title,file_size,mtime,added_at,last_seen_at) VALUES('t','C:/曲目.wav','track','原歌曲',1,1,1,1)").execute(&pool).await.unwrap();
        sqlx::raw_sql(all[11].sql).execute(&pool).await.unwrap();
        assert_eq!(
            sqlx::query_scalar::<_, String>("SELECT title FROM todo_item")
                .fetch_one(&pool)
                .await
                .unwrap(),
            "原待办"
        );
        sqlx::raw_sql("INSERT INTO playlists VALUES('p','歌单',1,1); INSERT INTO playlist_tracks VALUES('i','p','local','t','t','{\"title\":\"原歌曲\"}','C:/曲目.wav',0,1)").execute(&pool).await.unwrap();
        for sql in ["INSERT INTO playlists VALUES('bad',' ',1,1)", "UPDATE playlist_tracks SET playlist_id='missing'", "UPDATE playlist_tracks SET source='bogus'", "UPDATE playlist_tracks SET position=-1", "UPDATE playlist_tracks SET source='netease'", "INSERT INTO music_lyric_overrides VALUES('netease','x','manual_search','x',NULL,'id',1)"] { assert!(sqlx::query(sql).execute(&pool).await.is_err(), "{sql}"); }
        sqlx::query("DELETE FROM music_local_track")
            .execute(&pool)
            .await
            .unwrap();
        let item: (Option<String>, String, String) = sqlx::query_as(
            "SELECT local_track_id,snapshot_json,local_path_snapshot FROM playlist_tracks",
        )
        .fetch_one(&pool)
        .await
        .unwrap();
        assert_eq!(
            item,
            (None, "{\"title\":\"原歌曲\"}".into(), "C:/曲目.wav".into())
        );
        sqlx::query("DELETE FROM playlists")
            .execute(&pool)
            .await
            .unwrap();
        assert_eq!(
            sqlx::query_scalar::<_, i64>("SELECT COUNT(*) FROM playlist_tracks")
                .fetch_one(&pool)
                .await
                .unwrap(),
            0
        );
    });
}
#[test]
fn foreign_keys_are_enabled_on_every_pooled_connection() {
    tauri::async_runtime::block_on(async {
        let folder = Folder::new();
        let pool = open(Some(&folder.0.join("db.sqlite"))).await;
        schema(&pool).await;
        let mut a = pool.acquire().await.unwrap();
        let mut b = pool.acquire().await.unwrap();
        for connection in [&mut a, &mut b] {
            assert_eq!(
                sqlx::query_scalar::<_, i64>("PRAGMA foreign_keys")
                    .fetch_one(&mut **connection)
                    .await
                    .unwrap(),
                1
            );
            assert!(sqlx::query("INSERT INTO playlist_tracks VALUES('i','missing','netease','id',NULL,'{}',NULL,0,1)").execute(&mut **connection).await.is_err());
        }
        drop(a);
        drop(b);
        pool.close().await;
    });
}
#[test]
fn failed_v12_migration_can_roll_back_without_touching_v11() {
    tauri::async_runtime::block_on(async {
        let pool = open(None).await;
        let migrations = crate::migrations::migrations();
        for m in migrations.iter().take(11) {
            sqlx::raw_sql(m.sql).execute(&pool).await.unwrap();
        }
        let mut tx = pool.begin().await.unwrap();
        sqlx::raw_sql(migrations[11].sql)
            .execute(&mut *tx)
            .await
            .unwrap();
        assert!(sqlx::query("INSERT INTO nonexistent VALUES(1)")
            .execute(&mut *tx)
            .await
            .is_err());
        tx.rollback().await.unwrap();
        assert_eq!(
            sqlx::query_scalar::<_, i64>(
                "SELECT COUNT(*) FROM sqlite_master WHERE name='playlists'"
            )
            .fetch_one(&pool)
            .await
            .unwrap(),
            0
        );
        assert!(sqlx::query("SELECT cover_source FROM music_local_track")
            .execute(&pool)
            .await
            .is_ok());
    });
}
#[test]
fn cache_uses_target_metadata_and_expiry_and_rejects_stale_account_writes() {
    tauri::async_runtime::block_on(async {
        let pool = open(None).await;
        schema(&pool).await;
        assert!(write_cache(&pool, row("a")).await.unwrap());
        assert!(state(&pool, "a").await.cache.is_some());
        assert!(read_state(&pool, &target("b"), "a", "metadata")
            .await
            .unwrap()
            .cache
            .is_none());
        assert!(read_state(&pool, &target("a"), "a", "changed")
            .await
            .unwrap()
            .cache
            .is_none());
        sqlx::query("UPDATE music_lyric_cache SET fetched_at=0,expires_at=1")
            .execute(&pool)
            .await
            .unwrap();
        assert!(state(&pool, "a").await.cache.is_none());
        clear_cache(&pool).await.unwrap();
        assert!(!write_cache(&pool, row("late")).await.unwrap());
        let mut fresh = row("fresh");
        fresh.generation = 1;
        assert!(write_cache(&pool, fresh).await.unwrap());
    });
}
#[test]
fn manual_choices_survive_account_reset_and_restore_only_the_selected_target() {
    tauri::async_runtime::block_on(async {
        let pool = open(None).await;
        schema(&pool).await;
        bind(&pool, &target("a"), Some(manual())).await.unwrap();
        bind(&pool, &target("b"), Some(manual())).await.unwrap();
        write_cache(&pool, row("a")).await.unwrap();
        clear_cache(&pool).await.unwrap();
        let value = state(&pool, "a").await;
        assert!(value.cache.is_none());
        assert_eq!(value.binding.unwrap().lrc, "[00:00]手动歌词");
        bind(&pool, &target("a"), None).await.unwrap();
        assert!(state(&pool, "a").await.binding.is_none());
        assert!(state(&pool, "b").await.binding.is_some());
    });
}
#[test]
fn invalid_choices_and_database_failures_preserve_previous_text() {
    tauri::async_runtime::block_on(async {
        let pool = open(None).await;
        schema(&pool).await;
        bind(&pool, &target("a"), Some(manual())).await.unwrap();
        for lrc in ["", "[00:01]...", "[00:99]错误", "没有时间"] {
            let mut invalid = manual();
            invalid.lrc = lrc.into();
            assert!(bind(&pool, &target("a"), Some(invalid)).await.is_err());
        }
        let mut bad = manual();
        bad.kind = "manual_search".into();
        assert!(bind(&pool, &target("a"), Some(bad)).await.is_err());
        let local = Target {
            source: "local".into(),
            id: "removed".into(),
        };
        assert!(bind(&pool, &local, Some(manual())).await.is_err());
        sqlx::raw_sql("CREATE TRIGGER reject_binding BEFORE UPDATE ON music_lyric_overrides BEGIN SELECT RAISE(ABORT,'test failure'); END;").execute(&pool).await.unwrap();
        assert!(bind(&pool, &target("a"), Some(manual())).await.is_err());
        assert_eq!(
            state(&pool, "a").await.binding.unwrap().lrc,
            "[00:00]手动歌词"
        );
    });
}
#[test]
fn cache_is_bounded_and_failed_write_keeps_existing_cache() {
    tauri::async_runtime::block_on(async {
        let pool = open(None).await;
        schema(&pool).await;
        for i in 0..66 {
            write_cache(&pool, row(&format!("k{i:02}"))).await.unwrap();
        }
        assert_eq!(
            sqlx::query_scalar::<_, i64>("SELECT COUNT(*) FROM music_lyric_cache")
                .fetch_one(&pool)
                .await
                .unwrap(),
            64
        );
        for i in 0..10 {
            let mut r = row(&format!("large{i}"));
            r.lrc = format!("[00:00]{}", "词".repeat(120000));
            write_cache(&pool, r).await.unwrap();
        }
        assert!(
            sqlx::query_scalar::<_, i64>("SELECT SUM(length(lrc)) FROM music_lyric_cache")
                .fetch_one(&pool)
                .await
                .unwrap()
                <= 1_000_000
        );
        let before = sqlx::query_scalar::<_, i64>("SELECT COUNT(*) FROM music_lyric_cache")
            .fetch_one(&pool)
            .await
            .unwrap();
        sqlx::raw_sql("CREATE TRIGGER reject_cache BEFORE INSERT ON music_lyric_cache BEGIN SELECT RAISE(ABORT,'test failure'); END;").execute(&pool).await.unwrap();
        assert!(write_cache(&pool, row("failed")).await.is_err());
        assert_eq!(
            sqlx::query_scalar::<_, i64>("SELECT COUNT(*) FROM music_lyric_cache")
                .fetch_one(&pool)
                .await
                .unwrap(),
            before
        );
    });
}
#[test]
fn cache_and_manual_bindings_persist_after_database_reopen() {
    tauri::async_runtime::block_on(async {
        let folder = Folder::new();
        let path = folder.0.join("db.sqlite");
        let pool = open(Some(&path)).await;
        schema(&pool).await;
        write_cache(&pool, row("a")).await.unwrap();
        bind(&pool, &target("a"), Some(manual())).await.unwrap();
        pool.close().await;
        let reopened = open(Some(&path)).await;
        let value = state(&reopened, "a").await;
        assert!(value.cache.is_some());
        assert!(value.binding.is_some());
        reopened.close().await;
    });
}
#[test]
fn lrc_import_supports_encodings_and_rejects_empty_invalid_and_oversize_files() {
    let folder = Folder::new();
    let path = folder.0.join("中文 歌词.LrC");
    let text = "[00:00]第一句\n[00:01:50]第二句";
    std::fs::write(&path, format!("\u{feff}{text}")).unwrap();
    assert_eq!(read_import(&path).unwrap(), text);
    let utf16: Vec<u8> = [0xff, 0xfe]
        .into_iter()
        .chain(text.encode_utf16().flat_map(u16::to_le_bytes))
        .collect();
    std::fs::write(&path, utf16).unwrap();
    assert_eq!(read_import(&path).unwrap(), text);
    let (gbk, _, _) = encoding_rs::GBK.encode(text);
    std::fs::write(&path, gbk).unwrap();
    assert_eq!(read_import(&path).unwrap(), text);
    for bytes in [
        b"[00:01]...".to_vec(),
        vec![0xff, 0xfe, 0],
        vec![b'x'; 1_048_577],
    ] {
        std::fs::write(&path, bytes).unwrap();
        assert!(read_import(&path).is_err());
    }
    assert!(read_import(&folder.0).is_err());
    let wrong = folder.0.join("bad.txt");
    std::fs::write(&wrong, text).unwrap();
    assert!(read_import(&wrong).is_err());
}
