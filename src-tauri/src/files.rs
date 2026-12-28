use std::{
    fs::{self, OpenOptions},
    io::{ErrorKind, Read, Write},
    path::{Path, PathBuf},
    sync::atomic::{AtomicU64, Ordering},
};
use tauri::Manager;
use tauri_plugin_dialog::DialogExt;

static NEXT_TEMP: AtomicU64 = AtomicU64::new(0);
const TASK_FILE_LIMIT: u64 = 4 * 1024 * 1024;
const TASK_ALLOWLIST_FILE: &str = "task-files-allowlist.json";

#[cfg(target_os = "windows")]
fn is_local_drive_path(path: &Path) -> bool {
    use std::path::{Component, Prefix};
    path.is_absolute()
        && matches!(
            path.components().next(),
            Some(Component::Prefix(prefix)) if matches!(prefix.kind(), Prefix::Disk(_))
        )
}

#[cfg(not(target_os = "windows"))]
fn is_local_drive_path(path: &Path) -> bool {
    path.is_absolute()
}

fn validate_task_path(raw: &str) -> Result<PathBuf, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.chars().any(char::is_control) {
        return Err("任务文件路径无效".into());
    }
    let path = Path::new(trimmed);
    if !is_local_drive_path(path) {
        return Err("仅支持本机磁盘上的绝对任务文件路径".into());
    }
    let ext = path
        .extension()
        .and_then(|v| v.to_str())
        .unwrap_or_default();
    if !["md", "markdown", "txt"]
        .iter()
        .any(|allowed| ext.eq_ignore_ascii_case(allowed))
    {
        return Err("任务文件仅支持 .md、.markdown 或 .txt".into());
    }
    let meta = fs::symlink_metadata(path).map_err(|e| format!("无法访问任务文件: {e}"))?;
    if meta.file_type().is_symlink() || !meta.is_file() {
        return Err("任务文件不能是符号链接或目录".into());
    }
    if meta.len() > TASK_FILE_LIMIT {
        return Err("任务文件超过 4 MiB 上限".into());
    }
    #[cfg(target_os = "windows")]
    let canonical = dunce::canonicalize(path).map_err(|e| format!("无法解析任务文件路径: {e}"))?;
    #[cfg(not(target_os = "windows"))]
    let canonical = fs::canonicalize(path).map_err(|e| format!("无法解析任务文件路径: {e}"))?;
    if !is_local_drive_path(&canonical) {
        return Err("仅支持本机磁盘上的任务文件".into());
    }
    let canon_meta = fs::symlink_metadata(&canonical).map_err(|e| format!("无法校验任务文件: {e}"))?;
    if canon_meta.file_type().is_symlink() || !canon_meta.is_file() {
        return Err("任务文件不能是符号链接或非常规文件".into());
    }
    let canon_ext = canonical
        .extension()
        .and_then(|v| v.to_str())
        .unwrap_or_default();
    if !["md", "markdown", "txt"]
        .iter()
        .any(|allowed| canon_ext.eq_ignore_ascii_case(allowed))
    {
        return Err("任务文件仅支持 .md、.markdown 或 .txt".into());
    }
    if canon_meta.len() > TASK_FILE_LIMIT {
        return Err("任务文件超过 4 MiB 上限".into());
    }
    Ok(canonical)
}

fn task_allowlist_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_config_dir()
        .map_err(|e| format!("配置目录不可用: {e}"))?;
    fs::create_dir_all(&dir).map_err(|e| format!("无法创建配置目录: {e}"))?;
    Ok(dir.join(TASK_ALLOWLIST_FILE))
}

fn read_task_allowlist(path: &Path) -> Vec<String> {
    read_optional(path)
        .ok()
        .flatten()
        .and_then(|raw| serde_json::from_str::<Vec<String>>(&raw).ok())
        .unwrap_or_default()
}

fn register_task_file(app: &tauri::AppHandle, canonical: &Path) -> Result<(), String> {
    let list_path = task_allowlist_path(app)?;
    let entry = canonical
        .to_str()
        .ok_or("任务文件路径格式无效")?
        .to_string();
    let mut items = read_task_allowlist(&list_path);
    if !items.iter().any(|existing| {
        #[cfg(target_os = "windows")]
        {
            existing.eq_ignore_ascii_case(&entry)
        }
        #[cfg(not(target_os = "windows"))]
        {
            existing == &entry
        }
    }) {
        items.push(entry);
        let bytes = serde_json::to_vec(&items).map_err(|_| "任务文件白名单编码失败")?;
        atomic_write(&list_path, &bytes)?;
    }
    Ok(())
}

fn is_allowlisted_task_file(app: &tauri::AppHandle, canonical: &Path) -> bool {
    let Ok(list_path) = task_allowlist_path(app) else {
        return false;
    };
    let Some(target) = canonical.to_str() else {
        return false;
    };
    read_task_allowlist(&list_path).iter().any(|existing| {
        #[cfg(target_os = "windows")]
        {
            existing.eq_ignore_ascii_case(target)
        }
        #[cfg(not(target_os = "windows"))]
        {
            existing == target
        }
    })
}

