/// Open a URL or file as data, never as a cmd.exe command line.
#[tauri::command]
pub fn launch_app(target: String, local_name: Option<String>) -> Result<(), String> {
    let target = validated_target(&target)?;
    #[cfg(target_os = "windows")]
    {
        let selected = if target.starts_with("https://") || target.starts_with("http://") {
            local_name
                .as_deref()
                .and_then(find_app_shortcut)
                .and_then(|path| path.into_os_string().into_string().ok())
                .unwrap_or(target)
        } else {
            target
        };
        open_native(&selected)
    }
    #[cfg(target_os = "macos")]
    {
        if let Some(url) = reqwest::Url::parse(&target).ok()
            .filter(|url| matches!(url.scheme(), "http" | "https"))
        {
            if let Some(path) = local_name.as_deref().and_then(|name| crate::macos_apps::installed(name, &url)) {
                if crate::macos_apps::open(&path).is_ok() {
                    return Ok(());
                }
            }
            return tauri_plugin_opener::open_url(url.as_str(), None::<&str>)
                .map_err(|error| error.to_string());
        }
        crate::macos_apps::open(std::path::Path::new(&target))
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        let _ = local_name;
        if target.starts_with("https://") || target.starts_with("http://") {
            tauri_plugin_opener::open_url(&target, None::<&str>)
        } else {
            tauri_plugin_opener::open_path(&target, None::<&str>)
        }
        .map_err(|error| error.to_string())
    }
}

/// Ask the user for the location before opening it in its registered handler.
#[tauri::command]
pub async fn agent_open_local(app: tauri::AppHandle, folder: bool) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        use tauri_plugin_dialog::DialogExt;
        let dialog = app.dialog().file().set_title(if folder { "打开文件夹" } else { "打开文件" });
        let selected = if folder { dialog.blocking_pick_folder() } else { dialog.blocking_pick_file() };
        let Some(selected) = selected else { return Ok(()); };
        let path = selected.into_path().map_err(|error| error.to_string())?;
        if !path.is_absolute() || (folder && !path.is_dir()) || (!folder && !path.is_file()) {
            return Err("所选文件或文件夹已不可用".into());
        }
        let target = path.to_str().ok_or("路径格式无效")?;
        #[cfg(target_os = "windows")]
        return open_native(target);
        #[cfg(not(target_os = "windows"))]
        tauri_plugin_opener::open_path(target, None::<&str>).map_err(|error| error.to_string())
    })
    .await
    .map_err(|_| "打开文件任务失败".to_string())?
}

#[tauri::command]
pub fn open_windows_setting(target: String) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        let uri = match target.as_str() {
            "windows_sound" => "ms-settings:sound",
            "windows_display" => "ms-settings:display",
            "windows_bluetooth" => "ms-settings:bluetooth",
            "windows_network" => "ms-settings:network-status",
            "windows_notifications" => "ms-settings:notifications",
            _ => return Err("未知的 Windows 设置页面".into()),
        };
        open_native(uri)
    }
    #[cfg(target_os = "macos")]
    {
        let pane = match target.as_str() {
            "windows_sound" => "com.apple.Sound-Settings.extension",
            "windows_display" => "com.apple.Displays-Settings.extension",
            "windows_bluetooth" => "com.apple.BluetoothSettings",
            "windows_network" => "com.apple.Network-Settings.extension",
            "windows_notifications" => "com.apple.Notifications-Settings.extension",
            _ => return Err("未知的系统设置页面".into()),
        };
        tauri_plugin_opener::open_url(format!("x-apple.systempreferences:{pane}"), None::<&str>)
            .map_err(|error| error.to_string())
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        let _ = target;
        Err("当前系统不支持打开此设置".into())
    }
}

