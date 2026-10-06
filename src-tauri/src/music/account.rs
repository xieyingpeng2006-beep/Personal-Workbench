use tauri::Manager;
static COOKIE_WRITE: std::sync::Mutex<()> = std::sync::Mutex::new(());
pub(super) fn cookie_file(app: &tauri::AppHandle) -> Result<std::path::PathBuf, String> {
    Ok(app
        .path()
        .app_config_dir()
        .map_err(|e| format!("配置目录不可用: {e}"))?
        .join("music.cookie"))
}

pub(super) fn parse_cookie_map(raw: &str) -> Result<serde_json::Value, String> {
    let text = raw.trim();
    if text.is_empty() {
        return Ok(serde_json::json!({}));
    }
    if text.starts_with('{') || text.starts_with('[') {
        let value: serde_json::Value =
            serde_json::from_str(text).map_err(|_| "账号配置格式损坏，请修复配置文件")?;
        if !value.is_object() {
            return Err("账号配置必须是 JSON 对象".into());
        }
        Ok(value)
    } else {
        Ok(serde_json::json!({ "netease": text }))
    }
}

pub(super) fn read_cookie_map(app: &tauri::AppHandle) -> Result<serde_json::Value, String> {
    let raw = crate::files::read_optional(&cookie_file(app)?)?.unwrap_or_default();
    parse_cookie_map(&raw)
}

pub(super) fn read_cookie(
    app: &tauri::AppHandle,
    platform: &str,
) -> Result<Option<String>, String> {
    let map = read_cookie_map(app)?;
    let Some(value) = map[platform]
        .as_str()
        .map(str::trim)
        .filter(|v| !v.is_empty())
    else {
        return Ok(None);
    };
    Ok(Some(if value.contains('=') {
        value.to_string()
    } else {
        format!("MUSIC_U={value}")
    }))
}

pub(super) fn set_music_cookie_impl(
    app: tauri::AppHandle,
    platform: String,
    cookie: String,
) -> Result<(), String> {
    if !matches!(platform.as_str(), "netease" | "kugou") {
        return Err("未知音源".into());
    }
    let _guard = COOKIE_WRITE.lock().map_err(|_| "账号配置状态不可用")?;
    let path = cookie_file(&app)?;
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let mut map = read_cookie_map(&app)?;
    map[platform.as_str()] = cookie.trim().into();
    crate::files::atomic_write(
        &path,
        serde_json::to_string(&map)
            .map_err(|e| e.to_string())?
            .as_bytes(),
    )
}

pub(super) fn has_music_cookie_impl(
    app: tauri::AppHandle,
    platform: String,
) -> Result<bool, String> {
    Ok(read_cookie(&app, &platform)?.is_some())
}
