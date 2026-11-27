mod ooxml;

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::{HashMap, HashSet},
    fs::{self, File, OpenOptions},
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::Mutex,
    time::{Duration, Instant},
};
use tauri::Manager;

const MAX_BYTES: u64 = 96 * 1024 * 1024;
const PREVIEW_TTL: Duration = Duration::from_secs(600);

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(tag = "kind", content = "value", rename_all = "snake_case")]
enum CellContent {
    Empty,
    Text(String),
    Number(f64),
    Boolean(bool),
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct CellEdit {
    sheet: String,
    cell: String,
    content: CellContent,
}

#[derive(Serialize, Deserialize)]
struct Change {
    sheet: String,
    cell: String,
    before: serde_json::Value,
    after: serde_json::Value,
}

#[derive(Serialize)]
pub struct ExcelPreview {
    token: String,
    file: String,
    backup: String,
    changes: Vec<Change>,
}

#[derive(Debug, Serialize)]
pub struct ExcelSaved {
    file: String,
    backup: String,
    edited: usize,
}

struct Plan {
    owner: String,
    workspace: String,
    relative: String,
    canonical: PathBuf,
    fingerprint: [u8; 32],
    backup: PathBuf,
    edits: Vec<CellEdit>,
    created: Instant,
}

#[derive(Default)]
pub struct ExcelPreviews(Mutex<HashMap<String, Plan>>);

fn workbook_kind(path: &Path) -> Result<(&'static str, bool), String> {
    match path
        .extension()
        .and_then(|ext| ext.to_str())
        .map(str::to_ascii_lowercase)
        .as_deref()
    {
        Some("xlsx") => Ok((".xlsx", false)),
        Some("xlsm") => Ok((".xlsm", true)),
        _ => Err("请指定工作区里已有的 .xlsx 或 .xlsm 文件".into()),
    }
}

fn cell_address(raw: &str) -> Option<String> {
    let split = raw.bytes().position(|char| !char.is_ascii_alphabetic())?;
    let (column, row) = raw.split_at(split);
    if !(1..=3).contains(&column.len())
        || !(1..=7).contains(&row.len())
        || !row.bytes().all(|char| char.is_ascii_digit())
        || row.starts_with('0')
    {
        return None;
    }
    let column_num = column.bytes().fold(0u32, |value, char| {
        value * 26 + u32::from(char.to_ascii_uppercase() - b'A' + 1)
    });
    let row_num = row.parse::<u32>().ok()?;
    (column_num <= 16_384 && row_num <= 1_048_576).then(|| raw.to_ascii_uppercase())
}

fn validate_edits(edits: &mut [CellEdit]) -> Result<(), String> {
    if !(1..=40).contains(&edits.len()) {
        return Err("每批请提供 1 至 40 个指定单元格".into());
    }
    let mut positions = HashSet::new();
    for edit in edits {
        if edit.sheet.trim().is_empty()
            || edit.sheet.encode_utf16().count() > 31
            || edit
                .sheet
                .chars()
                .any(|char| char.is_control() || "[]:/\\?*".contains(char))
        {
            return Err("工作表名称无效".into());
        }
        edit.cell = cell_address(&edit.cell).ok_or("请使用 A1 形式的单个单元格地址")?;
        if !positions.insert((edit.sheet.to_lowercase(), edit.cell.clone())) {
            return Err("同一个单元格不能在一批内重复编辑".into());
        }
        match &edit.content {
            CellContent::Text(value)
                if value.is_empty()
                    || value.encode_utf16().count() > 2000
                    || value.chars().any(|char| {
                        (char.is_control() && !matches!(char, '\n' | '\r' | '\t'))
                            || matches!(char, '\u{fffe}' | '\u{ffff}')
                    }) =>
            {
                return Err("请输入 1 至 2000 字以内的文本。清空单元格请使用 empty".into());
            }
            CellContent::Number(value) if !value.is_finite() || value.abs() >= 1e15 => {
                return Err("数字应为有限值，且绝对值小于 10 的 15 次方".into());
            }
            _ => {}
        }
    }
    Ok(())
}

fn read_workbook(path: &Path) -> Result<(File, Vec<u8>), String> {
    let mut options = OpenOptions::new();
    options.read(true);
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        // Allow ReplaceFileW and other readers; exclude concurrent writers.
        options.share_mode(0x0000_0001 | 0x0000_0004);
    }
    let mut source = options
        .open(path)
        .map_err(|error| format!("无法打开工作簿，请关闭其他程序中的该文件后重试：{error}"))?;
    let metadata = source.metadata().map_err(|error| error.to_string())?;
    if !metadata.is_file() || !(1..=MAX_BYTES).contains(&metadata.len()) {
        return Err("工作簿必须是 96 MiB 以内的非空文件".into());
    }
    let mut bytes = Vec::with_capacity(metadata.len() as usize);
    (&mut source)
        .take(MAX_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|error| error.to_string())?;
    if bytes.len() as u64 != metadata.len() {
        return Err("读取时工作簿已变化，请重新预览".into());
    }
    Ok((source, bytes))
}