#[tauri::command]
pub async fn windows_audio(volume: Option<f32>, muted: Option<bool>) -> Result<serde_json::Value, String> {
    if volume.is_some_and(|value| !(0.0..=100.0).contains(&value)) {
        return Err("系统音量应在 0 到 100 之间".into());
    }
    #[cfg(any(target_os = "windows", target_os = "macos"))]
    return tauri::async_runtime::spawn_blocking(move || system_audio(volume, muted))
        .await.map_err(|_| "读取系统音频设备失败".to_string())?;
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        let _ = muted;
        Err("当前系统不支持此音量操作".into())
    }
}

#[cfg(target_os = "macos")]
fn system_audio(volume: Option<f32>, muted: Option<bool>) -> Result<serde_json::Value, String> {
    let mut command = std::process::Command::new("/usr/bin/osascript");
    if let Some(volume) = volume {
        command.args(["-e", &format!("set volume output volume {}", volume.round() as u8)]);
    }
    if let Some(muted) = muted {
        let script = if muted { "set volume with output muted" } else { "set volume without output muted" };
        command.args(["-e", script]);
    }
    let output = command.args([
        "-e", "set settingsRecord to get volume settings",
        "-e", "return ((output volume of settingsRecord) as text) & \"|\" & ((output muted of settingsRecord) as text)",
    ]).output().map_err(|_| "无法启动 macOS 音量工具")?;
    if !output.status.success() {
        return Err("当前输出设备不支持此 macOS 音量操作".into());
    }
    let result = std::str::from_utf8(&output.stdout).map_err(|_| "无法读取 macOS 音量状态")?;
    let (volume, muted) = result.trim().split_once('|').ok_or("无法读取 macOS 音量状态")?;
    let volume = volume.parse::<u8>().ok().filter(|value| *value <= 100).ok_or("当前输出设备未报告有效音量")?;
    let muted = muted.parse::<bool>().map_err(|_| "当前输出设备未报告静音状态")?;
    Ok(serde_json::json!({"volume": volume, "muted": muted}))
}

#[cfg(target_os = "windows")]
fn system_audio(volume: Option<f32>, muted: Option<bool>) -> Result<serde_json::Value, String> {
    use windows::Win32::{
        Media::Audio::{eMultimedia, eRender, Endpoints::IAudioEndpointVolume, IMMDeviceEnumerator, MMDeviceEnumerator},
        System::Com::{CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_ALL, COINIT_MULTITHREADED},
    };
    struct Apartment;
    impl Drop for Apartment {
        fn drop(&mut self) { unsafe { CoUninitialize() } }
    }
    unsafe { CoInitializeEx(None, COINIT_MULTITHREADED).ok() }
        .map_err(|error| format!("初始化系统音频失败: {error}"))?;
    let _apartment = Apartment;
    let operation = || -> windows::core::Result<serde_json::Value> {
        let enumerator: IMMDeviceEnumerator = unsafe { CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)? };
        let device = unsafe { enumerator.GetDefaultAudioEndpoint(eRender, eMultimedia)? };
        let endpoint: IAudioEndpointVolume = unsafe { device.Activate(CLSCTX_ALL, None)? };
        unsafe {
            if let Some(value) = volume { endpoint.SetMasterVolumeLevelScalar(value / 100.0, std::ptr::null())?; }
            if let Some(value) = muted { endpoint.SetMute(value, std::ptr::null())?; }
            Ok(serde_json::json!({"volume": (endpoint.GetMasterVolumeLevelScalar()? * 100.0).round(), "muted": endpoint.GetMute()?.as_bool() }))
        }
    };
    operation().map_err(|error| format!("Windows 音频操作失败: {error}"))
}

