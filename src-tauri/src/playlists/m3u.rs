use super::{error, Entry, Song, MAX_TRACKS};
use std::{collections::HashMap, io::Read, path::Path};
pub(super) fn import_path(path: &Path) -> Result<std::path::PathBuf, String> {
    if !path.is_dir() {
        extension(path)?;
        return Ok(path.to_path_buf());
    }
    let mut found = None;
    for (count, entry) in std::fs::read_dir(path).map_err(error)?.enumerate() {
        if count >= 200_000 {
            return Err("[unsupported] 文件夹条目过多，请直接选择 M3U 文件".into());
        }
        let entry = entry.map_err(error)?;
        if entry.file_type().map_err(error)?.is_file() && extension(&entry.path()).is_ok() {
            if found.is_some() {
                return Err(
                    "[unsupported] 文件夹包含多个 M3U 文件，请使用“导入 M3U”选择一个文件".into(),
                );
            }
            found = Some(entry.path());
        }
    }
    found.ok_or_else(|| "[unavailable] 未找到 .m3u 文件，请检查文件夹".into())
}
fn extension(path: &Path) -> Result<String, String> {
    let ext = path
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    if !["m3u", "m3u8"].contains(&ext.as_str()) {
        return Err("[invalid_response] 请选择 .m3u 或 .m3u8 文件".into());
    }
    Ok(ext)
}
fn online(line: &str) -> Option<(String, String)> {
    let url = reqwest::Url::parse(line).ok()?;
    if !["http", "https"].contains(&url.scheme())
        || !url.username().is_empty()
        || url.password().is_some()
        || url.port().is_some()
    {
        return None;
    }
    if url.host_str() == Some("y.qq.com") {
        if let Some(id) = url.path().strip_prefix("/n/ryqq/songDetail/") {
            if !id.is_empty() && id.len() <= 64 && id.bytes().all(|b| b.is_ascii_alphanumeric()) {
                return Some(("qqmusic".into(), id.into()));
            }
        }
    }
    if url.host_str() == Some("www.kugou.com") {
        if url.path() == "/song/" {
            let mut query = url.clone();
            query.set_query(url.fragment());
            let fields: std::collections::HashMap<_, _> = query.query_pairs().collect();
            let id = fields.get("album_audio_id")?;
            let hash = fields.get("hash")?;
            if !id.is_empty()
                && id.len() <= 20
                && id.bytes().all(|b| b.is_ascii_digit())
                && hash.len() == 32
                && hash.bytes().all(|b| b.is_ascii_hexdigit())
            {
                return Some(("kugou".into(), format!("mix_{id}_{}", hash.to_uppercase())));
            }
            return None;
        }
        if let Some(id) = url
            .path()
            .strip_prefix("/mixsong/")
            .and_then(|p| p.strip_suffix(".html"))
        {
            if !id.is_empty() && id.len() <= 96 && id.bytes().all(|b| b.is_ascii_alphanumeric()) {
                return Some(("kugou".into(), id.into()));
            }
        }
    }
    let fragment = url.fragment().unwrap_or("");
    if url.host_str() == Some("music.163.com") {
        let id = if url.path() == "/song" {
            url.query_pairs()
                .find(|(key, _)| key == "id")
                .map(|(_, v)| v.into_owned())
        } else if url.path() == "/" && fragment.starts_with("/song?") {
            reqwest::Url::parse(&format!("https://music.163.com{fragment}"))
                .ok()?
                .query_pairs()
                .find(|(key, _)| key == "id")
                .map(|(_, v)| v.into_owned())
        } else {
            None
        }?;
        if !id.is_empty() && id.bytes().all(|c| c.is_ascii_digit()) && id.len() <= 24 {
            return Some(("netease".into(), id));
        }
    }
    None
}
pub(super) fn parse(
    text: &str,
    base: &Path,
    known: &HashMap<String, String>,
) -> Result<(Vec<Entry>, Vec<String>), String> {
    if text.len() > 4_194_304 || text.contains('\0') {
        return Err("[invalid_response] 歌单过大或包含无效字符".into());
    }
    let mut entries = Vec::new();
    let mut issues = Vec::new();
    let mut snapshot: Option<Song> = None;
    let mut label = String::new();
    let mut count = 0;
    for (index, raw) in text.trim_start_matches('\u{feff}').lines().enumerate() {
        let line = raw.trim();
        if line.is_empty() {
            continue;
        }
        if line.len() > 32768 {
            return Err("[invalid_response] 歌单单行过长".into());
        }
        if let Some(json) = line.strip_prefix("#WB-TRACK:") {
            snapshot = serde_json::from_str(json).ok();
            continue;
        }
        if let Some(info) = line.strip_prefix("#EXTINF:") {
            label = info
                .split_once(',')
                .map(|(_, v)| v.to_string())
                .unwrap_or_default();
            continue;
        }
        if line.starts_with('#') {
            continue;
        }
        count += 1;
        if count > MAX_TRACKS {
            return Err("[invalid_response] 歌单最多导入 10000 首".into());
        }
        let hint = snapshot.take();
        let title = std::mem::take(&mut label);
        if let Some((source, id)) = online(line) {
            let mut song = hint
                .filter(|song| song.source == source && song.id == id)
                .unwrap_or_else(|| Song {
                    source,
                    id,
                    name: if title.is_empty() {
                        "在线歌曲".into()
                    } else {
                        title
                    },
                    artist: String::new(),
                    album: String::new(),
                    duration_ms: 0,
                    pic: String::new(),
                });
            if song.validate().is_ok() {
                entries.push(Entry { song, path: None });
            } else {
                issues.push(format!("第 {} 行：失效，歌曲信息无效", index + 1));
            }
            continue;
        }
        let path = if line.starts_with("file:") {
            reqwest::Url::parse(line)
                .ok()
                .and_then(|url| url.to_file_path().ok())
        } else if line.contains("://") || line.starts_with("blob:") {
            None
        } else {
            let path = Path::new(line);
            Some(if path.is_absolute() {
                path.to_path_buf()
            } else {
                base.join(path)
            })
        };
        let found = path
            .and_then(|path| std::fs::canonicalize(path).ok())
            .and_then(|path| path.to_str().map(str::to_owned))
            .filter(|path| crate::library::asset::readable(path).is_ok());
        if let Some((path, id)) = found
            .as_ref()
            .and_then(|path| known.get(path).map(|id| (path, id)))
        {
            let song = Song {
                source: "local".into(),
                id: id.clone(),
                name: if title.is_empty() {
                    "本地歌曲".into()
                } else {
                    title
                },
                artist: String::new(),
                album: String::new(),
                duration_ms: 0,
                pic: String::new(),
            };
            entries.push(Entry {
                song,
                path: Some(path.clone()),
            });
        } else {
            issues.push(format!(
                "第 {} 行：失效，文件缺失、未在曲库或地址不受支持",
                index + 1
            ));
        }
    }
    Ok((entries, issues))
}
pub(super) fn read(
    path: &Path,
    known: &HashMap<String, String>,
) -> Result<(String, Vec<Entry>, Vec<String>), String> {
    let ext = extension(path)?;
    let metadata = std::fs::symlink_metadata(path).map_err(error)?;
    if !metadata.is_file() || metadata.len() > 4_194_304 {
        return Err("[invalid_response] 请选择不超过 4 MiB 的歌单文件".into());
    }
    let mut bytes = Vec::new();
    std::fs::File::open(path)
        .map_err(error)?
        .take(4_194_305)
        .read_to_end(&mut bytes)
        .map_err(error)?;
    if bytes.len() > 4_194_304 {
        return Err("[invalid_response] 歌单过大".into());
    }
    let text = if ext == "m3u8" {
        String::from_utf8(bytes).map_err(|_| "[invalid_response] M3U8 必须使用 UTF-8 编码")?
    } else {
        crate::library::decode_lyric(&bytes)?
    };
    let (entries, issues) = parse(&text, path.parent().unwrap_or(Path::new(".")), known)?;
    let title = path
        .file_stem()
        .and_then(|v| v.to_str())
        .unwrap_or("导入歌单")
        .chars()
        .take(100)
        .collect();
    Ok((title, entries, issues))
}
pub(super) fn render(entries: &[Entry]) -> Result<String, String> {
    let mut text = String::from("#EXTM3U\n");
    for entry in entries {
        let mut song = entry.song.clone();
        song.validate()?;
        let location = match song.source.as_str() {
            "local" => {
                let path = entry
                    .path
                    .as_deref()
                    .ok_or("[invalid_response] 本地歌曲路径缺失")?;
                if let Some(unc) = path.strip_prefix(r"\\?\UNC\") {
                    format!(r"\\{unc}")
                } else {
                    path.strip_prefix(r"\\?\").unwrap_or(path).to_string()
                }
            }
            "netease" => format!("https://music.163.com/#/song?id={}", song.id),
            "kugou" => match song.id.strip_prefix("mix_").and_then(|s| s.split_once('_')) {
                Some((id, hash)) => {
                    format!("https://www.kugou.com/song/#hash={hash}&album_audio_id={id}")
                }
                None => format!("https://www.kugou.com/mixsong/{}.html", song.id),
            },
            "qqmusic" => format!("https://y.qq.com/n/ryqq/songDetail/{}", song.id),
            // QQ M3U links are a later stage; newly persisted QQ rows must not panic.
            _ => return Err("[unsupported] 该音源不支持 M3U 导出".into()),
        };
        if location.contains(['\r', '\n']) {
            return Err("[invalid_response] 歌曲路径包含换行".into());
        }
        if song.source != "local" && online(&location).is_none() {
            return Err("[invalid_response] 在线歌曲标识不能导出为稳定链接".into());
        }
        text.push_str(&format!(
            "#EXTINF:{},{} - {}\n#WB-TRACK:{}\n{}\n",
            song.duration_ms / 1000,
            song.artist,
            song.name,
            serde_json::to_string(&song).map_err(error)?,
            location
        ));
    }
    if text.len() > 4_194_304 {
        return Err("[invalid_response] 导出的歌单超过 4 MiB".into());
    }
    Ok(text)
}
pub(super) fn write(path: &Path, entries: &[Entry]) -> Result<(), String> {
    extension(path)?;
    let text = render(entries)?;
    crate::files::atomic_write(path, text.as_bytes())
}
