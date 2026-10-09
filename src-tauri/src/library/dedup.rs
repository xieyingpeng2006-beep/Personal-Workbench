//! Transaction-local metadata matching. Skipped paths never acquire a DB row
//! or asset grant; existing identities and user metadata are not merged away.
use super::{
    asset,
    scan::{ScanCandidate, ScanPreview},
    store::storage,
};
use sqlx::{Row, Sqlite, Transaction};
use std::collections::{BTreeSet, HashMap};

#[derive(Hash, Eq, PartialEq)]
struct Fingerprint {
    title: String,
    artists: Vec<String>,
    album: String,
    duration_ms: i64,
}

impl Fingerprint {
    fn new(
        title: &str,
        artists: &[String],
        album: Option<&str>,
        duration: Option<i64>,
    ) -> Option<Self> {
        let title = title.trim().to_string();
        let mut artists: Vec<_> = artists
            .iter()
            .map(|value| value.trim().to_string())
            .filter(|value| !value.is_empty())
            .collect();
        artists.sort();
        artists.dedup();
        let duration_ms = duration.filter(|value| *value > 0)?;
        // Filename fallbacks and unknown duration alone cannot identify audio.
        if title.is_empty() || artists.is_empty() {
            return None;
        }
        Some(Self {
            title,
            artists,
            album: album.unwrap_or("").trim().to_string(),
            duration_ms,
        })
    }
    fn candidate(candidate: &ScanCandidate) -> Option<Self> {
        Self::new(
            &candidate.title,
            &candidate.artists,
            candidate.album.as_deref(),
            candidate.duration_ms,
        )
    }
}

pub struct Index {
    paths: HashMap<Fingerprint, BTreeSet<String>>,
    readable: HashMap<String, bool>,
}

impl Index {
    pub async fn load(
        transaction: &mut Transaction<'_, Sqlite>,
        preview: &ScanPreview,
    ) -> Result<Self, String> {
        let candidates: HashMap<_, _> = preview
            .candidates
            .iter()
            .map(|value| (value.path_key.as_str(), value))
            .collect();
        let rows = sqlx::query("SELECT path_key,canonical_path,title,artists_json,album,duration_ms,metadata_edited,availability FROM music_local_track")
            .fetch_all(&mut **transaction).await.map_err(storage)?;
        let mut index = Self {
            paths: HashMap::new(),
            readable: HashMap::new(),
        };
        for row in rows {
            let key: String = row.try_get("path_key").map_err(storage)?;
            let path: String = row.try_get("canonical_path").map_err(storage)?;
            let edited: bool = row.try_get("metadata_edited").map_err(storage)?;
            let status: String = row.try_get("availability").map_err(storage)?;
            let scanned = candidates.get(key.as_str());
            // Seed every already-registered scanned path before processing new
            // paths, including when '(1)' sorts ahead of its original filename.
            if let Some(candidate) = scanned {
                index.insert(candidate);
            }
            if (edited || scanned.is_none()) && (scanned.is_some() || status == "available") {
                let title: String = row.try_get("title").map_err(storage)?;
                let artists: String = row.try_get("artists_json").map_err(storage)?;
                let artists: Vec<String> = serde_json::from_str(&artists).map_err(storage)?;
                let album: Option<String> = row.try_get("album").map_err(storage)?;
                let duration: Option<i64> = row.try_get("duration_ms").map_err(storage)?;
                index.add(
                    Fingerprint::new(&title, &artists, album.as_deref(), duration),
                    &path,
                );
            }
        }
        Ok(index)
    }

    fn add(&mut self, fingerprint: Option<Fingerprint>, path: &str) {
        if let Some(fingerprint) = fingerprint {
            self.paths
                .entry(fingerprint)
                .or_default()
                .insert(path.to_string());
        }
    }

    pub fn insert(&mut self, candidate: &ScanCandidate) {
        self.add(Fingerprint::candidate(candidate), &candidate.canonical_path);
        // The caller stages and revalidates all candidates before the transaction.
        self.readable.insert(candidate.canonical_path.clone(), true);
    }

    pub async fn contains(&mut self, candidate: &ScanCandidate) -> Result<bool, String> {
        let Some(fingerprint) = Fingerprint::candidate(candidate) else {
            return Ok(false);
        };
        let Some(paths) = self.paths.get(&fingerprint) else {
            return Ok(false);
        };
        for path in paths {
            let readable = match self.readable.get(path) {
                Some(readable) => *readable,
                None => {
                    let path_copy = path.clone();
                    let readable = tauri::async_runtime::spawn_blocking(move || {
                        asset::readable(&path_copy).is_ok()
                    })
                    .await
                    .map_err(storage)?;
                    self.readable.insert(path.clone(), readable);
                    readable
                }
            };
            // A stale/missing original must not block importing its surviving copy.
            if readable {
                return Ok(true);
            }
        }
        Ok(false)
    }
}
