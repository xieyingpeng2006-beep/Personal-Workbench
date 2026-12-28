use serde_json::Value;

#[cfg(windows)]
async fn run(input: Value) -> Result<Value, String> {
    use base64::{engine::general_purpose::STANDARD, Engine};
    use std::process::Stdio;
    use tokio::io::AsyncWriteExt;
    let exe = std::path::PathBuf::from(std::env::var_os("SystemRoot").ok_or("找不到 Windows")?)
        .join(r"System32\WindowsPowerShell\v1.0\powershell.exe");
    let mut child = tokio::process::Command::new(exe)
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-STA",
            "-Command",
            include_str!("outlook.ps1"),
        ])
        .creation_flags(0x08000000)
        .kill_on_drop(true)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| "无法启动系统日历连接器")?;
    let text = STANDARD.encode(input.to_string());
    child
        .stdin
        .take()
        .ok_or("日历输入不可用")?
        .write_all(format!("{text}\n").as_bytes())
        .await
        .map_err(|_| "日历连接失败")?;
    let out = tokio::time::timeout(std::time::Duration::from_secs(25), child.wait_with_output())
        .await
        .map_err(|_| "日历操作超时，请先刷新确认状态")?
        .map_err(|_| "日历服务不可用")?;
    let value: Value = serde_json::from_slice(&out.stdout)
        .map_err(|_| "日历服务不可用，请检查 Windows 日历或经典 Outlook 是否已就绪")?;
    if value.get("failed").is_some() {
        let code = value.get("code").and_then(Value::as_str).unwrap_or("unavailable");
        return Err(match code {
            "no_access" => "无法访问系统日历：权限未授权或被系统拒绝，请在系统隐私设置中开启日历权限".into(),
            "read_only" => "所选系统日历为只读，无法执行写入或删除操作".into(),
            "changed" => "目标日历事项已变更或不再存在，请刷新后重试".into(),
            "not_installed" => "未检测到经典 Outlook 安装或 COM 组件不可用".into(),
            "disconnected" => "所选日历已断开或不再可用，请重新连接".into(),
            _ => "日历服务当前不可用，请检查经典 Outlook 配置或稍后重试".into(),
        });
    }
    Ok(value)
}

#[tauri::command]
pub async fn calendar_request(
    window: tauri::Window,
    requests: tauri::State<'_, crate::requests::Requests>,
    request_id: String,
    input: Value,
) -> Result<Value, String> {
    if window.label() != "main" || input.to_string().len() > 16384 {
        return Err("无效的日历请求".into());
    }
    let op = input["op"].as_str().unwrap_or("");
    let provider = input["provider"].as_str().unwrap_or("");
    if !matches!(provider, "windows" | "outlook") {
        return Err("无效的日历来源".into());
    }
    if !matches!(op, "list" | "read" | "add" | "delete" | "open")
        || (matches!(op, "add" | "delete") && input["confirmed"] != true)
    {
        return Err("请先确认日历写入".into());
    }
    if op != "list"
        && input["calendar"]
            .as_str()
            .is_none_or(|s| s.trim().is_empty() || s.len() > 2048)
    {
        return Err("未指定有效的系统日历".into());
    }
    if op != "list"
        && chrono::NaiveDate::parse_from_str(input["date"].as_str().unwrap_or(""), "%Y-%m-%d")
            .is_err()
    {
        return Err("日历日期无效".into());
    }
    if op == "add"
        && chrono::NaiveTime::parse_from_str(input["time"].as_str().unwrap_or(""), "%H:%M").is_err()
    {
        return Err("日历时间无效".into());
    }
    if matches!(op, "delete" | "open")
        && input["id"]
            .as_str()
            .is_none_or(|s| s.trim().is_empty() || s.len() > 2048)
    {
        return Err("日历事项无效".into());
    }
    if op == "add"
        && (input["title"]
            .as_str()
            .is_none_or(|s| s.trim().is_empty() || s.len() > 600)
            || input["duration"]
                .as_i64()
                .is_none_or(|n| !(1..=1440).contains(&n)))
    {
        return Err("日历标题或时长无效".into());
    }
    requests
        .run(window.label(), Some(request_id), async {
            #[cfg(windows)]
            {
                run(input).await
            }
            #[cfg(not(windows))]
            {
                Err("该连接器仅支持 Windows".into())
            }
        })
        .await
}
