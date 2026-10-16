use super::{broker::Policy, store};
use sqlx::sqlite::{SqliteConnectOptions, SqlitePoolOptions};

async fn removal_fixture() -> (sqlx::SqlitePool, std::path::PathBuf) {
    let pool = SqlitePoolOptions::new()
        .max_connections(1)
        .connect_with(
            SqliteConnectOptions::new()
                .in_memory(true)
                .foreign_keys(true),
        )
        .await
        .unwrap();
    for migration in crate::migrations::migrations() {
        sqlx::raw_sql(migration.sql).execute(&pool).await.unwrap();
    }
    (
        pool,
        std::env::temp_dir().join(format!("wb-lx-remove-{}", uuid::Uuid::new_v4())),
    )
}
async fn import_fixture(
    pool: &sqlx::SqlitePool,
    root: &std::path::Path,
    id: Option<String>,
    script: &str,
) -> store::Source {
    store::import(
        pool,
        root,
        id,
        "fixture".into(),
        script.into(),
        Policy::new(vec![]).unwrap(),
    )
    .await
    .unwrap()
}

#[tokio::test]
async fn removal_deletes_all_versions_but_preserves_other_sources_shared_hashes() {
    let (pool, root) = removal_fixture().await;
    let first = import_fixture(&pool, &root, None, "'shared'").await;
    let next = import_fixture(&pool, &root, Some(first.id.clone()), "'unique'").await;
    let other = import_fixture(&pool, &root, None, "'shared'").await;
    // A reference only in another source's HISTORY must also keep the file alive.
    let other_new = import_fixture(&pool, &root, Some(other.id.clone()), "'other'").await;
    store::set_enabled(&pool, &next.id, &next.version, true)
        .await
        .unwrap();
    assert_eq!(
        store::remove(&pool, &root, &next.id).await.err().as_deref(),
        Some("source_must_be_disabled")
    );
    assert_eq!(
        store::disable_for_removal(&pool, &next.id, Some(&first.version))
            .await
            .unwrap_err(),
        "source_version_changed"
    );
    assert!(store::enabled(&pool, &next.id).await.unwrap());
    store::disable_for_removal(&pool, &next.id, Some(&next.version))
        .await
        .unwrap();
    assert!(
        !store::remove(&pool, &root, &next.id)
            .await
            .unwrap()
            .cleanup_pending
    );
    assert!(!root.join(format!("{}.js", next.file_hash)).exists());
    assert!(root.join(format!("{}.js", first.file_hash)).exists());
    let remaining = store::list(&pool).await.unwrap();
    assert_eq!(remaining.len(), 1);
    assert_eq!(remaining[0].id, other.id);
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM lx_source_versions WHERE source_id=?")
            .bind(&first.id)
            .fetch_one(&pool)
            .await
            .unwrap(),
        0
    );
    assert_eq!(
        store::load(&pool, &root, &other.id).await.unwrap().0,
        other_new.version
    );
    assert!(
        !store::remove(&pool, &root, &first.id)
            .await
            .unwrap()
            .cleanup_pending
    ); // idempotent
    assert!(
        !store::remove(&pool, &root, &other.id)
            .await
            .unwrap()
            .cleanup_pending
    );
    assert_eq!(std::fs::read_dir(&root).unwrap().count(), 0);
    assert!(sqlx::query("PRAGMA foreign_key_check")
        .fetch_all(&pool)
        .await
        .unwrap()
        .is_empty());
    pool.close().await;
    std::fs::remove_dir_all(root).unwrap();
}

