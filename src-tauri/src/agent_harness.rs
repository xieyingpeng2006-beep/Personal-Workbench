use crate::agent_web::{main_only, Bounds};
use serde::Serialize;
use std::{
    path::{Path, PathBuf},
    process::Stdio,
    time::Duration,
};
use tauri::{AppHandle, Manager, Url, Webview, WebviewBuilder, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_opener::OpenerExt;
use tokio::{
    io::{AsyncBufReadExt, BufReader},
    process::Command,
    sync::Mutex,
    time::timeout,
};

pub const LABEL: &str = "deepseek-work-harness";
#[cfg(target_os = "macos")]
const WEB_DATA_STORE: [u8; 16] = *b"hourchord-harn01";
const LOGIN_PREFIX: &str = "deepseek-harness-login-";
const VERSION: &str = "0.2.2-rc.3";
const PACKAGE: &str = "@deepseek-ai/dsh";
const START_PREFIX: &str = "dsh web:";

#[derive(Default)]
pub struct Harness {
    server: Mutex<Option<Server>>,
    child_slot: crate::managed_child::ChildSlot,
}

struct Server {
    child: crate::managed_child::ManagedChild,
    entry: Url,
    owner: Option<String>,
    #[cfg(windows)]
    _job: std::os::windows::io::OwnedHandle,
}

pub fn owns_webview(label: &str) -> bool {
    label == LABEL || label.starts_with(LOGIN_PREFIX)
}

impl Server {
    fn running(&mut self) -> bool {
        matches!(self.child.try_wait(), Ok(None))
    }
}

#[derive(Serialize)]
pub struct Status {
    installed: bool,
    running: bool,
}

fn data_dir(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app
        .path()
        .app_local_data_dir()
        .map_err(|e| e.to_string())?
        .join("deepseek-harness"))
}

fn package_dir(root: &Path) -> PathBuf {
    root.join("runtime").join("node_modules").join(PACKAGE)
}

async fn installed(root: &Path) -> bool {
    tokio::fs::read_to_string(root.join("runtime").join("installed-version"))
        .await
        .as_deref()
        .is_ok_and(|version| version == VERSION)
        && tokio::fs::metadata(package_dir(root).join("lib/bin.js"))
            .await
            .is_ok_and(|file| file.is_file())
}

fn command(program: impl AsRef<std::ffi::OsStr>) -> Command {
    let mut command = Command::new(program);
    command.kill_on_drop(true).stdin(Stdio::null());
    #[cfg(windows)]
    command.creation_flags(0x0800_0000);
    command
}

fn path_command(name: &str) -> Option<PathBuf> {
    crate::quota::cli::executable_dirs().into_iter()
        .map(|directory| directory.join(name))
        .find(|file| file.is_file())
}

fn supported_node(version: &str) -> bool {
    let mut parts = version.trim().trim_start_matches('v').split('.');
    matches!(
        (
            parts.next().and_then(|v| v.parse::<u32>().ok()),
            parts.next().and_then(|v| v.parse::<u32>().ok())
        ),
        (Some(25..), Some(_)) | (Some(24), Some(9..))
    )
}

async fn node() -> Result<PathBuf, String> {
    let node = path_command(if cfg!(windows) { "node.exe" } else { "node" })
        .ok_or("未找到 Node.js。请安装 Node.js 24.9 或更新版本后重启工作台。")?;
    let output = timeout(
        Duration::from_secs(8),
        command(&node).arg("--version").output(),
    )
    .await
    .map_err(|_| "读取 Node.js 版本超时")?
    .map_err(|_| "无法运行 Node.js")?;
    if !output.status.success() || !supported_node(&String::from_utf8_lossy(&output.stdout)) {
        return Err("请将 Node.js 升级到 24.9 或更新版本后重启工作台。".into());
    }
    Ok(node)
}

#[cfg(windows)]
fn npm(node: &Path) -> Result<Command, String> {
    let node_npm = node
        .with_file_name("node_modules")
        .join("npm/bin/npm-cli.js");
    let cli = std::iter::once(node_npm)
        .chain(path_command("npm.cmd").map(|path| {
            path.with_file_name("node_modules")
                .join("npm/bin/npm-cli.js")
        }))
        .find(|path| path.is_file())
        .ok_or("未找到 Node.js 随附的 npm。请使用 Node.js 官方安装程序补装 npm。")?;
    let mut npm = command(node);
    npm.arg(cli);
    Ok(npm)
}

