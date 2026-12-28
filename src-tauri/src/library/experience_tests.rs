use super::{
    reveal_track_path, store,
    test_support::{database, staged, wav, Folder},
    ScanTasks,
};
use sqlx::SqlitePool;

async fn import(pool: &SqlitePool, folder: &std::path::Path) -> store::ImportResult {
    let tasks = ScanTasks::default();
    let registration = tasks.begin("main", "experience").unwrap();
    let result = store::import(pool, &staged(folder), &registration, |_| Ok(())).await;
    registration.finish(result).unwrap()
}

fn tagged_audio(path: &std::path::Path, album: &str, seconds: usize) {
    use lofty::{
        config::WriteOptions,
        tag::{Accessor, Tag, TagExt, TagType},
    };
    wav(path);
    if seconds > 1 {
        let mut bytes = std::fs::read(path).unwrap();
        bytes.resize(44 + 16000 * seconds, 0);
        bytes[4..8].copy_from_slice(&(36 + 16000 * seconds as u32).to_le_bytes());
        bytes[40..44].copy_from_slice(&(16000 * seconds as u32).to_le_bytes());
        std::fs::write(path, bytes).unwrap();
    }
    let mut tag = Tag::new(TagType::RiffInfo);
    tag.set_title("同一首歌".into());
    tag.set_artist("同一歌手".into());
    tag.set_album(album.into());
    tag.save_to_path(path, WriteOptions::default()).unwrap();
}

fn codec_audio(path: &std::path::Path, title: &str, flac: bool) {
    use lofty::{
        config::WriteOptions,
        tag::{Accessor, Tag, TagExt, TagType},
    };
    let bytes = if flac {
        include_bytes!("../../tests/fixtures/local-audio/tone.flac").as_slice()
    } else {
        include_bytes!("../../tests/fixtures/local-audio/tone.mp3").as_slice()
    };
    std::fs::write(path, bytes).unwrap();
    let mut tag = Tag::new(if flac {
        TagType::VorbisComments
    } else {
        TagType::Id3v2
    });
    tag.set_title(title.into());
    tag.set_artist("测试歌手".into());
    tag.save_to_path(path, WriteOptions::default()).unwrap();
}

#[test]
fn higher_quality_import_preserves_uuid_manual_metadata_and_audio_files() {
    tauri::async_runtime::block_on(async {
        let folder = Folder::new();
        let low = folder.0.join("song.mp3");
        let high = folder.0.join("song.flac");
        codec_audio(&low, "同一首歌", false);
        let pool = database().await;
        import(&pool, &folder.0).await;
        let before = store::list(&pool).await.unwrap().tracks.remove(0);
        store::update_metadata(&pool, &before.id, edited())
            .await
            .unwrap();
        codec_audio(&high, "同一首歌", true);
        let original = std::fs::read(&low).unwrap();
        let lossless = std::fs::read(&high).unwrap();
        let result = import(&pool, &folder.0).await;
        let tracks = store::list(&pool).await.unwrap().tracks;
        assert_eq!(tracks.len(), 1);
        assert_eq!(tracks[0].id, before.id);
        assert!(tracks[0].canonical_path.ends_with("song.flac"));
        assert_eq!(tracks[0].title, "人工标题");
        assert_eq!(result.deduplicated_count, 1);
        assert_eq!(std::fs::read(low).unwrap(), original);
        assert_eq!(std::fs::read(high).unwrap(), lossless);
    });
}

#[test]
fn all_special_versions_survive_with_identical_artist_and_duration() {
    tauri::async_runtime::block_on(async {
        let folder = Folder::new();
        for (index, version) in [
            "",
            " (Live)",
            " (Remix)",
            " (氛围版)",
            " (伴奏)",
            " (Acoustic)",
            " (纯音乐)",
            " (Live 2026)",
        ]
        .iter()
        .enumerate()
        {
            codec_audio(
                &folder.0.join(format!("{index}.flac")),
                &format!("Song{version}"),
                true,
            );
        }
        let pool = database().await;
        let result = import(&pool, &folder.0).await;
        assert_eq!(result.added_count, 8);
        assert_eq!(result.deduplicated_count, 0);
    });
}

