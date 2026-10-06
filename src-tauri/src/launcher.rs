/// 秒开应用/网页：优先本地客户端（开始菜单 .lnk 解析为 exe 直启，比 start 快），找不到才走 target
#[tauri::command]
pub fn launch_app(target: String, local_name: Option<String>) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        if let Some(name) = local_name.as_deref() {
            if let Some(lnk) = find_start_menu_shortcut(name) {
                // 解析快捷方式为 exe 直启（跳过 cmd/start 的慢链路）
                if let Ok(link) = lnk::ShellLink::open(&lnk, lnk::encoding::WINDOWS_1252) {
                    if let Some(exe) = link.link_target().filter(|s| !s.trim().is_empty()) {
                        let c = std::process::Command::new(&exe)
                            .creation_flags(CREATE_NO_WINDOW)
                            .spawn();
                        if c.is_ok() {
                            return Ok(());
                        }
                    }
                }
                // 解析失败 → 退回 start .lnk
                std::process::Command::new("cmd")
                    .args(["/C", "start", "", &lnk])
                    .creation_flags(CREATE_NO_WINDOW)
                    .spawn()
                    .map_err(|e| e.to_string())?;
                return Ok(());
            }
        }
        std::process::Command::new("cmd")
            .args(["/C", "start", "", &target])
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .map_err(|e| e.to_string())?;
        Ok(())
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = local_name;
        std::process::Command::new("open")
            .arg(&target)
            .spawn()
            .map_err(|e| e.to_string())?;
        Ok(())
    }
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