#[tokio::test]
async fn failed_registry_delete_rolls_back_and_never_removes_referenced_files() {
    let (pool, root) = removal_fixture().await;
    let source = import_fixture(&pool, &root, None, "'ok'").await;
    sqlx::raw_sql("CREATE TRIGGER fail_remove BEFORE DELETE ON lx_sources BEGIN SELECT RAISE(ABORT,'fixture'); END;").execute(&pool).await.unwrap();
    assert!(store::remove(&pool, &root, &source.id).await.is_err());
    store::retry_removed_files(&pool, &root).await;
    assert_eq!(
        store::load(&pool, &root, &source.id).await.unwrap().1,
        "'ok'"
    );
    assert_eq!(store::list(&pool).await.unwrap().len(), 1);
    sqlx::raw_sql("DROP TRIGGER fail_remove")
        .execute(&pool)
        .await
        .unwrap();
    assert!(
        !store::remove(&pool, &root, &source.id)
            .await
            .unwrap()
            .cleanup_pending
    );
    assert_eq!(std::fs::read_dir(&root).unwrap().count(), 0);
    pool.close().await;
    std::fs::remove_dir_all(root).unwrap();
}

#[tokio::test]
async fn removal_handles_missing_script_and_rejects_non_file_cleanup_without_recursive_delete() {
    let (pool, root) = removal_fixture().await;
    let first = import_fixture(&pool, &root, None, "'missing'").await;
    std::fs::remove_file(root.join(format!("{}.js", first.file_hash))).unwrap();
    assert!(
        !store::remove(&pool, &root, &first.id)
            .await
            .unwrap()
            .cleanup_pending
    );
    let source = import_fixture(&pool, &root, None, "'directory'").await;
    let path = root.join(format!("{}.js", source.file_hash));
    std::fs::remove_file(&path).unwrap();
    std::fs::create_dir(&path).unwrap();
    std::fs::write(path.join("keep.txt"), "keep").unwrap();
    assert!(
        store::remove(&pool, &root, &source.id)
            .await
            .unwrap()
            .cleanup_pending
    );
    assert!(store::list(&pool).await.unwrap().is_empty());
    assert!(path.join("keep.txt").exists());
    std::fs::remove_file(path.join("keep.txt")).unwrap();
    std::fs::remove_dir(&path).unwrap();
    assert!(
        !store::remove(&pool, &root, &source.id)
            .await
            .unwrap()
            .cleanup_pending
    );
    assert!(store::remove(&pool, &root, "../outside").await.is_err());
    assert_eq!(std::fs::read_dir(&root).unwrap().count(), 0);
    pool.close().await;
    std::fs::remove_dir_all(root).unwrap();
}

#[cfg(windows)]
#[tokio::test]
async fn locked_script_cleanup_is_durable_and_retry_checks_new_shared_references() {
    use std::os::windows::fs::OpenOptionsExt;
    let (pool, root) = removal_fixture().await;
    let source = import_fixture(&pool, &root, None, "'locked'").await;
    let path = root.join(format!("{}.js", source.file_hash));
    let locked = std::fs::OpenOptions::new()
        .read(true)
        .share_mode(1)
        .open(&path)
        .unwrap();
    assert!(
        store::remove(&pool, &root, &source.id)
            .await
            .unwrap()
            .cleanup_pending
    );
    assert!(store::list(&pool).await.unwrap().is_empty());
    assert!(root.join(format!("remove-{}.json", source.id)).exists());
    drop(locked);
    // A later retry must also preserve a newly imported reference to the hash.
    let other = import_fixture(&pool, &root, None, "'locked'").await;
    assert!(
        !store::remove(&pool, &root, &source.id)
            .await
            .unwrap()
            .cleanup_pending
    );
    assert!(path.exists()); // another source imported this hash before the retry
    assert_eq!(
        store::load(&pool, &root, &other.id).await.unwrap().1,
        "'locked'"
    );
    store::remove(&pool, &root, &other.id).await.unwrap();
    let recover = import_fixture(&pool, &root, None, "'recover'").await;
    let path = root.join(format!("{}.js", recover.file_hash));
    let locked = std::fs::OpenOptions::new()
        .read(true)
        .share_mode(1)
        .open(&path)
        .unwrap();
    assert!(
        store::remove(&pool, &root, &recover.id)
            .await
            .unwrap()
            .cleanup_pending
    );
    drop(locked);
    store::retry_removed_files(&pool, &root).await;
    assert!(!path.exists());
    assert_eq!(std::fs::read_dir(&root).unwrap().count(), 0);
    pool.close().await;
    std::fs::remove_dir_all(root).unwrap();
}

