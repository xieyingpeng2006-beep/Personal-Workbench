use std::{
    fs::{self, OpenOptions},
    io::{ErrorKind, Write},
    path::Path,
    sync::atomic::{AtomicU64, Ordering},
};
use tauri::Manager;
use tauri_plugin_dialog::DialogExt;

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
pub async fn pick_task_file(webview: tauri::Webview) -> Result<Option<String>, String> {
    if webview.label() != "main" {
        return Err("只能从主窗口选择任务文件".into());
    }
    let picker = webview
        .app_handle()
        .dialog()
        .file()
        .set_parent(&webview.window())
        .set_title("选择任务计划文件")
        .add_filter("Markdown 或文本", &["md", "markdown", "txt"]);
    let selected = tauri::async_runtime::spawn_blocking(move || picker.blocking_pick_file())
        .await
        .map_err(|_| "任务文件选择器无法打开")?;
    selected
        .map(|file| {
            let path = file.into_path().map_err(|_| "无法读取所选文件")?;
            if !path.is_absolute() || !path.is_file() {
                return Err("所选任务文件已不可用".into());
            }
            path.into_os_string()
                .into_string()
                .map_err(|_| "任务文件路径格式无效".into())
        })
        .transpose()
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
