//! Obtain artwork from the supplied website or executable, never from a name search.
use base64::Engine;
use reqwest::Url;
use std::{
    io::Cursor,
    net::{IpAddr, SocketAddr},
    time::Duration,
};

fn png(data: &[u8]) -> Result<String, String> {
    if data.len() > 2 * 1024 * 1024 {
        return Err("应用图标过大".into());
    }
    if image::guess_format(data).is_err() {
        return svg_png(data);
    }
    let reader = image::ImageReader::new(Cursor::new(data))
        .with_guessed_format()
        .map_err(|e| e.to_string())?;
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(4096);
    limits.max_image_height = Some(4096);
    limits.max_alloc = Some(80 * 1024 * 1024);
    let mut reader = reader;
    reader.limits(limits);
    let image = reader.decode().map_err(|_| "无法解码应用图标")?;
    let image = image.thumbnail(96, 96);
    let mut square = image::RgbaImage::new(96, 96);
    image::imageops::overlay(
        &mut square,
        &image.to_rgba8(),
        i64::from((96 - image.width()) / 2),
        i64::from((96 - image.height()) / 2),
    );
    let mut output = Cursor::new(Vec::new());
    square
        .write_to(&mut output, image::ImageFormat::Png)
        .map_err(|e| e.to_string())?;
    let result = format!(
        "data:image/png;base64,{}",
        base64::engine::general_purpose::STANDARD.encode(output.into_inner())
    );
    if result.len() > 100_000 {
        return Err("应用图标过大".into());
    }
    Ok(result)
}

fn svg_png(data: &[u8]) -> Result<String, String> {
    use resvg::{tiny_skia, usvg};
    // Render vectors to pixels without evaluating scripts or reading linked files/images.
    // Disable both href resolvers: usvg's default string resolver can read local files.
    let options = usvg::Options {
        image_href_resolver: usvg::ImageHrefResolver {
            resolve_data: Box::new(|_, _, _| None),
            resolve_string: Box::new(|_, _| None),
        },
        ..Default::default()
    };
    let source = std::str::from_utf8(data).map_err(|_| "无效的SVG图标")?;
    let tree = usvg::Tree::from_str(source, &options).map_err(|_| "无法解码SVG图标")?;
    let size = tree.size();
    if size.width() > 4096.0 || size.height() > 4096.0 {
        return Err("SVG图标尺寸过大".into());
    }
    let mut pixels = tiny_skia::Pixmap::new(96, 96).ok_or("无法创建图标画布")?;
    let scale = 96.0 / size.width().max(size.height());
    let transform = tiny_skia::Transform::from_row(
        scale,
        0.0,
        0.0,
        scale,
        (96.0 - size.width() * scale) / 2.0,
        (96.0 - size.height() * scale) / 2.0,
    );
    resvg::render(&tree, transform, &mut pixels.as_mut());
    if pixels.data().as_chunks::<4>().0.iter().all(|p| p[3] == 0) {
        return Err("SVG图标没有可显示内容".into());
    }
    let encoded = pixels.encode_png().map_err(|_| "SVG图标转换失败")?;
    png(&encoded)
}

fn normalise_target(target: &str) -> &str {
    let target = target.trim();
    target
        .strip_prefix('"')
        .and_then(|s| s.strip_suffix('"'))
        .or_else(|| target.strip_prefix('\'').and_then(|s| s.strip_suffix('\'')))
        .unwrap_or(target)
        .trim()
}

