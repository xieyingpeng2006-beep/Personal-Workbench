use super::*;

fn temp_secret_dir() -> PathBuf {
    let dir = std::env::temp_dir().join(format!("wb-account-secrets-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

#[tokio::test]
async fn concurrent_rotation_and_manual_save_preserve_the_committed_secret() {
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path();
    let pool = database().await;
    let old = commit_at(&pool, dir, "kugou", "original").await.unwrap();
    let (rotation, save) = tokio::join!(
        finish_at(&pool, dir, "kugou", &old, Ok(Some("renewed".into()))),
        commit_at(&pool, dir, "kugou", "replacement"),
    );
    rotation.unwrap();
    let row = ensure_at(&pool, dir, None, "kugou").await.unwrap();
    assert_eq!(row.revision, save.unwrap());
    assert_eq!(row.cookie, "replacement");
    assert_eq!(read_secret_map(dir, "kugou").unwrap().len(), 1);
}

#[tokio::test]
async fn account_guard_blocks_staging_and_is_released_on_cancellation() {
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path();
    let pool = database().await;
    let guard = account_guard(dir).await.unwrap();
    let blocked = tokio::time::timeout(
        std::time::Duration::from_millis(50),
        commit_at(&pool, dir, "qqmusic", "cancelled"),
    ).await;
    assert!(blocked.is_err());
    assert!(!secret_file(dir, "qqmusic").exists());
    drop(guard);
    commit_at(&pool, dir, "qqmusic", "new").await.unwrap();
    assert_eq!(ensure_at(&pool, dir, None, "qqmusic").await.unwrap().cookie, "new");
}

#[tokio::test]
async fn failed_plaintext_migration_reports_failure_and_can_retry() {
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path();
    let pool = database().await;
    sqlx::raw_sql("INSERT INTO music_accounts(platform,cookie,revision) VALUES('netease','fixture','v1');
        CREATE TRIGGER reject_migration BEFORE UPDATE ON music_accounts BEGIN SELECT RAISE(ABORT,'fixture failure'); END;")
        .execute(&pool).await.unwrap();
    assert!(ensure_at(&pool, dir, None, "netease").await.is_err());
    assert!(read_secret_map(dir, "netease").unwrap().is_empty());
    sqlx::query("DROP TRIGGER reject_migration").execute(&pool).await.unwrap();
    let row = ensure_at(&pool, dir, None, "netease").await.unwrap();
    assert_eq!(row.cookie, "fixture");
    assert_eq!(read_secret_map(dir, "netease").unwrap().len(), 1);
}

#[test]
fn maintenance_has_success_retry_and_auth_failure_limits() {
    let mut row = Account {
        cookie: "fixture".into(),
        status: "verified".into(),
        revision: "one".into(),
        checked_at: Some(1000),
        failure_code: None,
    };
    assert!(!due(&row, 1000 + CHECK_INTERVAL - 1));
    assert!(due(&row, 1000 + CHECK_INTERVAL));
    assert!(!due(&row, 0));
    row.failure_code = Some("NETWORK_ERROR".into());
    assert!(!due(&row, 1000 + RETRY_INTERVAL - 1));
    assert!(due(&row, 1000 + RETRY_INTERVAL));
    row.failure_code = Some("NOT_LOGGED_IN".into());
    assert!(!due(&row, i64::MAX));
    row.failure_code = None;
    row.cookie.clear();
    assert!(!due(&row, i64::MAX));
}
#[test]
fn renewal_is_atomic_revision_guarded_and_failure_keeps_saved_material() {
    tauri::async_runtime::block_on(async {
        let dir = temp_secret_dir();
        let pool = database().await;
        let old = commit_at(&pool, &dir, "kugou", "original").await.unwrap();
        let raw_before = account(&pool, "kugou").await.unwrap().unwrap().cookie;
        assert!(raw_before.starts_with(ENC_PREFIX));
        assert!(!raw_before.contains("original"));
        finish_at(&pool, &dir, "kugou", &old, Ok(Some("rotated".into())))
            .await
            .unwrap();
        let row = ensure_at(&pool, &dir, None, "kugou").await.unwrap();
        assert_eq!(row.cookie, "rotated");
        assert_eq!(row.revision, old);
        assert_eq!(row.status, "verified");
        assert!(!account(&pool, "kugou").await.unwrap().unwrap().cookie.contains("rotated"));
        finish_at(&pool, &dir, "kugou", &old, Err("[network] offline".into()))
            .await
            .unwrap();
        let row = ensure_at(&pool, &dir, None, "kugou").await.unwrap();
        assert_eq!(row.cookie, "rotated");
        assert_eq!(row.failure_code.as_deref(), Some("NETWORK_ERROR"));
        let new = commit_at(&pool, &dir, "kugou", "manual-new").await.unwrap();
        finish_at(&pool, &dir, "kugou", &old, Ok(Some("stale-rotation".into())))
            .await
            .unwrap();
        assert_eq!(
            ensure_at(&pool, &dir, None, "kugou").await.unwrap().cookie,
            "manual-new"
        );
        commit_at(&pool, &dir, "kugou", "").await.unwrap();
        finish_at(&pool, &dir, "kugou", &new, Ok(Some("late-rotation".into())))
            .await
            .unwrap();
        assert!(ensure_at(&pool, &dir, None, "kugou")
            .await
            .unwrap()
            .cookie
            .is_empty());
        let _ = std::fs::remove_dir_all(&dir);
    });
}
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
        let dir = temp_secret_dir();
        let pool = database().await;
        for platform in ["netease", "kugou"] {
            for cookie in [
                "tracking=value",
                "token=one; token=two",
                "乱码",
                "MUSIC_U=",
                "abc\r\nheader",
                "123456",
            ] {
                let revision = commit_at(&pool, &dir, platform, cookie).await.unwrap();
                let raw_row = account(&pool, platform).await.unwrap().unwrap();
                assert!(raw_row.cookie.starts_with(ENC_PREFIX));
                let row = ensure_at(&pool, &dir, None, platform).await.unwrap();
                assert_eq!(row.cookie, cookie);
                assert_eq!(row.status, "unverified");
                assert_eq!(row.revision, revision);
                assert!(row.checked_at.is_none());
                finish_at(
                    &pool,
                    &dir,
                    platform,
                    &revision,
                    Err("[auth_required] test".into()),
                )
                .await
                .unwrap();
                let row = ensure_at(&pool, &dir, None, platform).await.unwrap();
                assert_eq!(row.cookie, cookie);
                assert_eq!(row.status, "unverified");
                assert_eq!(row.failure_code.as_deref(), Some("NOT_LOGGED_IN"));
            }
        }
        let _ = std::fs::remove_dir_all(&dir);
    });
}
#[test]
fn late_validation_cannot_mark_new_cookie_or_cleared_account_verified() {
    tauri::async_runtime::block_on(async {
        let dir = temp_secret_dir();
        let pool = database().await;
        let old = commit_at(&pool, &dir, "netease", "old").await.unwrap();
        let new = commit_at(&pool, &dir, "netease", "new").await.unwrap();
        finish_at(&pool, &dir, "netease", &old, Ok(None)).await.unwrap();
        assert_eq!(
            account(&pool, "netease").await.unwrap().unwrap().status,
            "unverified"
        );
        finish_at(&pool, &dir, "netease", &new, Ok(None)).await.unwrap();
        assert_eq!(
            account(&pool, "netease").await.unwrap().unwrap().status,
            "verified"
        );
        commit_at(&pool, &dir, "netease", "").await.unwrap();
        finish_at(&pool, &dir, "netease", &new, Ok(None)).await.unwrap();
        import_legacy_at(&pool, &dir, "netease", "old-file-cookie")
            .await
            .unwrap();
        let row = ensure_at(&pool, &dir, None, "netease").await.unwrap();
        assert_eq!(row.cookie, "");
        assert_eq!(row.status, "unverified");
        assert!(row.checked_at.is_none());
        let _ = std::fs::remove_dir_all(&dir);
    });
}
#[test]
fn legacy_import_is_unverified_idempotent_and_never_overwrites_sqlite() {
    tauri::async_runtime::block_on(async {
        let dir = temp_secret_dir();
        let pool = database().await;
        let legacy_path = dir.join("music.cookie");
        std::fs::write(&legacy_path, r#"{"netease":"legacy","kugou":"kg-legacy"}"#).unwrap();
        let row = ensure_at(&pool, &dir, Some(&legacy_path), "netease")
            .await
            .unwrap();
        assert_eq!(row.cookie, "legacy");
        assert_eq!(row.status, "unverified");
        assert!(account(&pool, "netease")
            .await
            .unwrap()
            .unwrap()
            .cookie
            .starts_with(ENC_PREFIX));
        // 导入后旧 music.cookie 中对应平台字段应已清理，其他平台保留
        let remaining = std::fs::read_to_string(&legacy_path).unwrap();
        assert!(!remaining.contains("netease"));
        assert!(remaining.contains("kugou"));
        let revision = row.revision;
        import_legacy_at(&pool, &dir, "netease", "changed-file")
            .await
            .unwrap();
        let row = ensure_at(&pool, &dir, Some(&legacy_path), "netease")
            .await
            .unwrap();
        assert_eq!(row.cookie, "legacy");
        assert_eq!(row.status, "unverified");
        assert_eq!(row.revision, revision);
        // 导入最后一个平台后 music.cookie 应被删除
        let _ = ensure_at(&pool, &dir, Some(&legacy_path), "kugou")
            .await
            .unwrap();
        assert!(!legacy_path.exists());
        let _ = std::fs::remove_dir_all(&dir);
    });
}
#[test]
fn legacy_plaintext_sqlite_row_is_auto_migrated_in_place() {
    tauri::async_runtime::block_on(async {
        let dir = temp_secret_dir();
        let pool = database().await;
        sqlx::query("INSERT INTO music_accounts(platform,cookie,status,revision) VALUES('qqmusic','plain-qq-secret','verified','rev-1')")
            .execute(&pool)
            .await
            .unwrap();
        let row = ensure_at(&pool, &dir, None, "qqmusic").await.unwrap();
        assert_eq!(row.cookie, "plain-qq-secret");
        let stored = account(&pool, "qqmusic").await.unwrap().unwrap().cookie;
        assert!(stored.starts_with(ENC_PREFIX));
        assert!(!stored.contains("plain-qq-secret"));
        let enc_raw = std::fs::read_to_string(secret_file(&dir, "qqmusic")).unwrap();
        assert!(!enc_raw.contains("plain-qq-secret"));
        let _ = std::fs::remove_dir_all(&dir);
    });
}
#[test]
fn sqlite_save_failure_keeps_previous_cookie_and_verification() {
    tauri::async_runtime::block_on(async {
        let dir = temp_secret_dir();
        let pool = database().await;
        let revision = commit_at(&pool, &dir, "netease", "old").await.unwrap();
        finish_at(&pool, &dir, "netease", &revision, Ok(None))
            .await
            .unwrap();
        sqlx::raw_sql("CREATE TRIGGER reject_save BEFORE UPDATE ON music_accounts BEGIN SELECT RAISE(ABORT,'fixture disk failure'); END;").execute(&pool).await.unwrap();
        assert!(commit_at(&pool, &dir, "netease", "new").await.is_err());
        let row = ensure_at(&pool, &dir, None, "netease").await.unwrap();
        assert_eq!(row.cookie, "old");
        assert_eq!(row.status, "verified");
        assert_eq!(row.revision, revision);
        let _ = std::fs::remove_dir_all(&dir);
    });
}
#[test]
fn v14_migration_preserves_existing_tables_and_durable_status_after_reopen() {
    async fn close_database(pool: SqlitePool) {
        pool.acquire().await.unwrap().close().await.unwrap();
        pool.close().await;
    }
    tauri::async_runtime::block_on(async {
        let dir = temp_secret_dir();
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
        let revision = commit_at(&pool, &dir, "netease", "token=old; token=new")
            .await
            .unwrap();
        finish_at(&pool, &dir, "netease", &revision, Ok(None))
            .await
            .unwrap();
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
        let raw_row = account(&pool, "netease").await.unwrap().unwrap();
        assert!(raw_row.cookie.starts_with(ENC_PREFIX));
        assert!(!raw_row.cookie.contains("token=old"));
        let row = ensure_at(&pool, &dir, None, "netease").await.unwrap();
        assert_eq!(row.cookie, "token=old; token=new");
        assert_eq!(row.status, "verified");
        assert!(row.checked_at.is_some());
        close_database(pool).await;
        std::fs::remove_file(&path).unwrap();
        assert!(!path.exists());
        let _ = std::fs::remove_dir_all(&dir);
    });
}
