//! Native system entry points. Playback remains owned by the WebView's player.
use serde::{Deserialize, Serialize};
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Mutex,
};
use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIcon, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager, WindowEvent,
};
#[cfg(not(target_os = "macos"))]
use tauri_plugin_global_shortcut::GlobalShortcutExt;
#[cfg(any(not(target_os = "macos"), test))]
use tauri_plugin_global_shortcut::{Code, Shortcut, ShortcutState};

const MAIN: &str = "main";
const CONTROL_EVENT: &str = "system-player-control";

#[derive(Clone, Copy, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub(crate) enum PlayerAction {
    Toggle,
    Play,
    Pause,
    Previous,
    Next,
}

#[derive(Clone, Copy, Debug, Deserialize, Default, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PlaybackSnapshot {
    playing: bool,
    loading: bool,
    has_song: bool,
    has_queue: bool,
}

#[derive(Default)]
struct BridgeState {
    session: Option<String>,
    version: u64,
    command: u64,
    snapshot: PlaybackSnapshot,
}

impl BridgeState {
    fn media_current(&self, session: &str, incoming: u64, current: u64) -> bool {
        self.session.as_deref() == Some(session) && incoming > current
    }
    fn connect(&mut self, session: String, snapshot: PlaybackSnapshot) {
        self.session = Some(session);
        self.version = 0;
        self.command = 0;
        self.snapshot = snapshot;
    }
    fn update(&mut self, session: &str, version: u64, snapshot: PlaybackSnapshot) -> bool {
        if self.session.as_deref() != Some(session) || version <= self.version {
            return false;
        }
        self.version = version;
        self.snapshot = snapshot;
        true
    }
    fn disconnect(&mut self, session: &str) -> bool {
        if self.session.as_deref() != Some(session) {
            return false;
        }
        *self = Self::default();
        true
    }
    fn control(&mut self, action: PlayerAction) -> Option<ControlEvent> {
        let session = self.session.as_ref()?;
        let enabled = match action {
            PlayerAction::Toggle => self.snapshot.has_song || self.snapshot.loading,
            PlayerAction::Play => {
                self.snapshot.has_song && !self.snapshot.playing && !self.snapshot.loading
            }
            PlayerAction::Pause => self.snapshot.playing || self.snapshot.loading,
            PlayerAction::Previous | PlayerAction::Next => self.snapshot.has_queue,
        };
        if !enabled {
            return None;
        }
        self.command += 1;
        Some(ControlEvent {
            session: session.clone(),
            sequence: self.command,
            action,
        })
    }
}

#[derive(Clone, Serialize)]
struct ControlEvent {
    session: String,
    sequence: u64,
    action: PlayerAction,
}

struct TrayItems {
    _icon: TrayIcon,
    window: MenuItem<tauri::Wry>,
    play: MenuItem<tauri::Wry>,
    previous: MenuItem<tauri::Wry>,
    next: MenuItem<tauri::Wry>,
}

#[derive(Default)]
struct Inner {
    tray: Option<TrayItems>,
    bridge: BridgeState,
    startup_errors: Vec<String>,
    #[cfg(windows)]
    smtc: Option<crate::system_media::Controls>,
    media_version: u64,
    media_art: Option<crate::system_media::Artwork>,
    media_task: Option<futures_util::future::AbortHandle>,
}

#[derive(Default)]
pub struct SystemIntegration {
    inner: Mutex<Inner>,
    exiting: AtomicBool,
}

fn play_label(snapshot: PlaybackSnapshot) -> &'static str {
    if snapshot.loading {
        "取消加载"
    } else if snapshot.playing {
        "暂停"
    } else {
        "播放"
    }
}

fn apply_playback(inner: &Inner) -> tauri::Result<()> {
    #[cfg(windows)]
    if let Some(smtc) = &inner.smtc {
        let snapshot = inner.bridge.snapshot;
        report(smtc.playback(
            inner.bridge.session.is_some(),
            snapshot.playing,
            snapshot.has_song,
            snapshot.has_queue,
        ));
    }
    if let Some(tray) = &inner.tray {
        let ready = inner.bridge.session.is_some();
        let snapshot = inner.bridge.snapshot;
        tray.play.set_text(play_label(snapshot))?;
        tray.play
            .set_enabled(ready && (snapshot.has_song || snapshot.loading))?;
        tray.previous.set_enabled(ready && snapshot.has_queue)?;
        tray.next.set_enabled(ready && snapshot.has_queue)?;
    }
    Ok(())
}

