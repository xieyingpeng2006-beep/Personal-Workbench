use super::{asset, database_pool, lyrics, metadata, scan, store, DbInstances, LibraryState};
use lofty::{config::ParseOptions, file::AudioFile, probe::Probe};
use std::sync::atomic::AtomicBool;

#[derive(serde::Serialize)]
pub struct TrackInfo {
    pub(super) track: store::LibraryTrack,
    format: String,
    bytes: i64,
    sample_rate: Option<u32>,
    bit_depth: Option<u8>,
    bitrate: Option<u32>,
    channels: Option<u8>,
    embedded: bool,
    sidecar: bool,
    manual: bool,
}

// Only accept a library ID. Both preview and commit use the same path validation
// as playback and never grant WebView access to an arbitrary file.
fn inspect(path: String) -> Result<(scan::ScanCandidate, TrackInfoFields), String> {
    let audio = asset::readable(&path)?;
    if !scan::audio_extension(&audio) {
        return Err("[unsupported] 不是支持的音频文件".into());
    }
    let flag = AtomicBool::new(false);
    let mut preview = scan::scan_files(&[path], &flag)?;
    metadata::enrich(&mut preview, &flag, |_| Ok(()))?;
    let tagged = Probe::open(&audio)
        .map_err(store::storage)?
        .options(ParseOptions::new().read_cover_art(false).read_tags(false))
        .read()
        .map_err(store::storage)?;
    let props = tagged.properties();
    let fields = TrackInfoFields {
        format: audio
            .extension()
            .unwrap_or_default()
            .to_string_lossy()
            .to_uppercase(),
        sample_rate: props.sample_rate(),
        bitrate: props.audio_bitrate().or_else(|| props.overall_bitrate()),
        bit_depth: props.bit_depth(),
        channels: props.channels(),
        embedded: lyrics::embedded(&audio)?.is_some(),
    };
    metadata::validate_staged(&preview, &flag)?;
    let mut candidate = preview
        .candidates
        .pop()
        .ok_or("[file_missing] 未读取到歌曲")?;
    candidate.lyric_path =
        lyrics::SiblingLyrics::read(audio.parent().ok_or("[file_missing] 目录不可用")?)?
            .find_with_title(&audio, Some(&candidate.title))?;
    Ok((candidate, fields))
}

struct TrackInfoFields {
    format: String,
    sample_rate: Option<u32>,
    bit_depth: Option<u8>,
    bitrate: Option<u32>,
    channels: Option<u8>,
    embedded: bool,
}

pub(super) async fn read_tags(
    pool: &sqlx::SqlitePool,
    id: &str,
    apply: bool,
    keep_edits: bool,
) -> Result<TrackInfo, String> {
    let track = store::find(pool, id).await?;
    let path = track.canonical_path.clone();
    let (candidate, fields) = tauri::async_runtime::spawn_blocking(move || inspect(path))
        .await
        .map_err(store::storage)??;
    let manual: bool =
        sqlx::query_scalar("SELECT metadata_edited FROM music_local_track WHERE id=?")
            .bind(id)
            .fetch_one(pool)
            .await
            .map_err(store::storage)?;
    let updated = if apply {
        let artists = serde_json::to_string(&candidate.artists).map_err(store::storage)?;
        let row = sqlx::query(
            "UPDATE music_local_track SET
            title=CASE WHEN metadata_edited AND ? THEN title ELSE ? END,
            artists_json=CASE WHEN metadata_edited AND ? THEN artists_json ELSE ? END,
            album=CASE WHEN metadata_edited AND ? THEN album ELSE ? END,
            metadata_edited=metadata_edited AND ?, duration_ms=?, file_size=?, mtime=?,
            lyric_path=?, availability='available' WHERE id=? AND canonical_path=? RETURNING *",
        )
        .bind(keep_edits)
        .bind(&candidate.title)
        .bind(keep_edits)
        .bind(artists)
        .bind(keep_edits)
        .bind(&candidate.album)
        .bind(keep_edits)
        .bind(candidate.duration_ms)
        .bind(candidate.file_size)
        .bind(candidate.mtime)
        .bind(&candidate.lyric_path)
        .bind(id)
        .bind(&track.canonical_path)
        .fetch_one(pool)
        .await
        .map_err(store::storage)?;
        store::track(&row)?
    } else {
        track
    };
    Ok(TrackInfo {
        track: updated,
        format: fields.format,
        bytes: candidate.file_size,
        sample_rate: fields.sample_rate,
        bit_depth: fields.bit_depth,
        bitrate: fields.bitrate,
        channels: fields.channels,
        embedded: fields.embedded,
        sidecar: candidate.lyric_path.is_some(),
        manual: manual && (!apply || keep_edits),
    })
}

#[tauri::command]
pub async fn library_read_tags(
    databases: tauri::State<'_, DbInstances>,
    state: tauri::State<'_, LibraryState>,
    track_id: String,
    apply: bool,
    keep_edits: bool,
) -> Result<TrackInfo, String> {
    let _guard = state.mutation.lock().await;
    read_tags(
        &database_pool(&databases).await?,
        &track_id,
        apply,
        keep_edits,
    )
    .await
}