#[test]
fn existing_duplicates_merge_playlist_snapshots_and_lyric_binding_atomically() {
    tauri::async_runtime::block_on(async {
        let folder = Folder::new();
        let low = folder.0.join("a.mp3");
        let high = folder.0.join("b.flac");
        codec_audio(&low, "Song", false);
        codec_audio(&high, "Initially different", true);
        let pool = database().await;
        import(&pool, &folder.0).await;
        let tracks = store::list(&pool).await.unwrap().tracks;
        let low_id = &tracks
            .iter()
            .find(|t| t.canonical_path.ends_with(".mp3"))
            .unwrap()
            .id;
        let high_id = &tracks
            .iter()
            .find(|t| t.canonical_path.ends_with(".flac"))
            .unwrap()
            .id;
        sqlx::query("INSERT INTO playlists(id,name,created_at,updated_at) VALUES ('p','歌单',1,1)")
            .execute(&pool)
            .await
            .unwrap();
        sqlx::query("INSERT INTO playlist_tracks VALUES('item','p','local',?,?,?,NULL,0,1)")
            .bind(low_id).bind(low_id).bind(serde_json::json!({"id":low_id,"source":"local","name":"Song","artist":"测试歌手","album":"","pic":"","durationMs":1000}).to_string())
            .execute(&pool).await.unwrap();
        sqlx::query("INSERT INTO music_lyric_overrides VALUES('local',?,'imported_lrc','[00:00]manual',NULL,NULL,1)").bind(low_id).execute(&pool).await.unwrap();
        codec_audio(&high, "Song", true);
        let preview = staged(&folder.0);
        let tasks = ScanTasks::default();
        let registration = tasks.begin("main", "fail-merge").unwrap();
        assert!(store::import(&pool, &preview, &registration, |_| Err(
            "forced failure".into()
        ))
        .await
        .is_err());
        assert_eq!(store::list(&pool).await.unwrap().tracks.len(), 2);
        let result = import(&pool, &folder.0).await;
        assert_eq!(store::list(&pool).await.unwrap().tracks.len(), 1);
        assert_eq!(result.remapped_ids.get(low_id), Some(high_id));
        let row:(String,String,String)=sqlx::query_as("SELECT source_id,local_track_id,json_extract(snapshot_json,'$.id') FROM playlist_tracks").fetch_one(&pool).await.unwrap();
        assert_eq!(row, (high_id.clone(), high_id.clone(), high_id.clone()));
        let binding: (String,) = sqlx::query_as("SELECT target_id FROM music_lyric_overrides")
            .fetch_one(&pool)
            .await
            .unwrap();
        assert_eq!(binding.0, *high_id);
    });
}

#[test]
fn renamed_tagged_copy_is_skipped_in_same_root_and_another_root() {
    tauri::async_runtime::block_on(async {
        let folder = Folder::new();
        let original = folder.0.join("XXX.wav");
        tagged_audio(&original, "录音室", 1);
        let pool = database().await;
        import(&pool, &folder.0).await;
        let before = store::list(&pool).await.unwrap();
        let copy = folder.0.join("XXX (1).wav");
        std::fs::copy(&original, &copy).unwrap();
        let scan = import(&pool, &folder.0).await;
        assert_eq!(
            (scan.added_count, scan.updated_count, scan.duplicate_count),
            (0, 0, 2)
        );
        let after = store::list(&pool).await.unwrap();
        assert_eq!(after.tracks.len(), 1);
        assert_eq!(after.tracks[0].id, before.tracks[0].id);
        assert_eq!(
            after.tracks[0].canonical_path,
            before.tracks[0].canonical_path
        );
        assert_eq!(after.roots[0].track_count, 1);
        assert_eq!(
            std::fs::read(&original).unwrap(),
            std::fs::read(&copy).unwrap()
        );
        let other = Folder::new();
        std::fs::copy(&original, other.0.join("elsewhere.wav")).unwrap();
        let outside = import(&pool, &other.0).await;
        assert_eq!((outside.added_count, outside.duplicate_count), (0, 1));
        assert_eq!(store::list(&pool).await.unwrap().tracks.len(), 1);
        let links: (i64,) = sqlx::query_as("SELECT COUNT(*) FROM music_library_membership")
            .fetch_one(&pool)
            .await
            .unwrap();
        assert_eq!(links.0, 1);
    });
}

