use super::{broker::Policy, protocol::MAX_SCRIPT};
use serde::Serialize;
use sha2::{Digest, Sha256};
use sqlx::{Row, SqlitePool};
use std::{
    io::Read,
    path::{Path, PathBuf},
};

#[derive(Serialize)]
pub struct Source {
    pub id: String,
    pub name: String,
    pub version: String,
    pub file_hash: String,
    pub enabled: bool,
    pub allowed_domains: Vec<String>,
}

pub(super) fn regular(path: &Path, directory: bool) -> Result<(), String> {
    let metadata = std::fs::symlink_metadata(path).map_err(|_| "source_file_unavailable")?;
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if metadata.file_attributes() & 0x400 != 0 {
            return Err("source_link_forbidden".into());
        }
    }
    if metadata.file_type().is_symlink()
        || (directory && !metadata.is_dir())
        || (!directory && !metadata.is_file())
    {
        return Err("source_file_type".into());
    }
    Ok(())
}
fn hash(script: &[u8]) -> String {
    format!("{:x}", Sha256::digest(script))
}
fn location(root: &Path, digest: &str) -> Result<PathBuf, String> {
    if digest.len() != 64
        || !digest
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
    {
        return Err("source_hash_invalid".into());
    }
    regular(root, true)?;
    Ok(root.join(format!("{digest}.js")))
}
fn read_verified(root: &Path, digest: &str) -> Result<String, String> {
    let path = location(root, digest)?;
    regular(&path, false)?;
    let mut data = Vec::new();
    std::fs::File::open(path)
        .map_err(|_| "source_read")?
        .take((MAX_SCRIPT + 1) as u64)
        .read_to_end(&mut data)
        .map_err(|_| "source_read")?;
    if data.len() > MAX_SCRIPT || hash(&data) != digest {
        return Err("source_hash_mismatch".into());
    }
    String::from_utf8(data).map_err(|_| "source_encoding".into())
}

pub async fn import(
    pool: &SqlitePool,
    root: &Path,
    source_id: Option<String>,
    name: String,
    script: String,
    policy: Policy,
) -> Result<Source, String> {
    if name.trim().is_empty() || name.len() > 128 || script.is_empty() || script.len() > MAX_SCRIPT
    {
        return Err("invalid_source".into());
    }
    let id = match source_id {
        Some(id) => {
            uuid::Uuid::parse_str(&id).map_err(|_| "source_id_invalid")?;
            id
        }
        None => uuid::Uuid::new_v4().to_string(),
    };
    std::fs::create_dir_all(root).map_err(|_| "source_directory")?;
    let digest = hash(script.as_bytes());
    let path = location(root, &digest)?;
    // A failed transaction may leave an unreferenced hash file, never a broken
    // active pointer. Old versions remain available for later rollback UI.
    if path.try_exists().map_err(|_| "source_file_unavailable")? {
        read_verified(root, &digest)?;
    } else {
        crate::files::atomic_write(&path, script.as_bytes()).map_err(|_| "source_write")?;
    }
    let version = uuid::Uuid::new_v4().to_string();
    let domains = serde_json::to_string(policy.domains()).map_err(|_| "policy_invalid")?;
    let mut tx = pool.begin().await.map_err(|_| "registry_unavailable")?;
    sqlx::query("INSERT INTO lx_sources(id,name) VALUES(?,?) ON CONFLICT(id) DO NOTHING")
        .bind(&id)
        .bind(&name)
        .execute(&mut *tx)
        .await
        .map_err(|_| "registry_write")?;
    sqlx::query("INSERT INTO lx_source_versions(id,source_id,file_hash,byte_length,allowed_domains) VALUES(?,?,?,?,?)")
        .bind(&version).bind(&id).bind(&digest).bind(script.len() as i64).bind(domains)
        .execute(&mut *tx).await.map_err(|_| "registry_write")?;
    sqlx::query("UPDATE lx_sources SET name=?,current_version=?,enabled=0 WHERE id=?")
        .bind(&name)
        .bind(&version)
        .bind(&id)
        .execute(&mut *tx)
        .await
        .map_err(|_| "registry_write")?;
    tx.commit().await.map_err(|_| "registry_commit")?;
    Ok(Source {
        id,
        name,
        version,
        file_hash: digest,
        enabled: false,
        allowed_domains: policy.domains().to_vec(),
    })
}
pub async fn list(pool: &SqlitePool) -> Result<Vec<Source>, String> {
    let rows=sqlx::query("SELECT s.id,s.name,s.current_version,v.file_hash,s.enabled,v.allowed_domains FROM lx_sources s JOIN lx_source_versions v ON v.source_id=s.id AND v.id=s.current_version ORDER BY s.name,s.id")
        .fetch_all(pool).await.map_err(|_| "registry_read")?;
    rows.into_iter()
        .map(|row| {
            Ok(Source {
                id: row.get("id"),
                name: row.get("name"),
                version: row.get("current_version"),
                file_hash: row.get("file_hash"),
                enabled: row.get("enabled"),
                allowed_domains: serde_json::from_str(row.get("allowed_domains"))
                    .map_err(|_| "policy_invalid".to_string())?,
            })
        })
        .collect()
}

