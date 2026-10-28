//! Native-only official login. Remote documents receive no application IPC capability.
use serde::Serialize;
use std::time::{Duration, Instant};
use tauri::{Emitter, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use tokio::sync::Mutex;

const LOGIN_URL: &str = "https://music.163.com/#/login";
const COOKIE_URL: &str = "https://music.163.com/";
const SIZE: (f64, f64) = (800.0, 600.0);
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
    let _ = app.emit_to("main", "netease-login-state", state);
}
fn label(id: &str) -> String {
    format!("netease-login-{id}")
}
fn allowed_navigation(url: &tauri::Url) -> bool {
    url.scheme() == "https"
        && url.port_or_known_default() == Some(443)
        && url.username().is_empty()
        && url.password().is_none()
        && url.host_str().is_some_and(|host| {
            host == "music.163.com"
                || host.ends_with(".music.163.com")
                || matches!(host, "reg.163.com" | "passport.163.com")
        })
}
// cookies_for_url already restricts URL applicability; repeat the domain boundary defensively.
fn extract_music_u(cookies: &[tauri::webview::Cookie<'_>]) -> Result<Option<String>, ()> {
    let mut value: Option<String> = None;
    for cookie in cookies {
        if cookie.name() != "MUSIC_U" {
            continue;
        }
        let domain = cookie.domain().unwrap_or("").trim_start_matches('.');
        if !matches!(domain, "music.163.com" | "163.com") {
            continue;
        }
        let candidate = cookie.value();
        if candidate.is_empty() {
            continue;
        }
        if candidate.len() > 16384
            || candidate
                .bytes()
                .any(|b| !b.is_ascii_graphic() || matches!(b, b';' | b',' | b'"' | b'\\'))
        {
            return Err(());
        }
        if value.as_ref().is_some_and(|old| old != candidate) {
            return Err(());
        }
        value = Some(candidate.into());
    }
    Ok(value.map(|value| {
        let mut session = format!("MUSIC_U={value}");
        // Retain only the official CSRF companion, never unrelated browsing cookies.
        if let Some(csrf) = cookies.iter().find(|cookie| {
            cookie.name() == "__csrf"
                && matches!(
                    cookie.domain().unwrap_or("").trim_start_matches('.'),
                    "music.163.com" | "163.com"
                )
                && !cookie.value().is_empty()
                && cookie.value().len() <= 256
                && cookie.value().bytes().all(|b| b.is_ascii_alphanumeric())
        }) {
            session.push_str(&format!("; __csrf={}", csrf.value()));
        }
        session
    }))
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
        let cookie = match extract_music_u(&cookies) {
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
        match super::account::store::save(&app, "netease", &cookie).await {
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
pub async fn open_netease_login_webview(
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
    .title("网易云音乐 · 官方登录")
    .inner_size(SIZE.0, SIZE.1)
    .min_inner_size(640.0, 480.0)
    .center()
    .incognito(true)
    .on_navigation(allowed_navigation)
    .on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny)
    .build()
    .map_err(|_| "官方登录窗口创建失败，请重试".to_string())?;
    state.session_id = id.clone();
    state.update("waiting", "等待扫码中…");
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
pub async fn netease_login_status(
    app: tauri::AppHandle,
    window: tauri::Webview,
) -> Result<LoginState, String> {
    main_only(&window)?;
    Ok(app.state::<LoginManager>().0.lock().await.clone())
}
#[tauri::command]
pub async fn cancel_netease_login(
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
    fn cookie(value: &str, domain: &str) -> tauri::webview::Cookie<'static> {
        tauri::webview::Cookie::build(("MUSIC_U", value.to_owned()))
            .domain(domain.to_owned())
            .http_only(true)
            .secure(true)
            .build()
    }
    #[test]
    fn login_window_configuration_and_navigation_are_official_only() {
        assert_eq!(SIZE, (800.0, 600.0));
        assert_eq!(LOGIN_URL, "https://music.163.com/#/login");
        assert!(allowed_navigation(&LOGIN_URL.parse().unwrap()));
        for bad in [
            "http://music.163.com/",
            "https://music.163.com.evil.test/",
            "https://evil.test/",
            "https://music.163.com:444/",
            "file:///tmp/test",
            "https://evil@music.163.com/",
        ] {
            assert!(!allowed_navigation(&bad.parse().unwrap()));
        }
    }
    #[test]
    fn captures_http_only_cookie_without_unrelated_credentials() {
        let mut values = vec![cookie("test-only-token", ".music.163.com")];
        values.push(tauri::webview::Cookie::new("tracking", "ignore"));
        assert_eq!(
            extract_music_u(&values).unwrap().unwrap(),
            "MUSIC_U=test-only-token"
        );
        assert!(extract_music_u(&[cookie("other", "evil.test")])
            .unwrap()
            .is_none());
    }
    #[test]
    fn rejects_ambiguous_and_malformed_cookies() {
        assert!(
            extract_music_u(&[cookie("one", ".163.com"), cookie("two", "music.163.com")]).is_err()
        );
        for bad in ["one; other=two", "a\nb", "a b", "\"value\""] {
            assert!(extract_music_u(&[cookie(bad, "music.163.com")]).is_err());
        }
        assert!(extract_music_u(&[cookie("", "music.163.com")])
            .unwrap()
            .is_none());
        assert!(extract_music_u(&[cookie(&"a".repeat(16385), "music.163.com")]).is_err());
    }
    #[test]
    fn keeps_official_csrf_companion_without_tracking_cookies() {
        let result = extract_music_u(&[
            cookie("fixture-token", "music.163.com"),
            tauri::webview::Cookie::build(("__csrf", "csrfFixture123"))
                .domain(".music.163.com")
                .build(),
            tauri::webview::Cookie::build(("tracking", "ignored"))
                .domain(".music.163.com")
                .build(),
        ])
        .unwrap()
        .unwrap();
        assert_eq!(result, "MUSIC_U=fixture-token; __csrf=csrfFixture123");
    }
    #[test]
    fn only_current_waiting_session_can_commit_and_events_have_no_cookie() {
        let mut state = LoginState {
            session_id: "new".into(),
            ..Default::default()
        };
        state.update("waiting", "");
        assert!(state.waiting_for("new"));
        assert!(!state.waiting_for("old"));
        state.update("cancelled", "");
        assert!(!state.waiting_for("new"));
        state.update("saved", "");
        assert!(!state.active());
        let json = serde_json::to_value(&state).unwrap();
        assert_eq!(json.as_object().unwrap().len(), 4);
        assert!(json.get("cookie").is_none());
        assert_eq!(state.sequence, 3);
    }
}