#[test]
fn first_import_deduplicates_with_two_second_tolerance_and_preserves_versions() {
    tauri::async_runtime::block_on(async {
        let folder = Folder::new();
        tagged_audio(&folder.0.join("original.wav"), "录音室", 1);
        std::fs::copy(
            folder.0.join("original.wav"),
            folder.0.join("original (1).wav"),
        )
        .unwrap();
        tagged_audio(&folder.0.join("live-album.wav"), "Live 专辑", 1);
        tagged_audio(&folder.0.join("long-version.wav"), "录音室", 4);
        let pool = database().await;
        let result = import(&pool, &folder.0).await;
        assert_eq!(
            (
                result.track_count,
                result.added_count,
                result.duplicate_count
            ),
            (4, 3, 1)
        );
        let snapshot = store::list(&pool).await.unwrap();
        assert_eq!(snapshot.tracks.len(), 3);
        assert!(snapshot
            .tracks
            .iter()
            .any(|track| track.album.as_deref() == Some("Live 专辑")));
        assert!(snapshot
            .tracks
            .iter()
            .any(|track| track.duration_ms == Some(4000)));
        // The new tolerance merges the old 1 ms boundary case.
        tagged_audio(&folder.0.join("one-ms.wav"), "录音室", 1);
        let mut preview = staged(&folder.0);
        preview
            .candidates
            .iter_mut()
            .find(|candidate| candidate.canonical_path.ends_with("one-ms.wav"))
            .unwrap()
            .duration_ms = Some(1001);
        let tasks = ScanTasks::default();
        let registration = tasks.begin("main", "exact").unwrap();
        let result = store::import(&pool, &preview, &registration, |_| Ok(())).await;
        assert_eq!(registration.finish(result).unwrap().added_count, 0);
        assert_eq!(store::list(&pool).await.unwrap().tracks.len(), 3);
    });
}

#[test]
fn renamed_copy_of_manually_edited_original_uses_scanned_tags_without_overwriting_edit() {
    tauri::async_runtime::block_on(async {
        let folder = Folder::new();
        let original = folder.0.join("XXX.wav");
        tagged_audio(&original, "录音室", 1);
        let pool = database().await;
        import(&pool, &folder.0).await;
        let id = store::list(&pool).await.unwrap().tracks.remove(0).id;
        store::update_metadata(&pool, &id, edited()).await.unwrap();
        std::fs::copy(&original, folder.0.join("XXX (1).wav")).unwrap();
        let result = import(&pool, &folder.0).await;
        assert_eq!((result.added_count, result.duplicate_count), (0, 2));
        let tracks = store::list(&pool).await.unwrap().tracks;
        assert_eq!(tracks.len(), 1);
        assert_eq!(tracks[0].id, id);
        assert_eq!(tracks[0].title, "人工标题");
        assert_eq!(tracks[0].artists, ["歌手 A", "歌手 B"]);
        assert_eq!(tracks[0].album.as_deref(), Some("新专辑"));
    });
}

#[test]
fn missing_original_does_not_block_importing_its_only_surviving_copy() {
    tauri::async_runtime::block_on(async {
        let folder = Folder::new();
        let original = folder.0.join("XXX.wav");
        tagged_audio(&original, "录音室", 1);
        let pool = database().await;
        import(&pool, &folder.0).await;
        std::fs::rename(&original, folder.0.join("XXX (1).wav")).unwrap();
        let result = import(&pool, &folder.0).await;
        assert_eq!((result.added_count, result.duplicate_count), (1, 0));
        let tracks = store::list(&pool).await.unwrap().tracks;
        assert_eq!(
            tracks
                .iter()
                .filter(|track| track.availability == "available")
                .count(),
            1
        );
        assert_eq!(
            tracks
                .iter()
                .filter(|track| track.availability == "missing")
                .count(),
            1
        );
    });
}