#[cfg(target_os = "macos")]
fn npm(node: &Path) -> Result<Command, String> {
    let npm = node.with_file_name("npm");
    let npm = npm.is_file().then_some(npm).or_else(|| path_command("npm"))
        .ok_or("未找到 Node.js 随附的 npm。")?;
    let mut command = command(node);
    command.arg(npm);
    Ok(command)
}

#[cfg(not(any(windows, target_os = "macos")))]
fn npm(_node: &Path) -> Result<Command, String> {
    Ok(command(
        path_command("npm").ok_or("未找到 npm，请安装 Node.js 随附的 npm。")?,
    ))
}

#[cfg(windows)]
pub(crate) fn process_job(child: &tokio::process::Child) -> Result<std::os::windows::io::OwnedHandle, String> {
    use std::os::windows::io::FromRawHandle;
    use windows::{
        core::PCWSTR,
        Win32::{
            Foundation::HANDLE,
            System::JobObjects::{
                AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
                SetInformationJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
                JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
            },
        },
    };
    let failure = |_| "无法管理后台进程".to_string();
    let process = child.raw_handle().ok_or("后台进程已退出")?;
    // Own the job immediately so each failure path releases it.
    let job = unsafe { CreateJobObjectW(None, PCWSTR::null()) }.map_err(failure)?;
    let owned = unsafe { std::os::windows::io::OwnedHandle::from_raw_handle(job.0) };
    let mut limits = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
    limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
    unsafe {
        SetInformationJobObject(
            job,
            JobObjectExtendedLimitInformation,
            (&limits as *const JOBOBJECT_EXTENDED_LIMIT_INFORMATION).cast(),
            std::mem::size_of_val(&limits) as u32,
        )
        .map_err(failure)?;
        AssignProcessToJobObject(job, HANDLE(process)).map_err(failure)?;
    }
    Ok(owned)
}

async fn install(root: &Path, node: &Path) -> Result<(), String> {
    let target = root.join("runtime");
    tokio::fs::create_dir_all(&target)
        .await
        .map_err(|_| "无法创建 Harness 安装目录")?;
    let mut installer = npm(node)?
        .args([
            "install",
            "--prefer-offline",
            "--no-audit",
            "--no-fund",
            "--omit=dev",
            "--save-exact",
            "--prefix",
        ])
        .arg(&target)
        .arg(format!("{PACKAGE}@{VERSION}"))
        .current_dir(&target)
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| "无法启动 npm 安装 Harness")?;
    #[cfg(windows)]
    let _job = process_job(&installer)?;
    let result = timeout(Duration::from_secs(360), installer.wait())
        .await
        .map_err(|_| "Harness 安装超时，请检查 npm 网络连接后重试。")?
        .map_err(|_| "Harness 安装进程异常退出")?;
    if !result.success() || !package_dir(root).join("lib/bin.js").is_file() {
        return Err("Harness 安装未完成，请检查 npm 网络连接后重试。".into());
    }
    tokio::fs::write(target.join("installed-version"), VERSION)
        .await
        .map_err(|_| "无法记录 Harness 安装状态".into())
}

fn startup_entry(line: &str) -> Option<Url> {
    let raw = line.trim().strip_prefix(START_PREFIX)?.trim();
    let url = Url::parse(raw).ok()?;
    if url.scheme() != "http"
        || url.host_str() != Some("127.0.0.1")
        || url.port().is_none()
        || url.path() != "/"
        || !url.username().is_empty()
        || url.password().is_some()
        || url.fragment().is_some()
    {
        return None;
    }
    let mut query = url.query_pairs();
    let (key, token) = query.next()?;
    if key != "token" || token.is_empty() || token.len() > 512 || query.next().is_some() {
        return None;
    }
    Some(url)
}