fn validated_target(value: &str) -> Result<String, String> {
    let value = value.trim().trim_matches('"');
    if value.is_empty() || value.chars().any(char::is_control) {
        return Err("启动目标为空或包含控制字符".into());
    }
    if let Ok(url) = reqwest::Url::parse(value) {
        if matches!(url.scheme(), "http" | "https")
            && url.host_str().is_some()
            && url.username().is_empty()
            && url.password().is_none()
        {
            return Ok(url.to_string());
        }
    }
    let path = std::path::Path::new(value);
    #[cfg(target_os = "macos")]
    {
        crate::macos_apps::bundle_path(path).and_then(|path| path.into_os_string().into_string().ok())
            .ok_or_else(|| "请选择有效的 HTTP(S) 链接或 .app 应用".into())
    }
    #[cfg(not(target_os = "macos"))]
    {
        let extension = path.extension().and_then(|value| value.to_str()).unwrap_or_default();
        if !["exe", "lnk"]
            .iter()
            .any(|ext| extension.eq_ignore_ascii_case(ext))
        {
            return Err("请选择有效的 HTTP(S) 链接、EXE 程序或 LNK 快捷方式".into());
        }
        #[cfg(target_os = "windows")]
        {
            let resolved = local_app_file(path)
                .ok_or_else(|| "请选择本机磁盘上有效的 EXE 程序或 LNK 快捷方式".to_string())?;
            let resolved_ext = resolved
                .extension()
                .and_then(|value| value.to_str())
                .unwrap_or_default();
            if !["exe", "lnk"]
                .iter()
                .any(|ext| resolved_ext.eq_ignore_ascii_case(ext))
            {
                return Err("请选择有效的 HTTP(S) 链接、EXE 程序或 LNK 快捷方式".into());
            }
            resolved
                .into_os_string()
                .into_string()
                .map_err(|_| "启动路径格式无效".into())
        }
        #[cfg(not(target_os = "windows"))]
        {
            if !path.is_absolute() || !path.is_file() {
                return Err("请选择有效的 HTTP(S) 链接、EXE 程序或 LNK 快捷方式".into());
            }
            Ok(value.to_string())
        }
    }
}

#[cfg(target_os = "windows")]
fn open_native(target: &str) -> Result<(), String> {
    use windows::{
        core::{w, PCWSTR},
        Win32::UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL},
    };
    let target: Vec<u16> = target.encode_utf16().chain(Some(0)).collect();
    // ShellExecute opens .lnk itself, preserving shortcut arguments and working directory.
    // The UTF-16 filename/URL is one parameter; no shell expansion or interpolation.
    let result = unsafe {
        ShellExecuteW(
            None,
            w!("open"),
            PCWSTR(target.as_ptr()),
            None,
            None,
            SW_SHOWNORMAL,
        )
    };
    if result.0 as isize <= 32 {
        return Err(format!("启动失败（Windows 错误 {}）", result.0 as isize));
    }
    Ok(())
}

#[cfg(target_os = "windows")]
pub(crate) fn local_app_file(path: &std::path::Path) -> Option<std::path::PathBuf> {
    use std::path::{Component, Prefix};
    let local_drive = |path: &std::path::Path| {
        path.is_absolute()
            && matches!(path.components().next(),
                Some(Component::Prefix(prefix)) if matches!(prefix.kind(), Prefix::Disk(_)))
    };
    if !local_drive(path) {
        return None;
    }
    let path = dunce::canonicalize(path).ok()?;
    (local_drive(&path) && path.is_file()).then_some(path)
}

#[cfg(target_os = "windows")]
pub(crate) struct AppShortcut {
    pub target: Option<std::path::PathBuf>,
    pub icon: Option<(std::path::PathBuf, i32)>,
    pub packaged: Option<PackagedApp>,
}

#[cfg(target_os = "windows")]
pub(crate) struct PackagedApp(pub *mut windows::Win32::UI::Shell::Common::ITEMIDLIST);

#[cfg(target_os = "windows")]
impl Drop for PackagedApp {
    fn drop(&mut self) {
        unsafe { windows::Win32::System::Com::CoTaskMemFree(Some(self.0.cast())) }
    }
}

#[cfg(target_os = "windows")]
pub(crate) struct ShellApartment(bool);

#[cfg(target_os = "windows")]
impl ShellApartment {
    pub(crate) fn new() -> Self {
        use windows::Win32::System::Com::{CoInitializeEx, COINIT_APARTMENTTHREADED};
        Self(unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED) }.is_ok())
    }
}

