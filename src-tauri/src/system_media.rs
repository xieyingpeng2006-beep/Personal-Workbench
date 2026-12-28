//! Windows SMTC adapter. This owns metadata and controls, never audio playback.
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use tauri::Manager;

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Metadata {
    pub source: String,
    pub id: String,
    pub title: String,
    pub artist: String,
    pub album: String,
    pub cover_url: Option<String>,
}
impl Metadata {
    pub fn validate(&self) -> Result<(), String> {
        if !["local", "netease", "kugou", "qqmusic"].contains(&self.source.as_str())
            || self.id.is_empty()
            || self.id.len() > 512
            || [&self.title, &self.artist, &self.album]
                .iter()
                .any(|text| text.len() > 8192 || text.contains('\0'))
        {
            return Err("无效的系统媒体元数据".into());
        }
        if let Some(url) = &self.cover_url {
            if url.len() > 4096 {
                return Err("无效的封面地址".into());
            }
        }
        Ok(())
    }
}

pub fn online_url(value: &str) -> Result<reqwest::Url, String> {
    let mut url = reqwest::Url::parse(value).map_err(|_| "无效的在线封面地址")?;
    let host = url.host_str().ok_or("在线封面缺少域名")?.to_ascii_lowercase();
    if !(host.ends_with(".music.126.net")
        || host == "music.126.net"
        || host == "y.gtimg.cn"
        || host == "qpic.y.qq.com"
        || host == "kugou.com"
        || host.ends_with(".kugou.com")
        || host == "kgimg.com"
        || host.ends_with(".kgimg.com"))
        || !["http", "https"].contains(&url.scheme())
        || !url.username().is_empty()
        || url.password().is_some()
        || url.port().is_some()
    {
        return Err("在线封面地址不在音乐图片服务范围内".into());
    }
    url.set_scheme("https").map_err(|_| "无效的在线封面协议")?;
    Ok(url)
}

async fn download(url: reqwest::Url) -> Result<Vec<u8>, String> {
    use std::sync::OnceLock;
    static CLIENT: OnceLock<Result<reqwest::Client, String>> = OnceLock::new();
    let client = CLIENT
        .get_or_init(|| {
            reqwest::Client::builder()
                .redirect(reqwest::redirect::Policy::none())
                .timeout(std::time::Duration::from_secs(5))
                .build()
                .map_err(|error| error.to_string())
        })
        .as_ref()
        .map_err(Clone::clone)?;
    let mut response = client
        .get(url)
        .send()
        .await
        .map_err(|error| error.to_string())?
        .error_for_status()
        .map_err(|error| error.to_string())?;
    if response.status().is_redirection() {
        return Err("在线封面不允许重定向".into());
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|error| error.to_string())? {
        if bytes.len() + chunk.len() > crate::library::covers::MAX_BYTES {
            return Err("在线封面超过 10 MiB".into());
        }
        bytes.extend_from_slice(&chunk);
    }
    Ok(bytes)
}

pub struct Artwork {
    pub path: PathBuf,
    owned: bool,
}
impl Drop for Artwork {
    fn drop(&mut self) {
        if self.owned {
            let _ = std::fs::remove_file(&self.path);
        }
    }
}
pub async fn artwork(
    app: &tauri::AppHandle,
    metadata: &Metadata,
) -> Result<Option<Artwork>, String> {
    if metadata.source == "local" {
        return Ok(crate::library::system_cover_path(app, &metadata.id)
            .await?
            .map(|path| Artwork { path, owned: false }));
    }
    let Some(url) = metadata.cover_url.as_deref().filter(|url| !url.is_empty()) else {
        return Ok(None);
    };
    let bytes = tokio::time::timeout(
        std::time::Duration::from_secs(5),
        download(online_url(url)?),
    )
    .await
    .map_err(|_| "在线封面下载超时")??;
    let directory = app
        .path()
        .app_cache_dir()
        .map_err(|error| error.to_string())?
        .join("system-covers");
    tauri::async_runtime::spawn_blocking(move || {
        let bytes = crate::library::covers::normalize(&bytes)?;
        let key = crate::library::covers::write(&directory, &bytes)?;
        Ok(Some(Artwork {
            path: directory.join(key),
            owned: true,
        }))
    })
    .await
    .map_err(|error| error.to_string())?
}