fn public(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(ip) => {
            !ip.is_private()
                && !ip.is_loopback()
                && !ip.is_link_local()
                && !ip.is_broadcast()
                && !ip.is_documentation()
                && !ip.is_unspecified()
                && !ip.is_multicast()
                && !matches!(
                    ip.octets(),
                    [0, _, _, _]
                        | [100, 64..=127, _, _]
                        | [198, 18..=19, _, _]
                        | [240..=255, _, _, _]
                )
        }
        IpAddr::V6(ip) => {
            let segments = ip.segments();
            segments[0] & 0xe000 == 0x2000
                && !(segments[0] == 0x2001 && segments[1] == 0x0db8)
                && segments[0] != 0x2002
        }
    }
}
fn valid_url(url: &Url) -> bool {
    matches!(url.scheme(), "http" | "https")
        && url.username().is_empty()
        && url.password().is_none()
        && url.host_str().is_some()
}
async fn fetch(mut url: Url, limit: usize) -> Result<(Url, Vec<u8>), String> {
    for _ in 0..4 {
        if !valid_url(&url) {
            return Err("不支持的图标网址".into());
        }
        let host = url.host_str().ok_or("缺少域名")?;
        let port = url.port_or_known_default().ok_or("无效端口")?;
        let addresses: Vec<SocketAddr> = tokio::net::lookup_host((host, port))
            .await
            .map_err(|_| "图标域名无法解析")?
            .collect();
        if addresses.is_empty() || addresses.iter().any(|a| !public(a.ip())) {
            return Err("图标网址须为公网地址".into());
        }
        // Pin the checked DNS result; also validate each redirect destination.
        let client = reqwest::Client::builder()
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .resolve_to_addrs(host, &addresses)
            .connect_timeout(Duration::from_secs(2))
            .timeout(Duration::from_secs(3))
            .user_agent("Mozilla/5.0 PersonalWorkbench IconPreview")
            .build()
            .map_err(|e| e.to_string())?;
        let mut response = client
            .get(url.clone())
            .send()
            .await
            .map_err(|_| "图标请求失败")?;
        if response.status().is_redirection() {
            let location = response
                .headers()
                .get(reqwest::header::LOCATION)
                .and_then(|v| v.to_str().ok())
                .ok_or("图标重定向无效")?;
            url = url.join(location).map_err(|_| "图标重定向无效")?;
            continue;
        }
        if !response.status().is_success()
            || response.content_length().is_some_and(|n| n > limit as u64)
        {
            return Err("图标响应无效或过大".into());
        }
        let mut data = Vec::new();
        while let Some(chunk) = response.chunk().await.map_err(|_| "图标响应读取失败")? {
            if data.len() + chunk.len() > limit {
                return Err("图标响应过大".into());
            }
            data.extend_from_slice(&chunk);
        }
        return Ok((url, data));
    }
    Err("图标重定向次数过多".into())
}

fn links(html: &[u8], base: &Url) -> Vec<Url> {
    use html5ever::tokenizer::{
        states::RawKind, BufferQueue, StartTag, Token, TokenSink, TokenSinkResult, Tokenizer,
    };
    use std::cell::RefCell;
    struct Icons {
        base: RefCell<Url>,
        urls: RefCell<Vec<Url>>,
        has_base: std::cell::Cell<bool>,
    }
    impl TokenSink for Icons {
        type Handle = ();
        fn process_token(&self, token: Token, _: u64) -> TokenSinkResult<()> {
            if let Token::TagToken(tag) = token {
                if tag.kind != StartTag {
                    return TokenSinkResult::Continue;
                }
                match tag.name.as_ref() {
                    "script" => return TokenSinkResult::RawData(RawKind::ScriptData),
                    "style" => return TokenSinkResult::RawData(RawKind::Rawtext),
                    "title" | "textarea" => return TokenSinkResult::RawData(RawKind::Rcdata),
                    _ => {}
                }
                let attr = |key: &str| {
                    tag.attrs
                        .iter()
                        .find(|a| a.name.local.as_ref() == key)
                        .map(|a| a.value.as_ref())
                        .unwrap_or("")
                };
                if tag.name.as_ref() == "base" && !self.has_base.get() {
                    let candidate = self.base.borrow().join(attr("href"));
                    if let Ok(url) = candidate {
                        if valid_url(&url) {
                            *self.base.borrow_mut() = url;
                            self.has_base.set(true);
                        }
                    }
                }
                if tag.name.as_ref() == "link"
                    && self.urls.borrow().len() < 6
                    && attr("rel").split_whitespace().any(|s| {
                        s.eq_ignore_ascii_case("icon") || s.eq_ignore_ascii_case("apple-touch-icon")
                    })
                {
                    if let Ok(url) = self.base.borrow().join(attr("href")) {
                        if valid_url(&url) && !self.urls.borrow().contains(&url) {
                            self.urls.borrow_mut().push(url);
                        }
                    }
                }
            }
            TokenSinkResult::Continue
        }
    }
    let tokenizer = Tokenizer::new(
        Icons {
            base: RefCell::new(base.clone()),
            urls: RefCell::new(Vec::new()),
            has_base: std::cell::Cell::new(false),
        },
        Default::default(),
    );
    let input = BufferQueue::default();
    input.push_back(String::from_utf8_lossy(html).as_ref().into());
    let _ = tokenizer.feed(&input);
    tokenizer.end();
    tokenizer.sink.urls.into_inner()
}
async fn website(mut url: Url) -> Result<Option<String>, String> {
    if !valid_url(&url) {
        return Ok(None);
    }
    // The launch URL may contain private query parameters. Only request its origin.
    url.set_path("/");
    url.set_query(None);
    url.set_fragment(None);
    let mut candidates = Vec::new();
    if let Ok((final_url, html)) = fetch(url.clone(), 256 * 1024).await {
        candidates = links(&html, &final_url);
        url = final_url;
    }
    if let Ok(favicon) = url.join("/favicon.ico") {
        if !candidates.contains(&favicon) {
            candidates.push(favicon);
        }
    }
    for candidate in candidates {
        if let Ok((_, data)) = fetch(candidate, 2 * 1024 * 1024).await {
            if let Ok(icon) = png(&data) {
                return Ok(Some(icon));
            }
        }
    }
    Ok(None)
}

