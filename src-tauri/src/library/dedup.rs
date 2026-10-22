//! Transactional recording deduplication. Original audio files are never removed.
use super::{scan::ScanPreview, store::storage};
use lofty::{
    config::ParseOptions,
    file::{AudioFile, FileType, TaggedFileExt},
    probe::Probe,
    tag::{Accessor, ItemKey},
};
use sqlx::{Row, Sqlite, Transaction};
use std::{
    collections::{HashMap, HashSet},
    path::Path,
    sync::OnceLock,
};

fn normalize(text: &str) -> String {
    text.chars()
        .flat_map(char::to_lowercase)
        .filter(|c| c.is_alphanumeric())
        .collect()
}
fn versions(text: &str) -> Vec<String> {
    static PATTERN: OnceLock<regex::Regex> = OnceLock::new();
    let pattern = PATTERN.get_or_init(|| regex::Regex::new(
        r"(?i)[（(\[【]([^）)\]】]*(?:live|remix|acoustic|instrumental|氛围|伴奏|纯音乐|现场|演唱会|混音)[^）)\]】]*)[）)\]】]|(?:^|[\s_-])(live|remix|acoustic|instrumental|氛围版|伴奏|纯音乐|现场版)(?:$|[\s_-])"
    ).expect("static version pattern"));
    let mut result: Vec<_> = pattern
        .captures_iter(text)
        .filter_map(|c| c.get(1).or_else(|| c.get(2)))
        .map(|m| normalize(m.as_str()))
        .collect();
    result.sort();
    result.dedup();
    result
}
#[derive(Clone)]
struct Recording {
    key: String,
    duration: i64,
    quality: (bool, u32),
}
fn inspect(path: &str) -> Option<Recording> {
    let tagged = Probe::open(path)
        .ok()?
        .options(ParseOptions::new().read_cover_art(false))
        .guess_file_type()
        .ok()?
        .read()
        .ok()?;
    let tag = tagged.primary_tag().or_else(|| tagged.first_tag())?;
    let title = tag.title()?.trim().to_string();
    let mut artists: Vec<_> = tag
        .get_strings(ItemKey::TrackArtist)
        .map(normalize)
        .filter(|s| !s.is_empty())
        .collect();
    if artists.is_empty() {
        artists = tag
            .artist()
            .map(|a| vec![normalize(&a)])
            .unwrap_or_default();
    }
    artists.retain(|a| !a.is_empty());
    artists.sort();
    artists.dedup();
    let duration = i64::try_from(tagged.properties().duration().as_millis()).ok()?;
    if title.is_empty() || artists.is_empty() || duration <= 0 {
        return None;
    }
    let mut version = versions(&title);
    version.extend(versions(Path::new(path).file_stem()?.to_str()?));
    if let Some(album) = tag.album() {
        version.extend(versions(&album));
    }
    version.sort();
    version.dedup();
    Some(Recording {
        key: serde_json::to_string(&(normalize(&title), artists, version)).ok()?,
        duration,
        quality: (
            matches!(
                tagged.file_type(),
                FileType::Flac | FileType::Wav | FileType::Aiff | FileType::Ape | FileType::WavPack
            ),
            tagged.properties().audio_bitrate().unwrap_or(0),
        ),
    })
}
struct Entry {
    path: String,
    id: Option<String>,
    candidate: bool,
    recording: Recording,
}
pub struct Index {
    skipped: HashSet<String>,
    pub merged: usize,
    pub remapped_ids: HashMap<String, String>,
}
impl Index {
    pub async fn load(
        transaction: &mut Transaction<'_, Sqlite>,
        preview: &ScanPreview,
        cancelled: std::sync::Arc<std::sync::atomic::AtomicBool>,
    ) -> Result<Self, String> {
        let rows =
            sqlx::query("SELECT id,canonical_path FROM music_local_track ORDER BY added_at,id")
                .fetch_all(&mut **transaction)
                .await
                .map_err(storage)?;
        let existing: HashMap<String, String> = rows
            .iter()
            .map(|r| {
                Ok((
                    r.try_get("canonical_path").map_err(storage)?,
                    r.try_get("id").map_err(storage)?,
                ))
            })
            .collect::<Result<_, String>>()?;
        let mut paths: Vec<String> = rows.iter().map(|r| r.get("canonical_path")).collect();
        for c in &preview.candidates {
            if !existing.contains_key(&c.canonical_path) {
                paths.push(c.canonical_path.clone());
            }
        }
        let inspected = tauri::async_runtime::spawn_blocking(move || {
            let mut found = Vec::new();
            for p in paths {
                super::scan::check_cancel(&cancelled)?;
                if let Some(r) = inspect(&p) {
                    found.push((p, r));
                }
            }
            Ok::<_, String>(found)
        })
        .await
        .map_err(storage)??;
        let candidates: HashMap<_, _> = preview
            .candidates
            .iter()
            .map(|c| (c.canonical_path.as_str(), c))
            .collect();
        let mut entries: Vec<_> = inspected
            .into_iter()
            .map(|(path, mut recording)| {
                let candidate = candidates.get(path.as_str());
                if let Some(c) = candidate {
                    recording.duration = c.duration_ms.unwrap_or(recording.duration);
                }
                Entry {
                    id: existing.get(&path).cloned(),
                    path,
                    candidate: candidate.is_some(),
                    recording,
                }
            })
            .collect();
        // Stable ties prefer a registered copy. Parse the actual container rather
        // than trusting an extension such as a WAV renamed to FLAC.
        entries.sort_by(|a, b| {
            b.recording
                .quality
                .cmp(&a.recording.quality)
                .then_with(|| b.id.is_some().cmp(&a.id.is_some()))
        });
        let mut buckets: HashMap<String, Vec<Vec<Entry>>> = HashMap::new();
        for entry in entries {
            let groups = buckets.entry(entry.recording.key.clone()).or_default();
            // Pairwise tolerance prevents a 0s -> 2s -> 4s transitive merge.
            if let Some(group) = groups.iter_mut().find(|g| {
                g.iter()
                    .all(|e| e.recording.duration.abs_diff(entry.recording.duration) <= 2000)
            }) {
                group.push(entry);
            } else {
                groups.push(vec![entry]);
            }
        }
        let mut index = Self {
            skipped: HashSet::new(),
            merged: 0,
            remapped_ids: HashMap::new(),
        };
        for group in buckets
            .into_values()
            .flatten()
            .filter(|g| g.len() > 1 && g.iter().any(|e| e.candidate))
        {
            let winner = &group[0];
            let ids: Vec<_> = group.iter().filter_map(|e| e.id.as_deref()).collect();
            if !compatible_annotations(transaction, &ids).await? {
                continue;
            }
            if let Some(keeper) = ids.first() {
                for loser in ids.iter().skip(1) {
                    merge_identity(transaction, keeper, loser).await?;
                    if !group
                        .iter()
                        .any(|e| e.id.as_deref() == Some(*loser) && e.candidate)
                    {
                        index.merged += 1;
                    }
                    index
                        .remapped_ids
                        .insert((*loser).to_string(), (*keeper).to_string());
                }
                if winner.path
                    != group
                        .iter()
                        .find(|e| e.id.as_deref() == Some(*keeper))
                        .unwrap()
                        .path
                {
                    sqlx::query(
                        "UPDATE music_local_track SET canonical_path=?,path_key=? WHERE id=?",
                    )
                    .bind(&winner.path)
                    .bind(&winner.path)
                    .bind(keeper)
                    .execute(&mut **transaction)
                    .await
                    .map_err(storage)?;
                }
            }
            for entry in group.iter().skip(1).filter(|e| e.candidate) {
                index.skipped.insert(entry.path.clone());
            }
        }
        Ok(index)
    }
    pub fn contains(&self, path: &str) -> bool {
        self.skipped.contains(path)
    }
}
// Conflicting manual choices are evidence of ambiguity; retain both records.
async fn compatible_annotations(
    tx: &mut Transaction<'_, Sqlite>,
    ids: &[&str],
) -> Result<bool, String> {
    let mut metadata = HashSet::new();
    let mut covers = HashSet::new();
    let mut lyrics = HashSet::new();
    for id in ids {
        let r = sqlx::query("SELECT title,artists_json,album,metadata_edited,cover_edited,cover_key FROM music_local_track WHERE id=?").bind(id).fetch_one(&mut **tx).await.map_err(storage)?;
        if r.get::<bool, _>("metadata_edited") {
            metadata.insert((
                r.get::<String, _>("title"),
                r.get::<String, _>("artists_json"),
                r.get::<Option<String>, _>("album"),
            ));
        }
        if r.get::<bool, _>("cover_edited") {
            covers.insert(r.get::<Option<String>, _>("cover_key"));
        }
        if let Some(r) = sqlx::query(
            "SELECT lrc FROM music_lyric_overrides WHERE target_source='local' AND target_id=?",
        )
        .bind(id)
        .fetch_optional(&mut **tx)
        .await
        .map_err(storage)?
        {
            lyrics.insert(r.get::<String, _>("lrc"));
        }
    }
    Ok(metadata.len() <= 1 && covers.len() <= 1 && lyrics.len() <= 1)
}
async fn merge_identity(
    tx: &mut Transaction<'_, Sqlite>,
    keeper: &str,
    loser: &str,
) -> Result<(), String> {
    sqlx::query("UPDATE music_local_track SET title=(SELECT title FROM music_local_track WHERE id=?),artists_json=(SELECT artists_json FROM music_local_track WHERE id=?),album=(SELECT album FROM music_local_track WHERE id=?),metadata_edited=1 WHERE id=? AND metadata_edited=0 AND (SELECT metadata_edited FROM music_local_track WHERE id=?)=1")
        .bind(loser).bind(loser).bind(loser).bind(keeper).bind(loser).execute(&mut **tx).await.map_err(storage)?;
    sqlx::query("UPDATE music_local_track SET cover_key=(SELECT cover_key FROM music_local_track WHERE id=?),cover_source='manual',cover_edited=1 WHERE id=? AND cover_edited=0 AND (SELECT cover_edited FROM music_local_track WHERE id=?)=1")
        .bind(loser).bind(keeper).bind(loser).execute(&mut **tx).await.map_err(storage)?;
    sqlx::query("INSERT OR IGNORE INTO music_library_membership(root_id,track_id) SELECT root_id,? FROM music_library_membership WHERE track_id=?").bind(keeper).bind(loser).execute(&mut **tx).await.map_err(storage)?;
    sqlx::query("DELETE FROM playlist_tracks WHERE source='local' AND source_id=? AND playlist_id IN (SELECT playlist_id FROM playlist_tracks WHERE source='local' AND source_id=?)").bind(loser).bind(keeper).execute(&mut **tx).await.map_err(storage)?;
    sqlx::query("UPDATE playlist_tracks SET source_id=?,local_track_id=?,snapshot_json=json_set(snapshot_json,'$.id',?) WHERE source='local' AND source_id=?").bind(keeper).bind(keeper).bind(keeper).bind(loser).execute(&mut **tx).await.map_err(storage)?;
    sqlx::query("INSERT OR IGNORE INTO music_lyric_overrides SELECT target_source,?,kind,lrc,selected_source,selected_id,updated_at FROM music_lyric_overrides WHERE target_source='local' AND target_id=?").bind(keeper).bind(loser).execute(&mut **tx).await.map_err(storage)?;
    sqlx::query("DELETE FROM music_lyric_overrides WHERE target_source='local' AND target_id=?")
        .bind(loser)
        .execute(&mut **tx)
        .await
        .map_err(storage)?;
    sqlx::query("DELETE FROM music_lyric_cache WHERE target_source='local' AND target_id IN (?,?)")
        .bind(keeper)
        .bind(loser)
        .execute(&mut **tx)
        .await
        .map_err(storage)?;
    sqlx::query("DELETE FROM music_local_track WHERE id=?")
        .bind(loser)
        .execute(&mut **tx)
        .await
        .map_err(storage)?;
    Ok(())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn version_markers_keep_recordings_distinct() {
        for marker in [
            "Live",
            "Remix",
            "氛围版",
            "伴奏",
            "Acoustic",
            "纯音乐",
            "Live 2026",
            "Blaze U Remix",
        ] {
            assert!(!versions(&format!("Song ({marker})")).is_empty());
        }
        assert_ne!(versions("Song (Live 2025)"), versions("Song (Live 2026)"));
        assert_eq!(versions("Song （Acoustic）"), versions("song (acoustic)"));
    }
}