/// Permission edits create a new disabled version and preserve the old grants.
pub async fn set_domains(
    pool: &SqlitePool,
    id: &str,
    expected: &str,
    policy: Policy,
) -> Result<(), String> {
    let version = uuid::Uuid::new_v4().to_string();
    let domains = serde_json::to_string(policy.domains()).map_err(|_| "policy_invalid")?;
    let mut tx = pool.begin().await.map_err(|_| "registry_unavailable")?;
    let copied = sqlx::query("INSERT INTO lx_source_versions(id,source_id,file_hash,byte_length,allowed_domains) SELECT ?,source_id,file_hash,byte_length,? FROM lx_source_versions WHERE id=? AND source_id=?")
        .bind(&version).bind(domains).bind(expected).bind(id).execute(&mut *tx).await.map_err(|_| "registry_write")?;
    if copied.rows_affected() != 1 {
        return Err("source_version_changed".into());
    }
    let changed = sqlx::query(
        "UPDATE lx_sources SET current_version=?,enabled=0 WHERE id=? AND current_version=?",
    )
    .bind(version)
    .bind(id)
    .bind(expected)
    .execute(&mut *tx)
    .await
    .map_err(|_| "registry_write")?;
    if changed.rows_affected() != 1 {
        return Err("source_version_changed".into());
    }
    tx.commit().await.map_err(|_| "registry_commit".into())
}
pub async fn load(
    pool: &SqlitePool,
    root: &Path,
    id: &str,
) -> Result<(String, String, Policy), String> {
    let row = sqlx::query("SELECT v.id,v.file_hash,v.allowed_domains FROM lx_sources s JOIN lx_source_versions v ON v.source_id=s.id AND v.id=s.current_version WHERE s.id=?")
        .bind(id).fetch_optional(pool).await.map_err(|_| "registry_read")?.ok_or("source_missing")?;
    let domains: Vec<String> =
        serde_json::from_str(row.get("allowed_domains")).map_err(|_| "policy_invalid")?;
    Ok((
        row.get("id"),
        read_verified(root, row.get("file_hash"))?,
        Policy::new(domains)?,
    ))
}
pub async fn is_current(pool: &SqlitePool, source: &str, version: &str) -> Result<(), String> {
    let current: Option<String> =
        sqlx::query_scalar("SELECT current_version FROM lx_sources WHERE id=?")
            .bind(source)
            .fetch_optional(pool)
            .await
            .map_err(|_| "registry_read")?
            .flatten();
    if current.as_deref() == Some(version) {
        Ok(())
    } else {
        Err("source_version_changed".into())
    }
}

pub async fn enabled(pool: &SqlitePool, id: &str) -> Result<bool, String> {
    sqlx::query_scalar::<_, bool>("SELECT enabled FROM lx_sources WHERE id=?")
        .bind(id)
        .fetch_optional(pool)
        .await
        .map_err(|_| "registry_read".into())
        .map(|v| v.unwrap_or(false))
}
pub async fn set_enabled(
    pool: &SqlitePool,
    id: &str,
    version: &str,
    enabled: bool,
) -> Result<(), String> {
    let result = sqlx::query("UPDATE lx_sources SET enabled=? WHERE id=? AND current_version=?")
        .bind(enabled)
        .bind(id)
        .bind(version)
        .execute(pool)
        .await
        .map_err(|_| "registry_write")?;
    if result.rows_affected() != 1 {
        return Err("source_version_changed".into());
    }
    Ok(())
}

#[derive(Serialize)]
pub struct RemoveResult {
    pub cleanup_pending: bool,
}

/// Retry only already-committed removals when reopening the panel. Never use a
/// manifest to delete a source whose failed transaction left it registered.
pub async fn retry_removed_files(pool: &SqlitePool, root: &Path) {
    if regular(root, true).is_err() {
        return;
    }
    let Ok(entries) = std::fs::read_dir(root) else {
        return;
    };
    let ids: Vec<String> = entries
        .flatten()
        .filter_map(|entry| {
            let name = entry.file_name();
            let id = name
                .to_str()?
                .strip_prefix("remove-")?
                .strip_suffix(".json")?;
            let parsed = uuid::Uuid::parse_str(id).ok()?.to_string();
            (parsed == id).then_some(parsed)
        })
        .take(64)
        .collect();
    for id in ids {
        let exists = sqlx::query_scalar::<_, i64>("SELECT count(*) FROM lx_sources WHERE id=?")
            .bind(&id)
            .fetch_one(pool)
            .await;
        if matches!(exists, Ok(0)) && remove(pool, root, &id).await.is_err() {
            eprintln!("[lx-source] cleanup_retry_failed");
        }
    }
}

