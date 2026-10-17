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
        self.find_with_title(audio, None)
    }
    pub fn find_with_title(
        &self,
        audio: &Path,
        title: Option<&str>,
    ) -> Result<Option<String>, String> {
        let stem = audio
            .file_stem()
            .and_then(|s| s.to_str())
            .ok_or("[unsupported] 音频文件名不能转换为 UTF-8")?;
        let mut best = 0;
        let mut paths = Vec::new();
        for (name, candidates) in &self.0 {
            let rank = score(stem, name).max(title.map_or(0, |title| title_score(title, name)));
            if rank > best {
                best = rank;
                paths.clear();
            }
            if rank > 0 && rank == best {
                paths.extend(candidates);
            }
        }
        if paths.is_empty() {
            return Ok(None);
        }
        if paths.len() != 1 {
            return Err(
                "[invalid_response] 存在多个匹配的 LRC 文件，请将需要的歌词改为与音频同名".into(),
            );
        }
        let path = &paths[0];
        validate_sibling(audio, path)?;
        let metadata = fs::symlink_metadata(path).map_err(io_error)?;
        if is_link(&metadata) || !metadata.is_file() {
            return Err("[permission] 同名歌词必须是普通文件，不能是链接".into());
        }
        let (resolved, text) = canonical(path)?;
        validate_sibling(audio, &resolved)?;
        Ok(Some(text))
    }
}

fn is_lrc(path: &Path) -> bool {
    path.extension()
        .is_some_and(|ext| ext.eq_ignore_ascii_case("lrc"))
}
fn normalized(value: &str) -> String {
    value
        .chars()
        .filter(|c| c.is_alphanumeric())
        .flat_map(char::to_lowercase)
        .collect()
}
fn score(audio: &str, lyric: &str) -> u8 {
    if audio.eq_ignore_ascii_case(lyric) {
        return 100;
    }
    let full = normalized(audio);
    let candidate = normalized(lyric);
    if full.is_empty() || candidate.is_empty() {
        return 0;
    }
    if full == candidate {
        return 90;
    }
    let parts = |value: &str| {
        value
            .split(['-', '–', '—'])
            .map(normalized)
            .collect::<Vec<_>>()
    };
    let audio_parts = parts(audio);
    let lyric_parts = parts(lyric);
    // Downloads can reverse artist/title order. Compare both components so
    // sharing an artist alone can never associate two different songs.
    if audio_parts.len() == 2 && lyric_parts.len() == 2 {
        return if !audio_parts.iter().any(String::is_empty)
            && audio_parts[0] == lyric_parts[1]
            && audio_parts[1] == lyric_parts[0]
        {
            88
        } else {
            0
        };
    }
    // With a title-only sidecar, also accept the conventional artist - title.
    let title = normalized(audio.rsplit(['-', '–', '—']).next().unwrap_or(audio));
    let other_title = normalized(lyric.rsplit(['-', '–', '—']).next().unwrap_or(lyric));
    if title.chars().count() < 3 {
        return 0;
    }
    if title == other_title {
        return 80;
    }
    // Repeated titles such as 想见你 -> 想见你想见你想见你 are deliberately
    // accepted; arbitrary substring matches (including different versions) are not.
    let repeated = |short: &str, long: &str| {
        short.chars().count() >= 3
            && long.len() > short.len()
            && long.len().is_multiple_of(short.len())
            && short.repeat(long.len() / short.len()) == long
    };
    if repeated(&title, &other_title) || repeated(&other_title, &title) {
        70
    } else {
        0
    }
}
fn title_score(title: &str, lyric: &str) -> u8 {
    let rank = score(title, lyric).min(85);
    let title = normalized(title);
    // Metadata disambiguates title - artist sidecars even when the audio
    // filename is unrelated. Never strip version text from the actual title.
    if title.chars().count() >= 3
        && lyric.split(['-', '–', '—']).count() == 2
        && lyric
            .split(['-', '–', '—'])
            .any(|part| normalized(part) == title)
    {
        rank.max(80)
    } else {
        rank
    }
}
fn validate_sibling(audio: &Path, lyric: &Path) -> Result<(), String> {
    // Case folding applies to the LRC filename match only, never path_key or
    // the parent directory authorization boundary.
    if audio.parent() != lyric.parent() || !is_lrc(lyric) {
        return Err("[permission] 歌词路径不是同目录 LRC 文件".into());
    }
    Ok(())
}

#[cfg(test)]
fn validate_hint(audio: &Path, lyric: &Path) -> Result<(), String> {
    validate_sibling(audio, lyric)?;
    if score(
        &audio.file_stem().unwrap().to_string_lossy(),
        &lyric.file_stem().unwrap().to_string_lossy(),
    ) == 0
    {
        return Err("[permission] 歌词文件名不匹配".into());
    }
    Ok(())
}

pub(super) fn embedded(audio: &Path) -> Result<Option<String>, String> {
    use lofty::{config::ParseOptions, file::TaggedFileExt, probe::Probe, tag::ItemKey};
    let path = match super::asset::readable(&audio.to_string_lossy()) {
        Ok(path) => path,
        Err(error) if error.starts_with("[file_missing]") => return Ok(None),
        Err(error) => return Err(error),
    };
    let tagged = Probe::open(path)
        .and_then(|p| p.options(ParseOptions::new().read_cover_art(false)).read())
        .map_err(|_| "[invalid_response] 无法读取音频内嵌歌词标签".to_string())?;
    for text in tagged.tags().iter().flat_map(|tag| {
        tag.get_strings(ItemKey::Lyrics)
            .chain(tag.get_strings(ItemKey::UnsyncLyrics))
    }) {
        if text.len() > 1024 * 1024 {
            return Err("[unsupported] 内嵌歌词超过 1 MiB".into());
        }
        if !text.trim().is_empty() {
            return Ok(Some(text.trim_start_matches('\u{feff}').to_string()));
        }
    }
    Ok(None)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::library::test_support::{wav, Folder};

    #[test]
    fn reversed_artist_title_matches_without_matching_other_songs_by_artist() {
        assert_eq!(
            score("八三夭 - 想见你想见你想见你", "想见你想见你想见你 - 八三夭"),
            88
        );
        assert_eq!(score("想见你想见你想见你 - 八三夭", "别的歌曲 - 八三夭"), 0);
        assert_eq!(score("八三夭 - 想见你想见你想见你", "别的歌曲 - 八三夭"), 0);
        assert_eq!(
            title_score("想见你想见你想见你", "想见你想见你想见你 - 八三夭"),
            80
        );
        assert_eq!(
            title_score("想见你想见你想见你", "想见你想见你想见你 (现场版) - 八三夭"),
            0
        );
    }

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