#[cfg(target_os = "windows")]
impl Drop for ShellApartment {
    fn drop(&mut self) {
        if self.0 {
            unsafe { windows::Win32::System::Com::CoUninitialize() };
        }
    }
}

#[cfg(target_os = "windows")]
fn packaged_target(link: &windows::Win32::UI::Shell::IShellLinkW) -> Option<PackagedApp> {
    use windows::{
        core::PCWSTR,
        Win32::{
            System::Com::CoTaskMemFree,
            UI::Shell::{SHGetNameFromIDList, SHParseDisplayName, SIGDN_DESKTOPABSOLUTEPARSING},
        },
    };
    unsafe {
        let pidl = link.GetIDList().ok()?;
        if pidl.is_null() {
            return None;
        }
        let item = PackagedApp(pidl);
        let name = SHGetNameFromIDList(item.0, SIGDN_DESKTOPABSOLUTEPARSING).ok()?;
        let value = name.to_string().ok();
        CoTaskMemFree(Some(name.0.cast()));
        let value = value?;
        let lower = value.to_ascii_lowercase();
        // Only the Windows Apps folder. Do not ask Shell handlers to extract
        // icons for arbitrary virtual or remote shortcut targets.
        const APPS_FOLDER: &str = "::{4234d49b-0245-4df3-b780-3893943456e1}\\";
        let app = if lower.starts_with(APPS_FOLDER) {
            &value[APPS_FOLDER.len()..]
        } else if lower.starts_with("shell:appsfolder\\") {
            &value["shell:appsfolder\\".len()..]
        } else {
            &value
        };
        let (family, component) = app.split_once('!')?;
        if app.len() > 255
            || !family.contains('_')
            || component.is_empty()
            || !app
                .bytes()
                .all(|ch| ch.is_ascii_alphanumeric() || b"._-!".contains(&ch))
        {
            return None;
        }
        // The link's parsing name may be a bare AppUserModelID. Recreate the
        // item through the registered AppsFolder namespace before loading it.
        let parse_name: Vec<_> = format!("shell:AppsFolder\\{app}")
            .encode_utf16()
            .chain(Some(0))
            .collect();
        let mut registered = std::ptr::null_mut();
        SHParseDisplayName(PCWSTR(parse_name.as_ptr()), None, &mut registered, 0, None).ok()?;
        (!registered.is_null()).then_some(PackagedApp(registered))
    }
}

#[cfg(target_os = "windows")]
pub(crate) fn read_app_shortcut(path: &std::path::Path) -> Option<AppShortcut> {
    use std::{
        os::windows::ffi::{OsStrExt, OsStringExt},
        path::PathBuf,
        sync::LazyLock,
    };
    use windows::{
        core::{Interface, PCWSTR},
        Win32::{
            System::Com::{CoCreateInstance, IPersistFile, CLSCTX_INPROC_SERVER, STGM_READ},
            UI::Shell::{IShellLinkW, ShellLink, SLGP_RAWPATH},
        },
    };
    let _com = ShellApartment::new();
    let path = local_app_file(path)?;
    let wide: Vec<_> = path.as_os_str().encode_wide().chain(Some(0)).collect();
    let mut buffer = vec![0; 32768];
    let from_buffer = |buffer: &[u16]| {
        let end = buffer.iter().position(|&unit| unit == 0)?;
        if end == 0 {
            return None;
        }
        let value = std::ffi::OsString::from_wide(&buffer[..end]);
        static ENV: LazyLock<regex::Regex> =
            LazyLock::new(|| regex::Regex::new(r"%([^%]+)%").unwrap());
        let value = value.to_string_lossy();
        let expanded = ENV.replace_all(&value, |captures: &regex::Captures<'_>| {
            std::env::var(&captures[1]).unwrap_or_else(|_| captures[0].to_owned())
        });
        let resource = PathBuf::from(expanded.as_ref());
        if resource.is_absolute() {
            local_app_file(&resource)
        } else {
            local_app_file(&path.parent()?.join(resource))
        }
    };
    unsafe {
        let link: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER).ok()?;
        let persist: IPersistFile = link.cast().ok()?;
        // Load the link as metadata, without resolving it by launching or searching for its target.
        persist.Load(PCWSTR(wide.as_ptr()), STGM_READ).ok()?;
        let target = link
            .GetPath(&mut buffer, std::ptr::null_mut(), SLGP_RAWPATH.0 as u32)
            .ok()
            .and_then(|_| from_buffer(&buffer));
        buffer.fill(0);
        let mut index = 0;
        let icon = link
            .GetIconLocation(&mut buffer, &mut index)
            .ok()
            .and_then(|_| from_buffer(&buffer))
            .map(|path| (path, index));
        let packaged = if target.is_none() {
            packaged_target(&link)
        } else {
            None
        };
        Some(AppShortcut {
            target,
            icon,
            packaged,
        })
    }
}

