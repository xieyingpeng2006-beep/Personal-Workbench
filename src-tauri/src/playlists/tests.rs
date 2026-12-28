use super::*;
use std::{fs, path::PathBuf};
struct Folder(PathBuf);
impl Folder {
    fn new() -> Self {
        let path = std::env::temp_dir().join(format!("wb-playlist-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir(&path).unwrap();
        Self(path)
    }
}
impl Drop for Folder {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}
async fn pool() -> SqlitePool {
    let pool = sqlx::sqlite::SqlitePoolOptions::new()
        .max_connections(1)
        .connect("sqlite::memory:")
        .await
        .unwrap();
    for m in crate::migrations::migrations() {
        sqlx::raw_sql(m.sql).execute(&pool).await.unwrap();
    }
    pool
}
fn song(id: &str) -> Song {
    Song {
        source: "netease".into(),
        id: id.into(),
        name: "歌曲".into(),
        artist: "歌手".into(),
        album: "专辑".into(),
        duration_ms: 10000,
        pic: "https://temporary.test/secret".into(),
    }
}
fn entry(id: &str) -> Entry {
    Entry {
        song: song(id),
        path: None,
    }
}

#[test]
fn v17_upgrade_drops_plugin_registry_and_filters_legacy_rows_without_parsing_their_snapshots() {
    tauri::async_runtime::block_on(async {
        let pool = SqlitePool::connect("sqlite::memory:").await.unwrap();
        for migration in crate::migrations::migrations()
            .into_iter()
            .filter(|m| m.version < 17)
        {
            sqlx::raw_sql(migration.sql).execute(&pool).await.unwrap();
        }
        sqlx::raw_sql("INSERT INTO lx_sources(id,name) VALUES('old','legacy'); INSERT INTO lx_source_versions(id,source_id,file_hash,byte_length,allowed_domains) VALUES('v','old','aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',1,'[]'); UPDATE lx_sources SET current_version='v',enabled=1;
            INSERT INTO playlists VALUES('p','旧歌单',1,1);
            INSERT INTO playlist_tracks(id,playlist_id,source,source_id,snapshot_json,position,added_at) VALUES('old','p','qqmusic','1','invalid retired snapshot',0,1);").execute(&pool).await.unwrap();
        let mut tx = pool.begin().await.unwrap();
        let migration = crate::migrations::migrations()
            .into_iter()
            .find(|m| m.version == 17)
            .unwrap();
        sqlx::raw_sql(migration.sql)
            .execute(&mut *tx)
            .await
            .unwrap();
        tx.commit().await.unwrap();
        let tables: i64 = sqlx::query_scalar(
            "SELECT COUNT(*) FROM sqlite_master WHERE name IN ('lx_sources','lx_source_versions')",
        )
        .fetch_one(&pool)
        .await
        .unwrap();
        assert_eq!(tables, 0);
        assert!(items(&pool, "p").await.unwrap().is_empty());
        for m in crate::migrations::migrations().into_iter().filter(|m| m.version > 17) {
            sqlx::raw_sql(m.sql).execute(&pool).await.unwrap();
        }
        let summaries = list(&pool).await.unwrap();
        assert!(!summaries[0].combined);
        assert_eq!(summaries[0].track_count, 0);
        assert!(summaries[0].artwork.is_none());
        let legacy: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM playlist_tracks")
            .fetch_one(&pool)
            .await
            .unwrap();
        assert_eq!(legacy, 1);
        let added = commit(&pool, Some("p".into()), None, vec![entry("123")], 0, false)
            .await
            .unwrap();
        assert_eq!(added.added, 1);
        assert_eq!(items(&pool, "p").await.unwrap().len(), 1);
        assert!(sqlx::query("PRAGMA foreign_key_check")
            .fetch_all(&pool)
            .await
            .unwrap()
            .is_empty());
        pool.close().await;
    });
}

#[test]
fn qqmusic_snapshots_roundtrip_with_artwork() {
    tauri::async_runtime::block_on(async {
        let pool = pool().await;
        let mut value = entry("qqmid123");
        value.song.source = "qqmusic".into();
        value.song.pic = "https://y.gtimg.cn/music/cover.jpg".into();
        let saved = commit(&pool, None, Some("QQ歌单".into()), vec![value], 0, false)
            .await
            .unwrap();
        let rows = items(&pool, &saved.id).await.unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].song.source, "qqmusic");
        assert_eq!(rows[0].song.pic, "https://y.gtimg.cn/music/cover.jpg");
        assert_eq!(list(&pool).await.unwrap()[0].track_count, 1);
        pool.close().await;
    });
}

#[test]
fn kugou_snapshots_roundtrip_with_artwork() {
    tauri::async_runtime::block_on(async {
        let pool = pool().await;
        let mut value = entry("mix_123_0123456789ABCDEF0123456789ABCDEF");
        value.song.source = "kugou".into();
        value.song.pic = "http://imge.kugou.com/stdmusic/480/cover.jpg".into();
        let saved = commit(&pool, None, Some("酷狗歌单".into()), vec![value], 0, false)
            .await
            .unwrap();
        let rows = items(&pool, &saved.id).await.unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].song.source, "kugou");
        assert_eq!(
            rows[0].song.pic,
            "https://imge.kugou.com/stdmusic/480/cover.jpg"
        );
        let summaries = list(&pool).await.unwrap();
        assert_eq!(summaries[0].track_count, 1);
        assert_eq!(
            summaries[0].artwork.as_ref().unwrap().pic,
            "https://imge.kugou.com/stdmusic/480/cover.jpg"
        );
        pool.close().await;
    });
}

