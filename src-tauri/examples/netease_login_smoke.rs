//! Explicit native smoke: production login window/reader/state machine + isolated in-memory persistence.
//! Run: cargo run --offline --locked --example netease_login_smoke
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;
use tauri::Manager;
#[path = "../src/music/login.rs"]
mod login;
mod account {
    pub mod store {
        use super::super::*;
        pub async fn save(app: &tauri::AppHandle, _: &str, cookie: &str) -> Result<(), String> {
            let fixture = app.state::<Fixture>();
            if fixture.fail.load(Ordering::SeqCst) {
                return Err("[storage] test-only failure".into());
            }
            sqlx::query("INSERT INTO account(cookie) VALUES(?)")
                .bind(cookie)
                .execute(&fixture.pool)
                .await
                .map_err(|_| "fixture storage error".to_string())?;
            Ok(())
        }
    }
}
struct Fixture {
    pool: sqlx::SqlitePool,
    fail: AtomicBool,
}
async fn phase(app: &tauri::AppHandle, main: &tauri::WebviewWindow) -> serde_json::Value {
    serde_json::to_value(
        login::netease_login_status(app.clone(), main.as_ref().clone())
            .await
            .unwrap(),
    )
    .unwrap()
}
async fn wait_phase(app: &tauri::AppHandle, main: &tauri::WebviewWindow, expected: &str) {
    tokio::time::timeout(Duration::from_secs(20), async {
        loop {
            if phase(app, main).await["phase"] == expected {
                break;
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
    })
    .await
    .expect("login phase timeout");
}
async fn open(app: &tauri::AppHandle, main: &tauri::WebviewWindow) -> String {
    let state = login::open_netease_login_webview(app.clone(), main.as_ref().clone())
        .await
        .unwrap();
    let id = serde_json::to_value(state).unwrap()["sessionId"]
        .as_str()
        .unwrap()
        .to_owned();
    let window = app
        .get_webview_window(&format!("netease-login-{id}"))
        .unwrap();
    let size = window
        .inner_size()
        .unwrap()
        .to_logical::<f64>(window.scale_factor().unwrap());
    assert_eq!((size.width, size.height), (800.0, 600.0));
    id
}
async fn insert_cookie(app: &tauri::AppHandle, id: &str) {
    let window = app
        .get_webview_window(&format!("netease-login-{id}"))
        .unwrap();
    tauri::async_runtime::spawn_blocking(move || {
        window.set_cookie(
            tauri::webview::Cookie::build(("MUSIC_U", "native-smoke-not-a-real-account"))
                .domain("music.163.com")
                .path("/")
                .http_only(true)
                .secure(true)
                .build(),
        )
    })
    .await
    .unwrap()
    .unwrap();
}
async fn smoke(app: tauri::AppHandle, main: tauri::WebviewWindow) {
    let id = open(&app, &main).await;
    let repeated = open(&app, &main).await;
    assert_eq!(id, repeated);
    let remote = app
        .get_webview_window(&format!("netease-login-{id}"))
        .unwrap();
    assert!(login::netease_login_status(app.clone(), remote.as_ref().clone())
        .await
        .is_err());
    insert_cookie(&app, &id).await;
    wait_phase(&app, &main, "saved").await;
    tokio::time::sleep(Duration::from_millis(300)).await;
    assert!(app
        .get_webview_window(&format!("netease-login-{id}"))
        .is_none());
    let count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM account")
        .fetch_one(&app.state::<Fixture>().pool)
        .await
        .unwrap();
    assert_eq!(count, 1);
    let id2 = open(&app, &main).await;
    tokio::time::sleep(Duration::from_millis(1200)).await;
    assert_eq!(
        phase(&app, &main).await["phase"],
        "waiting",
        "incognito login must not reuse old session cookie"
    );
    login::cancel_netease_login(app.clone(), main.as_ref().clone(), id2.clone())
        .await
        .unwrap();
    assert_eq!(phase(&app, &main).await["phase"], "cancelled");
    let id3 = open(&app, &main).await;
    login::cancel_netease_login(app.clone(), main.as_ref().clone(), id2)
        .await
        .unwrap();
    assert_eq!(phase(&app, &main).await["phase"], "waiting");
    app.state::<Fixture>().fail.store(true, Ordering::SeqCst);
    insert_cookie(&app, &id3).await;
    wait_phase(&app, &main, "error").await;
    app.state::<Fixture>().fail.store(false, Ordering::SeqCst);
    let id4 = open(&app, &main).await;
    login::save_manual(&app, "netease", "manual-fixture")
        .await
        .unwrap();
    assert_eq!(phase(&app, &main).await["phase"], "idle");
    tokio::time::sleep(Duration::from_millis(300)).await;
    assert!(app
        .get_webview_window(&format!("netease-login-{id4}"))
        .is_none());
    println!("PASS: 800x600 native builder, HttpOnly read, durable save before success, automatic close, duplicate focus, fresh incognito session, cancellation, stale session, save failure, manual supersession, remote caller denied");
    app.exit(0);
}
fn main() {
    let pool = tauri::async_runtime::block_on(async {
        let pool = sqlx::SqlitePool::connect("sqlite::memory:").await.unwrap();
        sqlx::query("CREATE TABLE account(cookie TEXT)")
            .execute(&pool)
            .await
            .unwrap();
        pool
    });
    let mut context = tauri::generate_context!();
    context.config_mut().identifier = "com.workbench.netease-login-smoke".into();
    context.config_mut().app.windows.clear();
    tauri::Builder::default()
        .manage(login::LoginManager::default())
        .manage(Fixture {
            pool,
            fail: AtomicBool::new(false),
        })
        .setup(|app| {
            let main = tauri::WebviewWindowBuilder::new(
                app,
                "main",
                tauri::WebviewUrl::External("about:blank".parse().unwrap()),
            )
            .visible(false)
            .build()?;
            let handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                let result = tokio::time::timeout(
                    Duration::from_secs(90),
                    tauri::async_runtime::spawn(smoke(handle.clone(), main)),
                )
                .await;
                if !matches!(result, Ok(Ok(()))) {
                    eprintln!("Native login smoke failed or timed out");
                    handle.exit(1);
                }
            });
            Ok(())
        })
        .run(context)
        .expect("native smoke runtime");
}
