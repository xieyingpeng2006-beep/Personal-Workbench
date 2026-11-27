use base64::Engine;
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    fs,
    io::{Read, Write},
    path::{Component, Path, PathBuf},
    sync::Mutex,
};
use tauri::Manager;
use tauri_plugin_dialog::{
    DialogExt, MessageDialogButtons, MessageDialogKind, MessageDialogResult,
};

#[derive(Clone, Copy, Debug, Default, Deserialize, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum WorkspacePermission {
    Ask,
    #[default]
    Assist,
    Workspace,
}
#[derive(Clone, Copy)]
enum Operation {
    List,
    Read,
    Save,
}
impl Operation {
    fn label(self) -> &'static str {
        match self {
            Self::List => "列出工作区目录",
            Self::Read => "读取工作区文件",
            Self::Save => "保存新成果到工作区",
        }
    }
}
impl WorkspacePermission {
    fn asks(self, action: Operation) -> bool {
        self == Self::Ask || (self == Self::Assist && matches!(action, Operation::Save))
    }
}

type Grant = (String, PathBuf, WorkspacePermission);
#[derive(Default)]
pub struct Workspaces(Mutex<HashMap<String, Grant>>);
#[derive(Serialize)]
pub struct Workspace {
    id: String,
    path: String,
    permission: WorkspacePermission,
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
fn grant<'a>(
    window_label: &str,
    values: &'a HashMap<String, Grant>,
    id: &str,
) -> Result<&'a Grant, String> {
    let value = values.get(id).ok_or("工作区已断开，请重新选择文件夹")?;
    let (owner, path, _) = value;
    if owner != window_label {
        return Err("工作区不属于当前窗口".into());
    }
    let current = dunce::canonicalize(path).map_err(error)?;
    if &current != path {
        return Err("工作区路径已改变，请重新连接".into());
    }
    Ok(value)
}
fn display_path(path: &Path) -> String {
    let path = path.to_string_lossy();
    let mut label: String = path
        .chars()
        .take(500)
        .map(|c| if c.is_control() { '�' } else { c })
        .collect();
    if path.chars().count() > 500 {
        label.push('…');
    }
    label
}
fn approve(window: &tauri::Window, title: &str, message: String) -> bool {
    let parent = window.clone();
    matches!(
        window.dialog().message(message).title(title).parent(&parent)
            .kind(MessageDialogKind::Warning)
            .buttons(MessageDialogButtons::OkCancelCustom("允许".into(), "拒绝".into()))
            .blocking_show_with_result(),
        MessageDialogResult::Custom(choice) if choice == "允许"
    )
}
fn with_workspace<T>(
    window: &tauri::Window,
    id: &str,
    target: &str,
    action: Operation,
    run: impl FnOnce(&Path) -> Result<T, String>,
) -> Result<Option<T>, String> {
    let state = window.state::<Workspaces>();
    let values = state.0.lock().map_err(error)?;
    let (_, root, permission) = grant(window.label(), &values, id)?;
    let permission = *permission;
    let write = matches!(action, Operation::Save);
    let approved_path = if write {
        root.to_owned()
    } else {
        within(root, target)?
    };
    if !permission.asks(action) {
        return run(&approved_path).map(Some);
    }
    if matches!(action, Operation::Read) {
        readable(&approved_path)?;
    }
    let path = if write {
        display_path(&root.join(target))
    } else {
        display_path(&approved_path)
    };
    drop(values);
    let effect = if write {
        "只会新建成果文件。"
    } else {
        "读取结果可能发送给当前使用的 AI 服务商。"
    };
    if !approve(
        window,
        "批准 Work 工作区操作",
        format!("{}\n{path}\n\n{effect}", action.label()),
    ) {
        return Ok(None);
    }
    let values = state.0.lock().map_err(error)?;
    let (_, root, current) = grant(window.label(), &values, id)?;
    if *current != permission {
        return Err("工作区权限已更改".into());
    }
    if !write && within(root, target)? != approved_path {
        return Err("文件路径已改变，请重新请求批准".into());
    }
    run(&approved_path).map(Some)
}
pub(crate) fn preview_existing<T>(
    window: &tauri::Window,
    id: &str,
    target: &str,
    run: impl FnOnce(&Path) -> Result<T, String>,
) -> Result<T, String> {
    with_workspace(window, id, target, Operation::Read, |path| {
        readable(path)?;
        run(path)
    })?.ok_or_else(|| "用户取消了文件读取".into())
}
pub(crate) fn with_confirmed_existing<T>(
    window: &tauri::Window,
    id: &str,
    target: &str,
    run: impl FnOnce(&Path) -> Result<T, String>,
) -> Result<T, String> {
    let state = window.state::<Workspaces>();
    let values = state.0.lock().map_err(error)?;
    let (_, root, _) = grant(window.label(), &values, id)?;
    let path = within(root, target)?;
    readable(&path)?;
    run(&path)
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
        || ["-wal", "-shm", "-journal"].iter().any(|suffix| {
            name.strip_suffix(suffix).is_some_and(|base| {
                ["db", "sqlite", "sqlite3"].contains(&base.rsplit('.').next().unwrap_or(""))
            })
        })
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
            .set_title("选择 Work 工作区（默认允许读取，保存时询问）")
            .blocking_pick_folder()
    })
    .await
    .map_err(error)?;
    let Some(selected) = selected else {
        return Ok(None);
    };
    let root = dunce::canonicalize(selected.into_path().map_err(error)?).map_err(error)?;
    let state = window.state::<Workspaces>();
    let mut values = state.0.lock().map_err(error)?;
    if let Some((id, (_, _, permission))) = values
        .iter()
        .find(|(_, (owner, path, _))| owner == window.label() && path == &root)
    {
        return Ok(Some(Workspace {
            id: id.clone(),
            path: root.to_string_lossy().into(),
            permission: *permission,
        }));
    }
    if values.len() >= 128 {
        return Err("已连接工作区过多，请重启后重连需要的目录".into());
    }
    let id = uuid::Uuid::new_v4().to_string();
    let permission = WorkspacePermission::default();
    let result = Workspace {
        id: id.clone(),
        path: root.to_string_lossy().into(),
        permission,
    };
    values.insert(id, (window.label().into(), root, permission));
    Ok(Some(result))
}
#[tauri::command]
pub async fn agent_workspace_permission(
    window: tauri::Window,
    workspace_id: String,
    permission: WorkspacePermission,
) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = window.state::<Workspaces>();
        let (path, previous) = {
            let values = state.0.lock().map_err(error)?;
            let (_, root, previous) = grant(window.label(), &values, &workspace_id)?;
            (display_path(root), *previous)
        };
        if previous == permission { return Ok(true); }
        if permission == WorkspacePermission::Workspace && !approve(&window, "允许在此工作区自动读写", format!("允许 Work 读取以下目录并直接保存新成果？\n{path}\n\n范围仅限这个工作区，不能覆盖原文件。")) {
            return Ok(false);
        }
        let mut values = state.0.lock().map_err(error)?;
        let (_, _, current) = grant(window.label(), &values, &workspace_id)?;
        if *current != previous { return Err("工作区权限已更改".into()); }
        values.get_mut(&workspace_id).ok_or("工作区已断开")?.2 = permission;
        Ok(true)
    }).await.map_err(error)?
}
#[tauri::command]
pub async fn agent_workspace_revoke(
    window: tauri::Window,
    workspace_id: String,
) -> Result<(), String> {
    let state = window.state::<Workspaces>();
    let mut values = state.0.lock().map_err(error)?;
    if let Some((owner, path, _)) = values.get(&workspace_id).cloned() {
        if owner != window.label() {
            return Err("工作区不属于当前窗口".into());
        }
        values.retain(|_, (granted_owner, granted_path, _)| {
            granted_owner != &owner || granted_path != &path
        });
    }
    Ok(())
}
#[tauri::command]
pub async fn agent_workspace_list(
    window: tauri::Window,
    workspace_id: String,
    path: String,
) -> Result<Vec<Entry>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        with_workspace(&window, &workspace_id, &path, Operation::List, |folder| {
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
        })?
        .ok_or_else(|| "用户未批准此操作，请勿自动重试".into())
    })
    .await
    .map_err(error)?
}
#[tauri::command]
pub async fn agent_workspace_read(
    window: tauri::Window,
    workspace_id: String,
    path: String,
) -> Result<WorkspaceFile, String> {
    tauri::async_runtime::spawn_blocking(move || {
        with_workspace(&window, &workspace_id, &path, Operation::Read, |path| {
            readable(path)?;
            let file = fs::File::open(path).map_err(error)?;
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
        })?
        .ok_or_else(|| "用户未批准此操作，请勿自动重试".into())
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
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(data)
        .map_err(error)?;
    if bytes.len() > 32 * 1024 * 1024 {
        return Err("文件超过保存上限".into());
    }
    Ok(bytes)
}
fn create_output(root: &Path, name: &str, bytes: &[u8]) -> Result<String, String> {
    // tempfile uses native Windows move APIs. A verbatim root also supports long paths.
    let root = root.canonicalize().map_err(error)?;
    let mut file = tempfile::NamedTempFile::new_in(&root).map_err(error)?;
    file.write_all(bytes).and_then(|_| file.as_file().sync_all()).map_err(error)?;
    let mut path = root.join(name);
    if let Err(failure) = file.persist_noclobber(&path) {
        if failure.error.kind() != std::io::ErrorKind::AlreadyExists {
            return Err(error(failure.error));
        }
        let name = Path::new(name);
        let extension = name.extension().map(|ext| format!(".{}", ext.to_string_lossy())).unwrap_or_default();
        let suffix = format!("-{}{extension}", uuid::Uuid::new_v4());
        // Keep the new component within the Windows 255 UTF-16 unit limit.
        let stem = name.file_stem().unwrap_or_default().to_string_lossy();
        let version = format!("{stem}{suffix}");
        path = if version.encode_utf16().count() <= 255 {
            root.join(version)
        } else {
            // Validated input is at most 240 units, leaving room for a short prefix.
            root.join(format!("{}-{}", &uuid::Uuid::new_v4().simple().to_string()[..12], name.display()))
        };
        failure.file.persist_noclobber(&path).map_err(error)?;
    }
    Ok(dunce::simplified(&path).to_string_lossy().into_owned())
}
#[tauri::command]
pub async fn agent_artifact_save(
    window: tauri::Window,
    workspace_id: Option<String>,
    name: String,
    data: String,
) -> Result<Option<String>, String> {
    let bytes = artifact_bytes(&name, &data)?;
    if let Some(id) = workspace_id {
        return tauri::async_runtime::spawn_blocking(move || {
            with_workspace(&window, &id, &name, Operation::Save, |root| {
                create_output(root, &name, &bytes)
            })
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
    fn permission_modes_gate_reads_and_writes_independently() {
        for (mode, expected) in [
            (WorkspacePermission::Ask, [true, true, true]),
            (WorkspacePermission::default(), [false, false, true]),
            (WorkspacePermission::Workspace, [false, false, false]),
        ] {
            assert_eq!(
                [Operation::List, Operation::Read, Operation::Save].map(|op| mode.asks(op)),
                expected
            );
        }
    }
    #[test]
    fn revoked_or_foreign_grants_cannot_authorize_operations() {
        let root = dunce::canonicalize(std::env::temp_dir()).unwrap();
        let mut values = HashMap::from([(
            "test".into(),
            ("main".into(), root, WorkspacePermission::default()),
        )]);
        assert!(grant("main", &values, "test").is_ok());
        assert!(grant("other", &values, "test").is_err());
        values.remove("test");
        assert!(grant("main", &values, "test").is_err());
    }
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

    #[test]
    fn concurrent_exports_publish_complete_distinct_files() {
        let root = tempfile::tempdir().unwrap();
        let name = format!("{}.txt", "长".repeat(235));
        let paths = std::thread::scope(|scope| {
            (0..4u8).map(|i| {
                let (dir, name) = (root.path(), &name);
                scope.spawn(move || create_output(dir, name, &[i; 64]).unwrap())
            }).collect::<Vec<_>>().into_iter().map(|job| job.join().unwrap()).collect::<Vec<_>>()
        });
        for (i, path) in paths.iter().enumerate() {
            assert_eq!(fs::read(path).unwrap(), [i as u8; 64]);
        }
        assert_eq!(root.path().read_dir().unwrap().count(), paths.len());
    }

    #[test]
    fn database_companion_files_share_the_database_read_policy() {
        for name in ["data.db-wal", "DATA.SQLITE-SHM", "data.sqlite3-journal"] {
            assert!(readable(Path::new(name)).is_err());
        }
        assert!(readable(Path::new("field-journal.txt")).is_ok());
    }
}