#[test]
fn metadata_dedup_keeps_progress_cancel_and_failure_atomic() {
    tauri::async_runtime::block_on(async {
        let folder = Folder::new();
        let original = folder.0.join("XXX.wav");
        tagged_audio(&original, "录音室", 1);
        let pool = database().await;
        import(&pool, &folder.0).await;
        std::fs::copy(&original, folder.0.join("XXX (1).wav")).unwrap();
        let before = serde_json::to_string(&store::list(&pool).await.unwrap()).unwrap();
        for cancel in [false, true] {
            let tasks = ScanTasks::default();
            let registration = tasks.begin("main", "skip-cancel").unwrap();
            let mut calls = 0;
            let result = store::import(&pool, &staged(&folder.0), &registration, |_| {
                calls += 1;
                if cancel {
                    tasks.cancel("main", "skip-cancel")?;
                    Ok(())
                } else {
                    Err("[storage] injected skipped-copy failure".into())
                }
            })
            .await;
            assert!(registration.finish(result).is_err());
            assert_eq!(calls, 1);
            assert_eq!(
                serde_json::to_string(&store::list(&pool).await.unwrap()).unwrap(),
                before
            );
        }
    });
}

fn edited() -> store::MetadataInput {
    store::MetadataInput {
        title: "  人工标题  ".into(),
        artists: vec![
            " 歌手 A ".into(),
            "歌手 B".into(),
            "歌手 A".into(),
            " ".into(),
        ],
        album: Some("  新专辑  ".into()),
    }
}

#[test]
fn metadata_edit_and_protection_flag_survive_disk_database_reopen() {
    tauri::async_runtime::block_on(async {
        let folder = Folder::new();
        wav(&folder.0.join("song.wav"));
        let options = sqlx::sqlite::SqliteConnectOptions::new()
            .filename(folder.0.join("metadata.db"))
            .create_if_missing(true)
            .foreign_keys(true);
        let pool = sqlx::sqlite::SqlitePoolOptions::new()
            .max_connections(1)
            .connect_with(options.clone())
            .await
            .unwrap();
        for migration in crate::migrations::migrations() {
            sqlx::raw_sql(migration.sql).execute(&pool).await.unwrap();
        }
        import(&pool, &folder.0).await;
        let id = store::list(&pool).await.unwrap().tracks.remove(0).id;
        store::update_metadata(&pool, &id, edited()).await.unwrap();
        pool.close().await;
        let reopened = sqlx::sqlite::SqlitePoolOptions::new()
            .max_connections(1)
            .connect_with(options)
            .await
            .unwrap();
        import(&reopened, &folder.0).await;
        let track = store::find(&reopened, &id).await.unwrap();
        assert_eq!(track.title, "人工标题");
        assert_eq!(track.artists, ["歌手 A", "歌手 B"]);
        assert_eq!(track.album.as_deref(), Some("新专辑"));
        let flag: (i64,) =
            sqlx::query_as("SELECT metadata_edited FROM music_local_track WHERE id=?")
                .bind(&id)
                .fetch_one(&reopened)
                .await
                .unwrap();
        assert_eq!(flag.0, 1);
        reopened.close().await;
    });
}