fn report(result: Result<(), impl std::fmt::Display>) {
    if let Err(error) = result {
        eprintln!("系统集成操作失败：{error}");
    }
}

fn sync_window_label(app: &AppHandle) -> tauri::Result<()> {
    if let Some(window) = app.get_window(MAIN) {
        let visible = window.is_visible()? && !window.is_minimized()?;
        let state = app.state::<SystemIntegration>();
        let inner = state.inner.lock().expect("system integration poisoned");
        if let Some(tray) = &inner.tray {
            tray.window.set_text(if visible {
                "隐藏窗口"
            } else {
                "显示窗口"
            })?;
        }
    }
    Ok(())
}

fn show_window(app: &AppHandle) -> tauri::Result<()> {
    if let Some(window) = app.get_window(MAIN) {
        window.show()?;
        window.unminimize()?;
        window.set_focus()?;
        sync_window_label(app)?;
    }
    Ok(())
}

#[cfg(target_os = "macos")]
pub(crate) fn reopen(app: &AppHandle) {
    report(show_window(app));
}

fn toggle_window(app: &AppHandle) -> tauri::Result<()> {
    if let Some(window) = app.get_window(MAIN) {
        if window.is_visible()? && !window.is_minimized()? {
            window.hide()?;
        } else {
            return show_window(app);
        }
        sync_window_label(app)?;
    }
    Ok(())
}

fn menu_action(id: &str) -> Option<PlayerAction> {
    match id {
        "system-play" => Some(PlayerAction::Toggle),
        "system-previous" => Some(PlayerAction::Previous),
        "system-next" => Some(PlayerAction::Next),
        _ => None,
    }
}

pub(crate) fn route_player(app: &AppHandle, action: PlayerAction) {
    // Keep sequence allocation and emissions on one thread: quick keys must
    // not be reordered when native callbacks originate on different threads.
    let handle = app.clone();
    report(app.run_on_main_thread(move || {
        let state = handle.state::<SystemIntegration>();
        if state.exiting.load(Ordering::SeqCst) {
            return;
        }
        let event = state
            .inner
            .lock()
            .expect("system integration poisoned")
            .bridge
            .control(action);
        if let Some(event) = event {
            report(handle.emit_to(MAIN, CONTROL_EVENT, event));
        }
    }));
}

fn quit(app: &AppHandle) {
    app.state::<SystemIntegration>()
        .exiting
        .store(true, Ordering::SeqCst);
    shutdown(app);
    app.exit(0);
}

#[cfg(any(not(target_os = "macos"), test))]
const MEDIA_KEYS: [Code; 3] = [
    Code::MediaPlayPause,
    Code::MediaTrackNext,
    Code::MediaTrackPrevious,
];

#[cfg(any(not(target_os = "macos"), test))]
fn shortcut_action(shortcut: &Shortcut, state: ShortcutState) -> Option<PlayerAction> {
    if state != ShortcutState::Pressed {
        return None;
    }
    MEDIA_KEYS
        .iter()
        .zip([
            PlayerAction::Toggle,
            PlayerAction::Next,
            PlayerAction::Previous,
        ])
        .find_map(|(code, action)| (*shortcut == Shortcut::new(None, *code)).then_some(action))
}

#[cfg(not(target_os = "macos"))]
pub fn setup_shortcuts(app: &tauri::App) {
    #[cfg(windows)]
    match crate::system_media::Controls::new(app) {
        Ok(smtc) => {
            if let Ok(directory) = app.path().app_cache_dir() {
                report(crate::library::covers::collect(
                    &directory.join("system-covers"),
                    &std::collections::HashSet::new(),
                ));
            }
            app.state::<SystemIntegration>()
                .inner
                .lock()
                .expect("system integration poisoned")
                .smtc = Some(smtc);
            // Exclusive route: never register the same hardware keys twice.
            return;
        }
        Err(error) => record_startup_error(
            app.handle(),
            format!("系统媒体面板初始化失败，保留媒体键回退：{error}"),
        ),
    }
    let plugin = tauri_plugin_global_shortcut::Builder::new()
        .with_handler(|app, shortcut, event| {
            if let Some(action) = shortcut_action(shortcut, event.state()) {
                route_player(app, action);
            }
        })
        .build();
    let errors;
    if let Err(error) = app.handle().plugin(plugin) {
        errors = vec![format!("媒体键初始化失败：{error}")];
    } else {
        // Register independently: a conflict on one key must not disable others.
        errors = register_media_keys(|shortcut| {
            app.global_shortcut()
                .register(shortcut)
                .map_err(|e| e.to_string())
        });
    }
    for error in errors {
        record_startup_error(app.handle(), error);
    }
}

