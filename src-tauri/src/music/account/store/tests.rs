use super::*;
async fn database() -> SqlitePool {
    let pool = SqlitePool::connect("sqlite::memory:").await.unwrap();
    sqlx::raw_sql(crate::migrations::MIGRATION_V14)
        .execute(&pool)
        .await
        .unwrap();
    pool
}
#[test]
fn every_nonempty_input_is_saved_unverified_before_any_verification() {
    tauri::async_runtime::block_on(async {
        let pool = database().await;
        for platform in ["netease", "kugou", "qqmusic"] {
            for cookie in [
                "tracking=value",
                "token=one; token=two",
                "乱码",
                "MUSIC_U=",
                "abc\r\nheader",
                "123456",
            ] {
                let revision = commit(&pool, platform, cookie).await.unwrap();
                let row = account(&pool, platform).await.unwrap().unwrap();
                assert_eq!(row.cookie, cookie);
                assert_eq!(row.status, "unverified");
                assert_eq!(row.revision, revision);
                assert!(row.checked_at.is_none());
                finish(
                    &pool,
                    platform,
                    &revision,
                    Err("[auth_required] test".into()),
                )
                .await
                .unwrap();
                let row = account(&pool, platform).await.unwrap().unwrap();
                assert_eq!(row.cookie, cookie);
                assert_eq!(row.status, "unverified");
                assert_eq!(row.failure_code.as_deref(), Some("NOT_LOGGED_IN"));
            }
        }
    });
}
#[test]
fn late_validation_cannot_mark_new_cookie_or_cleared_account_verified() {
    tauri::async_runtime::block_on(async {
        let pool = database().await;
        let old = commit(&pool, "qqmusic", "old").await.unwrap();
        let new = commit(&pool, "qqmusic", "new").await.unwrap();
        finish(&pool, "qqmusic", &old, Ok(())).await.unwrap();
        assert_eq!(
            account(&pool, "qqmusic").await.unwrap().unwrap().status,
            "unverified"
        );
        finish(&pool, "qqmusic", &new, Ok(())).await.unwrap();
        assert_eq!(
            account(&pool, "qqmusic").await.unwrap().unwrap().status,
            "verified"
        );
        commit(&pool, "qqmusic", "").await.unwrap();
        finish(&pool, "qqmusic", &new, Ok(())).await.unwrap();
        import_legacy(&pool, "qqmusic", "old-file-cookie")
            .await
            .unwrap();
        let row = account(&pool, "qqmusic").await.unwrap().unwrap();
        assert_eq!(row.cookie, "");
        assert_eq!(row.status, "unverified");
        assert!(row.checked_at.is_none());
    });
}
#[test]
fn legacy_import_is_unverified_idempotent_and_never_overwrites_sqlite() {
    tauri::async_runtime::block_on(async {
        let pool = database().await;
        import_legacy(&pool, "netease", "legacy").await.unwrap();
        let revision = account(&pool, "netease").await.unwrap().unwrap().revision;
        import_legacy(&pool, "netease", "changed-file")
            .await
            .unwrap();
        let row = account(&pool, "netease").await.unwrap().unwrap();
        assert_eq!(row.cookie, "legacy");
        assert_eq!(row.status, "unverified");
        assert_eq!(row.revision, revision);
        commit(&pool, "kugou", "independent").await.unwrap();
        assert_eq!(
            account(&pool, "netease").await.unwrap().unwrap().cookie,
            "legacy"
        );
    });
}
#[test]
fn sqlite_save_failure_keeps_previous_cookie_and_verification() {
    tauri::async_runtime::block_on(async {
        let pool = database().await;
        let revision = commit(&pool, "netease", "old").await.unwrap();
        finish(&pool, "netease", &revision, Ok(())).await.unwrap();
        sqlx::raw_sql("CREATE TRIGGER reject_save BEFORE UPDATE ON music_accounts BEGIN SELECT RAISE(ABORT,'fixture disk failure'); END;").execute(&pool).await.unwrap();
        assert!(commit(&pool, "netease", "new").await.is_err());
        let row = account(&pool, "netease").await.unwrap().unwrap();
        assert_eq!(row.cookie, "old");
        assert_eq!(row.status, "verified");
        assert_eq!(row.revision, revision);
    });
}
#[test]
fn v14_migration_preserves_existing_tables_and_durable_status_after_reopen() {
    async fn close_database(pool: SqlitePool) {
        // A returned pooled connection can take the background close_hard path
        // after pool.close(). That path drops SQLite without awaiting its worker.
        // With one test connection, explicitly close it and await worker shutdown
        // before checking persistence or deleting the Windows file.
        pool.acquire().await.unwrap().close().await.unwrap();
        pool.close().await;
    }
    tauri::async_runtime::block_on(async {
        let path = std::env::temp_dir().join(format!("wb-account-{}.db", uuid::Uuid::new_v4()));
        let pool = sqlx::sqlite::SqlitePoolOptions::new()
            .max_connections(1)
            .connect_with(
                sqlx::sqlite::SqliteConnectOptions::new()
                    .filename(&path)
                    .create_if_missing(true),
            )
            .await
            .unwrap();
        for migration in crate::migrations::migrations() {
            sqlx::raw_sql(migration.sql).execute(&pool).await.unwrap();
        }
        let revision = commit(&pool, "kugou", "token=old; token=new")
            .await
            .unwrap();
        finish(&pool, "kugou", &revision, Ok(())).await.unwrap();
        assert!(sqlx::query("SELECT * FROM playlist_tracks")
            .fetch_all(&pool)
            .await
            .is_ok());
        close_database(pool).await;
        let pool = sqlx::sqlite::SqlitePoolOptions::new()
            .max_connections(1)
            .connect_with(sqlx::sqlite::SqliteConnectOptions::new().filename(&path))
            .await
            .unwrap();
        let row = account(&pool, "kugou").await.unwrap().unwrap();
        assert_eq!(row.cookie, "token=old; token=new");
        assert_eq!(row.status, "verified");
        assert!(row.checked_at.is_some());
        close_database(pool).await;
        std::fs::remove_file(&path).unwrap();
        assert!(!path.exists());
    });
}
