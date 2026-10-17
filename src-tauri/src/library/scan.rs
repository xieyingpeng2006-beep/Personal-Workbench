use serde::Serialize;
use std::{
    collections::HashSet,
    fs::{self, File},
    path::{Path, PathBuf},
    sync::atomic::{AtomicBool, Ordering},
    time::UNIX_EPOCH,
};

#[derive(Serialize)]
pub struct ScanCandidate {
    pub canonical_path: String,
    pub path_key: String,
    pub title: String,
    pub file_size: i64,
    pub mtime: i64,
    pub artists: Vec<String>,
    pub album: Option<String>,
    pub duration_ms: Option<i64>,
    pub lyric_path: Option<String>,
    pub cover_key: Option<String>,
    pub cover_source: String,
    pub cover_warning_count: usize,
    // Explicitly distinguish a filename/stat preview from parsed audio tags.
    pub metadata_pending: bool,
}

#[derive(Clone, Copy, Default, Serialize)]
pub struct ScanProgress {
    pub directories_visited: usize,
    pub files_visited: usize,
    pub audio_candidates: usize,
    pub symlinks_skipped: usize,
    pub encrypted_skipped: usize,
    pub unsupported_skipped: usize,
}

#[derive(Clone, Serialize)]
pub struct ScanProgressEvent<'a> {
    pub request_id: &'a str,
    pub progress: ScanProgress,
}

#[derive(Serialize)]
pub struct ScanPreview {
    pub canonical_path: String,
    pub path_key: String,
    pub recursive: bool,
    pub candidates: Vec<ScanCandidate>,
    pub progress: ScanProgress,
    pub persisted: bool,
}

pub struct ScanLimits {
    pub entries: usize,
    pub candidates: usize,
}

impl Default for ScanLimits {
    fn default() -> Self {
        Self {
            entries: 200_000,
            candidates: 50_000,
        }
    }
}

pub(super) fn check_cancel(cancelled: &AtomicBool) -> Result<(), String> {
    if cancelled.load(Ordering::Acquire) {
        Err("[cancelled] 扫描已取消".into())
    } else {
        Ok(())
    }
}

pub(super) fn io_error(error: std::io::Error) -> String {
    let kind = match error.kind() {
        std::io::ErrorKind::NotFound => "file_missing",
        std::io::ErrorKind::PermissionDenied => "permission",
        _ => "storage",
    };
    format!("[{kind}] 扫描文件系统失败: {error}")
}

fn path_text(path: &Path) -> Result<String, String> {
    path.to_str()
        .map(str::to_string)
        .ok_or_else(|| "[unsupported] 文件路径不能转换为 UTF-8".into())
}

pub(super) fn canonical(path: &Path) -> Result<(PathBuf, String), String> {
    let resolved = fs::canonicalize(path).map_err(io_error)?;
    // Use the OS-resolved final path (including Windows verbatim prefix), not
    // lossy strings or unconditional lowercasing of case-sensitive paths.
    let key = path_text(&resolved)?;
    Ok((resolved, key))
}

pub(super) fn audio_extension(path: &Path) -> bool {
    path.extension()
        .and_then(|value| value.to_str())
        .is_some_and(|value| {
            ["mp3", "flac", "wav", "m4a", "ogg", "aac", "opus"]
                .iter()
                .any(|supported| value.eq_ignore_ascii_case(supported))
        })
}

pub const ENCRYPTED_MESSAGE: &str =
    "检测到加密格式文件，请使用第三方工具解密为 MP3/FLAC 后再导入，或前往官方客户端播放。";

fn encrypted_extension(path: &Path) -> bool {
    path.extension().and_then(|s| s.to_str()).is_some_and(|s| {
        [
            "ncm", "mflac", "mflac0", "mgg", "mgg0", "qmc0", "qmc3", "qmcflac", "qmcogg", "kgm",
            "kgma", "vpr", "kwm",
        ]
        .iter()
        .any(|ext| s.eq_ignore_ascii_case(ext))
    })
}