#[test]
fn kugou_artwork_repair_only_fills_matching_empty_snapshots() {
    tauri::async_runtime::block_on(async {
        let pool = pool().await;
        let mut kugou = entry("mix_123_0123456789ABCDEF0123456789ABCDEF");
        kugou.song.source = "kugou".into();
        kugou.song.pic = String::new();
        let mut other = entry("456");
        other.song.pic = String::new();
        let saved = commit(
            &pool,
            None,
            Some("旧快照歌单".into()),
            vec![kugou, other],
            0,
            false,
        )
        .await
        .unwrap();
        let repairs = vec![
            ArtworkRepair {
                song_id: "mix_123_0123456789ABCDEF0123456789ABCDEF".into(),
                pic: "http://imge.kugou.com/stdmusic/480/one.jpg".into(),
            },
            ArtworkRepair {
                song_id: "456".into(),
                pic: "https://imge.kugou.com/stdmusic/480/wrong-source.jpg".into(),
            },
            ArtworkRepair {
                song_id: "mix_123_0123456789ABCDEF0123456789ABCDEF".into(),
                pic: "https://imge.kugou.com.evil.test/forged.jpg".into(),
            },
        ];
        assert_eq!(update_artwork(&pool, &saved.id, &repairs).await.unwrap(), 1);
        let rows = items(&pool, &saved.id).await.unwrap();
        assert_eq!(
            rows[0].song.pic,
            "https://imge.kugou.com/stdmusic/480/one.jpg"
        );
        assert_eq!(rows[0].song.name, "歌曲");
        assert!(rows[1].song.pic.is_empty());
        assert_eq!(
            list(&pool).await.unwrap()[0].artwork.as_ref().unwrap().pic,
            "https://imge.kugou.com/stdmusic/480/one.jpg"
        );
        // Repairing is idempotent and never overwrites an existing cover.
        let again = vec![ArtworkRepair {
            song_id: "mix_123_0123456789ABCDEF0123456789ABCDEF".into(),
            pic: "https://imge.kugou.com/stdmusic/480/two.jpg".into(),
        }];
        assert_eq!(update_artwork(&pool, &saved.id, &again).await.unwrap(), 0);
        assert_eq!(
            items(&pool, &saved.id).await.unwrap()[0].song.pic,
            "https://imge.kugou.com/stdmusic/480/one.jpg"
        );
        let many: Vec<_> = (0..=MAX_ARTWORK_REPAIRS)
            .map(|_| ArtworkRepair {
                song_id: "mix_123_0123456789ABCDEF0123456789ABCDEF".into(),
                pic: "https://imge.kugou.com/stdmusic/480/x.jpg".into(),
            })
            .collect();
        assert!(update_artwork(&pool, &saved.id, &many)
            .await
            .unwrap_err()
            .contains("过多"));
        pool.close().await;
    });
}

