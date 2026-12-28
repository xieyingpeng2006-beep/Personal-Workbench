//! Built-in credentials use fixed endpoints. The independent custom slot uses its saved Base URL.
use base64::{engine::general_purpose::STANDARD, Engine};
use serde::{Deserialize, Serialize};
use std::path::Path;
use tauri::Manager;
use crate::custom_protocol::Protocol;

pub fn provider(value: Option<&str>) -> Result<&str, String> {
    match value.unwrap_or("deepseek") {
        v @ ("deepseek" | "kimi" | "glm" | "qwen" | "openai" | "xai" | "gemini" | "custom") => Ok(v),
        _ => Err("不支持的 API 服务商".into()),
    }
}

#[derive(Default, Deserialize, Serialize)]
#[serde(default, deny_unknown_fields)]
struct Config {
    region: String,
    workspace: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    base_url: String,
    #[serde(skip_serializing_if = "Protocol::is_default")]
    protocol: Protocol,
    cipher: String,
}

fn is_forbidden_private_host(host: &str) -> bool {
    let lower = host.trim_end_matches('.').to_ascii_lowercase();
    !lower.contains('.')
        || lower == "localhost"
        || [".local", ".internal", ".localhost", ".home.arpa"]
            .iter()
            .any(|tail| lower.ends_with(tail))
}

fn custom_endpoint(base_url: &str) -> Result<String, String> {
    let error = || "请填写有效的公网 HTTPS Base URL，本机回环地址也可使用 HTTP".to_string();
    if base_url.len() > 2048
        || base_url
            .chars()
            .any(|c| c.is_whitespace() || c.is_control())
        || base_url.contains('\\')
    {
        return Err(error());
    }
    let url = reqwest::Url::parse(base_url).map_err(|_| error())?;
    let host = url.host_str().ok_or_else(error)?;
    let parsed_ip = host.trim_matches(['[', ']']).parse::<std::net::IpAddr>().ok();
    let loopback = host.eq_ignore_ascii_case("localhost")
        || parsed_ip.is_some_and(|ip| ip.is_loopback());
    let valid_scheme = if url.scheme() == "https" {
        if let Some(ip) = parsed_ip {
            crate::public_web::public_ip(ip)
        } else {
            !is_forbidden_private_host(host)
        }
    } else {
        url.scheme() == "http" && loopback
    };
    if !valid_scheme
        || url.host().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return Err(error());
    }
    let path = url.path().trim_end_matches('/');
    if ["/chat/completions", "/responses", "/messages", "/models"].iter().any(|suffix| path.ends_with(suffix)) {
        return Err("请填写 Base URL，去掉末尾的调用或模型列表路径".into());
    }
    Ok(url.as_str().trim_end_matches('/').into())
}

pub(crate) async fn resolved_client(
    base: &str,
    timeout: std::time::Duration,
) -> Result<reqwest::Client, String> {
    let normalized = custom_endpoint(base)?;
    let url = reqwest::Url::parse(&normalized).map_err(|_| "自定义 API 地址无效")?;
    let host = url.host_str().ok_or("自定义 API 缺少主机名")?;
    let port = url.port_or_known_default().ok_or("自定义 API 端口无效")?;
    let mut builder = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(timeout);
    if url.scheme() == "http" {
        let addr_host = host.trim_matches(['[', ']']);
        let addrs: Vec<std::net::SocketAddr> =
            if let Ok(ip) = addr_host.parse::<std::net::IpAddr>() {
                if !ip.is_loopback() {
                    return Err("仅本机回环地址允许使用 HTTP".into());
                }
                vec![std::net::SocketAddr::new(ip, port)]
            } else if addr_host.eq_ignore_ascii_case("localhost") {
                let resolved: Vec<_> = tokio::net::lookup_host((addr_host, port))
                    .await
                    .map_err(|_| "无法解析本机回环地址")?
                    .filter(|a| a.ip().is_loopback())
                    .collect();
                if resolved.is_empty() {
                    return Err("localhost 未解析到本机回环地址".into());
                }
                resolved
            } else {
                return Err("仅本机回环地址允许使用 HTTP".into());
            };
        builder = builder.no_proxy().resolve_to_addrs(addr_host, &addrs);
    } else {
        let addr_host = host.trim_matches(['[', ']']);
        let addrs: Vec<std::net::SocketAddr> =
            if let Ok(ip) = addr_host.parse::<std::net::IpAddr>() {
                if !crate::public_web::public_ip(ip) {
                    return Err("自定义 HTTPS 端点不允许指向内网或保留地址".into());
                }
                vec![std::net::SocketAddr::new(ip, port)]
            } else {
                let resolved: Vec<_> = tokio::net::lookup_host((addr_host, port))
                    .await
                    .map_err(|_| "无法解析自定义 API 域名")?
                    .collect();
                if resolved.is_empty()
                    || resolved
                        .iter()
                        .any(|a| !crate::public_web::public_ip(a.ip()))
                {
                    return Err("自定义 HTTPS 端点解析到内网或保留地址，已拒绝连接".into());
                }
                resolved
            };
        builder = builder.resolve_to_addrs(addr_host, &addrs);
    }
    builder
        .build()
        .map_err(|e| format!("创建 HTTP 客户端失败: {e}"))
}