/// Explicit files only: no directory traversal or directory membership changes.
pub fn scan_files(paths: &[String], cancelled: &AtomicBool) -> Result<ScanPreview, String> {
    if paths.is_empty() || paths.len() > 5000 {
        return Err("[unsupported] 每次请选择 1–5000 个音乐文件".into());
    }
    let mut preview = ScanPreview {
        canonical_path: String::new(),
        path_key: String::new(),
        recursive: false,
        candidates: Vec::new(),
        progress: ScanProgress::default(),
        persisted: false,
    };
    let mut seen = HashSet::new();
    let mut lyrics = std::collections::HashMap::new();
    for input in paths {
        check_cancel(cancelled)?;
        let path = Path::new(input);
        // Reject encrypted formats before opening or probing their contents.
        if encrypted_extension(path) {
            preview.progress.encrypted_skipped += 1;
            continue;
        }
        if !audio_extension(path) {
            preview.progress.unsupported_skipped += 1;
            continue;
        }
        if !path.is_absolute() {
            return Err("[permission] 音频路径必须是绝对路径".into());
        }
        let metadata = fs::symlink_metadata(path).map_err(io_error)?;
        if is_link(&metadata) || !metadata.is_file() {
            return Err("[permission] 请选择普通音乐文件，不能是目录或链接".into());
        }
        let (path, key) = canonical(path)?;
        if !seen.insert(key.clone()) {
            continue;
        }
        let parent = path.parent().ok_or("[permission] 音频目录无效")?;
        if !lyrics.contains_key(parent) {
            lyrics.insert(
                parent.to_path_buf(),
                super::lyrics::SiblingLyrics::read(parent)?,
            );
        }
        let metadata = fs::metadata(&path).map_err(io_error)?;
        preview.candidates.push(ScanCandidate {
            canonical_path: path_text(&path)?,
            path_key: key,
            title: path
                .file_stem()
                .and_then(|s| s.to_str())
                .ok_or("[unsupported] 音频文件名无效")?
                .into(),
            file_size: i64::try_from(metadata.len()).map_err(|_| "[storage] 音频过大")?,
            mtime: modification_time(&metadata)?,
            artists: Vec::new(),
            album: None,
            duration_ms: None,
            lyric_path: lyrics[parent].find(&path)?,
            cover_key: None,
            cover_source: "none".into(),
            cover_warning_count: 0,
            metadata_pending: true,
        });
    }
    preview.progress.audio_candidates = preview.candidates.len();
    preview.progress.files_visited = paths.len();
    Ok(preview)
}

pub(super) fn modification_time(metadata: &fs::Metadata) -> Result<i64, String> {
    let modified = metadata.modified().map_err(io_error)?;
    match modified.duration_since(UNIX_EPOCH) {
        Ok(time) => i64::try_from(time.as_millis()),
        Err(error) => i64::try_from(error.duration().as_millis()).map(|n| -n),
    }
    .map_err(|_| "[storage] 文件修改时间超出支持范围".into())
}

pub(super) fn is_link(metadata: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        // Includes junctions and other reparse points, not only symlinks.
        metadata.file_attributes() & 0x400 != 0
    }
    #[cfg(not(windows))]
    {
        metadata.file_type().is_symlink()
    }
}