/// The same exact installed shortcut drives both launching and icon lookup.
#[cfg(target_os = "windows")]
pub(crate) fn find_app_shortcut(name: &str) -> Option<std::path::PathBuf> {
    use std::{os::windows::ffi::OsStringExt, path::PathBuf};
    use windows::Win32::{System::Com::CoTaskMemFree, UI::Shell::*};
    let label = |value: &str| value.split_whitespace().collect::<String>().to_lowercase();
    let key = label(name);
    if key.is_empty() || key.len() > 128 {
        return None;
    }
    let mut budget = 4096;
    for (folder, max_depth) in [
        (FOLDERID_Desktop, 0),
        (FOLDERID_PublicDesktop, 0),
        (FOLDERID_Programs, 5),
        (FOLDERID_CommonPrograms, 5),
    ] {
        let Ok(raw) = (unsafe { SHGetKnownFolderPath(&folder, KF_FLAG_DONT_VERIFY, None) }) else {
            continue;
        };
        let root = unsafe {
            let path = PathBuf::from(std::ffi::OsString::from_wide(raw.as_wide()));
            CoTaskMemFree(Some(raw.0.cast()));
            path
        };
        if root.to_string_lossy().starts_with("\\\\") {
            continue;
        }
        let mut dirs = vec![(root, 0)];
        let mut matches = vec![];
        while let Some((dir, depth)) = dirs.pop() {
            let Ok(entries) = std::fs::read_dir(dir) else {
                continue;
            };
            for entry in entries.take(budget).flatten() {
                budget -= 1;
                let path = entry.path();
                if depth < max_depth
                    && entry
                        .file_type()
                        .is_ok_and(|kind| kind.is_dir() && !kind.is_symlink())
                {
                    dirs.push((path, depth + 1));
                } else if path
                    .extension()
                    .is_some_and(|ext| ext.eq_ignore_ascii_case("lnk"))
                    && path
                        .file_stem()
                        .and_then(|stem| stem.to_str())
                        .is_some_and(|stem| label(stem) == key)
                {
                    matches.push((depth, path));
                }
            }
        }
        matches.sort_unstable();
        if let Some((_, path)) = matches.into_iter().find(|(_, path)| {
            read_app_shortcut(path)
                .is_some_and(|link| link.target.is_some() || link.packaged.is_some())
        }) {
            return Some(path);
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn urls_remain_single_data_values_and_scripts_are_rejected() {
        let url = "https://example.invalid/?a=1&ver";
        assert_eq!(validated_target(url).unwrap(), url);
        for value in [
            "javascript:alert(1)",
            "file:///C:/x.cmd",
            "cmd /C ver",
            "https://user:pass@example.invalid",
            "https://example.invalid/\nver",
        ] {
            assert!(validated_target(value).is_err());
        }
        #[cfg(target_os = "windows")]
        {
            assert!(validated_target(r"\\attacker\share\evil.exe").is_err());
            assert!(validated_target(r"\\attacker\share\evil.lnk").is_err());
            assert!(validated_target(r"\\?\UNC\attacker\share\evil.exe").is_err());
        }
    }
}