#[test]
fn m3u_folder_picker_reports_audio_only_folder_and_accepts_one_playlist() {
    let folder = Folder::new();
    fs::write(folder.0.join("song.mp3"), "audio").unwrap();
    assert_eq!(
        m3u::import_path(&folder.0).unwrap_err(),
        "[unavailable] 未找到 .m3u 文件，请检查文件夹"
    );
    let playlist = folder.0.join("list.M3U");
    fs::write(&playlist, "#EXTM3U").unwrap();
    assert_eq!(m3u::import_path(&folder.0).unwrap(), playlist);
    fs::write(folder.0.join("other.m3u8"), "#EXTM3U").unwrap();
    assert!(m3u::import_path(&folder.0).unwrap_err().contains("多个"));
}

#[test]
fn public_artwork_survives_playlist_reopen_and_summary_uses_first_track() {
    tauri::async_runtime::block_on(async {
        let pool = pool().await;
        let mut track = entry("cover");
        track.song.pic = "http://p1.music.126.net/album.jpg".into();
        let result = commit(&pool, None, Some("封面歌单".into()), vec![track], 0, false)
            .await
            .unwrap();
        let rows = items(&pool, &result.id).await.unwrap();
        assert_eq!(rows[0].song.pic, "https://p1.music.126.net/album.jpg");
        let summaries = list(&pool).await.unwrap();
        assert_eq!(summaries[0].artwork.as_ref().unwrap().id, "cover");
        for value in [
            "asset://localhost/C:/music.mp3",
            "file:///C:/cover.png",
            "https://unknown.test/cover.png",
            "https://p1.music.126.net:99/a.jpg",
            "https://user:secret@p1.music.126.net/a.jpg",
        ] {
            assert!(artwork_url(value).is_none());
        }
    });
}
#[test]
fn crud_deduplicates_and_keeps_order_without_persisting_urls() {
    tauri::async_runtime::block_on(async {
        let pool = pool().await;
        let id = save(&pool, None, " 测试歌单 ".into(), false).await.unwrap();
        save(&pool, Some(id.clone()), "重命名".into(), false)
            .await
            .unwrap();
        let result = commit(
            &pool,
            Some(id.clone()),
            None,
            vec![entry("2"), entry("1"), entry("2")],
            0,
            false,
        )
        .await
        .unwrap();
        assert_eq!((result.added, result.duplicates), (2, 1));
        let rows = items(&pool, &id).await.unwrap();
        assert_eq!(
            rows.iter().map(|i| i.song.id.as_str()).collect::<Vec<_>>(),
            ["2", "1"]
        );
        assert!(rows.iter().all(|i| i.song.pic.is_empty()));
        assert_eq!(list(&pool).await.unwrap()[0].name, "重命名");
        sqlx::query("DELETE FROM playlists WHERE id=?")
            .bind(id)
            .execute(&pool)
            .await
            .unwrap();
        assert_eq!(
            sqlx::query_scalar::<_, i64>("SELECT COUNT(*) FROM playlist_tracks")
                .fetch_one(&pool)
                .await
                .unwrap(),
            0
        );
    });
}
#[test]
fn new_additions_prepend_in_batch_order_without_disturbing_manual_order() {
    tauri::async_runtime::block_on(async {
        let pool = pool().await;
        let created = commit(
            &pool,
            None,
            Some("新歌在前".into()),
            vec![entry("a"), entry("b")],
            0,
            false,
        )
        .await
        .unwrap();
        let initial = items(&pool, &created.id).await.unwrap();
        assert_eq!(
            initial.iter().map(|row| row.song.id.as_str()).collect::<Vec<_>>(),
            ["a", "b"]
        );
        assert!(initial[0].added_at > initial[1].added_at);
        let original_b = initial[1].added_at;

        // A new batch is placed above the existing order as a block.
        let second = commit(
            &pool,
            Some(created.id.clone()),
            None,
            vec![entry("c"), entry("d")],
            0,
            false,
        )
        .await
        .unwrap();
        assert_eq!(second.added, 2);
        let rows = items(&pool, &created.id).await.unwrap();
        assert_eq!(
            rows.iter().map(|row| row.song.id.as_str()).collect::<Vec<_>>(),
            ["c", "d", "a", "b"]
        );
        assert!(rows[1].added_at > rows[2].added_at);
        assert_eq!(rows[3].added_at, original_b);

        // Existing and in-batch duplicates do not move rows or duplicate work.
        let third = commit(
            &pool,
            Some(created.id.clone()),
            None,
            vec![entry("d"), entry("e"), entry("e")],
            0,
            false,
        )
        .await
        .unwrap();
        assert_eq!((third.added, third.duplicates), (1, 2));
        let rows = items(&pool, &created.id).await.unwrap();
        assert_eq!(
            rows.iter().map(|row| row.song.id.as_str()).collect::<Vec<_>>(),
            ["e", "c", "d", "a", "b"]
        );
        assert!(rows[0].added_at > rows[1].added_at);
        assert_eq!(list(&pool).await.unwrap()[0].track_count, 5);
    });
}
#[test]
fn failed_add_and_new_import_roll_back_whole_batch() {
    tauri::async_runtime::block_on(async {
        let pool = pool().await;
        let id = save(&pool, None, "旧歌单".into(), false).await.unwrap();
        commit(&pool, Some(id.clone()), None, vec![entry("1")], 0, false)
            .await
            .unwrap();
        sqlx::raw_sql("CREATE TRIGGER fail_item BEFORE INSERT ON playlist_tracks WHEN NEW.source_id='3' BEGIN SELECT RAISE(ABORT,'test failure'); END;").execute(&pool).await.unwrap();
        assert!(commit(
            &pool,
            Some(id.clone()),
            None,
            vec![entry("2"), entry("3")],
            0,
            false,
        )
        .await
        .is_err());
        assert_eq!(items(&pool, &id).await.unwrap().len(), 1);
        assert!(commit(
            &pool,
            None,
            Some("新歌单".into()),
            vec![entry("2"), entry("3")],
            0,
            false,
        )
        .await
        .is_err());
        assert_eq!(list(&pool).await.unwrap().len(), 1);
    });
}
#[test]
fn removed_or_missing_local_tracks_are_visible_as_invalid_and_skipped_on_import() {
    tauri::async_runtime::block_on(async {
        let pool = pool().await;
        let folder = Folder::new();
        let path = folder.0.join("中文 空格.wav");
        std::fs::write(&path, b"test").unwrap();
        let path = std::fs::canonicalize(&path)
            .unwrap()
            .to_str()
            .unwrap()
            .to_string();
        sqlx::query("INSERT INTO music_local_track(id,canonical_path,path_key,title,file_size,mtime,added_at,last_seen_at) VALUES('t',?,?,'曲库标题',1,1,1,1)").bind(&path).bind(&path).execute(&pool).await.unwrap();
        let id = save(&pool, None, "歌单".into(), false).await.unwrap();
        let e = Entry {
            song: Song {
                source: "local".into(),
                id: "t".into(),
                ..song("0")
            },
            path: Some(path.clone()),
        };
        commit(&pool, Some(id.clone()), None, vec![e.clone()], 0, false)
            .await
            .unwrap();
        assert_eq!(items(&pool, &id).await.unwrap()[0].song.name, "曲库标题");
        std::fs::remove_file(&path).unwrap();
        let rows = items(&pool, &id).await.unwrap();
        assert!(!rows[0].valid);
        assert!(rows[0].reason.as_ref().unwrap().contains("失效"));
        let result = commit(&pool, None, Some("导入".into()), vec![e, entry("1")], 2, false)
            .await
            .unwrap();
        assert_eq!((result.added, result.skipped), (1, 3));
        sqlx::query("DELETE FROM music_local_track")
            .execute(&pool)
            .await
            .unwrap();
        assert!(!items(&pool, &id).await.unwrap()[0].valid);
    });
}
#[test]
fn invalid_names_and_empty_import_never_commit() {
    tauri::async_runtime::block_on(async {
        let pool = pool().await;
        for bad in ["", " ", "bad\nname"] {
            assert!(save(&pool, None, bad.into(), false).await.is_err());
        }
        assert!(commit(&pool, None, Some("empty".into()), vec![], 4, false)
            .await
            .is_err());
        assert!(list(&pool).await.unwrap().is_empty());
    });
}
#[test]
fn m3u_roundtrip_restores_stable_online_identity_and_order() {
    let rows = vec![
        entry("123"),
        Entry {
            song: Song {
                source: "netease".into(),
                id: "456".into(),
                ..song("0")
            },
            path: None,
        },
    ];
    let text = m3u::render(&rows).unwrap();
    assert!(!text.contains("temporary.test"));
    assert!(!text.contains("blob:"));
    let (parsed, issues) = m3u::parse(&text, std::path::Path::new("."), &HashMap::new()).unwrap();
    assert!(issues.is_empty());
    assert_eq!(parsed[0].song.id, "123");
    assert_eq!(parsed[1].song.source, "netease");
    assert_eq!(parsed[0].song.artist, "歌手");
}
#[test]
fn m3u_matches_relative_unicode_and_file_urls_to_library_only() {
    let folder = Folder::new();
    let path = folder.0.join("中文 空格.wav");
    std::fs::write(&path, b"test").unwrap();
    let canonical = std::fs::canonicalize(&path)
        .unwrap()
        .to_str()
        .unwrap()
        .to_string();
    let known = HashMap::from([(canonical.clone(), "track".into())]);
    let text=format!("\u{feff}#EXTM3U\r\n中文 空格.wav\r\n{}\r\nmissing.wav\r\nhttps://unknown.test/audio.mp3\r\n",reqwest::Url::from_file_path(&path).unwrap());
    let (entries, issues) = m3u::parse(&text, &folder.0, &known).unwrap();
    assert_eq!(entries.len(), 2);
    assert_eq!(entries[0].song.id, "track");
    assert_eq!(issues.len(), 2);
    let exported = m3u::render(&[Entry {
        song: Song {
            source: "local".into(),
            id: "track".into(),
            ..song("0")
        },
        path: Some(canonical),
    }])
    .unwrap();
    assert_eq!(m3u::parse(&exported, &folder.0, &known).unwrap().0.len(), 1);
    let unc = m3u::render(&[Entry {
        song: Song {
            source: "local".into(),
            ..song("track")
        },
        path: Some(r"\\?\UNC\server\share\歌曲.wav".into()),
    }])
    .unwrap();
    assert!(unc.ends_with("\\\\server\\share\\歌曲.wav\n"));
}
#[test]
fn forged_snapshot_never_redirects_a_file_or_changes_url_identity() {
    let text="#EXTM3U\n#WB-TRACK:{\"source\":\"netease\",\"id\":\"999\",\"name\":\"伪造\"}\nhttps://music.163.com/#/song?id=123\n#WB-TRACK:{\"source\":\"local\",\"id\":\"victim\",\"name\":\"伪造\"}\nmissing.wav\nhttps://music.163.com.evil.test/song?id=123\n";
    let (entries, issues) = m3u::parse(text, std::path::Path::new("."), &HashMap::new()).unwrap();
    assert_eq!(entries[0].song.id, "123");
    assert_eq!(issues.len(), 2);
}
#[test]
fn cloud_track_roundtrips_via_official_stable_page() {
    let id = "mix_123_0123456789ABCDEF0123456789ABCDEF";
    let mut track = Song {
        source: "kugou".into(),
        ..song(id)
    };
    track.validate().unwrap();
    let text = m3u::render(&[Entry {
        song: track,
        path: None,
    }])
    .unwrap();
    assert!(text.contains(
        "https://www.kugou.com/song/#hash=0123456789ABCDEF0123456789ABCDEF&album_audio_id=123"
    ));
    let (rows, issues) = m3u::parse(&text, std::path::Path::new("."), &HashMap::new()).unwrap();
    assert!(issues.is_empty());
    assert_eq!(rows[0].song.id, id);
    assert!(Song {
        source: "kugou".into(),
        ..song("mix_123_bad")
    }
    .validate()
    .is_err());
}
#[test]
fn m3u8_is_strict_utf8_m3u_supports_gbk_and_export_failure_keeps_old_file() {
    let folder = Folder::new();
    let path = folder.0.join("歌单.m3u");
    let text = "#EXTM3U\n#EXTINF:10,歌名\nhttps://music.163.com/#/song?id=123\n";
    let (bytes, _, _) = encoding_rs::GBK.encode(text);
    std::fs::write(&path, &bytes).unwrap();
    assert_eq!(
        m3u::read(&path, &HashMap::new()).unwrap().1[0].song.name,
        "歌名"
    );
    let utf8 = folder.0.join("歌单.m3u8");
    std::fs::write(&utf8, bytes).unwrap();
    assert!(m3u::read(&utf8, &HashMap::new()).is_err());
    std::fs::write(&utf8, "old").unwrap();
    assert!(m3u::write(&utf8, &[entry("invalid/id")]).is_err());
    assert_eq!(std::fs::read_to_string(&utf8).unwrap(), "old");
    m3u::write(&utf8, &[entry("123")]).unwrap();
    assert_eq!(m3u::read(&utf8, &HashMap::new()).unwrap().1.len(), 1);
}
#[test]
fn parser_rejects_oversize_nul_and_excess_tracks_without_partial_success() {
    let base = std::path::Path::new(".");
    let known = HashMap::new();
    for text in [
        "x".repeat(4_194_305),
        "x\0y".into(),
        "missing.wav\n".repeat(10001),
    ] {
        assert!(m3u::parse(&text, base, &known).is_err());
    }
}