#[cfg(windows)]
mod native {
    use super::*;
    use windows::{
        core::{factory, HSTRING},
        Foundation::TypedEventHandler,
        Media::{
            MediaPlaybackStatus, MediaPlaybackType, SystemMediaTransportControls,
            SystemMediaTransportControlsButton, SystemMediaTransportControlsButtonPressedEventArgs,
        },
        Storage::{StorageFile, Streams::RandomAccessStreamReference},
        Win32::System::WinRT::ISystemMediaTransportControlsInterop,
    };

    pub struct Controls {
        controls: SystemMediaTransportControls,
        token: i64,
    }
    impl Controls {
        pub fn new(app: &tauri::App) -> Result<Self, String> {
            let hwnd = app
                .get_window("main")
                .ok_or("主窗口不存在")?
                .hwnd()
                .map_err(|error| error.to_string())?;
            let interop: ISystemMediaTransportControlsInterop =
                factory::<SystemMediaTransportControls, ISystemMediaTransportControlsInterop>()
                    .map_err(|error| error.to_string())?;
            // hwnd is the live top-level main window owned by this process.
            let controls: SystemMediaTransportControls =
                unsafe { interop.GetForWindow(hwnd) }.map_err(|error| error.to_string())?;
            let handle = app.handle().clone();
            let token = controls
                .ButtonPressed(&TypedEventHandler::new(
                    move |_: windows::core::Ref<SystemMediaTransportControls>,
                          args: windows::core::Ref<
                        SystemMediaTransportControlsButtonPressedEventArgs,
                    >| {
                        if let Some(args) = args.as_ref() {
                            let action = match args.Button()? {
                                SystemMediaTransportControlsButton::Play => {
                                    Some(crate::system_integration::PlayerAction::Play)
                                }
                                SystemMediaTransportControlsButton::Pause
                                | SystemMediaTransportControlsButton::Stop => {
                                    Some(crate::system_integration::PlayerAction::Pause)
                                }
                                SystemMediaTransportControlsButton::Next => {
                                    Some(crate::system_integration::PlayerAction::Next)
                                }
                                SystemMediaTransportControlsButton::Previous => {
                                    Some(crate::system_integration::PlayerAction::Previous)
                                }
                                _ => None,
                            };
                            if let Some(action) = action {
                                crate::system_integration::route_player(&handle, action);
                            }
                        }
                        Ok(())
                    },
                ))
                .map_err(|error| error.to_string())?;
            Ok(Self { controls, token })
        }
        pub fn playback(
            &self,
            ready: bool,
            playing: bool,
            has_song: bool,
            has_queue: bool,
        ) -> windows::core::Result<()> {
            self.controls.SetIsEnabled(ready && has_song)?;
            self.controls.SetIsPlayEnabled(ready && has_song)?;
            self.controls.SetIsPauseEnabled(ready && has_song)?;
            self.controls.SetIsNextEnabled(ready && has_queue)?;
            self.controls.SetIsPreviousEnabled(ready && has_queue)?;
            self.controls.SetPlaybackStatus(if !ready || !has_song {
                MediaPlaybackStatus::Stopped
            } else if playing {
                MediaPlaybackStatus::Playing
            } else {
                MediaPlaybackStatus::Paused
            })
        }
        pub fn metadata(&self, metadata: Option<&Metadata>) -> windows::core::Result<()> {
            let updater = self.controls.DisplayUpdater()?;
            updater.ClearAll()?;
            if let Some(metadata) = metadata {
                updater.SetType(MediaPlaybackType::Music)?;
                let properties = updater.MusicProperties()?;
                properties.SetTitle(&HSTRING::from(&metadata.title))?;
                properties.SetArtist(&HSTRING::from(&metadata.artist))?;
                properties.SetAlbumTitle(&HSTRING::from(&metadata.album))?;
            }
            updater.Update()
        }
        pub fn thumbnail(
            &self,
            reference: &RandomAccessStreamReference,
        ) -> windows::core::Result<()> {
            let updater = self.controls.DisplayUpdater()?;
            updater.SetThumbnail(reference)?;
            updater.Update()
        }
    }
    impl Drop for Controls {
        fn drop(&mut self) {
            let _ = self.controls.RemoveButtonPressed(self.token);
            let _ = self.controls.SetIsEnabled(false);
            if let Ok(updater) = self.controls.DisplayUpdater() {
                let _ = updater.ClearAll();
                let _ = updater.Update();
            }
        }
    }
    pub fn thumbnail(path: &Path) -> Result<RandomAccessStreamReference, String> {
        use windows::Win32::System::WinRT::{RoInitialize, RoUninitialize, RO_INIT_MULTITHREADED};
        // This function runs on a blocking worker, never the WebView/UI STA.
        unsafe { RoInitialize(RO_INIT_MULTITHREADED) }.map_err(|error| error.to_string())?;
        struct Apartment;
        impl Drop for Apartment {
            fn drop(&mut self) {
                unsafe {
                    RoUninitialize();
                }
            }
        }
        let _apartment = Apartment;
        let path = dunce::simplified(path).to_str().ok_or("封面路径无效")?;
        let file = StorageFile::GetFileFromPathAsync(&HSTRING::from(path))
            .map_err(|error| error.to_string())?
            .join()
            .map_err(|error| error.to_string())?;
        RandomAccessStreamReference::CreateFromFile(&file).map_err(|error| error.to_string())
    }
}
#[cfg(windows)]
pub use native::{thumbnail, Controls};

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn media_artwork_urls_reject_arbitrary_files_hosts_ports_and_redirect_targets() {
        assert_eq!(
            online_url("http://p1.music.126.net/cover.jpg")
                .unwrap()
                .scheme(),
            "https"
        );
        assert_eq!(
            online_url("http://imge.kugou.com/stdmusic/480/cover.jpg")
                .unwrap()
                .as_str(),
            "https://imge.kugou.com/stdmusic/480/cover.jpg"
        );
        assert_eq!(
            online_url("https://c1.kgimg.com/custom/480/cover.jpg")
                .unwrap()
                .as_str(),
            "https://c1.kgimg.com/custom/480/cover.jpg"
        );
        assert!(online_url("https://kgimg.com/custom/480/cover.jpg").is_ok());
        assert!(online_url("https://kugou.com/custom/480/cover.jpg").is_ok());
        for url in [
            "file:///C:/secret.png",
            "http://127.0.0.1/a",
            "https://p1.music.126.net.evil.com/a",
            "https://imge.kugou.com.evil.test/a",
            "https://c1.kgimg.com.evil.test/a",
            "https://evil-kugou.com/a",
            "https://evilkgimg.com/a",
            "https://evil.com/a",
            "https://user:pass@p1.music.126.net/a",
            "https://p1.music.126.net:999/a",
            "https://music.126.net@evil.com/a",
            "https://user:pass@imge.kugou.com/a",
            "https://imge.kugou.com:999/a",
            "https://imge.kugou.com@evil.com/a",
            "https://www.kugou.com.evil.test/a",
        ] {
            assert!(online_url(url).is_err(), "{url}");
        }
    }
    #[test]
    fn media_metadata_validation_is_bounded_and_local_url_is_never_a_file_input() {
        let mut metadata = Metadata {
            source: "local".into(),
            id: "id".into(),
            title: "中文".into(),
            artist: "歌手".into(),
            album: "专辑".into(),
            cover_url: None,
        };
        assert!(metadata.validate().is_ok());
        metadata.source = "netease".into();
        assert!(metadata.validate().is_ok());
        metadata.source = "kugou".into();
        assert!(metadata.validate().is_ok());
        metadata.source = "qqmusic".into();
        assert!(metadata.validate().is_ok());
        metadata.source = "file".into();
        assert!(metadata.validate().is_err());
        metadata.source = "local".into();
        metadata.title = "x".repeat(8193);
        assert!(metadata.validate().is_err());
    }
}
