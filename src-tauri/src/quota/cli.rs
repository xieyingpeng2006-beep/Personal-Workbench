//! Launch only the two supported CLI login commands. The CLI owns its session files.
use std::path::PathBuf;
#[cfg(windows)]
use std::{process::Child, sync::Mutex};

use serde::Serialize;

use super::{error::AppError, model::ProviderId};

fn cli_name(provider: ProviderId) -> Result<&'static str, AppError> {
    match provider {
        ProviderId::Codex => Ok("codex"),
        ProviderId::Grok => Ok("grok"),
        _ => Err(AppError::new(
            "CLI_PROVIDER",
            "只支持 ChatGPT 和 Grok 的 CLI 登录",
        )),
    }
}

fn user_home() -> Option<PathBuf> {
    std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" })
        .map(PathBuf::from)
        .filter(|path| path.is_absolute())
}

pub(crate) fn auth_path(provider: ProviderId) -> Option<PathBuf> {
    let name = cli_name(provider).ok()?;
    let variable = if provider == ProviderId::Codex {
        "CODEX_HOME"
    } else {
        "GROK_HOME"
    };
    let root = std::env::var_os(variable)
        .map(PathBuf::from)
        .filter(|path| path.is_absolute())
        .or_else(|| user_home().map(|home| home.join(format!(".{name}"))))?;
    Some(root.join("auth.json"))
}

pub(crate) fn find_cli(provider: ProviderId) -> Option<PathBuf> {
    find_cli_with_shim(provider, true)
}

pub(crate) fn find_native_cli(provider: ProviderId) -> Option<PathBuf> {
    find_cli_with_shim(provider, false)
}

fn find_cli_with_shim(provider: ProviderId, allow_shim: bool) -> Option<PathBuf> {
    let name = cli_name(provider).ok()?;
    let path = std::env::var_os("PATH").unwrap_or_default();
    let mut dirs: Vec<_> = std::env::split_paths(&path)
        .filter(|path| path.is_absolute())
        .collect();
    if cfg!(windows) {
        if let Some(dir) = std::env::var_os("APPDATA")
            .map(PathBuf::from)
            .filter(|p| p.is_absolute())
        {
            dirs.push(dir.join("npm"));
        }
    }
    if provider == ProviderId::Grok {
        if let Some(dir) = std::env::var_os("GROK_BIN_DIR")
            .map(PathBuf::from)
            .filter(|dir| dir.is_absolute())
        {
            dirs.push(dir);
        }
        if let Some(dir) =
            auth_path(provider).and_then(|path| path.parent().map(|dir| dir.join("bin")))
        {
            dirs.push(dir);
        }
        if let Some(home) = user_home() {
            dirs.push(home.join(".grok/bin"));
        }
    }
    find_in(dirs, name, allow_shim)
}

fn find_in(dirs: Vec<PathBuf>, name: &str, allow_shim: bool) -> Option<PathBuf> {
    let names = if cfg!(windows) {
        let mut names = vec![format!("{name}.exe")];
        if allow_shim {
            names.push(format!("{name}.cmd"));
        }
        names
    } else {
        vec![name.to_owned()]
    };
    dirs.into_iter()
        .filter(|dir| dir.is_absolute())
        .flat_map(|dir| names.iter().map(move |name| dir.join(name)))
        .find(|path| path.is_file() && supported_path(path))
}

