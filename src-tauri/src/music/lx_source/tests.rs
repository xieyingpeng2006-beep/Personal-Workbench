use super::{broker::Policy, store};
use sqlx::sqlite::{SqliteConnectOptions, SqlitePoolOptions};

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
