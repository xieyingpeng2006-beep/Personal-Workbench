use std::path::{Path, PathBuf};

struct CatalogApp {
    name: &'static str,
    host: &'static str,
    bundles: &'static [&'static str],
    aliases: &'static [&'static str],
}

const APPS: &[CatalogApp] = &[
    CatalogApp {
        name: "爱奇艺",
        host: "www.iqiyi.com",
        bundles: &[],
        aliases: &["iQIYI"],
    },
    CatalogApp {
        name: "优酷",
        host: "www.youku.com",
        bundles: &[],
        aliases: &["Youku", "优酷视频"],
    },
    CatalogApp {
        name: "腾讯视频",
        host: "v.qq.com",
        bundles: &["com.tencent.tenvideo"],
        aliases: &["QQLive", "TencentVideo", "腾讯视频 Mac"],
    },
    CatalogApp {
        name: "哔哩哔哩",
        host: "www.bilibili.com",
        bundles: &["com.bilibili.bilibiliPC", "com.bilibili.bilibilipc"],
        aliases: &["Bilibili"],
    },
    CatalogApp {
        name: "网易云音乐",
        host: "music.163.com",
        bundles: &["com.netease.163music"],
        aliases: &["NetEaseMusic"],
    },
    CatalogApp {
        name: "QQ音乐",
        host: "y.qq.com",
        bundles: &["com.tencent.QQMusicMac"],
        aliases: &["QQMusic", "QQ 音乐"],
    },
    CatalogApp {
        name: "酷狗音乐",
        host: "www.kugou.com",
        bundles: &[],
        aliases: &["KugouMusic", "KuGou Music"],
    },
    CatalogApp {
        name: "DeepSeek",
        host: "chat.deepseek.com",
        bundles: &[],
        aliases: &[],
    },
    CatalogApp {
        name: "ChatGPT",
        host: "chatgpt.com",
        bundles: &["com.openai.chat", "com.openai.codex"],
        aliases: &[],
    },
    CatalogApp {
        name: "Kimi",
        host: "kimi.moonshot.cn",
        bundles: &["com.moonshot.kimichat"],
        aliases: &["Kimi 智能助手"],
    },
    CatalogApp {
        name: "豆包",
        host: "www.doubao.com",
        bundles: &["com.bot.pc.doubao"],
        aliases: &["Doubao"],
    },
];

fn catalog_app(name: &str, url: &reqwest::Url) -> Option<&'static CatalogApp> {
    if url.scheme() != "https"
        || url.port().is_some()
        || url.path() != "/"
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return None;
    }
    APPS.iter()
        .find(|app| app.name == name && url.host_str() == Some(app.host))
}

pub(crate) fn bundle_path(path: &Path) -> Option<PathBuf> {
    if !path.is_absolute() {
        return None;
    }
    let path = dunce::canonicalize(path).ok()?;
    (path
        .extension()
        .is_some_and(|ext| ext.eq_ignore_ascii_case("app"))
        && path.join("Contents/Info.plist").is_file()
        && path.join("Contents/MacOS").is_dir())
    .then_some(path)
}

impl CatalogApp {
    fn names(&self) -> impl Iterator<Item = &str> {
        std::iter::once(self.name).chain(self.aliases.iter().copied())
    }
}

fn find_in_directories(
    app: &CatalogApp,
    roots: impl IntoIterator<Item = PathBuf>,
) -> Option<PathBuf> {
    roots.into_iter().find_map(|root| {
        app.names()
            .find_map(|name| bundle_path(&root.join(format!("{name}.app"))))
    })
}

#[cfg(target_os = "macos")]
pub(crate) fn installed(name: &str, url: &reqwest::Url) -> Option<PathBuf> {
    use objc2_app_kit::NSWorkspace;
    use objc2_foundation::NSString;

    let app = catalog_app(name, url)?;
    if let Some(path) = objc2::rc::autoreleasepool(|_| {
        let workspace = NSWorkspace::sharedWorkspace();
        app.bundles.iter().find_map(|identifier| {
            let url =
                workspace.URLForApplicationWithBundleIdentifier(&NSString::from_str(identifier))?;
            if !url.isFileURL() {
                return None;
            }
            let path = PathBuf::from(url.path()?.to_string());
            let leaf = path.file_stem()?.to_str()?;
            app.names()
                .any(|name| name.eq_ignore_ascii_case(leaf))
                .then(|| bundle_path(&path))
                .flatten()
        })
    }) {
        return Some(path);
    }
    let home_apps = std::env::var_os("HOME")
        .map(PathBuf::from)
        .filter(|path| path.is_absolute())
        .map(|path| path.join("Applications"));
    find_in_directories(
        app,
        home_apps
            .into_iter()
            .chain([PathBuf::from("/Applications")]),
    )
}

#[cfg(target_os = "macos")]
pub(crate) fn icon(path: &Path) -> Option<Vec<u8>> {
    use objc2::AnyThread;
    use objc2_app_kit::{NSBitmapImageFileType, NSBitmapImageRep, NSWorkspace};
    use objc2_foundation::{NSDictionary, NSString};

    let path = bundle_path(path)?;
    objc2::rc::autoreleasepool(|_| {
        let workspace = NSWorkspace::sharedWorkspace();
        let icon = workspace.iconForFile(&NSString::from_str(path.to_str()?));
        let tiff = icon.TIFFRepresentation()?;
        let pixels = NSBitmapImageRep::initWithData(NSBitmapImageRep::alloc(), &tiff)?;
        // An empty dictionary is valid for a default PNG encoding.
        let png = unsafe {
            pixels.representationUsingType_properties(
                NSBitmapImageFileType::PNG,
                &NSDictionary::new(),
            )
        }?;
        Some(png.to_vec())
    })
}

#[cfg(target_os = "macos")]
pub(crate) fn open(path: &Path) -> Result<(), String> {
    if std::process::Command::new("/usr/bin/open")
        .arg(path)
        .status()
        .is_ok_and(|status| status.success())
    {
        return Ok(());
    }
    Err("macOS 无法打开此应用".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn default_sites_resolve_only_their_own_top_level_app() {
        let exact = reqwest::Url::parse("https://chatgpt.com").unwrap();
        assert!(catalog_app("ChatGPT", &exact)
            .unwrap()
            .bundles
            .contains(&"com.openai.chat"));
        assert!(catalog_app("Kimi", &exact).is_none());
        for url in [
            "https://chatgpt.com/c/1",
            "https://chatgpt.com/?a=1",
            "https://chatgpt.com.example.test",
            "http://chatgpt.com",
        ] {
            assert!(catalog_app("ChatGPT", &reqwest::Url::parse(url).unwrap()).is_none());
        }
    }

    #[test]
    fn matches_a_real_bundle_directory_by_alias_and_ignores_plain_folders() {
        let root = tempfile::tempdir().unwrap();
        std::fs::create_dir(root.path().join("QQ音乐.app")).unwrap();
        let bundle = root.path().join("QQMusic.app");
        std::fs::create_dir_all(bundle.join("Contents/MacOS")).unwrap();
        std::fs::write(bundle.join("Contents/Info.plist"), b"test").unwrap();
        let app =
            catalog_app("QQ音乐", &reqwest::Url::parse("https://y.qq.com/").unwrap()).unwrap();
        assert_eq!(
            find_in_directories(app, [root.path().to_owned()]),
            Some(dunce::canonicalize(bundle).unwrap())
        );
        assert!(bundle_path(&root.path().join("QQ音乐.app")).is_none());
    }
}
