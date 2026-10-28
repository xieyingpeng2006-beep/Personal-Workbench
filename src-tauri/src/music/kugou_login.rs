//! Native-only official login. Remote documents receive no application IPC capability.
use serde::Serialize;
use std::time::{Duration, Instant};
use tauri::{Emitter, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use tokio::sync::Mutex;

// The same official login document used by the website's popup. The homepage's
// fixed-width header places its login button outside an 800px webview.
const LOGIN_URL: &str = "https://login-user.kugou.com/login/?appid=1014&ref=https://www.kugou.com/reg/web/&redirect_uri=https://staticssl.kugou.com/common/html/login/regok.html&callback=UsLoginCallback";
const COOKIE_URL: &str = "https://www.kugou.com/";
const SIZE: (f64, f64) = (640.0, 520.0);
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
    let _ = app.emit_to("main", "kugou-login-state", state);
}
fn label(id: &str) -> String {
    format!("kugou-login-{id}")
}
fn allowed_navigation(url: &tauri::Url) -> bool {
    url.scheme() == "https"
        && url.port_or_known_default() == Some(443)
        && url.username().is_empty()
        && url.password().is_none()
        && url
            .host_str()
            .is_some_and(|host| host == "kugou.com" || host.ends_with(".kugou.com"))
}
// cookies_for_url already restricts URL applicability; repeat the domain boundary defensively.
fn extract_session(cookies: &[tauri::webview::Cookie<'_>]) -> Result<Option<String>, ()> {
    let mut fields = std::collections::BTreeMap::new();
    for cookie in cookies {
        let domain = cookie.domain().unwrap_or("").trim_start_matches('.');
        if !(domain == "kugou.com" || domain == "www.kugou.com")
            || !matches!(cookie.name(), "KuGoo" | "kg_mid" | "kg_dfid")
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
        if fields.get(cookie.name()).is_some_and(|old| old != &value) {
            return Err(());
        }
        fields.insert(cookie.name(), value);
    }
    let raw = fields
        .iter()
        .map(|(k, v)| format!("{k}={v}"))
        .collect::<Vec<_>>()
        .join("; ");
    let parsed = super::kugou::cookie_fields(&raw);
    Ok((parsed
        .get("KugooID")
        .is_some_and(|v| !v.is_empty() && v != "0" && v.bytes().all(|b| b.is_ascii_digit()))
        && parsed.get("t").is_some_and(|v| !v.is_empty()))
    .then_some(raw))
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
        match super::account::store::save(&app, "kugou", &cookie).await {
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
pub async fn open_kugou_login_webview(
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
    .title("酷狗音乐 · 官方登录")
    .inner_size(SIZE.0, SIZE.1)
    .min_inner_size(480.0, 420.0)
    .center()
    .incognito(true)
    .on_navigation(allowed_navigation)
    .on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny)
    .build()
    .map_err(|_| "官方登录窗口创建失败，请重试".to_string())?;
    state.session_id = id.clone();
    state.update("waiting", "请在官方窗口扫码或使用手机登录，并完成验证…");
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
pub async fn kugou_login_status(
    app: tauri::AppHandle,
    window: tauri::Webview,
) -> Result<LoginState, String> {
    main_only(&window)?;
    Ok(app.state::<LoginManager>().0.lock().await.clone())
}
#[tauri::command]
pub async fn cancel_kugou_login(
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
    fn login_navigation_and_cookie_scope_are_platform_specific() {
        assert!(allowed_navigation(&LOGIN_URL.parse().unwrap()));
        for raw in [
            "http://www.kugou.com",
            "https://kugou.com.evil.test",
            "https://music.163.com",
            "https://user@www.kugou.com",
        ] {
            assert!(!allowed_navigation(&raw.parse().unwrap()));
        }
        let cookie = tauri::webview::Cookie::build(("KuGoo", "KugooID%3D123%26t%3Dfixture"))
            .domain(".kugou.com")
            .secure(true)
            .http_only(true)
            .build();
        assert!(extract_session(&[cookie]).unwrap().is_some());
        let unrelated = tauri::webview::Cookie::build(("KuGoo", "KugooID%3D123%26t%3Dfixture"))
            .domain("evil.test")
            .build();
        assert!(extract_session(&[unrelated]).unwrap().is_none());
    }
}
