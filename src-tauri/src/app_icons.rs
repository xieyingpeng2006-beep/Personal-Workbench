//! Obtain artwork from an installed app shortcut, an executable, or the selected website.
use base64::Engine;
use reqwest::Url;
use std::{
    collections::{HashMap, HashSet},
    io::Cursor,
    net::{IpAddr, SocketAddr},
    sync::{Arc, Mutex},
    time::Duration,
};

const SITE_TIMEOUT: Duration = Duration::from_secs(12);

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
    let image = image.thumbnail(96, 96).to_rgba8();
    if image.pixels().all(|pixel| pixel[3] == 0) {
        return Err("应用图标没有可显示内容".into());
    }
    let mut square = image::RgbaImage::new(96, 96);
    image::imageops::overlay(
        &mut square,
        &image,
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
    crate::public_web::public_ip(ip)
}
fn valid_url(url: &Url) -> bool {
    let default_port = match url.scheme() {
        "http" => Some(80),
        "https" => Some(443),
        _ => None,
    };
    default_port.is_some()
        && url.port_or_known_default() == default_port
        && url.username().is_empty()
        && url.password().is_none()
        && url.host_str().is_some()
}

async fn read_response(mut response: reqwest::Response, limit: usize) -> Result<Vec<u8>, String> {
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
    Ok(data)
}

fn synthetic_dns(address: IpAddr) -> bool {
    matches!(address, IpAddr::V4(ip) if matches!(ip.octets(), [198, 18..=19, _, _]))
}

fn permits_public_dns_fallback(host: &str, addresses: &[SocketAddr]) -> bool {
    let host = host.trim_end_matches('.');
    host.contains('.')
        && host.parse::<IpAddr>().is_err()
        && ![
            ".local",
            ".localhost",
            ".internal",
            ".lan",
            ".home.arpa",
            ".onion",
            ".test",
            ".invalid",
            ".example",
        ]
        .iter()
        .any(|suffix| host.ends_with(suffix))
        && !addresses.is_empty()
        && addresses.iter().all(|address| synthetic_dns(address.ip()))
}

async fn public_dns_records(client: &reqwest::Client, host: &str, kind: u16) -> Vec<IpAddr> {
    #[derive(serde::Deserialize)]
    struct Answer {
        #[serde(rename = "type")]
        kind: u16,
        data: String,
    }
    #[derive(serde::Deserialize)]
    struct Response {
        #[serde(rename = "Status")]
        status: u16,
        #[serde(default, rename = "Answer")]
        answers: Vec<Answer>,
    }
    let kind_query = kind.to_string();
    let Ok(response) = client
        .get("https://dns.google/resolve")
        // No URL path/query content goes to DNS. Disable EDNS client subnet forwarding.
        .query(&[
            ("name", host),
            ("type", &kind_query),
            ("edns_client_subnet", "0.0.0.0/0"),
        ])
        .send()
        .await
    else {
        return vec![];
    };
    let Ok(bytes) = read_response(response, 16 * 1024).await else {
        return vec![];
    };
    let Ok(response) = serde_json::from_slice::<Response>(&bytes) else {
        return vec![];
    };
    if response.status != 0 {
        return vec![];
    }
    response
        .answers
        .into_iter()
        .filter(|record| record.kind == kind)
        .filter_map(|record| record.data.parse().ok())
        .collect()
}

async fn icon_addresses(host: &str, port: u16) -> Result<Vec<SocketAddr>, String> {
    let mut addresses: Vec<SocketAddr> = tokio::net::lookup_host((host, port))
        .await
        .map_err(|_| "图标域名无法解析")?
        .collect();
    if permits_public_dns_fallback(host, &addresses) {
        // Some VPNs return only Fake-IP (198.18/15). Never dial those addresses.
        let client = reqwest::Client::builder()
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .timeout(Duration::from_secs(3))
            .build()
            .map_err(|_| "备用 DNS 无法启动")?;
        let (ipv4, ipv6) = tokio::join!(
            public_dns_records(&client, host, 1),
            public_dns_records(&client, host, 28)
        );
        addresses = ipv4
            .into_iter()
            .chain(ipv6)
            .map(|ip| SocketAddr::new(ip, port))
            .collect();
    }
    if addresses.is_empty() || addresses.iter().any(|a| !public(a.ip())) {
        return Err("图标网址须为公网地址".into());
    }
    Ok(addresses)
}

