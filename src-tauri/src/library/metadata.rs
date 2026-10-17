use super::scan::{canonical, check_cancel, io_error, modification_time, ScanPreview};
use lofty::config::ParseOptions;
use lofty::{
    file::{AudioFile, TaggedFileExt},
    probe::Probe,
    tag::{Accessor, ItemKey},
};
use std::{
    fs::File,
    io::{self, BufReader, Read, Seek, SeekFrom},
    path::Path,
    sync::atomic::{AtomicBool, Ordering},
};

struct CancellableReader<'a> {
    reader: BufReader<File>,
    cancelled: &'a AtomicBool,
}
impl Read for CancellableReader<'_> {
    fn read(&mut self, buffer: &mut [u8]) -> io::Result<usize> {
        if self.cancelled.load(Ordering::Acquire) {
            return Err(io::Error::other("scan cancelled"));
        }
        self.reader.read(buffer)
    }
}
impl Seek for CancellableReader<'_> {
    fn seek(&mut self, position: SeekFrom) -> io::Result<u64> {
        if self.cancelled.load(Ordering::Acquire) {
            return Err(io::Error::other("scan cancelled"));
        }
        self.reader.seek(position)
    }
}

pub fn enrich(
    preview: &mut ScanPreview,
    cancelled: &AtomicBool,
    mut progress: impl FnMut(usize) -> Result<(), String>,
) -> Result<(), String> {
    for (index, candidate) in preview.candidates.iter_mut().enumerate() {
        check_cancel(cancelled)?;
        let path = Path::new(&candidate.canonical_path);
        let file = File::open(path).map_err(io_error)?;
        let reader = CancellableReader {
            reader: BufReader::new(file),
            cancelled,
        };
        let tagged = Probe::new(reader)
            .options(ParseOptions::new().read_cover_art(false))
            .guess_file_type()
            .map_err(io_error)?
            .read();
        check_cancel(cancelled)?;
        let tagged = tagged.map_err(|error| {
            format!(
                "[invalid_response] 无法解析音频 {}: {error}",
                candidate.title
            )
        })?;
        if let Some(tag) = tagged.primary_tag().or_else(|| tagged.first_tag()) {
            if let Some(title) = tag.title().filter(|title| !title.trim().is_empty()) {
                candidate.title = title.trim().to_string();
            }
            candidate.artists = tag
                .get_strings(ItemKey::TrackArtist)
                .map(str::trim)
                .filter(|artist| !artist.is_empty())
                .map(str::to_string)
                .collect();
            if candidate.artists.is_empty() {
                candidate.artists = tag
                    .artist()
                    .filter(|a| !a.trim().is_empty())
                    .map(|a| vec![a.trim().to_string()])
                    .unwrap_or_default();
            }
            candidate.artists.dedup();
            candidate.album = tag
                .album()
                .filter(|album| !album.trim().is_empty())
                .map(|album| album.trim().to_string());
        }
        let duration = tagged.properties().duration().as_millis();
        candidate.duration_ms = if duration == 0 {
            None
        } else {
            Some(i64::try_from(duration).map_err(|_| "[storage] 音频时长超出支持范围")?)
        };
        candidate.metadata_pending = false;
        // Revalidate staged files immediately before merging as well. A change
        // during parsing is a task failure, not a partial metadata import.
        let current = std::fs::metadata(path).map_err(io_error)?;
        if i64::try_from(current.len()).ok() != Some(candidate.file_size)
            || modification_time(&current)? != candidate.mtime
        {
            return Err("[storage] 音频在扫描期间发生变化，请重新导入".into());
        }
        if index.is_multiple_of(32) {
            progress(index + 1)?;
        }
    }
    check_cancel(cancelled)
}

pub fn validate_staged(preview: &ScanPreview, cancelled: &AtomicBool) -> Result<(), String> {
    for candidate in &preview.candidates {
        check_cancel(cancelled)?;
        let (path, key) = canonical(Path::new(&candidate.canonical_path))?;
        let metadata = std::fs::metadata(&path).map_err(io_error)?;
        if key != candidate.path_key
            || !metadata.is_file()
            || i64::try_from(metadata.len()).ok() != Some(candidate.file_size)
            || modification_time(&metadata)? != candidate.mtime
        {
            return Err("[storage] 音频在导入期间发生变化，请重新扫描".into());
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::library::{
        scan,
        test_support::{staged, wav, Folder},
    };

    #[test]
    fn reads_real_audio_duration_and_tags_and_associates_sibling_lrc() {
        use lofty::{
            config::WriteOptions,
            tag::{Tag, TagExt, TagType},
        };
        let folder = Folder::new();
        let audio = folder.0.join("中文 空格.wav");
        wav(&audio);
        let mut tag = Tag::new(TagType::RiffInfo);
        tag.set_title("真实标题".into());
        tag.set_artist("测试作者".into());
        tag.set_album("测试专辑".into());
        tag.save_to_path(&audio, WriteOptions::default()).unwrap();
        std::fs::write(
            folder.0.join("中文 空格.LRC"),
            "[00:00]第一行\n[00:01]第二行",
        )
        .unwrap();
        let preview = staged(&folder.0);
        let track = &preview.candidates[0];
        assert_eq!(track.title, "真实标题");
        assert_eq!(track.artists, vec!["测试作者"]);
        assert_eq!(track.album.as_deref(), Some("测试专辑"));
        assert_eq!(track.duration_ms, Some(1000));
        assert!(track
            .lyric_path
            .as_ref()
            .unwrap()
            .ends_with("中文 空格.LRC"));
        assert!(!track.metadata_pending);
        validate_staged(&preview, &AtomicBool::new(false)).unwrap();
    }

    #[test]
    fn missing_tags_use_filename_and_corrupt_audio_fails_before_import() {
        let folder = Folder::new();
        wav(&folder.0.join("untagged.wav"));
        let preview = staged(&folder.0);
        assert_eq!(preview.candidates[0].title, "untagged");
        assert!(preview.candidates[0].artists.is_empty());
        assert!(preview.candidates[0].lyric_path.is_none());
        std::fs::write(folder.0.join("broken.mp3"), b"not audio").unwrap();
        let flag = AtomicBool::new(false);
        let mut preview =
            scan::scan_folder(&folder.0, true, &flag, scan::ScanLimits::default(), |_| {
                Ok(())
            })
            .unwrap();
        assert!(enrich(&mut preview, &flag, |_| Ok(())).is_err());
        assert!(!preview.persisted);
    }

    #[test]
    fn metadata_cancellation_and_changed_staged_files_are_rejected() {
        let folder = Folder::new();
        wav(&folder.0.join("a.wav"));
        wav(&folder.0.join("b.wav"));
        let flag = AtomicBool::new(false);
        let mut preview =
            scan::scan_folder(&folder.0, true, &flag, scan::ScanLimits::default(), |_| {
                Ok(())
            })
            .unwrap();
        let result = enrich(&mut preview, &flag, |_| {
            flag.store(true, Ordering::Release);
            Ok(())
        });
        assert!(result.err().unwrap().starts_with("[cancelled]"));
        flag.store(false, Ordering::Release);
        let preview = staged(&folder.0);
        std::fs::write(folder.0.join("a.wav"), b"changed").unwrap();
        assert!(validate_staged(&preview, &flag).is_err());
    }
}