#[cfg(any(not(target_os = "macos"), test))]
fn register_media_keys(mut register: impl FnMut(Shortcut) -> Result<(), String>) -> Vec<String> {
    let mut errors = Vec::new();
    for code in MEDIA_KEYS {
        if let Err(error) = register(Shortcut::new(None, code)) {
            errors.push(format!("媒体键 {code:?} 注册失败（可能已被占用）：{error}"));
        }
    }
    errors
}

pub fn record_startup_error(app: &AppHandle, error: String) {
    eprintln!("{error}");
    app.state::<SystemIntegration>()
        .inner
        .lock()
        .expect("system integration poisoned")
        .startup_errors
        .push(error);
}

pub fn shutdown(app: &AppHandle) {
    app.state::<SystemIntegration>()
        .exiting
        .store(true, Ordering::SeqCst);
    #[cfg(not(target_os = "macos"))]
    if let Some(shortcuts) =
        app.try_state::<tauri_plugin_global_shortcut::GlobalShortcut<tauri::Wry>>()
    {
        report(shortcuts.unregister_all());
    }
    #[cfg(windows)]
    {
        let state = app.state::<SystemIntegration>();
        let mut inner = state.inner.lock().expect("system integration poisoned");
        if let Some(task) = inner.media_task.take() {
            task.abort();
        }
        inner.smtc.take();
        inner.media_art.take();
    }
}

pub fn setup(app: &mut tauri::App) -> tauri::Result<()> {
    let window = MenuItem::with_id(app, "system-window", "隐藏窗口", true, None::<&str>)?;
    let play = MenuItem::with_id(app, "system-play", "播放", false, None::<&str>)?;
    let previous = MenuItem::with_id(app, "system-previous", "上一首", false, None::<&str>)?;
    let next = MenuItem::with_id(app, "system-next", "下一首", false, None::<&str>)?;
    let exit = MenuItem::with_id(app, "system-exit", "退出应用", true, None::<&str>)?;
    let separator = PredefinedMenuItem::separator(app)?;
    let menu = Menu::with_items(app, &[&window, &separator, &play, &previous, &next, &exit])?;
    let mut builder = TrayIconBuilder::with_id("workbench-system")
        .tooltip(&app.package_info().name)
        .menu(&menu)
        .show_menu_on_left_click(cfg!(target_os = "macos"))
        .on_menu_event(|app, event| {
            if let Some(action) = menu_action(event.id().as_ref()) {
                route_player(app, action);
            } else {
                match event.id().as_ref() {
                    "system-window" => report(toggle_window(app)),
                    "system-exit" => quit(app),
                    _ => {}
                }
            }
        })
        .on_tray_icon_event(|tray, event| {
            if !cfg!(target_os = "macos") && matches!(
                event,
                TrayIconEvent::Click {
                    button: MouseButton::Left,
                    button_state: MouseButtonState::Up,
                    ..
                }
            ) {
                report(show_window(tray.app_handle()));
            }
        });
    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }
    let icon = builder.build(app)?;
    app.state::<SystemIntegration>()
        .inner
        .lock()
        .expect("system integration poisoned")
        .tray = Some(TrayItems {
        _icon: icon,
        window,
        play,
        previous,
        next,
    });
    Ok(())
}

fn should_hide(label: &str, tray_ready: bool, exiting: bool) -> bool {
    label == MAIN && tray_ready && !exiting
}