pub fn scan_folder(
    root: &Path,
    recursive: bool,
    cancelled: &AtomicBool,
    limits: ScanLimits,
    mut on_progress: impl FnMut(ScanProgress) -> Result<(), String>,
) -> Result<ScanPreview, String> {
    check_cancel(cancelled)?;
    if !root.is_absolute() {
        return Err("[invalid_response] 扫描目录必须是绝对路径".into());
    }
    let (root, root_key) = canonical(root)?;
    if !fs::metadata(&root).map_err(io_error)?.is_dir() {
        return Err("[invalid_response] 请选择音乐文件夹".into());
    }
    let mut pending = vec![root.clone()];
    let mut seen = HashSet::new();
    let mut candidates = Vec::new();
    let mut progress = ScanProgress::default();
    let mut entries = 0usize;
    on_progress(progress)?;
    while let Some(directory) = pending.pop() {
        check_cancel(cancelled)?;
        // Re-check after enumeration: a directory may have been replaced with
        // a link. Do not follow links or escape the originally selected root.
        let metadata = fs::symlink_metadata(&directory).map_err(io_error)?;
        if is_link(&metadata) {
            progress.symlinks_skipped += 1;
            continue;
        }
        let (directory, _) = canonical(&directory)?;
        if !directory.starts_with(&root) {
            return Err("[permission] 扫描目录超出了所选目录".into());
        }
        progress.directories_visited += 1;
        let mut directory_lyrics = super::lyrics::SiblingLyrics::default();
        let mut directory_candidates = Vec::new();
        for entry in fs::read_dir(&directory).map_err(io_error)? {
            check_cancel(cancelled)?;
            let entry = entry.map_err(io_error)?;
            directory_lyrics.add(entry.path());
            entries += 1;
            if entries > limits.entries {
                return Err("[storage] 扫描条目数量超限，请选择较小的目录".into());
            }
            let metadata = fs::symlink_metadata(entry.path()).map_err(io_error)?;
            let kind = metadata.file_type();
            if is_link(&metadata) {
                progress.symlinks_skipped += 1;
            } else if kind.is_dir() {
                if recursive {
                    pending.push(entry.path());
                }
            } else if kind.is_file() {
                progress.files_visited += 1;
                if encrypted_extension(&entry.path()) {
                    progress.encrypted_skipped += 1;
                }
                if audio_extension(&entry.path()) {
                    let (path, key) = canonical(&entry.path())?;
                    if !path.starts_with(&root) {
                        return Err("[permission] 音频文件超出了所选目录".into());
                    }
                    if seen.insert(key.clone()) {
                        if candidates.len() + directory_candidates.len() >= limits.candidates {
                            return Err("[storage] 音频数量超限，请选择较小的目录".into());
                        }
                        let file = File::open(&path).map_err(io_error)?;
                        let metadata = file.metadata().map_err(io_error)?;
                        if !metadata.is_file() {
                            return Err("[invalid_response] 音频路径不是普通文件".into());
                        }
                        let mtime = modification_time(&metadata)?;
                        directory_candidates.push(ScanCandidate {
                            canonical_path: path_text(&path)?,
                            path_key: key,
                            title: path
                                .file_stem()
                                .and_then(|name| name.to_str())
                                .ok_or("[unsupported] 文件名不能转换为 UTF-8")?
                                .to_string(),
                            file_size: i64::try_from(metadata.len())
                                .map_err(|_| "[storage] 音频文件大小超出支持范围")?,
                            mtime,
                            artists: Vec::new(),
                            album: None,
                            duration_ms: None,
                            lyric_path: None,
                            cover_key: None,
                            cover_source: "none".into(),
                            cover_warning_count: 0,
                            metadata_pending: true,
                        });
                        progress.audio_candidates = candidates.len() + directory_candidates.len();
                    }
                }
            }
            if entries.is_multiple_of(32) {
                on_progress(progress)?;
                check_cancel(cancelled)?;
            }
        }
        for candidate in &mut directory_candidates {
            check_cancel(cancelled)?;
            candidate.lyric_path = directory_lyrics.find(Path::new(&candidate.canonical_path))?;
        }
        candidates.extend(directory_candidates);
    }
    candidates.sort_by(|a, b| a.path_key.cmp(&b.path_key));
    on_progress(progress)?;
    check_cancel(cancelled)?;
    Ok(ScanPreview {
        canonical_path: path_text(&root)?,
        path_key: root_key,
        recursive,
        candidates,
        progress,
        persisted: false,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::AtomicU64;
    static NEXT: AtomicU64 = AtomicU64::new(0);

    struct Folder(PathBuf);
    impl Folder {
        fn new() -> Self {
            let path = std::env::temp_dir().join(format!(
                "wb-library-scan-{}-{}",
                std::process::id(),
                NEXT.fetch_add(1, Ordering::Relaxed)
            ));
            fs::create_dir(&path).unwrap();
            Self(path)
        }
    }
    impl Drop for Folder {
        fn drop(&mut self) {
            let resolved = fs::canonicalize(&self.0).unwrap();
            let temp = fs::canonicalize(std::env::temp_dir()).unwrap();
            assert_eq!(resolved.parent(), Some(temp.as_path()));
            assert!(resolved
                .file_name()
                .unwrap()
                .to_str()
                .unwrap()
                .starts_with("wb-library-scan-"));
            fs::remove_dir_all(&self.0).unwrap();
        }
    }
    fn preview(root: &Path, recursive: bool) -> Result<ScanPreview, String> {
        scan_folder(
            root,
            recursive,
            &AtomicBool::new(false),
            ScanLimits::default(),
            |_| Ok(()),
        )
    }

    #[test]
    fn recursive_scan_preserves_unicode_and_only_previews_audio() {
        let folder = Folder::new();
        fs::create_dir(folder.0.join("子目录")).unwrap();
        fs::write(folder.0.join("中文 歌曲.MP3"), b"preview only").unwrap();
        fs::write(folder.0.join("子目录").join("同名.flac"), b"123").unwrap();
        fs::write(folder.0.join("notes.txt"), b"notes").unwrap();
        let result = preview(&folder.0, true).unwrap();
        assert_eq!(result.candidates.len(), 2);
        assert_eq!(result.progress.files_visited, 3);
        assert_eq!(result.progress.directories_visited, 2);
        assert!(!result.persisted);
        let chinese = result
            .candidates
            .iter()
            .find(|c| c.title == "中文 歌曲")
            .unwrap();
        assert_eq!(chinese.file_size, 12);
        assert!(chinese.metadata_pending);
        assert_eq!(chinese.canonical_path, chinese.path_key);
        assert!(chinese.mtime > 0);
        assert_eq!(preview(&folder.0, false).unwrap().candidates.len(), 1);
    }

    #[test]
    fn repeated_scan_has_stable_keys_and_distinct_same_names() {
        let folder = Folder::new();
        fs::create_dir(folder.0.join("sub")).unwrap();
        fs::write(folder.0.join("song.wav"), b"a").unwrap();
        fs::write(folder.0.join("sub/song.wav"), b"b").unwrap();
        let first = preview(&folder.0, true).unwrap();
        let second = preview(&folder.0.join("sub/.."), true).unwrap();
        assert_eq!(first.path_key, second.path_key);
        let keys: Vec<_> = first.candidates.iter().map(|c| &c.path_key).collect();
        assert_eq!(
            keys,
            second
                .candidates
                .iter()
                .map(|c| &c.path_key)
                .collect::<Vec<_>>()
        );
        assert_ne!(keys[0], keys[1]);
    }

    #[test]
    fn empty_directory_is_success_and_invalid_roots_fail() {
        let folder = Folder::new();
        assert!(preview(&folder.0, true).unwrap().candidates.is_empty());
        assert!(preview(Path::new("relative"), true)
            .err()
            .unwrap()
            .starts_with("[invalid_response]"));
        assert!(preview(&folder.0.join("missing"), true)
            .err()
            .unwrap()
            .starts_with("[file_missing]"));
        fs::write(folder.0.join("file.mp3"), b"a").unwrap();
        assert!(preview(&folder.0.join("file.mp3"), true).is_err());
    }

    #[test]
    fn cancellation_before_and_during_scan_never_returns_partial_success() {
        let folder = Folder::new();
        let cancelled = AtomicBool::new(true);
        assert!(
            scan_folder(&folder.0, true, &cancelled, ScanLimits::default(), |_| Ok(
                ()
            ))
            .is_err()
        );
        cancelled.store(false, Ordering::Release);
        for index in 0..40 {
            fs::write(folder.0.join(format!("{index}.wav")), b"a").unwrap();
        }
        let mut reached = false;
        let result = scan_folder(
            &folder.0,
            true,
            &cancelled,
            ScanLimits::default(),
            |progress| {
                if progress.audio_candidates >= 32 {
                    reached = true;
                    cancelled.store(true, Ordering::Release);
                }
                Ok(())
            },
        );
        assert!(reached);
        assert!(result.err().unwrap().starts_with("[cancelled]"));
        assert_eq!(fs::read_dir(&folder.0).unwrap().count(), 40);
    }

    #[test]
    fn scan_failure_and_limits_do_not_return_partial_results() {
        let folder = Folder::new();
        fs::write(folder.0.join("song.wav"), b"a").unwrap();
        let result = scan_folder(
            &folder.0,
            true,
            &AtomicBool::new(false),
            ScanLimits {
                entries: 100,
                candidates: 0,
            },
            |_| Ok(()),
        );
        assert!(result.err().unwrap().starts_with("[storage]"));
        let result = scan_folder(
            &folder.0,
            true,
            &AtomicBool::new(false),
            ScanLimits {
                entries: 0,
                candidates: 100,
            },
            |_| Ok(()),
        );
        assert!(result.is_err());
        let result = scan_folder(
            &folder.0,
            true,
            &AtomicBool::new(false),
            ScanLimits::default(),
            |_| {
                fs::remove_file(folder.0.join("song.wav")).unwrap();
                fs::remove_dir(&folder.0).unwrap();
                Ok(())
            },
        );
        assert!(result.err().unwrap().starts_with("[file_missing]"));
        fs::create_dir(&folder.0).unwrap();
    }

    #[test]
    fn progress_delivery_failure_is_visible() {
        let folder = Folder::new();
        assert_eq!(
            scan_folder(
                &folder.0,
                true,
                &AtomicBool::new(false),
                ScanLimits::default(),
                |_| Err("[service] test".into())
            )
            .err()
            .unwrap(),
            "[service] test"
        );
    }

    #[cfg(windows)]
    #[test]
    fn windows_path_case_aliases_use_the_os_final_path() {
        let folder = Folder::new();
        fs::write(folder.0.join("MixedCase.MP3"), b"a").unwrap();
        let path = folder.0.join("MixedCase.MP3");
        let alias = folder.0.join("mixedcase.mp3");
        assert_eq!(canonical(&path).unwrap().1, canonical(&alias).unwrap().1);
    }

    #[cfg(windows)]
    #[test]
    fn windows_directory_junctions_are_not_followed() {
        let outside = Folder::new();
        let folder = Folder::new();
        fs::write(outside.0.join("external.wav"), b"a").unwrap();
        let junction = folder.0.join("junction");
        let output = std::process::Command::new("cmd.exe")
            .args(["/D", "/C", "mklink", "/J"])
            .arg(&junction)
            .arg(&outside.0)
            .output()
            .unwrap();
        assert!(
            output.status.success(),
            "junction creation failed: {output:?}"
        );
        let result = preview(&folder.0, true).unwrap();
        assert!(result.candidates.is_empty());
        assert_eq!(result.progress.symlinks_skipped, 1);
        assert_eq!(fs::read(outside.0.join("external.wav")).unwrap(), b"a");
        fs::remove_dir(junction).unwrap();
    }
}
