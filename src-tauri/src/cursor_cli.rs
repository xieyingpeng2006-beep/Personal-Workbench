//! Discover the official Cursor CLI launcher without running prompt text through cmd.exe.
use std::{path::PathBuf, process::Command};

pub(crate) struct CursorProgram {
    executable: PathBuf,
    entry: Option<PathBuf>,
}

impl CursorProgram {
    pub(crate) fn command(&self) -> Command {
        let mut command = Command::new(&self.executable);
        if let Some(entry) = &self.entry {
            command
                .arg(entry)
                .env_remove("NODE_OPTIONS")
                .env_remove("NODE_PATH");
        }
        command
            .env_remove("CURSOR_API_KEY")
            .env_remove("CURSOR_API_ENDPOINT");
        command
    }
}

pub(crate) fn find() -> Option<CursorProgram> {
    let path = std::env::var_os("PATH").unwrap_or_default();
    #[cfg(windows)]
    {
        let standard = std::env::var_os("LOCALAPPDATA")
            .map(PathBuf::from)
            .filter(|path| path.is_absolute())
            .map(|path| path.join("cursor-agent"));
        standard
            .into_iter()
            .chain(std::env::split_paths(&path).filter(|dir| dir.is_absolute()))
            .find_map(windows_program)
    }
    #[cfg(not(windows))]
    {
        std::env::split_paths(&path)
            .filter(|dir| dir.is_absolute())
            .map(|dir| dir.join("cursor-agent"))
            .find(|file| file.is_file())
            .map(|executable| CursorProgram {
                executable,
                entry: None,
            })
    }
}

#[cfg(windows)]
fn windows_program(dir: PathBuf) -> Option<CursorProgram> {
    let has_launcher = dir.join("cursor-agent.cmd").is_file();
    if let Some(executable) = ["cursor-agent.exe", "agent.exe"]
        .into_iter()
        .filter(|name| *name == "cursor-agent.exe" || has_launcher)
        .map(|name| dir.join(name))
        .find(|file| file.is_file())
    {
        return Some(CursorProgram {
            executable,
            entry: None,
        });
    }
    if !has_launcher {
        return None;
    }
    let packaged = |version: PathBuf| {
        let executable = version.join("node.exe");
        let entry = version.join("index.js");
        (executable.is_file() && entry.is_file()).then_some(CursorProgram {
            executable,
            entry: Some(entry),
        })
    };
    packaged(dir.clone()).or_else(|| {
        std::fs::read_dir(dir.join("versions"))
            .ok()?
            .flatten()
            .filter_map(|item| {
                let name = item.file_name().into_string().ok()?;
                let (date, _) = name.split_once('-')?;
                let date = chrono::NaiveDate::parse_from_str(date, "%Y.%m.%d").ok()?;
                Some(((date, name), packaged(item.path())?))
            })
            .max_by(|a, b| a.0.cmp(&b.0))
            .map(|(_, program)| program)
    })
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;

    #[test]
    fn starts_the_latest_complete_windows_package_through_node() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("cursor-agent.cmd"), "").unwrap();
        let versions = dir.path().join("versions");
        for name in ["2026.9.30-aabb", "2026.11.10-aabb", "2026.11.11-aabb"] {
            let version = versions.join(name);
            std::fs::create_dir_all(&version).unwrap();
            std::fs::write(version.join("node.exe"), "").unwrap();
            if name != "2026.11.11-aabb" {
                std::fs::write(version.join("index.js"), "").unwrap();
            }
        }
        let selected = versions.join("2026.11.10-aabb");
        let program = windows_program(dir.path().into()).unwrap();
        let command = program.command();
        assert_eq!(command.get_program(), selected.join("node.exe").as_os_str());
        assert_eq!(
            command.get_args().next(),
            Some(selected.join("index.js").as_os_str())
        );
    }
}