pub fn on_window_event(window: &tauri::Window, event: &WindowEvent) {
    let app = window.app_handle();
    let state = app.state::<SystemIntegration>();
    if let WindowEvent::CloseRequested { api, .. } = event {
        let ready = state
            .inner
            .lock()
            .expect("system integration poisoned")
            .tray
            .is_some();
        if should_hide(window.label(), ready, state.exiting.load(Ordering::SeqCst)) {
            api.prevent_close();
            report(window.hide());
            report(sync_window_label(app));
        }
    } else if window.label() == MAIN
        && matches!(event, WindowEvent::Focused(_) | WindowEvent::Resized(_))
    {
        report(sync_window_label(app));
    }
}

// Run all native menu mutations on the event-loop thread. Never block that thread
// on a mutex held by a worker waiting for a menu update.
async fn on_main<T: Send + 'static>(
    app: AppHandle,
    action: impl FnOnce(&AppHandle) -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    let (send, receive) = tokio::sync::oneshot::channel();
    let handle = app.clone();
    app.run_on_main_thread(move || {
        let _ = send.send(action(&handle));
    })
    .map_err(|e| e.to_string())?;
    receive.await.map_err(|e| e.to_string())?
}

fn ensure_main(window: &tauri::Webview) -> Result<(), String> {
    if window.label() == MAIN {
        Ok(())
    } else {
        Err("系统播放器桥接仅允许主窗口使用".into())
    }
}

#[tauri::command]
pub async fn system_player_connect(
    window: tauri::Webview,
    app: AppHandle,
    session: String,
    snapshot: PlaybackSnapshot,
) -> Result<Vec<String>, String> {
    ensure_main(&window)?;
    if session.is_empty() || session.len() > 128 {
        return Err("无效的播放器会话".into());
    }
    on_main(app, move |app| {
        let state = app.state::<SystemIntegration>();
        if state.exiting.load(Ordering::SeqCst) {
            return Err("应用正在退出".into());
        }
        let mut inner = state.inner.lock().map_err(|e| e.to_string())?;
        inner.media_version = 0;
        if let Some(task) = inner.media_task.take() {
            task.abort();
        }
        #[cfg(windows)]
        if let Some(smtc) = &inner.smtc {
            report(smtc.metadata(None));
        }
        inner.media_art.take();
        inner.bridge.connect(session, snapshot);
        apply_playback(&inner).map_err(|e| e.to_string())?;
        Ok(inner.startup_errors.clone())
    })
    .await
}