type AddressCache = Arc<tokio::sync::OnceCell<Vec<SocketAddr>>>;

#[derive(Default)]
struct IconResolver(Mutex<HashMap<(String, u16), AddressCache>>);

impl IconResolver {
    async fn addresses(&self, host: &str, port: u16) -> Result<Vec<SocketAddr>, String> {
        let cache = self
            .0
            .lock()
            .map_err(|_| "图标解析状态不可用")?
            .entry((host.to_owned(), port))
            .or_default()
            .clone();
        cache
            .get_or_try_init(|| icon_addresses(host, port))
            .await
            .cloned()
    }
}

async fn fetch(
    resolver: &IconResolver,
    mut url: Url,
    limit: usize,
) -> Result<(Url, Vec<u8>), String> {
    for _ in 0..4 {
        if !valid_url(&url) {
            return Err("不支持的图标网址".into());
        }
        let host = url.host_str().ok_or("缺少域名")?;
        let port = url.port_or_known_default().ok_or("无效端口")?;
        let addresses = resolver.addresses(host, port).await?;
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
        let response = client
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
        return Ok((url, read_response(response, limit).await?));
    }
    Err("图标重定向次数过多".into())
}

#[derive(Default)]
struct SiteIcons {
    candidates: Vec<(u16, Url)>,
    manifest: Option<Url>,
}

fn icon_quality(url: &Url, sizes: &str, mime: &str) -> u16 {
    if mime.eq_ignore_ascii_case("image/svg+xml")
        || url.path().to_ascii_lowercase().ends_with(".svg")
        || sizes
            .split_ascii_whitespace()
            .any(|part| part.eq_ignore_ascii_case("any"))
    {
        return 120;
    }
    sizes
        .split_ascii_whitespace()
        .filter_map(|size| {
            let (width, height) = size.split_once(['x', 'X'])?;
            Some(width.parse::<u16>().ok()?.min(height.parse().ok()?))
        })
        .max()
        .unwrap_or(48)
        .min(96)
}