async fn ensure_authorized_task_file(webview: &tauri::Webview, raw: &str) -> Result<PathBuf, String> {
    if webview.label() != "main" {
        return Err("只能从主窗口访问任务文件".into());
    }
    let canonical = validate_task_path(raw)?;
    let app = webview.app_handle();
    if is_allowlisted_task_file(app, &canonical) {
        return Ok(canonical);
    }
    // 兼容升级前已在数据库 meta.task_file_path 中保存的历史任务文件。
    if let Ok(pool) = crate::persistence::database_pool(&app.state::<tauri_plugin_sql::DbInstances>()).await {
        if let Ok(Some(saved)) =
            sqlx::query_scalar::<_, String>("SELECT value FROM meta WHERE key='task_file_path'")
                .fetch_optional(&pool)
                .await
        {
            if let Ok(saved_canon) = validate_task_path(&saved) {
                let matched = {
                    #[cfg(target_os = "windows")]
                    {
                        saved_canon
                            .to_string_lossy()
                            .eq_ignore_ascii_case(&canonical.to_string_lossy())
                    }
                    #[cfg(not(target_os = "windows"))]
                    {
                        saved_canon == canonical
                    }
                };
                if matched {
                    let _ = register_task_file(app, &canonical);
                    return Ok(canonical);
                }
            }
        }
    }
    Err("该任务文件尚未经主窗口授权，请重新选择文件".into())
}

fn read_task_file_checked(path: &Path) -> Result<String, String> {
    let mut file = fs::File::open(path).map_err(|e| format!("读取失败: {e}"))?;
    let mut buf = Vec::new();
    (&mut file)
        .take(TASK_FILE_LIMIT + 1)
        .read_to_end(&mut buf)
        .map_err(|e| format!("读取失败: {e}"))?;
    if buf.len() as u64 > TASK_FILE_LIMIT {
        return Err("任务文件超过 4 MiB 上限".into());
    }
    String::from_utf8(buf).map_err(|_| "任务文件不是有效的 UTF-8 文本".into())
}

fn write_task_file_checked(
    path: &Path,
    content: &str,
    expected_content: Option<&str>,
) -> Result<(), String> {
    if content.len() as u64 > TASK_FILE_LIMIT {
        return Err("任务文件内容超过 4 MiB 上限".into());
    }
    static WRITES: std::sync::Mutex<()> = std::sync::Mutex::new(());
    let _guard = WRITES.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(expected) = expected_content {
        let actual = read_task_file_checked(path).map_err(|e| format!("无法校验当前文件：{e}"))?;
        if actual != expected {
            return Err("文件已被其他程序修改，请重新读取后再操作".into());
        }
    }
    atomic_write(path, content.as_bytes())
}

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
pub async fn read_file(webview: tauri::Webview, path: String) -> Result<String, String> {
    let canonical = ensure_authorized_task_file(&webview, &path).await?;
    tauri::async_runtime::spawn_blocking(move || read_task_file_checked(&canonical))
        .await
        .map_err(|_| "任务文件读取中断".to_string())?
}

#[tauri::command]
pub async fn write_file(
    webview: tauri::Webview,
    path: String,
    content: String,
    expected_content: Option<String>,
) -> Result<(), String> {
    let canonical = ensure_authorized_task_file(&webview, &path).await?;
    tauri::async_runtime::spawn_blocking(move || {
        write_task_file_checked(&canonical, &content, expected_content.as_deref())
    })
    .await
    .map_err(|_| "任务文件保存中断".to_string())?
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
            let raw = path
                .into_os_string()
                .into_string()
                .map_err(|_| "任务文件路径格式无效".to_string())?;
            let canonical = validate_task_path(&raw)?;
            register_task_file(webview.app_handle(), &canonical)?;
            canonical
                .into_os_string()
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
        let canonical = validate_task_path(&path.to_string_lossy()).unwrap();
        let result = write_task_file_checked(&canonical, "new", Some("old"));
        assert!(result.is_err());
        assert_eq!(fs::read_to_string(&path).unwrap(), "external edit");
        write_task_file_checked(&canonical, "committed", Some("external edit")).unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), "committed");
        fs::remove_file(path).unwrap();
    }

    #[test]
    fn task_file_validation_rejects_bad_extensions_oversized_and_unc() {
        let exe = std::env::temp_dir().join(format!("wb-task-{}.exe", uuid::Uuid::new_v4()));
        fs::write(&exe, b"MZ").unwrap();
        assert!(validate_task_path(&exe.to_string_lossy()).is_err());
        fs::remove_file(exe).unwrap();

        let big = std::env::temp_dir().join(format!("wb-task-big-{}.md", uuid::Uuid::new_v4()));
        fs::write(&big, vec![b'a'; TASK_FILE_LIMIT as usize + 1]).unwrap();
        assert!(validate_task_path(&big.to_string_lossy()).is_err());
        fs::remove_file(big).unwrap();

        #[cfg(target_os = "windows")]
        {
            assert!(validate_task_path(r"\\attacker\share\task.md").is_err());
            assert!(validate_task_path(r"\\?\UNC\attacker\share\task.md").is_err());
            assert!(validate_task_path(r"\\.\C:\temp\task.md").is_err());
        }
    }

    #[cfg(unix)]
    #[test]
    fn task_file_validation_rejects_symlinks() {
        let dir = std::env::temp_dir().join(format!("wb-task-link-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        let target = dir.join("real.md");
        let link = dir.join("link.md");
        fs::write(&target, "ok").unwrap();
        std::os::unix::fs::symlink(&target, &link).unwrap();
        assert!(validate_task_path(&link.to_string_lossy()).is_err());
        fs::remove_dir_all(dir).unwrap();
    }
}