#[tauri::command]
pub async fn application_icon(target: String) -> Result<Option<String>, String> {
    static TASKS: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(4);
    let _permit = TASKS.try_acquire().map_err(|_| "图标识别繁忙")?;
    if target.len() > 4096 {
        return Ok(None);
    }
    let target = normalise_target(&target);
    if let Ok(url) = Url::parse(target) {
        if matches!(url.scheme(), "http" | "https") {
            return tokio::time::timeout(Duration::from_secs(6), website(url))
                .await
                .map_err(|_| "获取图标超时".to_string())?;
        }
    }
    let path = std::path::PathBuf::from(target);
    if !path.is_absolute() || target.starts_with("\\\\") || !path.is_file() {
        return Ok(None);
    }
    tauri::async_runtime::spawn_blocking(move || local(&path))
        .await
        .map_err(|e| e.to_string())?
}

#[cfg(not(windows))]
fn local(_: &std::path::Path) -> Result<Option<String>, String> {
    Ok(None)
}

#[cfg(windows)]
fn local(path: &std::path::Path) -> Result<Option<String>, String> {
    use std::os::windows::ffi::OsStrExt;
    use windows::{
        core::PCWSTR,
        Win32::{
            Graphics::Gdi::*,
            Storage::FileSystem::FILE_FLAGS_AND_ATTRIBUTES,
            System::Com::{CoInitializeEx, CoUninitialize, COINIT_APARTMENTTHREADED},
            UI::{Shell::*, WindowsAndMessaging::*},
        },
    };
    let mut path = path.to_path_buf();
    if path
        .extension()
        .is_some_and(|ext| ext.eq_ignore_ascii_case("lnk"))
    {
        let link = lnk::ShellLink::open(&path, lnk::encoding::WINDOWS_1252)
            .map_err(|_| "无法读取快捷方式图标")?;
        let Some(target) = link.link_target() else {
            return Ok(None);
        };
        path = target.into();
    }
    if path.to_string_lossy().starts_with("\\\\")
        || !path.is_file()
        || !path
            .extension()
            .is_some_and(|ext| ext.eq_ignore_ascii_case("exe"))
    {
        return Ok(None);
    }
    let path = std::fs::canonicalize(path).map_err(|e| e.to_string())?;
    let path = dunce::simplified(&path);
    if path.to_string_lossy().starts_with("\\\\") {
        return Ok(None);
    }
    let wide: Vec<u16> = path.as_os_str().encode_wide().chain(Some(0)).collect();
    // All native handles are released even when drawing/encoding fails.
    unsafe {
        struct Apartment(bool);
        impl Drop for Apartment {
            fn drop(&mut self) {
                if self.0 {
                    unsafe {
                        CoUninitialize();
                    }
                }
            }
        }
        let _apartment = Apartment(CoInitializeEx(None, COINIT_APARTMENTTHREADED).is_ok());
        let mut info = SHFILEINFOW::default();
        // Prefer the executable's own resource. Some Shell icon handlers report
        // success but supply an unusable HICON (observed with WorkBuddy.exe).
        let extracted = ExtractIconExW(PCWSTR(wide.as_ptr()), 0, Some(&mut info.hIcon), None, 1);
        if extracted == 0 || extracted == u32::MAX || info.hIcon.is_invalid() {
            if !info.hIcon.is_invalid() {
                let _ = DestroyIcon(info.hIcon);
            }
            info = SHFILEINFOW::default();
            if SHGetFileInfoW(
                PCWSTR(wide.as_ptr()),
                FILE_FLAGS_AND_ATTRIBUTES(0),
                Some(&mut info),
                std::mem::size_of::<SHFILEINFOW>() as u32,
                SHGFI_ICON | SHGFI_LARGEICON,
            ) == 0
                || info.hIcon.is_invalid()
            {
                if !info.hIcon.is_invalid() {
                    let _ = DestroyIcon(info.hIcon);
                }
                return Ok(None);
            }
        }
        let dc = CreateCompatibleDC(None);
        if dc.is_invalid() {
            let _ = DestroyIcon(info.hIcon);
            return Err("无法读取程序图标".into());
        }
        let bitmap_info = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: 96,
                biHeight: -96,
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB.0,
                ..Default::default()
            },
            ..Default::default()
        };
        let mut bits = std::ptr::null_mut();
        let result = (|| {
            let bitmap =
                CreateDIBSection(Some(dc), &bitmap_info, DIB_RGB_COLORS, &mut bits, None, 0)
                    .map_err(|e| e.to_string())?;
            let old = SelectObject(dc, HGDIOBJ(bitmap.0));
            std::ptr::write_bytes(bits, 0, 96 * 96 * 4);
            let draw = DrawIconEx(dc, 0, 0, info.hIcon, 96, 96, 0, None, DI_NORMAL);
            let mut rgba = std::slice::from_raw_parts(bits as *const u8, 96 * 96 * 4).to_vec();
            let _ = SelectObject(dc, old);
            let _ = DeleteObject(HGDIOBJ(bitmap.0));
            draw.map_err(|e| e.to_string())?;
            let opaque = rgba.as_chunks::<4>().0.iter().all(|p| p[3] == 0);
            for pixel in rgba.as_chunks_mut::<4>().0 {
                pixel.swap(0, 2);
                if opaque {
                    pixel[3] = 255;
                } else if pixel[3] > 0 {
                    let alpha = u32::from(pixel[3]);
                    for channel in &mut pixel[..3] {
                        *channel = (u32::from(*channel) * 255 / alpha).min(255) as u8;
                    }
                }
            }
            let image = image::RgbaImage::from_raw(96, 96, rgba).ok_or("无效的程序图标")?;
            let mut output = Cursor::new(Vec::new());
            image
                .write_to(&mut output, image::ImageFormat::Png)
                .map_err(|e| e.to_string())?;
            png(output.get_ref()).map(Some)
        })();
        let _ = DeleteDC(dc);
        let _ = DestroyIcon(info.hIcon);
        result
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rejects_private_destinations_and_active_urls() {
        for address in [
            "127.0.0.1",
            "192.168.1.1",
            "10.0.0.1",
            "169.254.1.1",
            "100.64.1.1",
            "::1",
            "::ffff:127.0.0.1",
            "fc00::1",
        ] {
            assert!(!public(address.parse().unwrap()));
        }
        assert!(public("8.8.8.8".parse().unwrap()));
        assert!(!valid_url(
            &Url::parse("https://user:password@example.com").unwrap()
        ));
    }
    #[test]
    fn finds_declared_icons_and_normalises_png() {
        let urls=links(br#"<!doctype html><html><head><link rel="shortcut icon" href="/brand.png"><link rel="apple-touch-icon" href="https://cdn.example.com/apple.png"></head>"#,&Url::parse("https://example.com").unwrap());
        assert_eq!(urls.len(), 2);
        assert_eq!(urls[0].as_str(), "https://example.com/brand.png");
        let mut data = Cursor::new(Vec::new());
        image::RgbaImage::new(20, 10)
            .write_to(&mut data, image::ImageFormat::Png)
            .unwrap();
        assert!(png(data.get_ref())
            .unwrap()
            .starts_with("data:image/png;base64,"));
        assert!(png(b"not an icon").is_err());
        let urls=links(br#"<base href="https://cdn.example.com/assets/"><script>const fake='<link rel=icon href=bad.png>';</script><LINK REL=icon HREF=brand.png>"#,&Url::parse("https://example.com").unwrap());
        assert_eq!(
            urls,
            vec![Url::parse("https://cdn.example.com/assets/brand.png").unwrap()]
        );
    }
    #[test]
    fn renders_declared_svg_icons_to_bounded_pixels_without_external_resources() {
        let source = br##"<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20" viewBox="0 0 40 20"><script>throw new Error('never execute')</script><rect width="40" height="20" fill="#00cc77"/></svg>"##;
        let icon = png(source).unwrap();
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(icon.strip_prefix("data:image/png;base64,").unwrap())
            .unwrap();
        let image = image::load_from_memory(&bytes).unwrap().to_rgba8();
        assert_eq!(image.dimensions(), (96, 96));
        assert_eq!(image.get_pixel(48, 48).0, [0, 204, 119, 255]);
        assert_eq!(image.get_pixel(48, 1).0[3], 0);
        assert!(png(br#"<svg xmlns="http://www.w3.org/2000/svg" width="5000" height="20"><rect width="5000" height="20"/></svg>"#).is_err());
        assert!(png(br#"<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><image href="file:///C:/Windows/test.png" width="40" height="40"/><image href="https://example.com/private.png" width="40" height="40"/></svg>"#).is_err());
        assert!(png(b"<html>error response</html>").is_err());
    }
    #[test]
    fn handles_copy_as_path_quotes_without_changing_internal_spaces() {
        assert_eq!(
            normalise_target(r#"  "D:\My Apps\WorkBuddy.exe"  "#),
            r"D:\My Apps\WorkBuddy.exe"
        );
        assert_eq!(
            normalise_target(" 'D:\\Workbuddy\\WorkBuddy.exe' "),
            r"D:\Workbuddy\WorkBuddy.exe"
        );
        assert_eq!(
            normalise_target("https://example.com/app?q=value"),
            "https://example.com/app?q=value"
        );
        assert_eq!(normalise_target("\"\""), "");
    }
    #[cfg(windows)]
    #[test]
    fn extracts_local_executable_icon_without_launching_it() {
        let path = std::path::PathBuf::from(std::env::var("SystemRoot").unwrap())
            .join("System32/notepad.exe");
        assert!(local(&path)
            .unwrap()
            .unwrap()
            .starts_with("data:image/png;base64,"));
    }
    #[cfg(windows)]
    #[test]
    #[ignore = "explicit user executable icon smoke; does not launch it"]
    fn supplied_executable_icon_smoke() {
        let path = std::env::var("WB_ICON_EXE_SAMPLE").expect("executable path");
        for target in [path.clone(), format!("\"{path}\"")] {
            let icon = tauri::async_runtime::block_on(application_icon(target))
                .unwrap()
                .unwrap();
            let bytes = base64::engine::general_purpose::STANDARD
                .decode(icon.strip_prefix("data:image/png;base64,").unwrap())
                .unwrap();
            let image = image::load_from_memory(&bytes).unwrap().to_rgba8();
            assert_eq!(image.dimensions(), (96, 96));
            assert!(image.pixels().any(|p| p.0[3] > 0));
        }
    }
    #[test]
    #[ignore = "explicit public-network icon smoke"]
    fn official_website_icon_smoke() {
        let url = Url::parse(&std::env::var("WB_ICON_SITE_SAMPLE").expect("site URL")).unwrap();
        tauri::async_runtime::block_on(async {
            let favicon = url.join("/favicon.ico").unwrap();
            match fetch(favicon, 2 * 1024 * 1024).await {
                Ok((_, data)) => println!(
                    "icon diagnostic: bytes={}, decode={:?}",
                    data.len(),
                    png(&data).map(|s| s.len())
                ),
                Err(error) => println!("icon diagnostic: {error}"),
            }
        });
        assert!(tauri::async_runtime::block_on(async {
            tokio::time::timeout(Duration::from_secs(6), website(url))
                .await
                .unwrap()
                .unwrap()
                .unwrap()
                .starts_with("data:image/png;base64,")
        }));
    }
}