#[test]
fn metadata_edits_persist_without_changing_files_identity_or_membership() {
    tauri::async_runtime::block_on(async {
        let folder = Folder::new();
        let file = folder.0.join("中文 空格.wav");
        wav(&file);
        let bytes = std::fs::read(&file).unwrap();
        let modified = std::fs::metadata(&file).unwrap().modified().unwrap();
        let pool = database().await;
        import(&pool, &folder.0).await;
        let before = store::list(&pool).await.unwrap();
        let track = &before.tracks[0];
        let original: (i64, i64, i64, i64) = sqlx::query_as(
            "SELECT file_size,mtime,added_at,last_seen_at FROM music_local_track WHERE id=?",
        )
        .bind(&track.id)
        .fetch_one(&pool)
        .await
        .unwrap();
        let saved = store::update_metadata(&pool, &track.id, edited())
            .await
            .unwrap();
        assert_eq!(saved.title, "人工标题");
        assert_eq!(saved.artists, ["歌手 A", "歌手 B"]);
        assert_eq!(saved.album.as_deref(), Some("新专辑"));
        assert_eq!(saved.id, track.id);
        assert_eq!(saved.canonical_path, track.canonical_path);
        assert_eq!(saved.duration_ms, track.duration_ms);
        assert_eq!(
            serde_json::to_string(&store::find(&pool, &track.id).await.unwrap()).unwrap(),
            serde_json::to_string(&saved).unwrap()
        );
        let after: (i64, i64, i64, i64) = sqlx::query_as(
            "SELECT file_size,mtime,added_at,last_seen_at FROM music_local_track WHERE id=?",
        )
        .bind(&track.id)
        .fetch_one(&pool)
        .await
        .unwrap();
        assert_eq!(original, after);
        assert_eq!(store::list(&pool).await.unwrap().roots[0].track_count, 1);
        assert_eq!(std::fs::read(&file).unwrap(), bytes);
        assert_eq!(
            std::fs::metadata(&file).unwrap().modified().unwrap(),
            modified
        );
    });
}

#[test]
fn edited_metadata_survives_unchanged_and_changed_rescans_and_album_can_be_cleared() {
    tauri::async_runtime::block_on(async {
        let folder = Folder::new();
        let file = folder.0.join("song.wav");
        wav(&file);
        let pool = database().await;
        import(&pool, &folder.0).await;
        let id = store::list(&pool).await.unwrap().tracks[0].id.clone();
        let mut input = edited();
        input.album = Some(" ".into());
        store::update_metadata(&pool, &id, input).await.unwrap();
        let repeated = import(&pool, &folder.0).await;
        assert_eq!(
            (
                repeated.added_count,
                repeated.updated_count,
                repeated.duplicate_count
            ),
            (0, 0, 1)
        );
        std::fs::write(folder.0.join("song.LRC"), "[00:00]后加歌词").unwrap();
        let time = std::fs::metadata(&file).unwrap().modified().unwrap()
            + std::time::Duration::from_secs(2);
        std::fs::File::options()
            .write(true)
            .open(&file)
            .unwrap()
            .set_times(std::fs::FileTimes::new().set_modified(time))
            .unwrap();
        let changed = import(&pool, &folder.0).await;
        assert_eq!(
            (
                changed.added_count,
                changed.updated_count,
                changed.duplicate_count
            ),
            (0, 1, 0)
        );
        let track = store::find(&pool, &id).await.unwrap();
        assert_eq!(track.title, "人工标题");
        assert_eq!(track.artists, ["歌手 A", "歌手 B"]);
        assert!(track.album.is_none());
        assert!(track.lyric_path.is_some());
    });
}

