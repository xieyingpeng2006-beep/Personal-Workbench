use super::*;
use sqlx::{
    migrate::{Migration, MigrationType, Migrator},
    sqlite::{SqliteConnectOptions, SqlitePoolOptions},
    SqlitePool,
};

fn migrator(limit: usize, fail: bool) -> Migrator {
    let rows = migrations()
        .into_iter()
        .take(limit)
        .map(|m| {
            let sql = if fail && m.version == 13 {
                // Fail after all DROP/RENAME operations, before the version can be recorded.
                format!("{}\nINSERT INTO missing_v13_table VALUES (1);", m.sql)
            } else {
                m.sql.to_string()
            };
            Migration::new(
                m.version,
                m.description.into(),
                MigrationType::Simple,
                sql.into(),
                false,
            )
        })
        .collect::<Vec<_>>();
    Migrator {
        migrations: rows.into(),
        ..Migrator::DEFAULT
    }
}
async fn open(path: Option<&std::path::Path>) -> SqlitePool {
    let options = match path {
        Some(path) => SqliteConnectOptions::new()
            .filename(path)
            .create_if_missing(true),
        None => SqliteConnectOptions::new().in_memory(true),
    }
    .foreign_keys(true);
    SqlitePoolOptions::new()
        .max_connections(1)
        .connect_with(options)
        .await
        .unwrap()
}
async fn seed(pool: &SqlitePool) {
    sqlx::raw_sql(r#"
INSERT INTO todo_item(id,title) VALUES ('business','保留待办');
INSERT INTO music_local_track(id,canonical_path,path_key,title,file_size,mtime,added_at,last_seen_at)
VALUES ('uuid-local','C:/歌曲.mp3','C:/歌曲.mp3','原曲',4,5,6,7);
INSERT INTO playlists VALUES ('p','原歌单',10,20);
INSERT INTO playlist_tracks VALUES
('i-local','p','local','uuid-local','uuid-local','{"source":"local","id":"uuid-local"}','C:/歌曲.mp3',0,30),
('i-netease','p','netease','same',NULL,'{"name":"网易云原曲"}',NULL,2,31),
('i-kugou','p','kugou','same',NULL,'{"name":"酷狗原曲"}',NULL,5,32);
INSERT INTO music_lyric_cache VALUES ('cache','local','uuid-local','metadata','netease','same','[00:00]缓存',100,200);
INSERT INTO music_lyric_overrides VALUES
('local','uuid-local','manual_search','[00:00]绑定','netease','same',300),
('kugou','same','imported_lrc','[00:00]导入',NULL,NULL,301);
"#).execute(pool).await.unwrap();
}
// Serialize every column so that identities, JSON, times, ordering and bindings
// are compared exactly across the rebuild and disk reopen.
async fn snapshot(pool: &SqlitePool) -> Vec<String> {
    let mut result = vec![];
    for query in [
        "SELECT json_array(id,playlist_id,source,source_id,local_track_id,snapshot_json,local_path_snapshot,position,added_at) FROM playlist_tracks ORDER BY id",
        "SELECT json_array(cache_key,target_source,target_id,metadata_key,matched_source,matched_id,lrc,fetched_at,expires_at) FROM music_lyric_cache ORDER BY cache_key",
        "SELECT json_array(target_source,target_id,kind,lrc,selected_source,selected_id,updated_at) FROM music_lyric_overrides ORDER BY target_source,target_id",
        "SELECT json_array(id,name,created_at,updated_at) FROM playlists ORDER BY id",
        "SELECT json_array(id,title,file_size,mtime,added_at,last_seen_at) FROM music_local_track ORDER BY id",
        "SELECT title FROM todo_item ORDER BY id",
    ] { result.extend(sqlx::query_scalar::<_,String>(query).fetch_all(pool).await.unwrap()); }
    result
}
#[test]
fn v13_disk_upgrade_preserves_all_rows_and_can_restart_without_rerunning() {
    tauri::async_runtime::block_on(async {
        let path = std::env::temp_dir().join(format!("wb-v13-{}.db", uuid::Uuid::new_v4()));
        let pool = open(Some(&path)).await;
        migrator(12, false).run(&pool).await.unwrap();
        seed(&pool).await;
        let before = snapshot(&pool).await;
        migrator(13, false).run(&pool).await.unwrap();
        assert_eq!(snapshot(&pool).await, before);
        assert_eq!(
            sqlx::query_scalar::<_, i64>("SELECT count(*) FROM _sqlx_migrations WHERE success=1")
                .fetch_one(&pool)
                .await
                .unwrap(),
            13
        );
        assert_eq!(sqlx::query_scalar::<_,i64>("SELECT count(*) FROM sqlite_master WHERE type='index' AND name IN ('idx_playlist_tracks_order','idx_playlist_tracks_local','idx_music_lyric_cache_expiry')").fetch_one(&pool).await.unwrap(),3);
        pool.close().await;
        let pool = open(Some(&path)).await;
        migrator(13, false).run(&pool).await.unwrap();
        assert_eq!(snapshot(&pool).await, before);
        assert!(sqlx::query("PRAGMA foreign_key_check")
            .fetch_all(&pool)
            .await
            .unwrap()
            .is_empty());
        pool.close().await;
        std::fs::remove_file(path).unwrap();
    });
}
#[test]
fn v13_failure_after_rebuild_rolls_back_schema_data_and_version_record() {
    tauri::async_runtime::block_on(async {
        let pool = open(None).await;
        migrator(12, false).run(&pool).await.unwrap();
        seed(&pool).await;
        let before = snapshot(&pool).await;
        assert!(migrator(13, true).run(&pool).await.is_err());
        assert_eq!(snapshot(&pool).await, before);
        let sql: String =
            sqlx::query_scalar("SELECT sql FROM sqlite_master WHERE name='playlist_tracks'")
                .fetch_one(&pool)
                .await
                .unwrap();
        assert!(!sql.contains("qqmusic"));
        assert_eq!(
            sqlx::query_scalar::<_, i64>("SELECT count(*) FROM _sqlx_migrations WHERE version=13")
                .fetch_one(&pool)
                .await
                .unwrap(),
            0
        );
        assert_eq!(
            sqlx::query_scalar::<_, i64>(
                "SELECT count(*) FROM sqlite_master WHERE name LIKE '%_v13'"
            )
            .fetch_one(&pool)
            .await
            .unwrap(),
            0
        );
        migrator(13, false).run(&pool).await.unwrap();
        assert_eq!(snapshot(&pool).await, before);
    });
}
#[test]
fn v13_accepts_qqmusic_and_preserves_source_uniqueness_checks_and_foreign_keys() {
    tauri::async_runtime::block_on(async {
        let pool = open(None).await;
        migrator(13, false).run(&pool).await.unwrap();
        seed(&pool).await;
        sqlx::raw_sql("INSERT INTO playlist_tracks VALUES ('i-qq','p','qqmusic','same',NULL,'{}',NULL,7,33); INSERT INTO music_lyric_cache VALUES ('qq-cache','qqmusic','same','m','qqmusic','same','[00:00]QQ',1,2); INSERT INTO music_lyric_overrides VALUES ('qqmusic','same','imported_lrc','[00:00]QQ',NULL,NULL,3);").execute(&pool).await.unwrap();
        for sql in [
            "INSERT INTO playlist_tracks VALUES ('dup','p','qqmusic','same',NULL,'{}',NULL,8,34)",
            "UPDATE playlist_tracks SET source='unknown' WHERE id='i-qq'",
            "UPDATE playlist_tracks SET position=-1 WHERE id='i-qq'",
            "UPDATE playlist_tracks SET local_track_id='uuid-local' WHERE id='i-qq'",
            "UPDATE playlist_tracks SET local_path_snapshot='secret' WHERE id='i-qq'",
            "UPDATE playlist_tracks SET playlist_id='missing' WHERE id='i-qq'",
            "UPDATE music_lyric_cache SET target_source='unknown'",
            "UPDATE music_lyric_cache SET matched_source='unknown'",
            "UPDATE music_lyric_cache SET expires_at=fetched_at",
            "UPDATE music_lyric_overrides SET target_source='unknown'",
            "UPDATE music_lyric_overrides SET selected_source='qqmusic',selected_id='same' WHERE kind='manual_search'",
            "UPDATE music_lyric_overrides SET selected_id='bad' WHERE kind='imported_lrc'",
        ] { assert!(sqlx::query(sql).execute(&pool).await.is_err(),"{sql}"); }
        assert_eq!(
            sqlx::query_scalar::<_, i64>(
                "SELECT count(*) FROM playlist_tracks WHERE source_id='same'"
            )
            .fetch_one(&pool)
            .await
            .unwrap(),
            3
        );
        sqlx::query("DELETE FROM music_local_track")
            .execute(&pool)
            .await
            .unwrap();
        assert_eq!(
            sqlx::query_scalar::<_, Option<String>>(
                "SELECT local_track_id FROM playlist_tracks WHERE id='i-local'"
            )
            .fetch_one(&pool)
            .await
            .unwrap(),
            None
        );
        sqlx::query("DELETE FROM playlists")
            .execute(&pool)
            .await
            .unwrap();
        assert_eq!(
            sqlx::query_scalar::<_, i64>("SELECT count(*) FROM playlist_tracks")
                .fetch_one(&pool)
                .await
                .unwrap(),
            0
        );
    });
}