fn fingerprint(bytes: &[u8]) -> [u8; 32] {
    Sha256::digest(bytes).into()
}

fn stage(bytes: &[u8], suffix: &str, original: &Path) -> Result<tempfile::TempPath, String> {
    let directory = original.parent().ok_or("工作簿缺少父目录")?;
    let mut file = tempfile::Builder::new()
        .prefix(".workbench-excel-")
        .suffix(suffix)
        .tempfile_in(directory)
        .map_err(|error| format!("无法创建 Excel 临时副本：{error}"))?;
    file.write_all(bytes).map_err(|error| error.to_string())?;
    #[cfg(unix)]
    fs::set_permissions(
        file.path(),
        fs::metadata(original)
            .map_err(|error| error.to_string())?
            .permissions(),
    )
    .map_err(|error| error.to_string())?;
    #[cfg(target_os = "macos")]
    copy_macos_attributes(original, file.path())?;
    file.as_file()
        .sync_all()
        .map_err(|error| error.to_string())?;
    Ok(file.into_temp_path())
}

#[cfg(target_os = "macos")]
fn copy_macos_attributes(original: &Path, staged: &Path) -> Result<(), String> {
    use std::{ffi::CString, os::unix::ffi::OsStrExt};
    let encode =
        |path: &Path| CString::new(path.as_os_str().as_bytes()).map_err(|error| error.to_string());
    let original = encode(original)?;
    let staged = encode(staged)?;
    // Preserve Finder tags, quarantine and ACLs when the original inode is replaced.
    let result = unsafe {
        libc::copyfile(
            original.as_ptr(),
            staged.as_ptr(),
            std::ptr::null_mut(),
            libc::COPYFILE_ACL | libc::COPYFILE_XATTR,
        )
    };
    if result != 0 {
        return Err(format!(
            "无法保留工作簿的文件属性：{}",
            std::io::Error::last_os_error()
        ));
    }
    Ok(())
}

fn write_backup(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let mut options = OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut backup = options
        .open(path)
        .map_err(|error| format!("无法创建备份：{error}"))?;
    if let Err(error) = backup.write_all(bytes).and_then(|_| backup.sync_all()) {
        drop(backup);
        let _ = fs::remove_file(path);
        return Err(format!("无法保存完整备份：{error}"));
    }
    Ok(())
}

fn check_excel_lock(path: &Path) -> Result<(), String> {
    let name = path
        .file_name()
        .and_then(|name| name.to_str())
        .ok_or("工作簿文件名无效")?;
    let short = name
        .char_indices()
        .nth(2)
        .map_or(name, |(offset, _)| &name[offset..]);
    let lock_names = [name, short];
    for lock_name in lock_names {
        let lock = format!("{}{}", "~$", lock_name);
        if path
            .with_file_name(lock)
            .try_exists()
            .map_err(|error| error.to_string())?
        {
            return Err("这个工作簿正在 Excel 中打开，请关闭后再保存".into());
        }
    }
    Ok(())
}