#[test]
fn invalid_metadata_and_database_failure_keep_previous_values_and_edit_flag() {
    tauri::async_runtime::block_on(async {
        let folder = Folder::new();
        wav(&folder.0.join("song.wav"));
        let pool = database().await;
        import(&pool, &folder.0).await;
        let id = store::list(&pool).await.unwrap().tracks[0].id.clone();
        let before = serde_json::to_string(&store::find(&pool, &id).await.unwrap()).unwrap();
        for input in [
            store::MetadataInput {
                title: " ".into(),
                ..edited()
            },
            store::MetadataInput {
                title: "a\nb".into(),
                ..edited()
            },
            store::MetadataInput {
                title: "x".repeat(513),
                ..edited()
            },
            store::MetadataInput {
                artists: vec!["artist".into(); 33],
                ..edited()
            },
            store::MetadataInput {
                artists: vec!["x".repeat(257)],
                ..edited()
            },
            store::MetadataInput {
                album: Some("x".repeat(513)),
                ..edited()
            },
        ] {
            assert!(store::update_metadata(&pool, &id, input)
                .await
                .err()
                .unwrap()
                .starts_with("[invalid_response]"));
        }
        sqlx::raw_sql("CREATE TRIGGER reject_edit AFTER UPDATE OF title ON music_local_track BEGIN SELECT RAISE(ABORT,'injected'); END;")
            .execute(&pool).await.unwrap();
        assert!(store::update_metadata(&pool, &id, edited()).await.is_err());
        assert_eq!(
            serde_json::to_string(&store::find(&pool, &id).await.unwrap()).unwrap(),
            before
        );
        let flag: (i64,) =
            sqlx::query_as("SELECT metadata_edited FROM music_local_track WHERE id=?")
                .bind(&id)
                .fetch_one(&pool)
                .await
                .unwrap();
        assert_eq!(flag.0, 0);
        assert!(store::update_metadata(&pool, "removed", edited())
            .await
            .err()
            .unwrap()
            .starts_with("[file_missing]"));
    });
}

#[test]
fn dedup_counts_cover_overlap_copies_and_changes_without_losing_lrc_or_availability() {
    tauri::async_runtime::block_on(async {
        let folder = Folder::new();
        let child = folder.0.join("child");
        std::fs::create_dir(&child).unwrap();
        wav(&folder.0.join("song.wav"));
        wav(&child.join("song.wav"));
        let pool = database().await;
        let first = import(&pool, &folder.0).await;
        assert_eq!(
            (
                first.track_count,
                first.added_count,
                first.updated_count,
                first.duplicate_count
            ),
            (2, 2, 0, 0)
        );
        std::fs::write(child.join("song.lrc"), "[00:00]new lyric").unwrap();
        sqlx::query("UPDATE music_local_track SET availability='missing'")
            .execute(&pool)
            .await
            .unwrap();
        let overlap = import(&pool, &child).await;
        assert_eq!(
            (
                overlap.added_count,
                overlap.updated_count,
                overlap.duplicate_count
            ),
            (0, 0, 1)
        );
        let snapshot = store::list(&pool).await.unwrap();
        assert_eq!(snapshot.tracks.len(), 2);
        assert_eq!(snapshot.roots.len(), 2);
        let restored = snapshot
            .tracks
            .iter()
            .find(|track| track.lyric_path.is_some())
            .unwrap();
        assert_eq!(restored.availability, "available");
        let links: (i64,) = sqlx::query_as("SELECT COUNT(*) FROM music_library_membership")
            .fetch_one(&pool)
            .await
            .unwrap();
        assert_eq!(links.0, 3);
        // Same bytes under a new canonical path are deliberately distinct.
        std::fs::copy(child.join("song.wav"), child.join("copy.wav")).unwrap();
        let mixed = import(&pool, &folder.0).await;
        assert_eq!(
            (
                mixed.added_count,
                mixed.updated_count,
                mixed.duplicate_count
            ),
            (1, 0, 2)
        );
        // A size change alone must not be classified as an unchanged duplicate.
        sqlx::query("UPDATE music_local_track SET file_size=file_size+1 WHERE id=?")
            .bind(&restored.id)
            .execute(&pool)
            .await
            .unwrap();
        let changed = import(&pool, &folder.0).await;
        assert_eq!(
            (
                changed.added_count,
                changed.updated_count,
                changed.duplicate_count
            ),
            (0, 1, 2)
        );
    });
}