pub fn custom_connection(base_url: &str, key: &str) -> Result<(String, String), String> {
    let base = custom_endpoint(base_url.trim())?;
    let key = key.trim();
    validate_key("custom", key)?;
    Ok((base, key.into()))
}

pub fn fixed_connection(provider: &str, key: &str) -> Result<(String, String), String> {
    let key = key.trim();
    validate_key(provider, key)?;
    Ok((endpoint(provider, "", "")?, key.into()))
}

pub fn endpoint(p: &str, region: &str, workspace: &str) -> Result<String, String> {
    provider(Some(p))?;
    let region = if region.is_empty() { "cn" } else { region };
    let url = match (p, region) {
        ("deepseek", "cn") => "https://api.deepseek.com".into(),
        ("openai", "cn") => "https://api.openai.com/v1".into(),
        ("xai", "cn") => "https://api.x.ai/v1".into(),
        ("gemini", "cn") => "https://generativelanguage.googleapis.com/v1beta/openai".into(),
        ("kimi", "cn") => "https://api.moonshot.cn/v1".into(),
        ("kimi", "global") => "https://api.moonshot.ai/v1".into(),
        ("glm", "cn" | "global") => {
            format!(
                "{}/api/paas/v4",
                GlmRegion::from_endpoint_region(region).origin()
            )
        }
        ("qwen", "qianwen") if workspace.is_empty() => {
            "https://maas.qianwenaiapi.com/compatible-mode/v1".into()
        }
        ("qwen", "cn" | "sg" | "us" | "jp") => {
            if !workspace.is_empty() {
                if workspace.len() > 63
                    || !workspace
                        .bytes()
                        .all(|b| b.is_ascii_alphanumeric() || b == b'-')
                    || workspace.starts_with('-')
                    || workspace.ends_with('-')
                {
                    return Err("工作空间 ID 无效".into());
                }
                let area = match region {
                    "cn" => "cn-beijing",
                    "sg" => "ap-southeast-1",
                    "us" => "us-east-1",
                    _ => "ap-northeast-1",
                };
                format!("https://{workspace}.{area}.maas.aliyuncs.com/compatible-mode/v1")
            } else {
                match region {
                    "cn" => "https://dashscope.aliyuncs.com/compatible-mode/v1".into(),
                    "sg" => "https://dashscope-intl.aliyuncs.com/compatible-mode/v1".into(),
                    _ => return Err("该地域需要填写工作空间 ID".into()),
                }
            }
        }
        _ => return Err("服务商与地域不匹配".into()),
    };
    if p != "qwen" && !workspace.is_empty() {
        return Err("该服务商不使用工作空间 ID".into());
    }
    Ok(url)
}

#[derive(Clone, Copy, Debug, Default, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum GlmRegion {
    #[default]
    Cn,
    Global,
}

impl GlmRegion {
    fn from_endpoint_region(region: &str) -> Self {
        if region == "global" {
            Self::Global
        } else {
            Self::Cn
        }
    }

    pub fn origin(self) -> &'static str {
        match self {
            Self::Cn => "https://open.bigmodel.cn",
            Self::Global => "https://api.z.ai",
        }
    }

    pub fn from_endpoint(endpoint: &str) -> Self {
        if endpoint.starts_with("https://api.z.ai/") {
            Self::Global
        } else {
            Self::Cn
        }
    }
}