async fn launch(root: &Path, node: &Path, slot: &crate::managed_child::ChildSlot) -> Result<Server, String> {
    let home = root.join("profile");
    let startup_dir = root.join("workspace");
    for directory in [&home, &startup_dir] {
        tokio::fs::create_dir_all(directory)
            .await
            .map_err(|_| "无法创建 Harness 数据目录")?;
    }
    // The upstream first-use workspace otherwise defaults to the real Documents folder.
    // A launch overlay leaves the user's Harness profile and workspace registrations intact.
    let overlay = root.join("workbench.patch.yml");
    let documents = serde_json::to_string(&startup_dir.to_string_lossy())
        .map_err(|_| "无法配置 Harness 工作区")?;
    tokio::fs::write(
        &overlay,
        format!("- id: workspace-controller\n  config:\n    documentsDirectory: {documents}\n"),
    )
    .await
    .map_err(|_| "无法配置 Harness 工作区")?;
    let child = slot.spawn(command(node)
        .arg(package_dir(root).join("lib/bin.js"))
        .args(["--profile", "web", "--patch"])
        .arg(overlay)
        .args(["--host", "127.0.0.1", "--port", "0", "--no-open"])
        .env("DSH_HOME", &home)
        .current_dir(&startup_dir)
        .stdout(Stdio::piped())
        .stderr(Stdio::null()))
        .map_err(|_| "无法启动 DeepSeek Harness")?;
    #[cfg(windows)]
    let job = process_job(&child.lock())?;
    let stdout = child.lock().stdout.take().ok_or("无法读取 Harness 启动状态")?;
    let mut output = BufReader::new(stdout);
    let entry = timeout(Duration::from_secs(45), async {
        // The upstream process prints a tokenized URL only to our private pipe.
        let mut line = String::new();
        loop {
            line.clear();
            if output.read_line(&mut line).await.ok()? == 0 {
                return None;
            }
            if let Some(entry) = startup_entry(&line) {
                return Some(entry);
            }
        }
    })
    .await
    .map_err(|_| "Harness 启动超时，请重试。")?
    .ok_or("Harness 启动时退出，请检查 Node.js 和本机安装。")?;
    tauri::async_runtime::spawn(async move {
        let _ = tokio::io::copy(&mut output, &mut tokio::io::sink()).await;
    });
    Ok(Server {
        child,
        entry,
        owner: None,
        #[cfg(windows)]
        _job: job,
    })
}

#[tauri::command]
pub async fn agent_harness_status(webview: Webview) -> Result<Status, String> {
    main_only(&webview)?;
    let app = webview.app_handle();
    let state = app.state::<Harness>();
    let running = state.server.lock().await.as_mut().is_some_and(Server::running);
    Ok(Status {
        installed: installed(&data_dir(app)?).await,
        running,
    })
}

#[tauri::command]
pub async fn agent_harness_start(webview: Webview) -> Result<(), String> {
    main_only(&webview)?;
    let app = webview.app_handle();
    let state = app.state::<Harness>();
    let mut server = state.server.lock().await;
    if server.as_mut().is_some_and(Server::running) {
        return Ok(());
    }
    if let Some(child) = app.get_webview(LABEL) {
        child.close().map_err(|_| "无法关闭旧 Harness 界面")?;
    }
    *server = None;
    let root = data_dir(app)?;
    let node = node().await?;
    if !installed(&root).await {
        install(&root, &node).await?;
    }
    let launched = launch(&root, &node, &state.child_slot).await?;
    *server = Some(launched);
    Ok(())
}

fn login_url(url: &Url) -> bool {
    url.scheme() == "https"
        && url.port_or_known_default() == Some(443)
        && url.username().is_empty()
        && url.password().is_none()
        && url
            .host_str()
            .is_some_and(|host| host == "deepseek.com" || host.ends_with(".deepseek.com"))
}