#[tauri::command]
pub async fn system_player_sync(
    window: tauri::Webview,
    app: AppHandle,
    session: String,
    version: u64,
    snapshot: PlaybackSnapshot,
) -> Result<(), String> {
    ensure_main(&window)?;
    on_main(app, move |app| {
        let state = app.state::<SystemIntegration>();
        let mut inner = state.inner.lock().map_err(|e| e.to_string())?;
        if inner.bridge.update(&session, version, snapshot) {
            apply_playback(&inner).map_err(|e| e.to_string())?;
        }
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn system_player_disconnect(
    window: tauri::Webview,
    app: AppHandle,
    session: String,
) -> Result<(), String> {
    ensure_main(&window)?;
    on_main(app, move |app| {
        let state = app.state::<SystemIntegration>();
        let mut inner = state.inner.lock().map_err(|e| e.to_string())?;
        if inner.bridge.disconnect(&session) {
            if let Some(task) = inner.media_task.take() {
                task.abort();
            }
            #[cfg(windows)]
            if let Some(smtc) = &inner.smtc {
                report(smtc.metadata(None));
            }
            inner.media_art.take();
            apply_playback(&inner).map_err(|e| e.to_string())?;
        }
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn system_media_metadata(
    window: tauri::Webview,
    app: AppHandle,
    session: String,
    version: u64,
    metadata: Option<crate::system_media::Metadata>,
) -> Result<(), String> {
    ensure_main(&window)?;
    if let Some(metadata) = &metadata {
        metadata.validate()?;
    }
    let expected_session = session.clone();
    let value = metadata.clone();
    let (abort, registration) = futures_util::future::AbortHandle::new_pair();
    let accepted = on_main(app.clone(), move |app| {
        let state = app.state::<SystemIntegration>();
        let mut inner = state.inner.lock().map_err(|error| error.to_string())?;
        if !inner
            .bridge
            .media_current(&session, version, inner.media_version)
        {
            return Ok(false);
        }
        inner.media_version = version;
        if let Some(task) = inner.media_task.replace(abort) {
            task.abort();
        }
        #[cfg(windows)]
        if let Some(smtc) = &inner.smtc {
            report(smtc.metadata(value.as_ref()));
        }
        inner.media_art.take();
        Ok(true)
    })
    .await?;
    if !accepted {
        return Ok(());
    }
    #[cfg(windows)]
    if let Some(metadata) = metadata {
        // Download/decode/storage happen outside the ordered bridge IPC and UI thread.
        tauri::async_runtime::spawn(async move {
            let result = futures_util::future::Abortable::new(
                async {
                    let Some(artwork) = crate::system_media::artwork(&app, &metadata).await? else {
                        return Ok(());
                    };
                    let thumbnail_path = artwork.path.clone();
                    let reference = tauri::async_runtime::spawn_blocking(move || {
                        crate::system_media::thumbnail(&thumbnail_path)
                    })
                    .await
                    .map_err(|error| error.to_string())??;
                    on_main(app, move |app| {
                        let state = app.state::<SystemIntegration>();
                        let mut inner = state.inner.lock().map_err(|error| error.to_string())?;
                        if inner.bridge.session.as_deref() == Some(&expected_session)
                            && inner.media_version == version
                        {
                            if let Some(smtc) = &inner.smtc {
                                report(smtc.thumbnail(&reference));
                            }
                            inner.media_art = Some(artwork);
                        }
                        Ok(())
                    })
                    .await
                },
                registration,
            )
            .await;
            if let Ok(Err(error)) = result {
                eprintln!("系统媒体封面更新失败：{error}");
            }
        });
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn smtc_explicit_controls_are_idempotent_and_metadata_is_session_ordered() {
        let mut state = BridgeState::default();
        state.connect("current".into(), loaded());
        assert!(state.control(PlayerAction::Play).is_some());
        assert!(state.control(PlayerAction::Pause).is_none());
        state.update(
            "current",
            1,
            PlaybackSnapshot {
                playing: true,
                ..loaded()
            },
        );
        assert!(state.control(PlayerAction::Play).is_none());
        assert!(state.control(PlayerAction::Pause).is_some());
        assert!(state.media_current("current", 2, 1));
        assert!(!state.media_current("old", 100, 1));
        assert!(!state.media_current("current", 1, 2));
        assert!(!state.media_current("current", 2, 2));
        state.disconnect("current");
        assert!(!state.media_current("current", 3, 2));
    }

    fn loaded() -> PlaybackSnapshot {
        PlaybackSnapshot {
            has_song: true,
            has_queue: true,
            ..Default::default()
        }
    }

    #[test]
    fn tray_ids_route_only_the_three_player_actions() {
        assert_eq!(menu_action("system-play"), Some(PlayerAction::Toggle));
        assert_eq!(menu_action("system-previous"), Some(PlayerAction::Previous));
        assert_eq!(menu_action("system-next"), Some(PlayerAction::Next));
        for id in ["system-exit", "system-window", "other-play", ""] {
            assert_eq!(menu_action(id), None);
        }
    }

    #[test]
    fn media_keys_route_on_press_only_and_require_exact_modifiers() {
        use tauri_plugin_global_shortcut::Modifiers;
        for (code, action) in MEDIA_KEYS.into_iter().zip([
            PlayerAction::Toggle,
            PlayerAction::Next,
            PlayerAction::Previous,
        ]) {
            assert_eq!(
                shortcut_action(&Shortcut::new(None, code), ShortcutState::Pressed),
                Some(action)
            );
            assert_eq!(
                shortcut_action(&Shortcut::new(None, code), ShortcutState::Released),
                None
            );
            assert_eq!(
                shortcut_action(
                    &Shortcut::new(Some(Modifiers::CONTROL), code),
                    ShortcutState::Pressed
                ),
                None
            );
        }
        assert_eq!(
            shortcut_action(&Shortcut::new(None, Code::KeyP), ShortcutState::Pressed),
            None
        );
    }

    #[test]
    fn one_registration_conflict_preserves_other_keys_and_reports_the_failure() {
        let mut attempted = Vec::new();
        let mut registered = Vec::new();
        let errors = register_media_keys(|shortcut| {
            attempted.push(shortcut);
            if shortcut == Shortcut::new(None, Code::MediaPlayPause) {
                Err("already registered".into())
            } else {
                registered.push(shortcut);
                Ok(())
            }
        });
        assert_eq!(attempted.len(), 3);
        assert_eq!(
            registered,
            vec![
                Shortcut::new(None, Code::MediaTrackNext),
                Shortcut::new(None, Code::MediaTrackPrevious)
            ]
        );
        assert_eq!(errors.len(), 1);
        assert!(errors[0].contains("MediaPlayPause"));
        assert!(errors[0].contains("already registered"));
    }

    #[test]
    fn all_registration_failures_are_visible() {
        let errors = register_media_keys(|_| Err("native unavailable".into()));
        assert_eq!(errors.len(), 3);
        assert!(register_media_keys(|_| Ok(())).is_empty());
    }

    #[test]
    fn close_hides_only_main_with_a_ready_tray_and_never_during_exit() {
        assert!(should_hide("main", true, false));
        assert!(!should_hide("secondary", true, false));
        assert!(!should_hide("main", false, false));
        assert!(!should_hide("main", true, true));
    }

    #[test]
    fn unready_and_empty_players_do_not_receive_native_controls() {
        let mut state = BridgeState::default();
        assert!(state.control(PlayerAction::Toggle).is_none());
        state.connect("ready".into(), PlaybackSnapshot::default());
        for action in [
            PlayerAction::Toggle,
            PlayerAction::Previous,
            PlayerAction::Next,
        ] {
            assert!(state.control(action).is_none());
        }
        state.update(
            "ready",
            1,
            PlaybackSnapshot {
                loading: true,
                ..Default::default()
            },
        );
        assert!(state.control(PlayerAction::Toggle).is_some());
        assert!(state.control(PlayerAction::Next).is_none());
    }

    #[test]
    fn tray_and_shortcuts_share_session_and_strict_command_order() {
        let mut state = BridgeState::default();
        state.connect("current".into(), loaded());
        let first = state.control(menu_action("system-play").unwrap()).unwrap();
        let second = state
            .control(
                shortcut_action(
                    &Shortcut::new(None, Code::MediaTrackNext),
                    ShortcutState::Pressed,
                )
                .unwrap(),
            )
            .unwrap();
        assert_eq!(first.session, "current");
        assert_eq!(second.session, "current");
        assert_eq!(first.sequence, 1);
        assert_eq!(second.sequence, 2);
        assert_eq!(second.action, PlayerAction::Next);
    }

    #[test]
    fn late_or_duplicate_state_updates_cannot_override_newer_snapshot() {
        let mut state = BridgeState::default();
        state.connect("current".into(), loaded());
        let playing = PlaybackSnapshot {
            playing: true,
            ..loaded()
        };
        assert!(state.update("current", 2, playing));
        assert!(!state.update("current", 1, loaded()));
        assert!(!state.update("current", 2, loaded()));
        assert!(!state.update("old", 100, loaded()));
        assert_eq!(state.snapshot, playing);
    }

    #[test]
    fn replacing_a_session_invalidates_old_disconnects_and_updates() {
        let mut state = BridgeState::default();
        state.connect("old".into(), loaded());
        state.control(PlayerAction::Next);
        state.connect("new".into(), PlaybackSnapshot::default());
        assert!(!state.disconnect("old"));
        assert!(!state.update("old", 100, loaded()));
        assert_eq!(state.session.as_deref(), Some("new"));
        assert_eq!(state.command, 0);
        assert_eq!(state.version, 0);
        assert!(state.control(PlayerAction::Toggle).is_none());
        assert!(state.disconnect("new"));
        assert!(state.session.is_none());
    }

    #[test]
    fn tray_text_reflects_actual_playback_and_loading_cancel_semantics() {
        assert_eq!(play_label(loaded()), "播放");
        assert_eq!(
            play_label(PlaybackSnapshot {
                playing: true,
                ..loaded()
            }),
            "暂停"
        );
        assert_eq!(
            play_label(PlaybackSnapshot {
                loading: true,
                ..loaded()
            }),
            "取消加载"
        );
        assert_eq!(
            play_label(PlaybackSnapshot {
                playing: true,
                loading: true,
                ..loaded()
            }),
            "取消加载"
        );
    }
}
