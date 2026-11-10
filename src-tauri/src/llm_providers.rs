//! Provider credentials never leave Rust. Endpoint selection is an allowlist, not a user URL.
use base64::{engine::general_purpose::STANDARD, Engine};
use serde::{Deserialize, Serialize};
use std::path::Path;
use tauri::Manager;

pub fn provider(value: Option<&str>) -> Result<&str, String> {
    match value.unwrap_or("deepseek") {
        v @ ("deepseek" | "kimi" | "glm" | "qwen") => Ok(v),
        _ => Err("不支持的 API 服务商".into()),
    }
}

#[derive(Default, Deserialize, Serialize)]
#[serde(default, deny_unknown_fields)]
struct Config {
    region: String,
    workspace: String,
    cipher: String,
}

pub fn endpoint(p: &str, region: &str, workspace: &str) -> Result<String, String> {
    provider(Some(p))?;
    let region = if region.is_empty() { "cn" } else { region };
    let url = match (p, region) {
        ("deepseek", "cn") => "https://api.deepseek.com".into(),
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
    connection_at(&root(app)?, p)
}
fn connection_at(root: &Path, p: &str) -> Result<(String, String), String> {
    if let Some(c) = config(root, p)? {
        if c.cipher.is_empty() {
            return Err("未配置所选服务商的 API Key".into());
        }
        let url = endpoint(p, &c.region, &c.workspace)?;
        let bytes = STANDARD.decode(&c.cipher).map_err(|_| "密钥文件损坏")?;
        let key = String::from_utf8(protect(&bytes, false)?).map_err(|_| "密钥解码失败")?;
        validate_key(p, &key)?;
        Ok((url, key))
    } else if p == "deepseek" {
        let key =
            crate::files::read_optional(&root.join("deepseek.key"))?.ok_or("未配置 API Key")?;
        validate_key(p, key.trim())?;
        Ok((endpoint(p, "cn", "")?, key.trim().into()))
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
) -> Result<(), String> {
    save_at(&root(app)?, p, key, region, workspace)
}
fn save_at(root: &Path, p: &str, key: &str, region: &str, workspace: &str) -> Result<(), String> {
    endpoint(p, region, workspace)?;
    validate_key(p, key)?;
    let c = Config {
        region: region.into(),
        workspace: workspace.into(),
        cipher: STANDARD.encode(protect(key.as_bytes(), true)?),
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
        serde_json::json!({"region": if c.region.is_empty() {if provider == "qwen" {"qianwen"} else {"cn"}} else {&c.region}, "workspace":c.workspace}),
    )
}

#[cfg(windows)]
fn protect(input: &[u8], encrypt: bool) -> Result<Vec<u8>, String> {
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
#[cfg(not(windows))]
fn protect(_: &[u8], _: bool) -> Result<Vec<u8>, String> {
    Err("密钥存储需要 Windows DPAPI".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn endpoints_are_bound_to_provider_and_region() {
        assert!(endpoint("codex", "cn", "").is_err());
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
    #[cfg(windows)]
    #[test]
    fn encrypted_keys_roundtrip_replace_isolate_and_fail_closed() {
        let dir = std::env::temp_dir().join(format!("wb-llm-test-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        save_at(&dir, "kimi", "synthetic-first-key", "cn", "").unwrap();
        save_at(&dir, "kimi", "synthetic-replacement-key", "global", "").unwrap();
        save_at(&dir, "glm", "synthetic-glm-key", "cn", "").unwrap();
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
        write_config(&dir, "deepseek", &Config::default()).unwrap();
        assert!(connection_at(&dir, "deepseek").is_err());
        std::fs::write(dir.join("llm-glm.json"), "corrupt").unwrap();
        assert!(connection_at(&dir, "glm").is_err());
        std::fs::remove_dir_all(dir).unwrap();
    }
}
