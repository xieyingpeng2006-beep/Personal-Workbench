use base64::Engine;
use serde::Serialize;
use std::{
    collections::HashMap,
    fs,
    io::{Read, Write},
    path::{Component, Path, PathBuf},
    sync::Mutex,
};
use tauri::{Manager, State};
use tauri_plugin_dialog::DialogExt;

#[derive(Default)]
pub struct Workspaces(Mutex<HashMap<String, (String, PathBuf)>>);
#[derive(Serialize)]
pub struct Workspace {
    id: String,
    path: String,
}
#[derive(Serialize)]
pub struct Entry {
    name: String,
    directory: bool,
    bytes: u64,
}
#[derive(Serialize)]
pub struct WorkspaceFile {
    name: String,
    data: String,
}
fn error(e: impl std::fmt::Display) -> String {
    e.to_string()
}
fn grant(window: &tauri::Window, state: &Workspaces, id: &str) -> Result<PathBuf, String> {
    let values = state.0.lock().map_err(error)?;
    let (owner, path) = values.get(id).ok_or("工作区已断开，请重新选择文件夹")?;
    if owner != window.label() {
        return Err("工作区不属于当前窗口".into());
    }
    let current = dunce::canonicalize(path).map_err(error)?;
    if &current != path {
        return Err("工作区路径已改变，请重新连接".into());
    }
    Ok(current)
}
fn within(root: &Path, relative: &str) -> Result<PathBuf, String> {
    if relative.len() > 2000 || relative.contains(':') || relative.contains('\0') {
        return Err("无效的相对路径".into());
    }
    let relative = Path::new(relative);
    if relative
        .components()
        .any(|c| !matches!(c, Component::Normal(_) | Component::CurDir))
    {
        return Err("路径必须位于工作区内".into());
    }
    let path = dunce::canonicalize(root.join(relative)).map_err(error)?;
    if !path.starts_with(root) {
        return Err("路径超出工作区".into());
    }
    Ok(path)
}
fn readable(path: &Path) -> Result<(), String> {
    let name = path
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_lowercase();
    let extension = path
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_lowercase();
    if name == ".env"
        || name.starts_with(".env.")
        || name.contains("credential")
        || name.contains("secret")
        || name.contains("cookie")
        || name.contains("backup")
        || name.contains("备份")
        || ["key", "pem", "pfx", "p12", "db", "sqlite", "sqlite3", "bak"]
            .contains(&extension.as_str())
    {
        return Err("此文件可能包含凭证、数据库或备份，不能由 Agent 自动读取".into());
    }
    Ok(())
}
#[tauri::command]
pub async fn agent_workspace_pick(window: tauri::Window) -> Result<Option<Workspace>, String> {
    let app = window.app_handle().clone();
    let selected = tauri::async_runtime::spawn_blocking(move || {
        app.dialog()
            .file()
            .set_title("选择 Work 工作区（允许读取资料及保存新成果）")
            .blocking_pick_folder()
    })
    .await
    .map_err(error)?;
    let Some(selected) = selected else {
        return Ok(None);
    };
    let root = dunce::canonicalize(selected.into_path().map_err(error)?).map_err(error)?;
    let id = uuid::Uuid::new_v4().to_string();
    let result = Workspace {
        id: id.clone(),
        path: root.to_string_lossy().into(),
    };
    let state = window.state::<Workspaces>();
    let mut values = state.0.lock().map_err(error)?;
    if values.len() >= 128 {
        return Err("已连接工作区过多，请重启后重连需要的目录".into());
    }
    values.insert(id, (window.label().into(), root));
    Ok(Some(result))
}
#[tauri::command]
pub async fn agent_workspace_list(
    window: tauri::Window,
    state: State<'_, Workspaces>,
    workspace_id: String,
    path: String,
) -> Result<Vec<Entry>, String> {
    let root = grant(&window, &state, &workspace_id)?;
    tauri::async_runtime::spawn_blocking(move || {
        let folder = within(&root, &path)?;
        let mut entries = Vec::new();
        for entry in fs::read_dir(folder).map_err(error)?.take(301) {
            if entries.len() >= 300 {
                return Err("目录超过 300 项，请指定子目录".into());
            }
            let entry = entry.map_err(error)?;
            let metadata = entry.metadata().map_err(error)?;
            entries.push(Entry {
                name: entry.file_name().to_string_lossy().into(),
                directory: metadata.is_dir(),
                bytes: metadata.len(),
            });
        }
        entries.sort_by(|a, b| b.directory.cmp(&a.directory).then(a.name.cmp(&b.name)));
        Ok(entries)
    })
    .await
    .map_err(error)?
}
#[tauri::command]
pub async fn agent_workspace_read(
    window: tauri::Window,
    state: State<'_, Workspaces>,
    workspace_id: String,
    path: String,
) -> Result<WorkspaceFile, String> {
    let root = grant(&window, &state, &workspace_id)?;
    tauri::async_runtime::spawn_blocking(move || {
        let path = within(&root, &path)?;
        readable(&path)?;
        let file = fs::File::open(&path).map_err(error)?;
        if !file.metadata().map_err(error)?.is_file() {
            return Err("请选择普通文件".into());
        }
        let mut bytes = Vec::new();
        file.take(20 * 1024 * 1024 + 1)
            .read_to_end(&mut bytes)
            .map_err(error)?;
        if bytes.len() > 20 * 1024 * 1024 {
            return Err("文件超过 20 MB，请拆分后读取".into());
        }
        Ok(WorkspaceFile {
            name: path
                .file_name()
                .ok_or("无效文件名")?
                .to_string_lossy()
                .into(),
            data: base64::engine::general_purpose::STANDARD.encode(bytes),
        })
    })
    .await
    .map_err(error)?
}
fn artifact_bytes(name: &str, data: &str) -> Result<Vec<u8>, String> {
    if name.is_empty()
        || name.encode_utf16().count() > 240
        || name
            .chars()
            .any(|c| c.is_control() || "<>:\"/\\|?*".contains(c))
        || name.ends_with(['.', ' '])
    {
        return Err("无效文件名".into());
    }
    let stem = name.split('.').next().unwrap_or("").to_ascii_uppercase();
    if ["CON", "PRN", "AUX", "NUL"].contains(&stem.as_str())
        || (stem.len() == 4
            && (stem.starts_with("COM") || stem.starts_with("LPT"))
            && stem.as_bytes()[3].is_ascii_digit())
    {
        return Err("保留文件名不可用".into());
    }
    if data.len() > (32usize * 1024 * 1024).div_ceil(3) * 4 {
        return Err("文件超过保存上限".into());
    }
    base64::engine::general_purpose::STANDARD
        .decode(data)
        .map_err(error)
}
fn create_output(root: &Path, name: &str, bytes: &[u8]) -> Result<String, String> {
    // No overwrite: an existing name gets a new version, including symlink targets.
    let candidate = root.join(name);
    let path = if candidate.exists() {
        root.join(format!(
            "{}-{}{}",
            Path::new(name).file_stem().unwrap().to_string_lossy(),
            uuid::Uuid::new_v4(),
            Path::new(name)
                .extension()
                .map(|e| format!(".{}", e.to_string_lossy()))
                .unwrap_or_default()
        ))
    } else {
        candidate
    };
    let mut file = fs::OpenOptions::new()
        .create_new(true)
        .write(true)
        .open(&path)
        .map_err(error)?;
    if let Err(e) = file.write_all(bytes).and_then(|_| file.sync_all()) {
        drop(file);
        let _ = fs::remove_file(&path);
        return Err(error(e));
    }
    Ok(path.to_string_lossy().into())
}
#[tauri::command]
pub async fn agent_artifact_save(
    window: tauri::Window,
    state: State<'_, Workspaces>,
    workspace_id: Option<String>,
    name: String,
    data: String,
) -> Result<Option<String>, String> {
    let bytes = artifact_bytes(&name, &data)?;
    if let Some(id) = workspace_id {
        let root = grant(&window, &state, &id)?;
        return tauri::async_runtime::spawn_blocking(move || {
            create_output(&root, &name, &bytes).map(Some)
        })
        .await
        .map_err(error)?;
    }
    let app = window.app_handle().clone();
    let path = tauri::async_runtime::spawn_blocking(move || {
        app.dialog()
            .file()
            .set_title("保存 Work 成果")
            .set_file_name(name)
            .blocking_save_file()
    })
    .await
    .map_err(error)?;
    let Some(path) = path else { return Ok(None) };
    let path = path.into_path().map_err(error)?;
    tauri::async_runtime::spawn_blocking(move || {
        crate::files::atomic_write(&path, &bytes)?;
        Ok(Some(path.to_string_lossy().into()))
    })
    .await
    .map_err(error)?
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn workspace_rejects_escape_and_preserves_existing_output() {
        let root = std::env::temp_dir().join(format!("wb-work-{}", uuid::Uuid::new_v4()));
        fs::create_dir(&root).unwrap();
        let root = dunce::canonicalize(root).unwrap();
        assert!(within(&root, "../outside").is_err());
        assert!(within(&root, "C:\\Windows").is_err());
        assert!(within(&root, "file:stream").is_err());
        let first = create_output(&root, "result.txt", b"first").unwrap();
        let second = create_output(&root, "result.txt", b"second").unwrap();
        assert_ne!(first, second);
        assert_eq!(fs::read(first).unwrap(), b"first");
        assert_eq!(fs::read(second).unwrap(), b"second");
        let raw = create_output(&root, "README", b"original").unwrap();
        let copy = create_output(&root, "README", b"copy").unwrap();
        assert_ne!(raw, copy);
        assert!(!copy.ends_with('.'));
        fs::remove_dir_all(root).unwrap();
    }
    #[test]
    fn validates_artifact_names_and_encoding() {
        for name in ["../a.txt", "CON.txt", "a.txt:secret", "a.txt.", ".."] {
            assert!(artifact_bytes(name, "eA==").is_err());
        }
        assert_eq!(artifact_bytes("报告.docx", "eA==").unwrap(), b"x");
        assert_eq!(artifact_bytes("音频.mp3", "AP8=").unwrap(), b"\0\xff");
        assert_eq!(artifact_bytes("README", "eA==").unwrap(), b"x");
        assert!(artifact_bytes("a.txt", "!").is_err());
    }
}
