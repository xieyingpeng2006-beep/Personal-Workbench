use crate::files::atomic_write;
use std::{fs, path::Path};

/// 每日快照：写入 JSON 快照到应用数据目录 snapshots/，保留最近 7 份。
#[tauri::command]
pub fn save_snapshot(app: tauri::AppHandle, date: String, json: String) -> Result<String, String> {
    use tauri::Manager;
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join("snapshots");
    save_snapshot_in(&dir, &date, &json)
}

pub fn valid_date(date: &str) -> bool {
    let bytes = date.as_bytes();
    if bytes.len() != 10
        || bytes[4] != b'-'
        || bytes[7] != b'-'
        || bytes
            .iter()
            .enumerate()
            .any(|(i, b)| i != 4 && i != 7 && !b.is_ascii_digit())
    {
        return false;
    }
    let year: u32 = date[..4].parse().unwrap_or(0);
    let month: u32 = date[5..7].parse().unwrap_or(0);
    let day: u32 = date[8..].parse().unwrap_or(0);
    let max = match month {
        2 if year.is_multiple_of(4) && (!year.is_multiple_of(100) || year.is_multiple_of(400)) => {
            29
        }
        2 => 28,
        4 | 6 | 9 | 11 => 30,
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        _ => 0,
    };
    year > 0 && day > 0 && day <= max
}

pub fn save_snapshot_in(dir: &Path, date: &str, json: &str) -> Result<String, String> {
    if !valid_date(date) {
        return Err("快照日期必须是有效的 YYYY-MM-DD 日期".into());
    }
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let path = dir.join(format!("snapshot-{date}.json"));
    atomic_write(&path, json.as_bytes())?;
    let mut files = Vec::new();
    for entry in fs::read_dir(dir).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        let name = entry.file_name().to_string_lossy().to_string();
        let Some(date) = name
            .strip_prefix("snapshot-")
            .and_then(|v| v.strip_suffix(".json"))
        else {
            continue;
        };
        if valid_date(date) && entry.file_type().map_err(|e| e.to_string())?.is_file() {
            files.push(entry.path());
        }
    }
    files.sort();
    for old in files.iter().take(files.len().saturating_sub(7)) {
        fs::remove_file(old).map_err(|e| format!("快照已保存，但旧快照清理失败: {e}"))?;
    }
    Ok(path.to_string_lossy().to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::files::{atomic_write, read_optional};
    use std::sync::atomic::{AtomicU64, Ordering};
    static NEXT_TEMP: AtomicU64 = AtomicU64::new(0);
    #[test]
    fn validates_dates_and_rejects_path_traversal() {
        for date in ["../../x", "2026-1-01", "2026-02-29", "2026-13-01"] {
            assert!(!valid_date(date));
        }
        assert!(valid_date("2024-02-29"));
    }
    #[test]
    fn preserves_old_content_on_failed_replace_and_rotates_only_snapshots() {
        let dir = std::env::temp_dir().join(format!(
            "wb-files-test-{}-{}",
            std::process::id(),
            NEXT_TEMP.fetch_add(1, Ordering::Relaxed)
        ));
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("record");
        atomic_write(&path, b"old").unwrap();
        atomic_write(&path, b"new").unwrap();
        assert_eq!(fs::read(&path).unwrap(), b"new");
        #[cfg(windows)]
        {
            let original_permissions = fs::metadata(&path).unwrap().permissions();
            let mut readonly = original_permissions.clone();
            readonly.set_readonly(true);
            fs::set_permissions(&path, readonly).unwrap();
            assert!(atomic_write(&path, b"failed replacement").is_err());
            assert_eq!(fs::read(&path).unwrap(), b"new");
            fs::set_permissions(&path, original_permissions).unwrap();
        }
        let invalid = dir.join("folder");
        fs::create_dir(&invalid).unwrap();
        assert!(atomic_write(&invalid, b"bad").is_err());
        assert!(invalid.is_dir());
        assert!(fs::read_dir(&dir).unwrap().all(|entry| !entry
            .unwrap()
            .file_name()
            .to_string_lossy()
            .ends_with(".tmp")));
        assert_eq!(read_optional(&dir.join("missing")).unwrap(), None);
        assert!(read_optional(&invalid).is_err());
        fs::write(dir.join("snapshot-not-a-date.json"), "keep").unwrap();
        for day in 1..=9 {
            save_snapshot_in(&dir, &format!("2026-10-{day:02}"), "{}").unwrap();
        }
        assert!(!dir.join("snapshot-2026-10-01.json").exists());
        assert!(dir.join("snapshot-2026-10-09.json").exists());
        assert!(dir.join("snapshot-not-a-date.json").exists());
        fs::remove_dir_all(dir).unwrap();
    }
}
