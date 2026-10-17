use super::{
    covers, metadata, scan, store,
    test_support::{database, staged, wav, Folder},
    ScanTasks,
};
use std::{
    collections::HashSet,
    fs,
    path::Path,
    sync::atomic::{AtomicBool, Ordering},
};

fn files(paths: &[&Path]) -> scan::ScanPreview {
    let paths = paths
        .iter()
        .map(|p| p.to_str().unwrap().to_owned())
        .collect::<Vec<_>>();
    let flag = AtomicBool::new(false);
    let mut preview = scan::scan_files(&paths, &flag).unwrap();
    metadata::enrich(&mut preview, &flag, |_| Ok(())).unwrap();
    preview
}

#[test]
fn standard_codecs_preserve_original_bytes_read_vorbis_tags_covers_and_sibling_lyrics() {
    use lofty::{
        config::WriteOptions,
        picture::{MimeType, Picture, PictureType},
        tag::{Accessor, Tag, TagExt, TagType},
    };
    let folder = Folder::new();
    for (ext, fixture, tag_type) in [
        (
            "mp3",
            include_bytes!("../../tests/fixtures/local-audio/tone.mp3").as_slice(),
            TagType::Id3v2,
        ),
        (
            "flac",
            include_bytes!("../../tests/fixtures/local-audio/tone.flac").as_slice(),
            TagType::VorbisComments,
        ),
        (
            "ogg",
            include_bytes!("../../tests/fixtures/local-audio/tone.ogg").as_slice(),
            TagType::VorbisComments,
        ),
    ] {
        let path = folder.0.join(format!("歌曲.{ext}"));
        fs::write(&path, fixture).unwrap();
        let mut tag = Tag::new(tag_type);
        tag.set_title(format!("标准音频 {ext}"));
        tag.set_artist("真实标签歌手".into());
        tag.set_album("测试专辑".into());
        let mut picture = std::io::Cursor::new(Vec::new());
        image::DynamicImage::new_rgb8(2400, 1600)
            .write_to(&mut picture, image::ImageFormat::Png)
            .unwrap();
        tag.push_picture(
            Picture::unchecked(picture.into_inner())
                .pic_type(PictureType::CoverFront)
                .mime_type(MimeType::Png)
                .build(),
        );
        tag.save_to_path(&path, WriteOptions::default()).unwrap();
        fs::write(folder.0.join("歌曲.LrC"), "[00:00]同级歌词").unwrap();
        let before = fs::read(&path).unwrap();
        let mut preview = files(&[&path]);
        let candidate = &preview.candidates[0];
        assert_eq!(candidate.title, format!("标准音频 {ext}"));
        assert_eq!(candidate.artists, ["真实标签歌手"]);
        assert!(candidate.duration_ms.unwrap() >= 2900);
        assert!(candidate.lyric_path.as_ref().unwrap().ends_with("歌曲.LrC"));
        let directory = folder.0.join("cache");
        let _stage = covers::stage(
            &mut preview,
            directory.clone(),
            &HashSet::new(),
            &AtomicBool::new(false),
        )
        .unwrap();
        let candidate = &preview.candidates[0];
        assert_eq!(candidate.cover_source, "embedded", "{ext}");
        let key = candidate.cover_key.as_ref().unwrap();
        assert!(key.ends_with(".jpg"));
        let bytes = fs::read(covers::path(&directory, key).unwrap()).unwrap();
        assert_eq!(
            image::guess_format(&bytes).unwrap(),
            image::ImageFormat::Jpeg
        );
        let image = image::load_from_memory(&bytes).unwrap();
        assert_eq!(image.width(), 500);
        assert!(image.height() <= 500);
        assert_eq!(
            fs::read(&path).unwrap(),
            before,
            "import must never transcode or edit {ext}"
        );
    }
}

#[test]
fn encrypted_files_are_skipped_before_opening_and_mixed_batches_keep_standard_audio() {
    let folder = Folder::new();
    let audio = folder.0.join("good.wav");
    wav(&audio);
    let preview = files(&[
        &audio,
        &folder.0.join("missing.NCM"),
        &folder.0.join("missing.mflac"),
        &folder.0.join("notes.txt"),
    ]);
    assert_eq!(preview.candidates.len(), 1);
    assert_eq!(preview.progress.encrypted_skipped, 2);
    assert_eq!(preview.progress.unsupported_skipped, 1);
    let encrypted = folder.0.join("only.ncm");
    fs::write(&encrypted, "not decodable").unwrap();
    let folder_preview = scan::scan_folder(
        &folder.0,
        true,
        &AtomicBool::new(false),
        scan::ScanLimits::default(),
        |_| Ok(()),
    )
    .unwrap();
    assert_eq!(folder_preview.progress.encrypted_skipped, 1);
    assert_eq!(files(&[&encrypted]).candidates.len(), 0);
}

#[test]
fn file_batch_is_atomic_deduplicated_and_preserves_existing_directory_membership() {
    tauri::async_runtime::block_on(async {
        let folder = Folder::new();
        let extra = Folder::new();
        let first = folder.0.join("first.wav");
        let second = folder.0.join("second.wav");
        let third = extra.0.join("third.wav");
        wav(&first);
        wav(&second);
        wav(&third);
        let pool = database().await;
        let tasks = ScanTasks::default();
        let registration = tasks.begin("main", "folder").unwrap();
        let result = store::import(&pool, &staged(&folder.0), &registration, |_| Ok(())).await;
        registration.finish(result).unwrap();
        let roots = serde_json::to_string(&store::list(&pool).await.unwrap().roots).unwrap();
        let preview = files(&[&first, &third, &third, &extra.0.join("blocked.mflac")]);
        let registration = tasks.begin("main", "files").unwrap();
        let result = store::import(&pool, &preview, &registration, |_| Ok(())).await;
        let imported = registration.finish(result).unwrap();
        assert_eq!(imported.added_count, 1);
        assert_eq!(imported.duplicate_count, 1);
        assert_eq!(imported.skipped_count, 1);
        assert_eq!(imported.warnings, [scan::ENCRYPTED_MESSAGE]);
        let snapshot = store::list(&pool).await.unwrap();
        assert_eq!(snapshot.tracks.len(), 3);
        assert_eq!(serde_json::to_string(&snapshot.roots).unwrap(), roots);
        let id = snapshot
            .tracks
            .iter()
            .find(|t| t.title == "third")
            .unwrap()
            .id
            .clone();
        store::remove_track(&pool, &id).await.unwrap();
        assert!(third.exists());
        let before = serde_json::to_string(&store::list(&pool).await.unwrap()).unwrap();
        let registration = tasks.begin("main", "rollback").unwrap();
        assert!(store::import(&pool, &preview, &registration, |_| Err(
            "fixture failure".into()
        ))
        .await
        .is_err());
        assert_eq!(
            serde_json::to_string(&store::list(&pool).await.unwrap()).unwrap(),
            before
        );
        let cancelled = AtomicBool::new(true);
        assert!(scan::scan_files(&[first.to_str().unwrap().into()], &cancelled).is_err());
        cancelled.store(false, Ordering::Release);
        fs::write(&third, "corrupt").unwrap();
        let mut corrupt = scan::scan_files(&[third.to_str().unwrap().into()], &cancelled).unwrap();
        assert!(metadata::enrich(&mut corrupt, &cancelled, |_| Ok(())).is_err());
        assert_eq!(
            serde_json::to_string(&store::list(&pool).await.unwrap()).unwrap(),
            before
        );
        pool.close().await;
    });
}