fn links(html: &[u8], base: &Url) -> SiteIcons {
    use html5ever::tokenizer::{
        states::RawKind, BufferQueue, StartTag, Token, TokenSink, TokenSinkResult, Tokenizer,
    };
    use std::cell::RefCell;
    struct Icons {
        base: RefCell<Url>,
        icons: RefCell<SiteIcons>,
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
                if tag.name.as_ref() == "link" && !attr("href").trim().is_empty() {
                    if let Ok(url) = self.base.borrow().join(attr("href")) {
                        if valid_url(&url) {
                            let mut icons = self.icons.borrow_mut();
                            let has_rel = |value: &str| {
                                attr("rel")
                                    .split_whitespace()
                                    .any(|rel| rel.eq_ignore_ascii_case(value))
                            };
                            if has_rel("manifest") && icons.manifest.is_none() {
                                icons.manifest = Some(url);
                            } else if icons.candidates.len() < 16 {
                                let weight = if has_rel("icon") {
                                    50
                                } else if has_rel("apple-touch-icon") {
                                    25
                                } else {
                                    return TokenSinkResult::Continue;
                                };
                                icons.candidates.push((
                                    weight + icon_quality(&url, attr("sizes"), attr("type")),
                                    url,
                                ));
                            }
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
            icons: RefCell::new(SiteIcons::default()),
            has_base: std::cell::Cell::new(false),
        },
        Default::default(),
    );
    let input = BufferQueue::default();
    input.push_back(String::from_utf8_lossy(html).as_ref().into());
    let _ = tokenizer.feed(&input);
    tokenizer.end();
    tokenizer.sink.icons.into_inner()
}

fn manifest_icons(data: &[u8], base: &Url) -> Vec<(u16, Url)> {
    #[derive(serde::Deserialize)]
    struct Icon {
        src: String,
        #[serde(default)]
        sizes: String,
        #[serde(default, rename = "type")]
        mime: String,
        #[serde(default = "default_purpose")]
        purpose: String,
    }
    fn default_purpose() -> String {
        "any".into()
    }
    let Ok(manifest) = serde_json::from_slice::<serde_json::Value>(data) else {
        return vec![];
    };
    manifest
        .get("icons")
        .and_then(|value| value.as_array())
        .into_iter()
        .flatten()
        .take(16)
        .filter_map(|value| {
            let icon: Icon = serde_json::from_value(value.clone()).ok()?;
            if icon.src.trim().is_empty()
                || !icon
                    .purpose
                    .split_ascii_whitespace()
                    .any(|value| value == "any" || value == "maskable")
            {
                return None;
            }
            let url = base.join(&icon.src).ok().filter(valid_url)?;
            let weight = if icon
                .purpose
                .split_ascii_whitespace()
                .any(|value| value == "any")
            {
                40
            } else {
                15
            };
            Some((weight + icon_quality(&url, &icon.sizes, &icon.mime), url))
        })
        .collect()
}

fn site_host(url: &Url) -> &str {
    let host = url.host_str().unwrap_or("");
    host.strip_prefix("www.").unwrap_or(host)
}

fn verified_site_icon(url: &Url) -> Option<Url> {
    if url.port().is_some() {
        return None;
    }
    // These exact hosts sometimes gate their homepages. Use icons declared by
    // their own public HTML before trying a guessed /favicon.ico URL.
    let source = match site_host(url) {
        "chat.deepseek.com" => "https://fe-static.deepseek.com/chat/favicon.svg",
        "y.qq.com" => "https://y.qq.com/favicon.ico?max_age=2592000",
        _ => return None,
    };
    Url::parse(source).ok()
}

async fn first_site_icon(
    resolver: &IconResolver,
    mut candidates: Vec<(u16, Url)>,
) -> Option<String> {
    use futures_util::StreamExt;
    // Prefer the best declared image. Reverse first so a later equivalent declaration wins.
    candidates.reverse();
    candidates.sort_by_key(|(quality, _)| std::cmp::Reverse(*quality));
    let mut seen = HashSet::new();
    let candidates = candidates
        .into_iter()
        .filter_map(move |(_, url)| seen.insert(url.clone()).then_some(url))
        .take(10);
    futures_util::stream::iter(candidates)
        .map(|url| async move {
            let (_, data) = fetch(resolver, url, 2 * 1024 * 1024).await.ok()?;
            png(&data).ok()
        })
        .buffered(3)
        .filter_map(std::future::ready)
        .next()
        .await
}

async fn website(mut url: Url) -> Result<Option<String>, String> {
    if !valid_url(&url) {
        return Ok(None);
    }
    // The launch URL may contain private query parameters. Only request its origin.
    url.set_path("/");
    url.set_query(None);
    url.set_fragment(None);
    let resolver = IconResolver::default();
    let mut icons = SiteIcons::default();
    if let Ok((final_url, html)) = fetch(&resolver, url.clone(), 768 * 1024).await {
        // Do not use the branding of an unrelated login/redirect page.
        if site_host(&url) == site_host(&final_url) {
            icons = links(&html, &final_url);
            url = final_url;
        }
    }
    // A declared SVG or a desktop-sized primary icon should not wait for a
    // separate manifest/CDN fetch. Keep the manifest for lower-quality or unavailable icons.
    let rich_primary = icons
        .candidates
        .iter()
        .filter(|(quality, _)| *quality >= 146)
        .cloned()
        .collect();
    if let Some(icon) = first_site_icon(&resolver, rich_primary).await {
        return Ok(Some(icon));
    }
    icons.candidates.retain(|(quality, _)| *quality < 146);
    if let Some(manifest) = icons.manifest {
        if let Ok((base, data)) = fetch(&resolver, manifest, 128 * 1024).await {
            icons.candidates.extend(manifest_icons(&data, &base));
        }
    }
    if let Some(icon) = verified_site_icon(&url) {
        if !icons
            .candidates
            .iter()
            .any(|(_, candidate)| *candidate == icon)
        {
            icons.candidates.push((90, icon));
        }
    }
    if let Ok(favicon) = url.join("/favicon.ico") {
        icons.candidates.push((0, favicon));
    }
    Ok(first_site_icon(&resolver, icons.candidates).await)
}

#[tauri::command]
pub async fn application_icon(
    target: String,
    local_name: Option<String>,
) -> Result<Option<String>, String> {
    static TASKS: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(4);
    let _permit = TASKS.try_acquire().map_err(|_| "图标识别繁忙")?;
    if target.len() > 4096 {
        return Ok(None);
    }
    let target = normalise_target(&target);
    if let Ok(url) = Url::parse(target) {
        if matches!(url.scheme(), "http" | "https") {
            #[cfg(windows)]
            if let Some(name) = local_name {
                let icon = tauri::async_runtime::spawn_blocking(move || {
                    crate::launcher::find_app_shortcut(&name)
                        .and_then(|path| local(&path).ok().flatten())
                })
                .await
                .map_err(|e| e.to_string())?;
                if icon.is_some() {
                    return Ok(icon);
                }
            }
            #[cfg(target_os = "macos")]
            if let Some(name) = local_name {
                let target_url = url.clone();
                let icon = tauri::async_runtime::spawn_blocking(move || {
                    crate::macos_apps::installed(&name, &target_url)
                        .and_then(|path| local(&path).ok().flatten())
                }).await.map_err(|e| e.to_string())?;
                if icon.is_some() {
                    return Ok(icon);
                }
            }
            #[cfg(not(any(windows, target_os = "macos")))]
            let _ = local_name;
            return tokio::time::timeout(SITE_TIMEOUT, website(url))
                .await
                .map_err(|_| "获取图标超时".to_string())?;
        }
    }
    let path = std::path::PathBuf::from(target);
    tauri::async_runtime::spawn_blocking(move || local(&path))
        .await
        .map_err(|e| e.to_string())?
}

#[cfg(target_os = "macos")]
fn local(path: &std::path::Path) -> Result<Option<String>, String> {
    crate::macos_apps::icon(path).as_deref().map(png).transpose()
}

#[cfg(not(any(windows, target_os = "macos")))]
fn local(_: &std::path::Path) -> Result<Option<String>, String> {
    Ok(None)
}

#[cfg(windows)]
fn local(path: &std::path::Path) -> Result<Option<String>, String> {
    use crate::launcher::{local_app_file, read_app_shortcut};
    let Some(path) = local_app_file(path) else {
        return Ok(None);
    };
    if path
        .extension()
        .is_some_and(|ext| ext.eq_ignore_ascii_case("lnk"))
    {
        let Some(link) = read_app_shortcut(&path) else {
            return Ok(None);
        };
        if let Some((resource, index)) = link.icon {
            if let Ok(Some(icon)) = local_resource(&resource, index) {
                return Ok(Some(icon));
            }
        }
        if let Some(packaged) = link.packaged {
            return packaged_icon(&packaged);
        }
        return match link.target {
            Some(target) => local_resource(&target, 0),
            None => Ok(None),
        };
    }
    local_resource(&path, 0)
}

#[cfg(windows)]
fn packaged_icon(application: &crate::launcher::PackagedApp) -> Result<Option<String>, String> {
    use windows::{
        core::PCWSTR,
        Win32::{
            Storage::FileSystem::FILE_FLAGS_AND_ATTRIBUTES,
            UI::{Shell::*, WindowsAndMessaging::DestroyIcon},
        },
    };
    let _com = crate::launcher::ShellApartment::new();
    let mut info = SHFILEINFOW::default();
    let size = std::mem::size_of::<SHFILEINFOW>() as u32;
    let flags = SHGFI_PIDL | SHGFI_ICON | SHGFI_LARGEICON;
    let extracted = unsafe {
        SHGetFileInfoW(
            PCWSTR(application.0.cast()),
            FILE_FLAGS_AND_ATTRIBUTES(0),
            Some(&mut info),
            size,
            flags,
        )
    };
    if extracted == 0 || info.hIcon.is_invalid() {
        if !info.hIcon.is_invalid() {
            let _ = unsafe { DestroyIcon(info.hIcon) };
        }
        return Ok(None);
    }
    rendered_icon(info.hIcon).map(Some)
}

#[cfg(windows)]
fn local_resource(path: &std::path::Path, index: i32) -> Result<Option<String>, String> {
    use std::os::windows::ffi::OsStrExt;
    use windows::{
        core::PCWSTR,
        Win32::UI::{Shell::*, WindowsAndMessaging::*},
    };
    let extension = path.extension().and_then(|ext| ext.to_str()).unwrap_or("");
    if !["exe", "dll", "ico", "icl", "cpl", "mun"]
        .iter()
        .any(|ext| extension.eq_ignore_ascii_case(ext))
    {
        return Ok(None);
    }
    if extension.eq_ignore_ascii_case("ico") && index == 0 {
        use std::io::Read;
        if let Ok(file) = std::fs::File::open(path) {
            let mut data = Vec::new();
            if file
                .take(2 * 1024 * 1024 + 1)
                .read_to_end(&mut data)
                .is_ok()
            {
                if let Ok(icon) = png(&data) {
                    return Ok(Some(icon));
                }
            }
        }
    }
    let wide: Vec<u16> = path.as_os_str().encode_wide().chain(Some(0)).collect();
    // All native handles are released even when drawing/encoding fails.
    unsafe {
        let mut icon = HICON::default();
        // Request the resource at the display size before falling back to the 32 px
        // extractor. A category or generic Shell icon must not look like a match.
        let result = SHDefExtractIconW(PCWSTR(wide.as_ptr()), index, 0, Some(&mut icon), None, 96);
        if !icon.is_invalid() {
            if result.0 == 0 {
                if let Ok(png) = rendered_icon(icon) {
                    return Ok(Some(png));
                }
            } else {
                let _ = DestroyIcon(icon);
            }
        }
        icon = HICON::default();
        let count = ExtractIconExW(PCWSTR(wide.as_ptr()), index, Some(&mut icon), None, 1);
        if count != 1 || icon.is_invalid() {
            if !icon.is_invalid() {
                let _ = DestroyIcon(icon);
            }
            return Ok(None);
        }
        rendered_icon(icon).map(Some)
    }
}

#[cfg(windows)]
fn rendered_icon(icon: windows::Win32::UI::WindowsAndMessaging::HICON) -> Result<String, String> {
    use windows::Win32::{Graphics::Gdi::*, UI::WindowsAndMessaging::*};
    // Own the extracted HICON (and release all GDI resources on errors).
    unsafe {
        let dc = CreateCompatibleDC(None);
        if dc.is_invalid() {
            let _ = DestroyIcon(icon);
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
            let draw = DrawIconEx(dc, 0, 0, icon, 96, 96, 0, None, DI_NORMAL);
            let mut rgba = std::slice::from_raw_parts(bits as *const u8, 96 * 96 * 4).to_vec();
            let needs_mask = rgba.as_chunks::<4>().0.iter().all(|p| p[3] == 0);
            if needs_mask && draw.is_ok() {
                std::ptr::write_bytes(bits, 0, 96 * 96 * 4);
                if DrawIconEx(dc, 0, 0, icon, 96, 96, 0, None, DI_MASK).is_ok() {
                    let mask = std::slice::from_raw_parts(bits as *const u8, 96 * 96 * 4);
                    for (pixel, mask) in rgba
                        .as_chunks_mut::<4>()
                        .0
                        .iter_mut()
                        .zip(mask.as_chunks::<4>().0)
                    {
                        pixel[3] = if mask[0] == 0 { 255 } else { 0 };
                    }
                }
            }
            let _ = SelectObject(dc, old);
            let _ = DeleteObject(HGDIOBJ(bitmap.0));
            draw.map_err(|e| e.to_string())?;
            for pixel in rgba.as_chunks_mut::<4>().0 {
                pixel.swap(0, 2);
                if pixel[3] > 0 {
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
            png(output.get_ref())
        })();
        let _ = DeleteDC(dc);
        let _ = DestroyIcon(icon);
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
        let fake = ["198.18.0.51:443".parse().unwrap()];
        assert!(permits_public_dns_fallback("www.workbuddy.cn", &fake));
        assert!(!permits_public_dns_fallback("printer.local", &fake));
        assert!(!permits_public_dns_fallback("198.18.0.51", &fake));
        let mixed = [fake[0], "192.168.1.2:443".parse().unwrap()];
        assert!(!permits_public_dns_fallback("example.com", &mixed));
        assert!(!valid_url(
            &Url::parse("https://user:password@example.com").unwrap()
        ));
    }
    #[test]
    fn finds_declared_icons_and_normalises_png() {
        let urls=links(br#"<!doctype html><html><head><link rel="shortcut icon" href="/brand.png"><link rel="apple-touch-icon" href="https://cdn.example.com/apple.png"></head>"#,&Url::parse("https://example.com").unwrap());
        assert_eq!(urls.candidates.len(), 2);
        assert_eq!(
            urls.candidates[0].1.as_str(),
            "https://example.com/brand.png"
        );
        let mut data = Cursor::new(Vec::new());
        image::RgbaImage::from_pixel(20, 10, image::Rgba([50, 100, 150, 255]))
            .write_to(&mut data, image::ImageFormat::Png)
            .unwrap();
        assert!(png(data.get_ref())
            .unwrap()
            .starts_with("data:image/png;base64,"));
        assert!(png(b"not an icon").is_err());
        let urls=links(br#"<base href="https://cdn.example.com/assets/"><script>const fake='<link rel=icon href=bad.png>';</script><LINK REL=icon HREF=brand.png>"#,&Url::parse("https://example.com").unwrap());
        assert_eq!(
            urls.candidates
                .into_iter()
                .map(|(_, url)| url)
                .collect::<Vec<_>>(),
            vec![Url::parse("https://cdn.example.com/assets/brand.png").unwrap()]
        );
    }

    #[test]
    fn ranks_usable_site_artwork_and_resolves_manifest_icons_relative_to_manifest() {
        let base = Url::parse("https://example.com/app/start").unwrap();
        let icons = links(br#"<link rel="icon" sizes="16x16" href="tiny.png"><link rel="icon" sizes="any" href="wide.svg"><link rel="manifest" href="/assets/app.webmanifest">"#, &base);
        assert!(icons.candidates[1].0 > icons.candidates[0].0);
        let manifest = manifest_icons(br#"{"icons":[{"src":"./brand.png","sizes":"192x192"},{"src":"mono.png","purpose":"monochrome"}]}"#, &icons.manifest.unwrap());
        assert_eq!(manifest.len(), 1);
        assert_eq!(
            manifest[0].1.as_str(),
            "https://example.com/assets/brand.png"
        );
        assert!(manifest[0].0 > icons.candidates[0].0);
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
            let icon = tauri::async_runtime::block_on(application_icon(target, None))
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
    #[cfg(windows)]
    #[test]
    #[ignore = "read the supplied Windows shortcut metadata and icon without launching it"]
    fn supplied_shortcut_icon_smoke() {
        let name = std::env::var("WB_ICON_SHORTCUT_NAME").unwrap();
        let path = crate::launcher::find_app_shortcut(&name).expect("matching installed shortcut");
        let shortcut = crate::launcher::read_app_shortcut(&path).unwrap();
        let expected = if let Some((resource, index)) = shortcut.icon {
            local_resource(&resource, index).unwrap().unwrap()
        } else {
            packaged_icon(&shortcut.packaged.expect("Windows Apps folder shortcut"))
                .unwrap()
                .unwrap()
        };
        assert_eq!(local(&path).unwrap().unwrap(), expected);
        let launched_icon = tauri::async_runtime::block_on(application_icon(
            "https://example.invalid/".into(),
            Some(name),
        ))
        .unwrap()
        .unwrap();
        assert_eq!(launched_icon, expected);
        if let Ok(path) = std::env::var("WB_ICON_OUTPUT") {
            let bytes = base64::engine::general_purpose::STANDARD
                .decode(expected.strip_prefix("data:image/png;base64,").unwrap())
                .unwrap();
            std::fs::write(path, bytes).unwrap();
        }
    }
    #[test]
    #[ignore = "explicit public-network icon smoke"]
    fn official_website_icon_smoke() {
        let url = Url::parse(&std::env::var("WB_ICON_SITE_SAMPLE").expect("site URL")).unwrap();
        let icon = tauri::async_runtime::block_on(async {
            tokio::time::timeout(SITE_TIMEOUT, website(url))
                .await
                .unwrap()
                .unwrap()
                .unwrap()
        });
        assert!(icon.starts_with("data:image/png;base64,"));
        if let Ok(path) = std::env::var("WB_ICON_OUTPUT") {
            let bytes = base64::engine::general_purpose::STANDARD
                .decode(icon.strip_prefix("data:image/png;base64,").unwrap())
                .unwrap();
            std::fs::write(path, bytes).unwrap();
        }
    }

    #[test]
    fn public_ip_and_default_port_guards_reject_reserved_and_custom_ports() {
        for blocked in [
            "192.0.0.1",
            "192.88.99.1",
            "168.63.129.16",
            "100.64.0.1",
            "198.18.0.1",
            "2001::1",
            "3fff::1",
        ] {
            let ip: IpAddr = blocked.parse().unwrap();
            assert!(!public(ip), "expected reserved IP {blocked} to be rejected");
        }
        assert!(public("1.1.1.1".parse().unwrap()));
        assert!(valid_url(&Url::parse("https://example.com/favicon.ico").unwrap()));
        assert!(valid_url(&Url::parse("http://example.com:80/favicon.ico").unwrap()));
        assert!(valid_url(&Url::parse("https://example.com:443/favicon.ico").unwrap()));
        assert!(!valid_url(&Url::parse("https://example.com:8443/favicon.ico").unwrap()));
        assert!(!valid_url(&Url::parse("http://example.com:8080/favicon.ico").unwrap()));
    }
}