fn config(root: &Path, p: &str) -> Result<Option<Config>, String> {
    provider(Some(p))?;
    crate::files::read_optional(&root.join(format!("llm-{p}.json")))?
        .map(|raw| serde_json::from_str(&raw).map_err(|_| "API 配置损坏，请重新保存".into()))
        .transpose()
}
fn root(app: &tauri::AppHandle) -> Result<std::path::PathBuf, String> {
    app.path()
        .app_config_dir()
        .map_err(|_| "配置目录不可用".into())
}
pub fn connection(app: &tauri::AppHandle, p: &str) -> Result<(String, String), String> {
    let (base, key, _) = api_connection(app, p)?;
    Ok((base, key))
}
pub fn api_connection(app: &tauri::AppHandle, p: &str) -> Result<(String, String, Protocol), String> {
    connection_at(&root(app)?, p)
}
fn connection_at(root: &Path, p: &str) -> Result<(String, String, Protocol), String> {
    if let Some(c) = config(root, p)? {
        if c.cipher.is_empty() {
            return Err("未配置所选服务商的 API Key".into());
        }
        let url = if p == "custom" {
            custom_endpoint(&c.base_url)?
        } else {
            endpoint(p, &c.region, &c.workspace)?
        };
        let bytes = STANDARD.decode(&c.cipher).map_err(|_| "密钥文件损坏")?;
        let key = String::from_utf8(protect(&bytes, false)?).map_err(|_| "密钥解码失败")?;
        validate_key(p, &key)?;
        Ok((url, key, if p == "custom" { c.protocol } else { Protocol::default() }))
    } else if p == "deepseek" {
        let legacy_path = root.join("deepseek.key");
        let key = crate::files::read_optional(&legacy_path)?.ok_or("未配置 API Key")?;
        let trimmed = key.trim();
        validate_key(p, trimmed)?;
        // 首次读取旧明文 deepseek.key 时自动加密迁入 llm-deepseek.json 并清理旧文件。
        if save_at(root, "deepseek", trimmed, "cn", "").is_ok() {
            match std::fs::remove_file(&legacy_path) {
                Ok(()) => {}
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
                Err(_) => {}
            }
        }
        Ok((endpoint(p, "cn", "")?, trimmed.into(), Protocol::default()))
    } else {
        Err("未配置所选服务商的 API Key".into())
    }
}
fn validate_key(p: &str, key: &str) -> Result<(), String> {
    if key.is_empty() || key.len() > 4096 || !key.bytes().all(|b| b.is_ascii_graphic()) {
        return Err("API Key 不能为空、含空格或控制字符，且不能超过 4096 字节".into());
    }
    if p == "qwen" && key.starts_with("sk-sp-") {
        return Err("此处需要按量 API Key；Token Plan Key 不适用于此接口".into());
    }
    Ok(())
}
pub fn configured(app: &tauri::AppHandle, p: &str) -> Result<bool, String> {
    let dir = root(app)?;
    if let Some(c) = config(&dir, p)? {
        return Ok(!c.cipher.is_empty());
    }
    if p == "deepseek" {
        return Ok(crate::files::read_optional(&dir.join("deepseek.key"))?
            .is_some_and(|k| !k.trim().is_empty()));
    }
    Ok(false)
}
pub fn save(
    app: &tauri::AppHandle,
    p: &str,
    key: &str,
    region: &str,
    workspace: &str,
    base_url: Option<&str>,
    protocol: Option<Protocol>,
) -> Result<(), String> {
    let dir = root(app)?;
    if p == "custom" {
        return save_custom_at(&dir, base_url.unwrap_or(""), key, protocol.unwrap_or_default());
    }
    if protocol.is_some() {
        return Err("接口协议仅适用于第三方 API".into());
    }
    if p == "qwen" && key.is_empty() {
        endpoint(p, region, workspace)?;
        let mut saved = config(&dir, p)?
            .filter(|config| !config.cipher.is_empty())
            .ok_or("请先保存百炼 API Key")?;
        saved.region = region.into();
        saved.workspace = workspace.into();
        return write_config(&dir, p, &saved);
    }
    save_at(&dir, p, key, region, workspace)
}
fn save_custom_at(root: &Path, base_url: &str, key: &str, protocol: Protocol) -> Result<(), String> {
    let base_url = custom_endpoint(base_url.trim())?;
    let cipher = if key.trim().is_empty() {
        config(root, "custom")?.filter(|c| !c.cipher.is_empty() && custom_endpoint(&c.base_url).ok().as_ref() == Some(&base_url))
            .ok_or("请填写此 Base URL 对应的 API Key")?.cipher
    } else {
        validate_key("custom", key.trim())?;
        STANDARD.encode(protect(key.trim().as_bytes(), true)?)
    };
    write_config(root, "custom", &Config { base_url, protocol, cipher, ..Default::default() })
}
fn save_at(root: &Path, p: &str, key: &str, region: &str, workspace: &str) -> Result<(), String> {
    endpoint(p, region, workspace)?;
    validate_key(p, key)?;
    let c = Config {
        region: region.into(),
        workspace: workspace.into(),
        cipher: STANDARD.encode(protect(key.as_bytes(), true)?),
        ..Default::default()
    };
    write_config(root, p, &c)
}
fn write_config(root: &Path, p: &str, c: &Config) -> Result<(), String> {
    provider(Some(p))?;
    std::fs::create_dir_all(root).map_err(|_| "无法创建密钥目录")?;
    crate::files::atomic_write(
        &root.join(format!("llm-{p}.json")),
        &serde_json::to_vec(c).map_err(|_| "配置编码失败")?,
    )
}
pub fn delete(app: &tauri::AppHandle, p: &str) -> Result<(), String> {
    let dir = root(app)?;
    // An empty encrypted slot prevents a legacy key from becoming active again.
    write_config(&dir, p, &Config::default())?;
    if p == "deepseek" {
        match std::fs::remove_file(dir.join("deepseek.key")) {
            Ok(()) => {}
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(_) => return Err("密钥已停用，但旧密钥文件删除失败".into()),
        }
    }
    Ok(())
}
#[tauri::command]
pub fn llm_provider_config(
    app: tauri::AppHandle,
    provider: String,
) -> Result<serde_json::Value, String> {
    let c = config(&root(&app)?, &provider)?.unwrap_or_default();
    Ok(
        serde_json::json!({"region": if c.region.is_empty() {"cn"} else {&c.region}, "workspace":c.workspace, "baseUrl":c.base_url, "protocol": if provider == "custom" { c.protocol } else { Protocol::default() }}),
    )
}