#[tauri::command]
pub async fn agent_harness_show(
    webview: Webview,
    owner: String,
    bounds: Bounds,
) -> Result<(), String> {
    main_only(&webview)?;
    if owner.is_empty() || owner.len() > 100 {
        return Err("无效的 Harness 界面标识".into());
    }
    let (position, size) = bounds.geometry(&webview)?;
    let app = webview.app_handle();
    let state = app.state::<Harness>();
    let mut running = state.server.lock().await;
    let server = running.as_mut().ok_or("请先启动 Harness")?;
    if !server.running() {
        return Err("Harness 已退出，请重新连接。".into());
    }
    let child = if let Some(child) = app.get_webview(LABEL) {
        child
    } else {
        let origin = server.entry.origin();
        let login_callback = origin.clone();
        let opener = app.clone();
        let builder = WebviewBuilder::new(LABEL, WebviewUrl::External(server.entry.clone()))
            .disable_drag_drop_handler()
            .on_navigation(move |url| {
                url.origin() == origin && url.username().is_empty() && url.password().is_none()
            })
            .on_new_window(move |url, features| {
                if url.as_str() == "about:blank" {
                    // Harness preopens a blank tab on the user's click and navigates it
                    // after the Host receives the one-time authorization URL.
                    let callback = login_callback.clone();
                    let label = format!("{LOGIN_PREFIX}{}", uuid::Uuid::new_v4());
                    let popup =
                        WebviewWindowBuilder::new(&opener, label, WebviewUrl::External(url))
                            .window_features(features)
                            .title("DeepSeek Harness 登录")
                            .inner_size(820.0, 640.0)
                            .on_navigation(move |page| {
                                page.as_str() == "about:blank"
                                    || login_url(page)
                                    || (page.origin() == callback
                                        && page.username().is_empty()
                                        && page.password().is_none())
                            })
                            .on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny);
                    #[cfg(target_os = "macos")]
                    let popup = popup.data_store_identifier(WEB_DATA_STORE);
                    return popup
                        .build()
                        .map(|window| tauri::webview::NewWindowResponse::Create { window })
                        .unwrap_or(tauri::webview::NewWindowResponse::Deny);
                }
                if login_url(&url) {
                    let app = opener.clone();
                    tauri::async_runtime::spawn(async move {
                        let _ = app.opener().open_url(url.to_string(), None::<String>);
                    });
                }
                tauri::webview::NewWindowResponse::Deny
            });
        #[cfg(target_os = "macos")]
        let builder = builder.data_store_identifier(WEB_DATA_STORE);
        #[cfg(not(target_os = "macos"))]
        let builder = {
            let profile = data_dir(app)?.join("webview");
            tokio::fs::create_dir_all(&profile).await.map_err(|_| "无法创建 Harness 界面数据目录")?;
            builder.data_directory(profile)
        };
        webview
            .window()
            .add_child(builder, position, size)
            .map_err(|_| "无法打开 Harness 官方界面")?
    };
    child
        .set_position(position)
        .map_err(|_| "无法移动 Harness 界面")?;
    child
        .set_size(size)
        .map_err(|_| "无法调整 Harness 界面大小")?;
    child.show().map_err(|_| "无法显示 Harness 界面")?;
    server.owner = Some(owner);
    Ok(())
}

#[tauri::command]
pub async fn agent_harness_hide(webview: Webview, owner: String) -> Result<(), String> {
    main_only(&webview)?;
    let app = webview.app_handle();
    let state = app.state::<Harness>();
    let mut running = state.server.lock().await;
    if let Some(server) = running
        .as_mut()
        .filter(|server| server.owner.as_deref() == Some(&owner))
    {
        if let Some(child) = app.get_webview(LABEL) {
            child.hide().map_err(|_| "无法隐藏 Harness 界面")?;
        }
        server.owner = None;
    }
    Ok(())
}

#[tauri::command]
pub async fn agent_harness_open_browser(webview: Webview) -> Result<(), String> {
    main_only(&webview)?;
    let app = webview.app_handle();
    let state = app.state::<Harness>();
    let mut running = state.server.lock().await;
    let server = running.as_mut().ok_or("请先启动 Harness")?;
    if !server.running() {
        return Err("Harness 已退出，请重新连接。".into());
    }
    app.opener()
        .open_url(server.entry.to_string(), None::<String>)
        .map_err(|_| "无法在浏览器中打开 Harness".into())
}

pub fn shutdown(app: &AppHandle) {
    if let Some(state) = app.try_state::<Harness>() {
        state.child_slot.shutdown();
        if let Ok(mut running) = state.server.try_lock() {
            running.take();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn takes_only_upstream_loopback_startup_entry() {
        assert!(startup_entry("dsh web: http://127.0.0.1:52100/?token=local").is_some());
        for line in [
            "dsh web: http://evil.example:52100/?token=local",
            "dsh web: http://127.0.0.1:52100/path?token=local",
            "dsh web: http://127.0.0.1:52100/?token=local&token=duplicate",
            "dsh web: http://127.0.0.1:52100/",
            "other: http://127.0.0.1:52100/?token=local",
        ] {
            assert!(startup_entry(line).is_none());
        }
    }

    #[test]
    fn recognizes_the_upstream_node_requirement() {
        assert!(supported_node("v24.9.0\r\n"));
        assert!(supported_node("v25.0.0"));
        assert!(!supported_node("v24.8.3"));
        assert!(!supported_node("v23.11.0"));
    }
}