#[tokio::test]
async fn domain_edits_are_versioned_disabled_and_stale_updates_roll_back() {
    let pool = SqlitePoolOptions::new()
        .max_connections(1)
        .connect("sqlite::memory:")
        .await
        .unwrap();
    for migration in crate::migrations::migrations() {
        sqlx::raw_sql(migration.sql).execute(&pool).await.unwrap();
    }
    let root = std::env::temp_dir().join(format!("wb-lx-policy-{}", uuid::Uuid::new_v4()));
    let source = store::import(
        &pool,
        &root,
        None,
        "fixture".into(),
        "'ok'".into(),
        Policy::new(vec![]).unwrap(),
    )
    .await
    .unwrap();
    store::set_enabled(&pool, &source.id, &source.version, true)
        .await
        .unwrap();
    store::set_domains(
        &pool,
        &source.id,
        &source.version,
        Policy::new(vec!["www.soundhelix.com".into()]).unwrap(),
    )
    .await
    .unwrap();
    let saved = store::list(&pool).await.unwrap().remove(0);
    assert!(!saved.enabled);
    assert_ne!(saved.version, source.version);
    assert_eq!(saved.file_hash, source.file_hash);
    assert_eq!(saved.allowed_domains, vec!["www.soundhelix.com"]);
    let policy = store::load(&pool, &root, &source.id).await.unwrap().2;
    assert!(policy
        .validate(
            &reqwest::Url::parse("https://www.soundhelix.com/examples/mp3/SoundHelix-Song-1.mp3")
                .unwrap()
        )
        .is_ok());
    assert!(policy
        .validate(&reqwest::Url::parse("https://example.com/song").unwrap())
        .is_err());
    assert!(store::set_domains(
        &pool,
        &source.id,
        &source.version,
        Policy::new(vec!["example.com".into()]).unwrap()
    )
    .await
    .is_err());
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM lx_source_versions")
            .fetch_one(&pool)
            .await
            .unwrap(),
        2
    );
    assert_eq!(store::list(&pool).await.unwrap()[0].version, saved.version);
    pool.close().await;
    std::fs::remove_dir_all(root).unwrap();
}