#[cfg(windows)]
pub(crate) fn protect(input: &[u8], encrypt: bool) -> Result<Vec<u8>, String> {
    use windows::Win32::{
        Foundation::{LocalFree, HLOCAL},
        Security::Cryptography::{
            CryptProtectData, CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
        },
    };
    let source = CRYPT_INTEGER_BLOB {
        cbData: u32::try_from(input.len()).map_err(|_| "密钥文件过大")?,
        pbData: input.as_ptr() as *mut u8,
    };
    let mut output = CRYPT_INTEGER_BLOB::default();
    unsafe {
        let result = if encrypt {
            CryptProtectData(
                &source,
                windows::core::PCWSTR::null(),
                None,
                None,
                None,
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut output,
            )
        } else {
            CryptUnprotectData(
                &source,
                None,
                None,
                None,
                None,
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut output,
            )
        };
        result.map_err(|_| "Windows 密钥加密或解密失败")?;
        if output.pbData.is_null() {
            return Err("Windows 密钥处理返回空结果".into());
        }
        let bytes = std::slice::from_raw_parts(output.pbData, output.cbData as usize).to_vec();
        std::ptr::write_bytes(output.pbData, 0, output.cbData as usize);
        let _ = LocalFree(Some(HLOCAL(output.pbData.cast())));
        Ok(bytes)
    }
}
#[cfg(target_os = "macos")]
pub(crate) use crate::macos_keychain::protect;

