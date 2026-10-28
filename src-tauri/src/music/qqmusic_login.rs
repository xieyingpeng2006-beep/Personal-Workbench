//! Native-only official login. Remote documents receive no application IPC capability.
use serde::Serialize;
use std::time::{Duration, Instant};
use tauri::{Emitter, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use tokio::sync::Mutex;

// Official profile page provides QQ/WeChat login; keep its header visible at native width.
const LOGIN_URL: &str = "https://y.qq.com/n/ryqq/profile";
const COOKIE_URL: &str = "https://y.qq.com/";
const SIZE: (f64, f64) = (1040.0, 720.0);
const LIFETIME: Duration = Duration::from_secs(300);

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LoginState {
    session_id: String,
    sequence: u64,
    phase: String,
    message: String,
}
impl Default for LoginState {
    fn default() -> Self {
        Self {
            session_id: String::new(),
            sequence: 0,
            phase: "idle".into(),
            message: String::new(),
        }
    }
}
impl LoginState {
    fn active(&self) -> bool {
        matches!(self.phase.as_str(), "waiting" | "saving")
    }
    fn waiting_for(&self, id: &str) -> bool {
        self.session_id == id && self.phase == "waiting"
    }
    fn update(&mut self, phase: &str, message: &str) {
        self.sequence += 1;
        self.phase = phase.into();
        self.message = message.into();
    }
}
#[derive(Default)]
pub struct LoginManager(Mutex<LoginState>);
fn main_only(window: &tauri::Webview) -> Result<(), String> {
    if window.label() == "main" {
        Ok(())
    } else {
        Err("[forbidden] 仅主窗口可以管理登录".into())
    }
}
fn emit(app: &tauri::AppHandle, state: &LoginState) {
    let _ = app.emit_to("main", "qqmusic-login-state", state);
}
fn label(id: &str) -> String {
    format!("qqmusic-login-{id}")
}
fn allowed_navigation(url: &tauri::Url) -> bool {
    url.scheme() == "https"
        && url.port_or_known_default() == Some(443)
        && url.username().is_empty()
        && url.password().is_none()
        && url.host_str().is_some_and(|host| {
            matches!(
                host,
                "y.qq.com"
                    | "graph.qq.com"
                    | "xui.ptlogin2.qq.com"
                    | "ssl.ptlogin2.qq.com"
                    | "open.weixin.qq.com"
            )
        })
}
// cookies_for_url already restricts URL applicability; repeat the domain boundary defensively.
fn extract_session(cookies: &[tauri::webview::Cookie<'_>]) -> Result<Option<String>, ()> {
    let mut fields = std::collections::BTreeMap::new();
    for cookie in cookies {
        let domain = cookie.domain().unwrap_or("").trim_start_matches('.');
        if !matches!(domain, "qq.com" | "y.qq.com")
            || !(matches!(
                cookie.name(),
                "uin" | "wxuin" | "qqmusic_key" | "qm_keyst" | "musickey" | "login_type"
            ) || super::account::session::QQ_AUXILIARY_FIELDS.contains(&cookie.name()))
        {
            continue;
        }
        let value = cookie.value();
        if value.len() > 16384
            || value
                .bytes()
                .any(|b| !b.is_ascii_graphic() || matches!(b, b';' | b'\r' | b'\n'))
        {
            return Err(());
        }
        if value.is_empty() {
            continue;
        }
        if fields.get(cookie.name()).is_some_and(|v| v != &value) {
            return Err(());
        }
        fields.insert(cookie.name(), value);
    }
    let wx = fields.get("login_type") == Some(&"2");
    let uid = fields.get(if wx { "wxuin" } else { "uin" }).copied();
    let key = if wx {
        fields.get("qm_keyst")
    } else {
        fields
            .get("qqmusic_key")
            .or_else(|| fields.get("qm_keyst"))
            .or_else(|| fields.get("musickey"))
    }
    .copied();
    let (Some(uid), Some(key)) = (uid, key) else {
        return Ok(None);
    };
    let mut raw = format!(
        "uin={uid}; qqmusic_key={key}; tmeLoginType={}; login_type={}",
        if wx { "1" } else { "2" },
        if wx { "2" } else { "1" }
    );
    for name in super::account::session::QQ_AUXILIARY_FIELDS {
        // Do not mix QQ and WeChat OAuth sessions when both exist in the browser.
        if name.starts_with("wx") == wx {
            if let Some(value) = fields.get(name) {
                raw.push_str(&format!("; {name}={value}"));
            }
        }
    }
    if super::qqmusic::validate_cookie_format(&raw).is_err() {
        return Ok(None);
    }
    Ok(Some(raw))
}

fn close_window(app: &tauri::AppHandle, id: &str) -> Result<(), String> {
    if let Some(window) = app.get_webview_window(&label(id)) {
        window
            .close()
            .map_err(|_| "登录窗口关闭失败，请手动关闭".to_string())?;
    }
    Ok(())
}
async fn end_session(app: &tauri::AppHandle, id: &str, phase: &str, message: &str) {
    let manager = app.state::<LoginManager>();
    let mut state = manager.0.lock().await;
    if !state.waiting_for(id) {
        return;
    }
    state.update(phase, message);
    if close_window(app, id).is_err() {
        state.message.push_str("；请手动关闭登录窗口");
    }
    emit(app, &state);
}
async fn watch(app: tauri::AppHandle, id: String, window: WebviewWindow) {
    let started = Instant::now();
    loop {
        tokio::time::sleep(Duration::from_millis(800)).await;
        if !app.state::<LoginManager>().0.lock().await.waiting_for(&id) {
            return;
        }
        if started.elapsed() >= LIFETIME {
            end_session(&app, &id, "timeout", "登录等待已超时，请重新打开窗口").await;
            return;
        }
        let reader = window.clone();
        // WebView2 cookie retrieval must never run on its UI/event thread.
        let task = tauri::async_runtime::spawn_blocking(move || {
            reader.cookies_for_url(COOKIE_URL.parse().expect("constant URL"))
        });
        let cookies = match tokio::time::timeout(Duration::from_secs(10), task).await {
            Ok(Ok(Ok(cookies))) => cookies,
            _ => {
                end_session(&app, &id, "error", "读取登录会话失败，请重试").await;
                return;
            }
        };
        let cookie = match extract_session(&cookies) {
            Ok(Some(value)) => value,
            Ok(None) => continue,
            Err(()) => {
                end_session(&app, &id, "error", "登录会话格式异常，请重新登录").await;
                return;
            }
        };
        let manager = app.state::<LoginManager>();
        let mut state = manager.0.lock().await;
        if !state.waiting_for(&id) {
            return;
        }
        // This lock serializes cancellation, new windows and manual saves through the durable commit.
        state.update("saving", "正在保存账号…");
        emit(&app, &state);
        match super::account::store::save(&app, "qqmusic", &cookie).await {
            Ok(()) => {
                state.update("saved", "登录会话已保存");
                if close_window(&app, &id).is_err() {
                    state.message = "账号已保存，请手动关闭登录窗口".into();
                }
                emit(&app, &state);
            }
            Err(_) => {
                state.update("error", "账号保存失败，请检查本机存储后重试");
                let _ = close_window(&app, &id);
                emit(&app, &state);
            }
        }
        return;
    }
}
#[tauri::command]
pub async fn open_qqmusic_login_webview(
    app: tauri::AppHandle,
    window: tauri::Webview,
) -> Result<LoginState, String> {
    main_only(&window)?;
    let manager = app.state::<LoginManager>();
    let mut state = manager.0.lock().await;
    if state.active() {
        if let Some(existing) = app.get_webview_window(&label(&state.session_id)) {
            existing.show().map_err(|_| "登录窗口无法显示")?;
            existing.set_focus().map_err(|_| "登录窗口无法聚焦")?;
            return Ok(state.clone());
        }
    }
    // Close any leftover window from a failed save/close before opening another.
    close_window(&app, &state.session_id)?;
    let id = uuid::Uuid::new_v4().to_string();
    let login = WebviewWindowBuilder::new(
        &app,
        label(&id),
        WebviewUrl::External(LOGIN_URL.parse().expect("constant URL")),
    )
    .title("QQ音乐 · 官方登录")
    .inner_size(SIZE.0, SIZE.1)
    .min_inner_size(900.0, 640.0)
    .center()
    .incognito(true)
    .on_navigation(allowed_navigation)
    .on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny)
    .build()
    .map_err(|_| "官方登录窗口创建失败，请重试".to_string())?;
    state.session_id = id.clone();
    state.update(
        "waiting",
        "请点击官方页面的登录按钮，使用 QQ 或微信完成扫码…",
    );
    let owner = app.clone();
    let closed_id = id.clone();
    login.on_window_event(move |event| {
        if matches!(event, tauri::WindowEvent::Destroyed) {
            let app = owner.clone();
            let id = closed_id.clone();
            tauri::async_runtime::spawn(async move {
                end_session(&app, &id, "cancelled", "登录窗口已关闭").await;
            });
        }
    });
    emit(&app, &state);
    tauri::async_runtime::spawn(watch(app.clone(), id, login));
    Ok(state.clone())
}
#[tauri::command]
pub async fn qqmusic_login_status(
    app: tauri::AppHandle,
    window: tauri::Webview,
) -> Result<LoginState, String> {
    main_only(&window)?;
    Ok(app.state::<LoginManager>().0.lock().await.clone())
}
#[tauri::command]
pub async fn cancel_qqmusic_login(
    app: tauri::AppHandle,
    window: tauri::Webview,
    session_id: String,
) -> Result<LoginState, String> {
    main_only(&window)?;
    end_session(&app, &session_id, "cancelled", "已取消登录").await;
    Ok(app.state::<LoginManager>().0.lock().await.clone())
}
// Manual save/clear invalidates a pending scan before it can overwrite the user's newer choice.
pub(super) async fn save_manual(
    app: &tauri::AppHandle,
    platform: &str,
    cookie: &str,
) -> Result<(), String> {
    let manager = app.state::<LoginManager>();
    let mut state = manager.0.lock().await;
    close_window(app, &state.session_id)?;
    state.update("idle", "");
    emit(app, &state);
    super::account::store::save(app, platform, cookie).await
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn login_retains_only_matching_platform_renewal_fields() {
        let cookies: Vec<_> = [
            ("uin", "123"),
            ("qqmusic_key", "qq-fixture"),
            ("login_type", "1"),
            ("psrf_qqrefresh_token", "qq-refresh"),
            ("wxrefresh_token", "wrong-login"),
            ("tracking", "unrelated"),
        ]
        .into_iter()
        .map(|(name, value)| {
            tauri::webview::Cookie::build((name, value))
                .domain(".qq.com")
                .build()
        })
        .collect();
        let result = extract_session(&cookies).unwrap().unwrap();
        assert!(result.contains("psrf_qqrefresh_token=qq-refresh"));
        assert!(result.contains("login_type=1"));
        assert!(!result.contains("wrong-login"));
        assert!(!result.contains("unrelated"));
    }
    #[test]
    fn login_keeps_official_navigation_and_music_credentials_only() {
        assert!(allowed_navigation(&LOGIN_URL.parse().unwrap()));
        for url in [
            "https://y.qq.com.evil.test/",
            "http://y.qq.com/",
            "https://user@y.qq.com/",
            "https://music.163.com/",
        ] {
            assert!(!allowed_navigation(&url.parse().unwrap()));
        }
        let cookies = vec![
            tauri::webview::Cookie::build(("uin", "12345"))
                .domain(".qq.com")
                .build(),
            tauri::webview::Cookie::build(("qqmusic_key", "test-only-token"))
                .domain(".qq.com")
                .http_only(true)
                .build(),
            tauri::webview::Cookie::build(("unrelated", "secret"))
                .domain(".qq.com")
                .build(),
        ];
        let result = extract_session(&cookies).unwrap().unwrap();
        assert!(result.contains("uin=12345"));
        assert!(!result.contains("secret"));
        assert!(extract_session(&[tauri::webview::Cookie::build((
            "qqmusic_key",
            "test-only-token"
        ))
        .domain("evil.test")
        .build()])
        .unwrap()
        .is_none());
    }
}