#[tokio::test]
async fn registry_update_is_atomic_versions_survive_and_hash_is_verified() {
    let root = std::env::temp_dir().join(format!("wb-lx-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir(&root).unwrap();
    let db = root.join("registry.db");
    let pool = SqlitePoolOptions::new()
        .max_connections(1)
        .connect_with(
            SqliteConnectOptions::new()
                .filename(&db)
                .create_if_missing(true)
                .foreign_keys(true),
        )
        .await
        .unwrap();
    for migration in crate::migrations::migrations() {
        sqlx::raw_sql(migration.sql).execute(&pool).await.unwrap();
    }
    let files = root.join("scripts");
    let first = store::import(
        &pool,
        &files,
        None,
        "测试音源".into(),
        "'one'".into(),
        Policy::new(vec![]).unwrap(),
    )
    .await
    .unwrap();
    assert!(!first.enabled);
    // Fail after the version INSERT but before updating the active pointer.
    sqlx::raw_sql("CREATE TRIGGER fail_lx_update BEFORE UPDATE ON lx_sources BEGIN SELECT RAISE(ABORT,'injected'); END;").execute(&pool).await.unwrap();
    assert!(store::import(
        &pool,
        &files,
        Some(first.id.clone()),
        "next".into(),
        "'two'".into(),
        Policy::new(vec![]).unwrap()
    )
    .await
    .is_err());
    assert_eq!(store::list(&pool).await.unwrap()[0].version, first.version);
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM lx_source_versions")
            .fetch_one(&pool)
            .await
            .unwrap(),
        1
    );
    sqlx::raw_sql("DROP TRIGGER fail_lx_update")
        .execute(&pool)
        .await
        .unwrap();
    let next = store::import(
        &pool,
        &files,
        Some(first.id.clone()),
        "next".into(),
        "'two'".into(),
        Policy::new(vec!["example.com".into()]).unwrap(),
    )
    .await
    .unwrap();
    assert!(store::is_current(&pool, &first.id, &first.version)
        .await
        .is_err());
    assert_eq!(
        store::load(&pool, &files, &first.id).await.unwrap().1,
        "'two'"
    );
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM lx_source_versions")
            .fetch_one(&pool)
            .await
            .unwrap(),
        2
    );
    assert!(
        sqlx::query("UPDATE lx_source_versions SET file_hash='../bad'")
            .execute(&pool)
            .await
            .is_err()
    );
    assert!(
        sqlx::query("UPDATE lx_sources SET current_version='missing'")
            .execute(&pool)
            .await
            .is_err()
    );
    assert!(sqlx::query("UPDATE lx_sources SET enabled=2")
        .execute(&pool)
        .await
        .is_err());
    pool.close().await;
    let pool = SqlitePoolOptions::new()
        .max_connections(1)
        .connect_with(SqliteConnectOptions::new().filename(&db).foreign_keys(true))
        .await
        .unwrap();
    assert_eq!(store::list(&pool).await.unwrap()[0].version, next.version);
    std::fs::write(files.join(format!("{}.js", next.file_hash)), "'tampered'").unwrap();
    assert!(
        matches!(store::load(&pool,&files,&first.id).await,Err(e) if e=="source_hash_mismatch")
    );
    assert_eq!(
        sqlx::query_scalar::<_, String>("PRAGMA integrity_check")
            .fetch_one(&pool)
            .await
            .unwrap(),
        "ok"
    );
    pool.close().await;
    // SQLite background close can release handles just after pool.close().
    for attempt in 0..20 {
        match std::fs::remove_dir_all(&root) {
            Ok(()) => break,
            Err(_) if attempt < 19 => {
                tokio::time::sleep(std::time::Duration::from_millis(20)).await
            }
            Err(e) => panic!("{e}"),
        }
    }
}

#[tokio::test]
async fn migration_preserves_v14_accounts_and_rejects_cross_source_version_pointer() {
    let pool = SqlitePoolOptions::new()
        .max_connections(1)
        .connect("sqlite::memory:")
        .await
        .unwrap();
    for migration in crate::migrations::migrations().into_iter().take(14) {
        sqlx::raw_sql(migration.sql).execute(&pool).await.unwrap();
    }
    sqlx::raw_sql("INSERT INTO music_accounts(platform,cookie,revision) VALUES('netease','test-only','revision');").execute(&pool).await.unwrap();
    sqlx::raw_sql(crate::migrations::MIGRATION_V15)
        .execute(&pool)
        .await
        .unwrap();
    assert_eq!(
        sqlx::query_scalar::<_, String>("SELECT cookie FROM music_accounts")
            .fetch_one(&pool)
            .await
            .unwrap(),
        "test-only"
    );
    sqlx::raw_sql("INSERT INTO lx_sources(id,name) VALUES('a','a'),('b','b');")
        .execute(&pool)
        .await
        .unwrap();
    sqlx::query("INSERT INTO lx_source_versions(id,source_id,file_hash,byte_length,allowed_domains) VALUES('version','a',?,1,'[]')").bind("0".repeat(64)).execute(&pool).await.unwrap();
    assert!(
        sqlx::query("UPDATE lx_sources SET current_version='version' WHERE id='b'")
            .execute(&pool)
            .await
            .is_err()
    );
}