fn supported_path(path: &std::path::Path) -> bool {
    // Windows runs batch shims via cmd.exe. Reject shell metacharacters in the
    // resolved PATH entry before using a shim. All arguments below are literals.
    path.extension().is_none_or(|ext| ext != "cmd")
        || !path
            .to_string_lossy()
            .contains(['%', '!', '&', '|', '<', '>', '^', '"', '\r', '\n', '(', ')'])
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CliStatus {
    installed: bool,
    auth_file: bool,
    can_launch: bool,
}

#[tauri::command]
pub async fn quota_cli_status(provider: String) -> Result<CliStatus, AppError> {
    if provider == "grok-cursor" {
        return Ok(CliStatus {
            installed: crate::cursor_cli::find().is_some(),
            auth_file: crate::agent_cli::AgentCli::Cursor.ready().await,
            can_launch: cfg!(windows),
        });
    }
    let provider = ProviderId::parse(&provider)?;
    cli_name(provider)?;
    tauri::async_runtime::spawn_blocking(move || CliStatus {
        installed: find_cli(provider).is_some(),
        auth_file: auth_path(provider).is_some_and(|path| path.is_file()),
        can_launch: cfg!(windows),
    })
    .await
    .map_err(|_| AppError::internal("读取本机 CLI 状态失败"))
}

#[cfg(windows)]
static LOGIN_PROCESSES: Mutex<[Option<Child>; 3]> = Mutex::new([None, None, None]);

#[tauri::command]
pub fn quota_cli_login(provider: String) -> Result<bool, AppError> {
    let cursor = provider == "grok-cursor";
    let provider = (!cursor)
        .then(|| ProviderId::parse(&provider))
        .transpose()?;
    let name = provider.map(cli_name).transpose()?.unwrap_or("agent");
    #[cfg(not(windows))]
    return Err(AppError::new(
        "CLI_TERMINAL",
        format!("请在终端中运行 {name} login"),
    ));
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let mut processes = LOGIN_PROCESSES
            .lock()
            .map_err(|_| AppError::internal("无法读取 CLI 登录进程"))?;
        let index = match provider {
            None => 2,
            Some(ProviderId::Grok) => 1,
            _ => 0,
        };
        let slot = &mut processes[index];
        if let Some(child) = slot.as_mut() {
            if child
                .try_wait()
                .map_err(|_| AppError::internal("无法确认登录进程是否退出"))?
                .is_none()
            {
                return Err(AppError::new(
                    "CLI_BUSY",
                    "登录终端已打开，请完成或关闭它后重试",
                ));
            }
        }
        let program = if cursor {
            crate::cursor_cli::find().map(|program| program.command())
        } else {
            provider.and_then(find_cli).map(std::process::Command::new)
        };
        let installed = program.is_some();
        let mut command = if let Some(mut command) = program {
            command.arg("login");
            if provider == Some(ProviderId::Grok) {
                command.arg("--oauth");
            }
            command
        } else {
            let shell = std::env::var_os("SystemRoot")
                .map(PathBuf::from)
                .filter(|path| path.is_absolute())
                .ok_or_else(|| AppError::internal("无法定位 Windows PowerShell"))?
                .join("System32/WindowsPowerShell/v1.0/powershell.exe");
            let mut command = std::process::Command::new(shell);
            command.args(["-NoLogo", "-NoProfile", "-NoExit", "-Command"]);
            command.arg(format!("Write-Host '本机尚未安装 CLI。请按工作台中的安装指南完成安装，然后运行 {name} login。'"));
            command
        };
        command.creation_flags(0x0000_0010); // CREATE_NEW_CONSOLE
        if let Some(home) = user_home() {
            command.current_dir(home);
        }
        *slot = Some(
            command
                .spawn()
                .map_err(|_| AppError::internal("无法打开登录终端，请复制命令手动运行"))?,
        );
        Ok(installed)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detection_accepts_only_the_named_cli_from_an_absolute_path() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir
            .path()
            .join(if cfg!(windows) { "grok.cmd" } else { "grok" });
        std::fs::write(&path, "").unwrap();
        assert_eq!(find_in(vec![dir.path().into()], "grok", true), Some(path));
        assert!(find_in(vec![dir.path().into()], "codex", true).is_none());
        assert!(cli_name(ProviderId::Glm).is_err());
        assert!(!supported_path(std::path::Path::new(
            r"C:\unsafe%name\grok.cmd"
        )));
    }
}