#[test]
fn combined_playlist_persists_track_sources_artwork_and_batch_order() {
    tauri::async_runtime::block_on(async {
        let pool = pool().await;
        let local = save(&pool, None, "自建本地歌单".into(), false).await.unwrap();
        let mut tracks = vec![entry("same"), entry("same"), entry("other"), entry("last")];
        tracks[1].song.source = "qqmusic".into();
        tracks[1].song.pic = "https://y.gtimg.cn/music/cover.jpg".into();
        tracks[2].song.source = "kugou".into();
        let saved = commit(&pool, None, Some("自建综合歌单".into()), tracks, 0, true).await.unwrap();
        save(&pool, Some(saved.id.clone()), "已改名".into(), false).await.unwrap();
        let summaries = list(&pool).await.unwrap();
        assert!(!summaries.iter().find(|row| row.id == local).unwrap().combined);
        assert!(summaries.iter().find(|row| row.id == saved.id).unwrap().combined);
        let rows = items(&pool, &saved.id).await.unwrap();
        move_items(&pool, &saved.id, &[rows[1].id.clone(), rows[2].id.clone()], true).await.unwrap();
        let reordered = items(&pool, &saved.id).await.unwrap();
        assert_eq!(reordered.iter().map(|row| row.song.source.as_str()).collect::<Vec<_>>(),
            ["qqmusic", "kugou", "netease", "netease"]);
        assert_eq!(reordered[0].song.pic, "https://y.gtimg.cn/music/cover.jpg");
        assert_eq!(reordered[0].song.id, reordered[2].song.id);
        let summary = summaries.iter().find(|row| row.id == saved.id).unwrap();
        assert!(summary.sources.contains(&"netease".to_string()));
        assert!(summary.sources.contains(&"qqmusic".to_string()));
        assert!(summary.sources.contains(&"kugou".to_string()));
        // 原子全量重排：忽略重复与未知 ID，未列出的自动接在末尾
        let desired = vec![
            reordered[3].id.clone(),
            "non-existent-id".into(),
            reordered[3].id.clone(),
            reordered[1].id.clone(),
        ];
        reorder_items(&pool, &saved.id, &desired).await.unwrap();
        let after_reorder = items(&pool, &saved.id).await.unwrap();
        assert_eq!(
            after_reorder.iter().map(|r| r.id.as_str()).collect::<Vec<_>>(),
            [
                reordered[3].id.as_str(),
                reordered[1].id.as_str(),
                reordered[0].id.as_str(),
                reordered[2].id.as_str()
            ]
        );
        pool.close().await;
    });
}