#[cfg(windows)]
fn replace_original(original: &Path, staged: &Path) -> Result<(), String> {
    use std::os::windows::ffi::OsStrExt;
    use windows::{
        core::PCWSTR,
        Win32::Storage::FileSystem::{ReplaceFileW, REPLACE_FILE_FLAGS},
    };
    let target: Vec<u16> = original.as_os_str().encode_wide().chain(Some(0)).collect();
    let replacement: Vec<u16> = staged.as_os_str().encode_wide().chain(Some(0)).collect();
    unsafe {
        ReplaceFileW(
            PCWSTR(target.as_ptr()),
            PCWSTR(replacement.as_ptr()),
            PCWSTR::null(),
            REPLACE_FILE_FLAGS(0),
            None,
            None,
        )
    }
    .map_err(|error| format!("Windows 未能替换原文件：{error}"))
}

#[cfg(not(windows))]
fn replace_original(original: &Path, staged: &Path) -> Result<(), String> {
    fs::rename(staged, original).map_err(|error| format!("无法原子替换原文件：{error}"))
}

#[cfg(unix)]
fn verify_unchanged_path(file: &File, path: &Path) -> Result<(), String> {
    use std::os::unix::fs::MetadataExt;
    let opened = file.metadata().map_err(|error| error.to_string())?;
    let named = fs::symlink_metadata(path).map_err(|error| error.to_string())?;
    if opened.dev() != named.dev() || opened.ino() != named.ino() {
        return Err("工作簿路径在保存时发生变化，请重新预览".into());
    }
    Ok(())
}

fn commit_plan(plan: &Plan, path: &Path) -> Result<ExcelSaved, String> {
    if path != plan.canonical {
        return Err("预览后的文件路径已变化，请重新预览".into());
    }
    check_excel_lock(path)?;
    if fs::metadata(path)
        .map_err(|error| error.to_string())?
        .permissions()
        .readonly()
    {
        return Err("原工作簿是只读文件，无法替换".into());
    }
    let (suffix, macro_enabled) = workbook_kind(path)?;
    let (_, original) = read_workbook(path)?;
    if fingerprint(&original) != plan.fingerprint {
        return Err("工作簿在预览后已变化，请重新预览".into());
    }
    let edited = ooxml::rewrite(&original, macro_enabled, &plan.edits)?;
    let saved = ooxml::preview(&edited, macro_enabled, &plan.edits)?;
    for change in &saved {
        let before = &change.before;
        let expected = &change.after;
        if before["kind"] != expected["kind"]
            || if expected["kind"] == "number" {
                before["value"].as_f64() != expected["value"].as_f64()
            } else {
                before["value"] != expected["value"]
            }
        {
            return Err(format!(
                "保存后重新打开时，{}!{} 的值未通过核验",
                change.sheet, change.cell
            ));
        }
    }
    let staged = stage(&edited, suffix, path)?;
    drop(edited);
    drop(original);
    check_excel_lock(path)?;
    let (_locked, current) = read_workbook(path)?;
    if fingerprint(&current) != plan.fingerprint {
        return Err("编辑期间原文件被修改，请重新预览".into());
    }
    write_backup(&plan.backup, &current)?;
    #[cfg(unix)]
    verify_unchanged_path(&_locked, path)?;
    if let Err(error) = replace_original(path, &staged) {
        // Some Windows replacement failures may leave the original path absent.
        if matches!(path.try_exists(), Ok(false)) {
            let _ = write_backup(path, &current);
        }
        return Err(format!("{error}。原始备份保存在 {}", plan.backup.display()));
    }
    Ok(ExcelSaved {
        file: path.to_string_lossy().into_owned(),
        backup: plan.backup.to_string_lossy().into_owned(),
        edited: plan.edits.len(),
    })
}

