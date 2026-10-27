/// Open a URL or file as data, never as a cmd.exe command line.
#[tauri::command]
pub fn launch_app(target: String, local_name: Option<String>) -> Result<(), String> {
    let target = validated_target(&target)?;
    #[cfg(target_os = "windows")]
    {
        let selected = if target.starts_with("https://") || target.starts_with("http://") {
            local_name
                .as_deref()
                .and_then(find_start_menu_shortcut)
                .unwrap_or(target)
        } else {
            target
        };
        open_native(&selected)
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = local_name;
        tauri_plugin_opener::open_url(&target, None::<&str>).map_err(|error| error.to_string())
    }
}

fn validated_target(value: &str) -> Result<String, String> {
    let value = value.trim().trim_matches('"');
    if value.is_empty() || value.chars().any(char::is_control) {
        return Err("启动目标为空或包含控制字符".into());
    }
    if let Ok(url) = reqwest::Url::parse(value) {
        if matches!(url.scheme(), "http" | "https")
            && url.host_str().is_some()
            && url.username().is_empty()
            && url.password().is_none()
        {
            return Ok(url.to_string());
        }
    }
    let path = std::path::Path::new(value);
    let extension = path
        .extension()
        .and_then(|v| v.to_str())
        .unwrap_or_default();
    if !path.is_absolute()
        || !path.is_file()
        || !["exe", "lnk"]
            .iter()
            .any(|ext| extension.eq_ignore_ascii_case(ext))
    {
        return Err("请选择有效的 HTTP(S) 链接、EXE 程序或 LNK 快捷方式".into());
    }
    Ok(value.to_string())
}

#[cfg(target_os = "windows")]
fn open_native(target: &str) -> Result<(), String> {
    use windows::{
        core::{w, PCWSTR},
        Win32::UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL},
    };
    let target: Vec<u16> = target.encode_utf16().chain(Some(0)).collect();
    // ShellExecute opens .lnk itself, preserving shortcut arguments and working directory.
    // The UTF-16 filename/URL is one parameter; no shell expansion or interpolation.
    let result = unsafe {
        ShellExecuteW(
            None,
            w!("open"),
            PCWSTR(target.as_ptr()),
            None,
            None,
            SW_SHOWNORMAL,
        )
    };
    if result.0 as isize <= 32 {
        return Err(format!("启动失败（Windows 错误 {}）", result.0 as isize));
    }
    Ok(())
}

/// 在开始菜单（系统 + 用户）递归查找文件名含关键字的 .lnk 快捷方式
#[cfg(target_os = "windows")]
fn find_start_menu_shortcut(name: &str) -> Option<String> {
    let key = name.replace(" ", "").to_lowercase();
    if key.is_empty() {
        return None;
    }
    let roots = [
        std::env::var("ProgramData")
            .ok()
            .map(|p| p + "\\Microsoft\\Windows\\Start Menu\\Programs"),
        std::env::var("APPDATA")
            .ok()
            .map(|p| p + "\\Microsoft\\Windows\\Start Menu\\Programs"),
    ];
    for root in roots.into_iter().flatten() {
        let mut stack = vec![root];
        while let Some(dir) = stack.pop() {
            if let Ok(rd) = std::fs::read_dir(&dir) {
                for e in rd.flatten() {
                    let p = e.path();
                    if p.is_dir() {
                        stack.push(p.to_string_lossy().to_string());
                    } else if p
                        .extension()
                        .map(|x| x.eq_ignore_ascii_case("lnk"))
                        .unwrap_or(false)
                    {
                        let stem = p
                            .file_stem()
                            .map(|s| s.to_string_lossy().to_string())
                            .unwrap_or_default();
                        if stem.replace(" ", "").to_lowercase().contains(&key) {
                            return Some(p.to_string_lossy().to_string());
                        }
                    }
                }
            }
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn urls_remain_single_data_values_and_scripts_are_rejected() {
        let url = "https://example.invalid/?a=1&ver";
        assert_eq!(validated_target(url).unwrap(), url);
        for value in [
            "javascript:alert(1)",
            "file:///C:/x.cmd",
            "cmd /C ver",
            "https://user:pass@example.invalid",
            "https://example.invalid/\nver",
        ] {
            assert!(validated_target(value).is_err());
        }
    }
}