#[test]
fn upgrade_preserves_identity_and_track_order() {
    tauri::async_runtime::block_on(async {
        let db = pool().await;
        let folder = Folder::new();
        let p1 = folder.0.join("one.wav");
        let p2 = folder.0.join("two.wav");
        std::fs::write(&p1, b"1").unwrap();
        std::fs::write(&p2, b"2").unwrap();
        let p1 = std::fs::canonicalize(&p1).unwrap().to_str().unwrap().to_string();
        let p2 = std::fs::canonicalize(&p2).unwrap().to_str().unwrap().to_string();
        sqlx::query("INSERT INTO music_local_track(id,canonical_path,path_key,title,file_size,mtime,added_at,last_seen_at) VALUES('l1',?,?,'本地一',1,1,1,1),('l2',?,?,'本地二',1,1,1,1)")
            .bind(&p1).bind(&p1).bind(&p2).bind(&p2).execute(&db).await.unwrap();
        let local_entries = vec![
            Entry { song: Song { source: "local".into(), id: "l1".into(), ..song("0") }, path: Some(p1) },
            Entry { song: Song { source: "local".into(), id: "l2".into(), ..song("0") }, path: Some(p2) },
        ];
        let saved = commit(&db, None, Some("原歌单".into()), local_entries, 0, false).await.unwrap();
        assert!(!list(&db).await.unwrap()[0].combined);
        let ids = |rows: Vec<Item>| rows.into_iter().map(|row| row.id).collect::<Vec<_>>();
        let before = ids(items(&db, &saved.id).await.unwrap());
        upgrade(&db, &saved.id).await.unwrap();
        let lists = list(&db).await.unwrap();
        assert!(lists[0].combined);
        assert_eq!(lists[0].name, "原歌单");
        assert_eq!(lists[0].id, saved.id);
        assert!(upgrade(&db, &saved.id).await.is_err());
        assert_eq!(before, ids(items(&db, &saved.id).await.unwrap()));
    });
}

#[test]
fn adding_online_track_to_local_playlist_auto_upgrades_combined_flag() {
    tauri::async_runtime::block_on(async {
        let db = pool().await;
        let id = save(&db, None, "纯本地歌单".into(), false).await.unwrap();
        assert!(!list(&db).await.unwrap().iter().find(|p| p.id == id).unwrap().combined);
        let added = commit(&db, Some(id.clone()), None, vec![entry("online-1")], 0, false)
            .await
            .unwrap();
        assert_eq!(added.added, 1);
        assert!(list(&db).await.unwrap().iter().find(|p| p.id == id).unwrap().combined);
        db.close().await;
    });
}