#[test]
fn dedup_failure_or_cancellation_rolls_back_links_lrc_and_metadata() {
    tauri::async_runtime::block_on(async {
        let folder = Folder::new();
        wav(&folder.0.join("song.wav"));
        let pool = database().await;
        import(&pool, &folder.0).await;
        let track = store::list(&pool).await.unwrap().tracks.remove(0);
        store::update_metadata(&pool, &track.id, edited())
            .await
            .unwrap();
        let before = serde_json::to_string(&store::list(&pool).await.unwrap()).unwrap();
        std::fs::write(folder.0.join("song.lrc"), "[00:00]not committed").unwrap();
        wav(&folder.0.join("new.wav"));
        for cancel in [false, true] {
            let tasks = ScanTasks::default();
            let registration = tasks.begin("main", "rollback").unwrap();
            let result = store::import(&pool, &staged(&folder.0), &registration, |_| {
                if cancel {
                    tasks.cancel("main", "rollback")?;
                    Ok(())
                } else {
                    Err("[storage] injected failure".into())
                }
            })
            .await;
            assert!(registration.finish(result).is_err());
            assert_eq!(
                serde_json::to_string(&store::list(&pool).await.unwrap()).unwrap(),
                before
            );
        }
    });
}

#[test]
fn reveal_uses_registered_canonical_file_and_rejects_removed_missing_and_directory_paths() {
    tauri::async_runtime::block_on(async {
        let folder = Folder::new();
        let file = folder.0.join("中文 空格.wav");
        wav(&file);
        let pool = database().await;
        import(&pool, &folder.0).await;
        let track = store::list(&pool).await.unwrap().tracks.remove(0);
        assert_eq!(
            reveal_track_path(&pool, &track.id).await.unwrap(),
            std::fs::canonicalize(&file).unwrap()
        );
        assert!(reveal_track_path(&pool, file.to_str().unwrap())
            .await
            .is_err());
        sqlx::query("UPDATE music_local_track SET canonical_path=? WHERE id=?")
            .bind(std::fs::canonicalize(&folder.0).unwrap().to_str().unwrap())
            .bind(&track.id)
            .execute(&pool)
            .await
            .unwrap();
        assert!(reveal_track_path(&pool, &track.id)
            .await
            .err()
            .unwrap()
            .starts_with("[permission]"));
        sqlx::query("UPDATE music_local_track SET canonical_path=? WHERE id=?")
            .bind(&track.canonical_path)
            .bind(&track.id)
            .execute(&pool)
            .await
            .unwrap();
        std::fs::rename(&file, folder.0.join("renamed.wav")).unwrap();
        assert!(reveal_track_path(&pool, &track.id)
            .await
            .err()
            .unwrap()
            .starts_with("[file_missing]"));
        store::remove_track(&pool, &track.id).await.unwrap();
        assert!(folder.0.join("renamed.wav").is_file());
        assert!(reveal_track_path(&pool, &track.id)
            .await
            .err()
            .unwrap()
            .starts_with("[file_missing]"));
    });
}

#[test]
fn refresh_existing_track_preserves_edits_unless_explicitly_replaced() {
    tauri::async_runtime::block_on(async {
        let folder = Folder::new();
        let path = folder.0.join("sample.wav");
        tagged_audio(&path, "old", 1);
        let pool = database().await;
        import(&pool, &folder.0).await;
        let id = store::list(&pool).await.unwrap().tracks[0].id.clone();
        sqlx::query("UPDATE music_local_track SET title='manual',metadata_edited=1")
            .execute(&pool).await.unwrap();
        tagged_audio(&path, "new", 2);
        std::fs::write(folder.0.join("sample.lrc"), "[00:00]歌词").unwrap();
        let read = |apply, keep| super::refresh::read_tags(&pool, &id, apply, keep);
        assert_eq!(read(false, false).await.unwrap().track.title, "manual");
        let saved = read(true, true).await.unwrap().track;
        assert_eq!(saved.title, "manual");
        assert!(saved.lyric_path.is_some());
        let replaced = read(true, false).await.unwrap().track;
        assert_eq!(replaced.album.as_deref(), Some("new"));
        assert_eq!(replaced.id, id);
        assert_eq!(replaced.title, "同一首歌");
    });
}