/// Called under RegistryLock, before cancelling workers. Does not read the script:
/// a missing/corrupt file must not prevent removal of its registry entry.
pub async fn disable_for_removal(
    pool: &SqlitePool,
    id: &str,
    expected: Option<&str>,
) -> Result<(), String> {
    uuid::Uuid::parse_str(id).map_err(|_| "source_id_invalid")?;
    let version: Option<Option<String>> =
        sqlx::query_scalar("SELECT current_version FROM lx_sources WHERE id=?")
            .bind(id)
            .fetch_optional(pool)
            .await
            .map_err(|_| "registry_read")?;
    if let Some(version) = version {
        if expected.is_some_and(|expected| Some(expected) != version.as_deref()) {
            return Err("source_version_changed".into());
        }
        sqlx::query("UPDATE lx_sources SET enabled=0 WHERE id=?")
            .bind(id)
            .execute(pool)
            .await
            .map_err(|_| "registry_write")?;
    }
    Ok(())
}

/// RegistryLock covers the transaction and file cleanup, including all importers.
/// The durable hash-only manifest lets the same id retry cleanup after a file lock
/// or process exit. SQL commits first: no registered version loses its file.
pub async fn remove(pool: &SqlitePool, root: &Path, id: &str) -> Result<RemoveResult, String> {
    let id = uuid::Uuid::parse_str(id)
        .map_err(|_| "source_id_invalid")?
        .to_string();
    if enabled(pool, &id).await? {
        return Err("source_must_be_disabled".into());
    }
    std::fs::create_dir_all(root).map_err(|_| "source_directory")?;
    regular(root, true)?;
    let manifest = root.join(format!("remove-{id}.json"));
    let mut hashes = std::collections::BTreeSet::<String>::new();
    match std::fs::symlink_metadata(&manifest) {
        Ok(_) => {
            regular(&manifest, false)?;
            let mut bytes = Vec::new();
            std::fs::File::open(&manifest)
                .map_err(|_| "source_cleanup_manifest")?
                .take(1_048_577)
                .read_to_end(&mut bytes)
                .map_err(|_| "source_cleanup_manifest")?;
            if bytes.len() > 1_048_576 {
                return Err("source_cleanup_manifest".into());
            }
            hashes = serde_json::from_slice(&bytes).map_err(|_| "source_cleanup_manifest")?;
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
        Err(_) => return Err("source_cleanup_manifest".into()),
    }
    let mut tx = pool.begin().await.map_err(|_| "registry_unavailable")?;
    hashes.extend(
        sqlx::query_scalar::<_, String>(
            "SELECT DISTINCT file_hash FROM lx_source_versions WHERE source_id=?",
        )
        .bind(&id)
        .fetch_all(&mut *tx)
        .await
        .map_err(|_| "registry_read")?,
    );
    for digest in &hashes {
        location(root, digest)?;
    }
    let bytes = serde_json::to_vec(&hashes).map_err(|_| "source_cleanup_manifest")?;
    if bytes.len() > 1_048_576 {
        return Err("source_cleanup_manifest".into());
    }
    crate::files::atomic_write(&manifest, &bytes).map_err(|_| "source_cleanup_manifest")?;
    // Explicitly delete both tables even if a caller's pool has foreign_keys off.
    sqlx::query("UPDATE lx_sources SET current_version=NULL WHERE id=?")
        .bind(&id)
        .execute(&mut *tx)
        .await
        .map_err(|_| "registry_write")?;
    sqlx::query("DELETE FROM lx_source_versions WHERE source_id=?")
        .bind(&id)
        .execute(&mut *tx)
        .await
        .map_err(|_| "registry_write")?;
    sqlx::query("DELETE FROM lx_sources WHERE id=?")
        .bind(&id)
        .execute(&mut *tx)
        .await
        .map_err(|_| "registry_write")?;
    tx.commit().await.map_err(|_| "registry_commit")?;

    let mut pending = false;
    for digest in hashes {
        // Historical versions of OTHER sources count as references too.
        let references = sqlx::query_scalar::<_, i64>(
            "SELECT count(*) FROM lx_source_versions WHERE file_hash=?",
        )
        .bind(&digest)
        .fetch_one(pool)
        .await;
        match references {
            Ok(0) => {
                let Ok(path) = location(root, &digest) else {
                    pending = true;
                    continue;
                };
                match std::fs::symlink_metadata(&path) {
                    Ok(_) => {
                        if regular(&path, false).is_err() || std::fs::remove_file(&path).is_err() {
                            pending = true;
                        }
                    }
                    Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
                    Err(_) => pending = true,
                }
            }
            Ok(_) => {}
            Err(_) => pending = true,
        }
    }
    if !pending && std::fs::remove_file(&manifest).is_err() {
        pending = true;
    }
    eprintln!("[lx-source] removed cleanup_pending={pending}");
    Ok(RemoveResult {
        cleanup_pending: pending,
    })
}
