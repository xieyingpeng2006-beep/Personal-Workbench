use super::{
    lyrics::SiblingLyrics,
    read_lyric, resolve_cover_path, scan, store,
    test_support::{database, staged, Folder},
    ScanTasks,
};
use lofty::{
    config::WriteOptions,
    picture::{MimeType, Picture, PictureType},
    tag::{ItemKey, Tag, TagExt, TagType},
};
use std::{fs, io::Cursor};

#[test]
fn normalized_repeated_titles_exact_priority_and_ambiguity() {
    let folder = Folder::new();
    let root = scan::canonical(&folder.0).unwrap().0;
    let audio = root.join("八三天 - 想见你.flac");
    fs::write(root.join("想见你想见你想见你.lrc"), "[00:00]匹配").unwrap();
    let result = || SiblingLyrics::read(&root).unwrap().find(&audio);
    assert!(result()
        .unwrap()
        .unwrap()
        .ends_with("想见你想见你想见你.lrc"));
    fs::write(root.join("想见你 想见你 想见你.lrc"), "[00:00]歧义").unwrap();
    assert!(result().unwrap_err().contains("多个匹配"));
    fs::write(root.join("八三天 - 想见你.lrc"), "[00:00]精确").unwrap();
    assert!(result().unwrap().unwrap().ends_with("八三天 - 想见你.lrc"));
    let punctuated = root.join("曾沛慈—（我爱你）.flac");
    fs::write(root.join("我 爱 你！.LRC"), "[00:00]标点").unwrap();
    assert!(SiblingLyrics::read(&root)
        .unwrap()
        .find(&punctuated)
        .unwrap()
        .is_some());
    assert!(SiblingLyrics::read(&root)
        .unwrap()
        .find(&root.join("我爱你现场版.flac"))
        .unwrap()
        .is_none());
}

#[test]
fn live_sidecars_embedded_uslt_vorbis_and_missing_cover_recovery_preserve_audio() {
    tauri::async_runtime::block_on(async {
        for (ext, bytes, kind) in [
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
            let folder = Folder::new();
            let path = folder.0.join(format!("八三天 - 想见你.{ext}"));
            fs::write(&path, bytes).unwrap();
            let mut tag = Tag::new(kind);
            tag.insert_text(
                if ext == "mp3" {
                    ItemKey::UnsyncLyrics
                } else {
                    ItemKey::Lyrics
                },
                "内嵌歌词第一行\n第二行".into(),
            );
            let mut image = Cursor::new(Vec::new());
            image::DynamicImage::new_rgb8(1800, 1200)
                .write_to(&mut image, image::ImageFormat::Png)
                .unwrap();
            tag.push_picture(
                Picture::unchecked(image.into_inner())
                    .pic_type(PictureType::CoverFront)
                    .mime_type(MimeType::Png)
                    .build(),
            );
            tag.save_to_path(&path, WriteOptions::default()).unwrap();
            let original = fs::read(&path).unwrap();
            let pool = database().await;
            let tasks = ScanTasks::default();
            let job = tasks.begin("main", "import").unwrap();
            let imported = store::import(&pool, &staged(&folder.0), &job, |_| Ok(())).await;
            job.finish(imported).unwrap();
            let mut track = store::list(&pool).await.unwrap().tracks.remove(0);
            assert_eq!(read_lyric(&track).unwrap().lrc, "内嵌歌词第一行\n第二行");
            // An obsolete cached hint must not prevent discovering a newly added GBK sidecar.
            track.lyric_path = Some("obsolete/outside.lrc".into());
            let sidecar = folder.0.join("想见你想见你想见你.lrc");
            let (gbk, _, _) = encoding_rs::GBK.encode("[00:00]外挂优先");
            fs::write(&sidecar, gbk).unwrap();
            assert_eq!(read_lyric(&track).unwrap().lrc, "[00:00]外挂优先");
            fs::write(&sidecar, "[00:00]实时修改").unwrap();
            assert_eq!(read_lyric(&track).unwrap().lrc, "[00:00]实时修改");
            fs::remove_file(&sidecar).unwrap();
            assert!(read_lyric(&track).unwrap().lrc.starts_with("内嵌"));
            assert!(track.cover_key.is_none());
            let dir = folder.0.join("covers");
            assert!(resolve_cover_path(&pool, &track, dir.clone(), false)
                .await
                .unwrap()
                .is_none());
            let cover = resolve_cover_path(&pool, &track, dir.clone(), true)
                .await
                .unwrap()
                .unwrap();
            assert_eq!(cover.extension().unwrap(), "jpg");
            let image = image::open(&cover).unwrap();
            assert_eq!((image.width(), image.height()), (500, 333));
            let refreshed = store::find(&pool, &track.id).await.unwrap();
            assert_eq!(refreshed.cover_source, "embedded");
            assert!(refreshed.cover_key.is_some());
            assert_eq!(
                resolve_cover_path(&pool, &refreshed, dir.clone(), true)
                    .await
                    .unwrap()
                    .unwrap(),
                cover
            );
            fs::remove_file(&cover).unwrap();
            assert!(resolve_cover_path(&pool, &refreshed, dir, true)
                .await
                .unwrap()
                .unwrap()
                .exists());
            assert_eq!(fs::read(&path).unwrap(), original);
            assert_eq!(scan::canonical(&path).unwrap().1, track.canonical_path);
            pool.close().await;
        }
    });
}
