use std::{
    fs::{self, OpenOptions},
    io::{ErrorKind, Write},
    path::Path,
    sync::atomic::{AtomicU64, Ordering},
};

static NEXT_TEMP: AtomicU64 = AtomicU64::new(0);

pub fn read_optional(path: &Path) -> Result<Option<String>, String> {
    match fs::read_to_string(path) {
        Ok(text) => Ok(Some(text)),
        Err(error) if error.kind() == ErrorKind::NotFound => Ok(None),
        Err(error) => Err(format!("读取文件失败: {error}")),
    }
}

pub fn atomic_write(path: &Path, content: &[u8]) -> Result<(), String> {
    let parent = path
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or(Path::new("."));
    let name = path.file_name().ok_or("无效的文件路径")?.to_string_lossy();
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_err(|e| e.to_string())?
        .as_nanos();
    let temp = parent.join(format!(
        ".{name}.{}.{}.{}.tmp",
        std::process::id(),
        stamp,
        NEXT_TEMP.fetch_add(1, Ordering::Relaxed)
    ));
    let mut file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&temp)
        .map_err(|e| format!("创建临时文件失败: {e}"))?;
    let result = (|| {
        file.write_all(content)?;
        file.sync_all()?;
        drop(file);
        fs::rename(&temp, path)
    })();
    if let Err(error) = result {
        match fs::remove_file(&temp) {
            Ok(()) => {}
            Err(cleanup) if cleanup.kind() == ErrorKind::NotFound => {}
            Err(cleanup) => return Err(format!("保存失败: {error}; 清理临时文件失败: {cleanup}")),
        }
        return Err(format!("保存失败: {error}"));
    }
    Ok(())
}

#[tauri::command]
pub fn read_file(path: String) -> Result<String, String> {
    std::fs::read_to_string(&path).map_err(|e| format!("读取失败: {}", e))
}

#[tauri::command]
pub fn write_file(
    path: String,
    content: String,
    expected_content: Option<String>,
) -> Result<(), String> {
    static WRITES: std::sync::Mutex<()> = std::sync::Mutex::new(());
    let _guard = WRITES.lock().map_err(|_| "文件写入状态不可用")?;
    if let Some(expected) = expected_content {
        let actual = fs::read_to_string(&path).map_err(|e| format!("无法校验当前文件：{e}"))?;
        if actual != expected {
            return Err("文件已被其他程序修改，请重新读取后再操作".into());
        }
    }
    atomic_write(Path::new(&path), content.as_bytes())
}

#[tauri::command]
pub fn default_task_file() -> String {
    let candidates = [
        "WORKBENCH_ROOT/个人工作台-实施需求.md",
        "WORKBENCH_ROOT/个人工作台.txt",
    ];
    for c in candidates {
        if Path::new(c).exists() {
            return c.to_string();
        }
    }
    String::new()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn stale_task_content_does_not_overwrite_external_edits() {
        let path = std::env::temp_dir().join(format!("wb-task-{}.md", uuid::Uuid::new_v4()));
        fs::write(&path, "external edit").unwrap();
        let result = write_file(
            path.to_string_lossy().into(),
            "new".into(),
            Some("old".into()),
        );
        assert!(result.is_err());
        assert_eq!(fs::read_to_string(&path).unwrap(), "external edit");
        write_file(
            path.to_string_lossy().into(),
            "committed".into(),
            Some("external edit".into()),
        )
        .unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), "committed");
        fs::remove_file(path).unwrap();
    }
}
