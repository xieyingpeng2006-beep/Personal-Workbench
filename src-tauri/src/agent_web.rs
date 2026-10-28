//! The official website owns its login/session. No cookies, page contents or tokens are extracted.
use serde::Deserialize;
use tauri::{Manager, PhysicalPosition, PhysicalSize, Webview, WebviewBuilder, WebviewUrl};
use tokio::sync::Mutex;
pub const LABEL: &str = "deepseek-web-chat";
#[derive(Default)]
pub struct ChatWeb(Mutex<Option<String>>);
#[derive(Deserialize)]
pub struct Bounds {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}
fn allowed(url: &tauri::Url) -> bool {
    url.scheme() == "https"
        && url.port_or_known_default() == Some(443)
        && url.username().is_empty()
        && url.password().is_none()
        && url
            .host_str()
            .is_some_and(|h| h == "deepseek.com" || h.ends_with(".deepseek.com"))
}
fn main_only(webview: &Webview) -> Result<(), String> {
    if webview.label() != "main" {
        return Err("仅主界面可以管理 Chat".into());
    }
    Ok(())
}
#[tauri::command]
pub async fn agent_web_show(webview: Webview, owner: String, bounds: Bounds) -> Result<(), String> {
    main_only(&webview)?;
    if owner.len() > 100 || owner.is_empty() {
        return Err("无效会话".into());
    }
    let window = webview.window();
    let size = window.inner_size().map_err(|e| e.to_string())?;
    if ![bounds.x, bounds.y, bounds.width, bounds.height]
        .iter()
        .all(|v| v.is_finite())
        || bounds.x < 0.0
        || bounds.y < 0.0
        || bounds.width < 100.0
        || bounds.height < 100.0
        || bounds.x + bounds.width > size.width as f64 + 2.0
        || bounds.y + bounds.height > size.height as f64 + 2.0
    {
        return Err("Chat 显示区域无效".into());
    }
    let app = webview.app_handle();
    let state = app.state::<ChatWeb>();
    let mut active = state.0.lock().await;
    let position = PhysicalPosition::new(bounds.x, bounds.y);
    let size = PhysicalSize::new(bounds.width, bounds.height);
    let child = if let Some(child) = app.get_webview(LABEL) {
        child
    } else {
        let profile = app
            .path()
            .app_local_data_dir()
            .map_err(|e| e.to_string())?
            .join("deepseek-web-profile");
        std::fs::create_dir_all(&profile).map_err(|e| e.to_string())?;
        let builder = WebviewBuilder::new(
            LABEL,
            WebviewUrl::External("https://chat.deepseek.com/".parse().expect("constant URL")),
        )
        .data_directory(profile)
        .disable_drag_drop_handler()
        .on_navigation(allowed)
        .on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny);
        // Async command runs off the UI thread; add_child dispatches creation to it.
        window
            .add_child(builder, position, size)
            .map_err(|e| format!("官方网页打开失败：{e}"))?
    };
    child.set_position(position).map_err(|e| e.to_string())?;
    child.set_size(size).map_err(|e| e.to_string())?;
    child.show().map_err(|e| e.to_string())?;
    *active = Some(owner);
    Ok(())
}
#[tauri::command]
pub async fn agent_web_hide(webview: Webview, owner: String) -> Result<(), String> {
    main_only(&webview)?;
    let state = webview.state::<ChatWeb>();
    let mut active = state.0.lock().await;
    if active.as_deref() == Some(&owner) {
        if let Some(child) = webview.app_handle().get_webview(LABEL) {
            child.hide().map_err(|e| e.to_string())?;
        }
        *active = None;
    }
    Ok(())
}
#[tauri::command]
pub async fn agent_web_reload(webview: Webview) -> Result<(), String> {
    main_only(&webview)?;
    if let Some(child) = webview.app_handle().get_webview(LABEL) {
        child.reload().map_err(|e| e.to_string())?;
    }
    Ok(())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_official_https_navigation() {
        for url in [
            "https://chat.deepseek.com/",
            "https://accounts.deepseek.com/login",
        ] {
            assert!(allowed(&url.parse().unwrap()));
        }
        for url in [
            "https://deepseek.com.evil.test/",
            "http://chat.deepseek.com/",
            "file:///C:/Windows",
            "https://user@chat.deepseek.com/",
            "https://chat.deepseek.com:8443/",
        ] {
            assert!(!allowed(&url.parse().unwrap()));
        }
    }
}