#[tauri::command]
pub async fn agent_excel_inspect(
    window: tauri::Window,
    workspace_id: String,
    path: String,
) -> Result<Vec<String>, String> {
    workbook_kind(Path::new(&path))?;
    tauri::async_runtime::spawn_blocking(move || {
        crate::agent_workspace::preview_existing(&window, &workspace_id, &path, |target| {
            let (_, macro_enabled) = workbook_kind(target)?;
            let (_, bytes) = read_workbook(target)?;
            ooxml::inspect(&bytes, macro_enabled)
        })
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn agent_excel_preview(
    window: tauri::Window,
    workspace_id: String,
    path: String,
    mut edits: Vec<CellEdit>,
) -> Result<ExcelPreview, String> {
    validate_edits(&mut edits)?;
    workbook_kind(Path::new(&path))?;
    tauri::async_runtime::spawn_blocking(move || {
        let token = uuid::Uuid::new_v4().simple().to_string();
        let (canonical, fingerprint, backup, changes) =
            crate::agent_workspace::preview_existing(&window, &workspace_id, &path, |target| {
                let (suffix, macro_enabled) = workbook_kind(target)?;
                let (_, bytes) = read_workbook(target)?;
                let changes = ooxml::preview(&bytes, macro_enabled, &edits)?;
                let name: String = target
                    .file_stem()
                    .and_then(|value| value.to_str())
                    .unwrap_or("workbook")
                    .chars()
                    .take(55)
                    .collect();
                let backup = target
                    .with_file_name(format!("{name}.workbench-backup-{}{suffix}", &token[..12]));
                Ok((target.to_owned(), fingerprint(&bytes), backup, changes))
            })?;
        let preview = ExcelPreview {
            token: token.clone(),
            file: canonical.to_string_lossy().into_owned(),
            backup: backup.to_string_lossy().into_owned(),
            changes,
        };
        let state = window.state::<ExcelPreviews>();
        let mut plans = state.0.lock().map_err(|_| "Excel 预览状态不可用")?;
        plans.retain(|_, plan| plan.created.elapsed() <= PREVIEW_TTL);
        if plans.len() >= 32 {
            return Err("待确认的 Excel 预览过多，请先取消或完成一项".into());
        }
        plans.insert(
            token,
            Plan {
                owner: window.label().into(),
                workspace: workspace_id,
                relative: path,
                canonical,
                fingerprint,
                backup,
                edits,
                created: Instant::now(),
            },
        );
        Ok(preview)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn agent_excel_commit(
    window: tauri::Window,
    token: String,
    workspace_id: String,
) -> Result<ExcelSaved, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = window.state::<ExcelPreviews>();
        let mut entries = state.0.lock().map_err(|_| "Excel 预览状态不可用")?;
        entries.retain(|_, plan| plan.created.elapsed() <= PREVIEW_TTL);
        if !entries
            .get(&token)
            .is_some_and(|plan| plan.owner == window.label() && plan.workspace == workspace_id)
        {
            return Err("Excel 预览已失效，请重新预览".into());
        }
        let plan = entries.remove(&token).ok_or("Excel 预览已失效")?;
        drop(entries);
        crate::agent_workspace::with_confirmed_existing(
            &window,
            &plan.workspace,
            &plan.relative,
            |path| commit_plan(&plan, path),
        )
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub fn agent_excel_discard(window: tauri::Window, token: String) -> Result<(), String> {
    let state = window.state::<ExcelPreviews>();
    let mut plans = state.0.lock().map_err(|_| "Excel 预览状态不可用")?;
    if plans
        .get(&token)
        .is_some_and(|plan| plan.owner == window.label())
    {
        plans.remove(&token);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn edit(cell: &str, content: CellContent) -> CellEdit {
        CellEdit {
            sheet: "Data".into(),
            cell: cell.into(),
            content,
        }
    }

    #[test]
    fn only_accepts_unique_single_cells_in_excel_bounds() {
        assert_eq!(cell_address("xfd1048576").as_deref(), Some("XFD1048576"));
        for address in [
            "A0",
            "A01",
            "XFE1",
            "A1048577",
            "A1:B2",
            "A1,B2",
            "$A$1",
            "表格!A1",
        ] {
            assert!(cell_address(address).is_none(), "{address}");
        }
        let mut edits = [
            edit("b2", CellContent::Boolean(true)),
            edit("B2", CellContent::Empty),
        ];
        assert!(validate_edits(&mut edits).is_err());
        let mut edits = [edit("b2", CellContent::Text("=2+3".into()))];
        validate_edits(&mut edits).unwrap();
        assert_eq!(edits[0].cell, "B2");
    }

    #[test]
    fn externally_modified_file_and_existing_backup_are_never_overwritten() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("example.xlsx");
        let backup = dir.path().join("backup.xlsx");
        fs::write(&path, b"changed").unwrap();
        let plan = Plan {
            owner: "main".into(),
            workspace: "fixture".into(),
            relative: "example.xlsx".into(),
            canonical: path.clone(),
            fingerprint: fingerprint(b"original"),
            backup: backup.clone(),
            edits: vec![edit("A1", CellContent::Empty)],
            created: Instant::now(),
        };
        assert!(commit_plan(&plan, &path).unwrap_err().contains("已变化"));
        assert_eq!(fs::read(path).unwrap(), b"changed");
        assert!(!backup.exists());
        write_backup(&backup, b"first").unwrap();
        assert!(write_backup(&backup, b"second").is_err());
        assert_eq!(fs::read(backup).unwrap(), b"first");
    }

    #[test]
    #[ignore = "requires isolated WORKBENCH_EXCEL_FIXTURES"]
    fn real_workbook_fixtures_preview_and_commit_both_formats() {
        let fixtures = PathBuf::from(std::env::var_os("WORKBENCH_EXCEL_FIXTURES").unwrap());
        for (suffix, macro_enabled) in [("xlsx", false), ("xlsm", true)] {
            let dir = tempfile::tempdir().unwrap();
            let path = dir.path().join(format!("核对.{suffix}"));
            let backup = dir.path().join(format!("backup.{suffix}"));
            let original = fs::read(fixtures.join(format!("template.{suffix}"))).unwrap();
            fs::write(&path, &original).unwrap();
            let edits = vec![
                edit("A1", CellContent::Text("=2+3".into())),
                edit("B2", CellContent::Number(123.45)),
                edit("D2", CellContent::Empty),
                edit("E2", CellContent::Boolean(true)),
            ];
            assert!(ooxml::inspect(&original, macro_enabled)
                .unwrap()
                .iter()
                .any(|name| name == "Data"));
            let preview = ooxml::preview(&original, macro_enabled, &edits).unwrap();
            assert_eq!(preview[1].before["value"].as_f64(), Some(10.0));
            assert_eq!(fs::read(&path).unwrap(), original);
            let plan = Plan {
                owner: "main".into(),
                workspace: "fixture".into(),
                relative: format!("核对.{suffix}"),
                canonical: path.clone(),
                fingerprint: fingerprint(&original),
                backup: backup.clone(),
                edits,
                created: Instant::now(),
            };
            let saved = commit_plan(&plan, &path).unwrap();
            assert_eq!(saved.edited, 4);
            assert_eq!(fs::read(&backup).unwrap(), original);
            let preserved = ooxml::preview(
                &fs::read(&path).unwrap(),
                macro_enabled,
                &[edit("C2", CellContent::Empty)],
            )
            .unwrap();
            assert_eq!(
                preserved[0].before,
                serde_json::json!({"kind":"formula","value":"=B2*2"})
            );
            for (file, name) in [(&path, "edited"), (&backup, "backup")] {
                fs::copy(file, fixtures.join(format!("{name}.{suffix}"))).unwrap();
            }
        }
    }
}