#[cfg(not(any(windows, target_os = "macos")))]
pub(crate) fn protect(_: &[u8], _: bool) -> Result<Vec<u8>, String> {
    Err("当前系统未提供凭据加密".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn endpoints_are_bound_to_provider_and_region() {
        assert!(endpoint("codex", "cn", "").is_err());
        assert!(endpoint("grok", "cn", "").is_err());
        for (provider, url) in [
            ("openai", "https://api.openai.com/v1"),
            ("xai", "https://api.x.ai/v1"),
            ("gemini", "https://generativelanguage.googleapis.com/v1beta/openai"),
        ] {
            assert_eq!(endpoint(provider, "", "").unwrap(), url);
            assert!(endpoint(provider, "cn", "workspace").is_err());
        }
        assert!(endpoint("deepseek", "global", "").is_err());
        assert!(endpoint("qwen", "cn", "evil.com/path").is_err());
        assert!(endpoint("qwen", "us", "").is_err());
        assert_eq!(
            endpoint("qwen", "sg", "ws-123").unwrap(),
            "https://ws-123.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1"
        );
        assert_eq!(
            endpoint("kimi", "global", "").unwrap(),
            "https://api.moonshot.ai/v1"
        );
        assert_eq!(
            endpoint("glm", "global", "").unwrap(),
            "https://api.z.ai/api/paas/v4"
        );
        assert_eq!(
            endpoint("glm", "", "").unwrap(),
            "https://open.bigmodel.cn/api/paas/v4"
        );
        assert!(endpoint("glm", "sg", "").is_err());
        assert!(validate_key("qwen", "sk-sp-test").is_err());
        assert!(validate_key("glm", "key\nheader").is_err());
    }
    #[test]
    fn custom_base_is_normalized_and_only_loopback_allows_http() {
        assert_eq!(
            custom_endpoint("https://gateway.example/proxy/v1/").unwrap(),
            "https://gateway.example/proxy/v1"
        );
        for base in [
            "http://127.0.0.1:8080/v1",
            "http://[::1]:8080/v1",
            "http://localhost:8080/v1",
        ] {
            assert_eq!(custom_endpoint(base).unwrap(), base);
        }
        for base in [
            "http://gateway.example/v1",
            "http://127.0.0.1.gateway.example/v1",
            "https://127.0.0.1/v1",
            "https://169.254.169.254/v1",
            "https://10.0.0.1/v1",
            "https://internal.local/v1",
            "https://service.internal/v1",
            "https://localhost/v1",
            "https://intranet/v1",
            "https://name:secret@gateway.example/v1",
            "https://gateway.example/v1?secret=unsafe",
            "https://gateway.example/v1#fragment",
            "https://gateway.example/v1/chat/completions/",
            "https://gateway.example/v1/responses",
            "https://gateway.example/v1/messages",
        ] {
            assert!(custom_endpoint(base).is_err(), "{base}");
        }
        assert_eq!(
            custom_connection(" https://gateway.example/v1/ ", " synthetic-key ").unwrap(),
            ("https://gateway.example/v1".into(), "synthetic-key".into())
        );
        assert!(custom_connection("https://gateway.example/v1", "invalid key").is_err());
    }
    #[cfg(windows)]
    #[test]
    fn custom_protocol_migrates_legacy_and_reuses_key_only_for_same_base() {
        let dir = std::env::temp_dir().join(format!("wb-custom-protocol-test-{}", uuid::Uuid::new_v4()));
        save_custom_at(&dir, "https://gateway.example/v1/", "synthetic-key", Protocol::default()).unwrap();
        let raw = std::fs::read_to_string(dir.join("llm-custom.json")).unwrap();
        assert!(!raw.contains("protocol") && !raw.contains("synthetic-key"));
        assert_eq!(connection_at(&dir, "custom").unwrap().2, Protocol::ChatCompletions);
        assert!(save_custom_at(&dir, "https://other.example/v1", "", Protocol::Messages).is_err());
        save_custom_at(&dir, "https://gateway.example/v1", "", Protocol::Messages).unwrap();
        assert_eq!(connection_at(&dir, "custom").unwrap(), ("https://gateway.example/v1".into(), "synthetic-key".into(), Protocol::Messages));
        std::fs::remove_dir_all(dir).unwrap();
    }
    #[cfg(windows)]
    #[test]
    fn encrypted_keys_roundtrip_replace_isolate_and_fail_closed() {
        let dir = std::env::temp_dir().join(format!("wb-llm-test-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        save_at(&dir, "kimi", "synthetic-first-key", "cn", "").unwrap();
        save_at(&dir, "kimi", "synthetic-replacement-key", "global", "").unwrap();
        save_at(&dir, "glm", "synthetic-glm-key", "cn", "").unwrap();
        for provider in ["openai", "xai", "gemini"] {
            save_at(&dir, provider, &format!("synthetic-{provider}"), "", "").unwrap();
        }
        for provider in ["openai", "xai", "gemini"] {
            assert_eq!(connection_at(&dir, provider).unwrap().1, format!("synthetic-{provider}"));
        }
        let raw = std::fs::read_to_string(dir.join("llm-kimi.json")).unwrap();
        assert!(!raw.contains("synthetic"));
        assert_eq!(
            connection_at(&dir, "kimi").unwrap().1,
            "synthetic-replacement-key"
        );
        assert_eq!(connection_at(&dir, "glm").unwrap().1, "synthetic-glm-key");
        assert!(save_at(&dir, "kimi", "bad key", "cn", "").is_err());
        assert_eq!(
            connection_at(&dir, "kimi").unwrap().1,
            "synthetic-replacement-key"
        );
        std::fs::write(dir.join("deepseek.key"), "synthetic-legacy-key").unwrap();
        assert!(connection_at(&dir, "deepseek").is_ok());
        assert!(!dir.join("deepseek.key").exists(), "legacy deepseek.key must be removed after migration");
        assert!(!std::fs::read_to_string(dir.join("llm-deepseek.json")).unwrap().contains("synthetic-legacy-key"));
        write_config(&dir, "deepseek", &Config::default()).unwrap();
        assert!(connection_at(&dir, "deepseek").is_err());
        std::fs::write(dir.join("llm-glm.json"), "corrupt").unwrap();
        assert!(connection_at(&dir, "glm").is_err());
        std::fs::remove_dir_all(dir).unwrap();
    }
}
