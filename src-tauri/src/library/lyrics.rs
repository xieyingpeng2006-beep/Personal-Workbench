//! Shared, directory-bounded LRC lookup for indexing and playback reads.
use super::scan::{canonical, io_error, is_link};
use std::{
    collections::HashMap,
    fs,
    path::{Path, PathBuf},
};

#[derive(Default)]
pub(super) struct SiblingLyrics(HashMap<String, Vec<PathBuf>>);
impl SiblingLyrics {
    pub fn add(&mut self, path: PathBuf) {
        if is_lrc(&path) {
            if let Some(stem) = path.file_stem().and_then(|s| s.to_str()) {
                self.0
                    .entry(stem.to_ascii_lowercase())
                    .or_default()
                    .push(path);
            }
        }
    }
    pub fn read(directory: &Path) -> Result<Self, String> {
        let mut index = Self::default();
        for (count, entry) in fs::read_dir(directory).map_err(io_error)?.enumerate() {
            if count >= 200_000 {
                return Err("[storage] 歌词目录条目数量超限".into());
            }
            index.add(entry.map_err(io_error)?.path());
        }
        Ok(index)
    }
    pub fn find(&self, audio: &Path) -> Result<Option<String>, String> {
        let stem = audio
            .file_stem()
            .and_then(|s| s.to_str())
            .ok_or("[unsupported] 音频文件名不能转换为 UTF-8")?;
        let Some(paths) = self.0.get(&stem.to_ascii_lowercase()) else {
            return Ok(None);
        };
        if paths.len() != 1 {
            return Err(
                "[invalid_response] 存在多个同名 LRC 文件，请保留一个明确的歌词文件".into(),
            );
        }
        let path = &paths[0];
        validate_hint(audio, path)?;
        let metadata = fs::symlink_metadata(path).map_err(io_error)?;
        if is_link(&metadata) || !metadata.is_file() {
            return Err("[permission] 同名歌词必须是普通文件，不能是链接".into());
        }
        let (resolved, text) = canonical(path)?;
        validate_hint(audio, &resolved)?;
        Ok(Some(text))
    }
}

fn is_lrc(path: &Path) -> bool {
    path.extension()
        .is_some_and(|ext| ext.eq_ignore_ascii_case("lrc"))
}
pub(super) fn validate_hint(audio: &Path, lyric: &Path) -> Result<(), String> {
    let same_stem = audio
        .file_stem()
        .and_then(|s| s.to_str())
        .zip(lyric.file_stem().and_then(|s| s.to_str()))
        .is_some_and(|(a, b)| a.eq_ignore_ascii_case(b));
    // Case folding applies to the LRC filename match only, never path_key or
    // the parent directory authorization boundary.
    if audio.parent() != lyric.parent() || !same_stem || !is_lrc(lyric) {
        return Err("[permission] 歌词路径不是同目录同名 LRC 文件".into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::library::test_support::{wav, Folder};

    #[test]
    fn mixed_case_chinese_and_spaces_are_matched_without_folding_directory_keys() {
        let folder = Folder::new();
        wav(&folder.0.join("中文 Track 01.wav"));
        fs::write(folder.0.join("中文 tRACK 01.LrC"), "[00:00]歌词").unwrap();
        let (audio, _) = canonical(&folder.0.join("中文 Track 01.wav")).unwrap();
        let result = SiblingLyrics::read(audio.parent().unwrap())
            .unwrap()
            .find(&audio)
            .unwrap()
            .unwrap();
        assert!(result.ends_with("中文 tRACK 01.LrC"));
        assert_eq!(Path::new(&result).parent(), audio.parent());
        assert!(validate_hint(
            &audio,
            &audio.parent().unwrap().join("outside/中文 tRACK 01.LrC")
        )
        .is_err());
    }

    #[test]
    fn duplicate_candidates_are_rejected_independently_of_enumeration_order() {
        let audio = Path::new("/music/Song.wav");
        let mut index = SiblingLyrics::default();
        index.add(PathBuf::from("/music/song.LrC"));
        index.add(PathBuf::from("/music/Song.lrc"));
        assert!(index
            .find(audio)
            .unwrap_err()
            .starts_with("[invalid_response]"));
    }

    #[test]
    fn same_named_directory_wrong_stem_extension_and_outside_paths_are_rejected() {
        let folder = Folder::new();
        wav(&folder.0.join("song.wav"));
        fs::create_dir(folder.0.join("song.lrc")).unwrap();
        let (audio, _) = canonical(&folder.0.join("song.wav")).unwrap();
        let index = SiblingLyrics::read(audio.parent().unwrap()).unwrap();
        assert!(index.find(&audio).unwrap_err().starts_with("[permission]"));
        for path in [
            audio.with_extension("txt"),
            audio.with_file_name("other.lrc"),
            audio.parent().unwrap().join("outside/song.lrc"),
        ] {
            assert!(validate_hint(&audio, &path).is_err());
        }
    }

    #[cfg(windows)]
    #[test]
    fn same_named_junction_cannot_authorize_lyrics_outside_the_audio_directory() {
        let folder = Folder::new();
        let outside = Folder::new();
        wav(&folder.0.join("song.wav"));
        let junction = folder.0.join("song.LrC");
        let result = std::process::Command::new("cmd")
            .args(["/C", "mklink", "/J"])
            .arg(&junction)
            .arg(&outside.0)
            .output()
            .unwrap();
        assert!(result.status.success());
        let (audio, _) = canonical(&folder.0.join("song.wav")).unwrap();
        let result = SiblingLyrics::read(audio.parent().unwrap())
            .unwrap()
            .find(&audio);
        // Remove only the test-created junction, never its destination.
        fs::remove_dir(&junction).unwrap();
        assert!(result.unwrap_err().starts_with("[permission]"));
    }
}
