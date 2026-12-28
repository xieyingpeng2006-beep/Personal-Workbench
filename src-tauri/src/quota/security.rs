use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use base64::{engine::general_purpose::STANDARD, Engine};
use serde::{Deserialize, Serialize};
use zeroize::Zeroize;

use crate::llm_providers::GlmRegion;
use crate::quota::error::AppError;
#[cfg(test)]
use crate::quota::model::CredentialStatus;
use crate::quota::model::ProviderId;

const FILE_VERSION: u32 = 1;
const MAX_SECRET_BYTES: usize = 2048;
pub const GLM_CODING_SLOT: &str = "glm-coding";
pub const QWEN_ACCOUNT_SLOT: &str = "qwen-account";

#[derive(Debug, Clone)]
pub struct Vault {
    path: PathBuf,
    file: SecretFile,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SecretFile {
    version: u32,
    entries: BTreeMap<String, SecretEntry>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SecretEntry {
    blob: String,
    updated_at: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    region: Option<GlmRegion>,
}

impl Vault {
    pub fn open(path: &Path) -> Result<Self, AppError> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let file = if path.exists() {
            let raw = std::fs::read_to_string(path)?;
            serde_json::from_str(&raw)?
        } else {
            SecretFile {
                version: FILE_VERSION,
                entries: BTreeMap::new(),
            }
        };
        if file.version != FILE_VERSION {
            return Err(AppError::new(
                "VAULT_VERSION",
                format!("不支持的密钥库版本 {}", file.version),
            ));
        }
        Ok(Self {
            path: path.to_path_buf(),
            file,
        })
    }

    #[cfg(test)]
    pub fn is_configured(&self, provider: ProviderId) -> bool {
        self.file.entries.contains_key(provider.as_str())
    }

    #[cfg(test)]
    pub fn status(&self, provider: ProviderId) -> CredentialStatus {
        CredentialStatus {
            provider,
            credential_configured: provider.stores_api_key() && self.is_configured(provider),
            coding_configured: (provider == ProviderId::Glm)
                .then(|| self.is_configured_slot(GLM_CODING_SLOT)),
            account_configured: (provider == ProviderId::Qwen)
                .then(|| self.is_configured_slot(QWEN_ACCOUNT_SLOT)),
        }
    }

    #[cfg(test)]
    pub fn set(&mut self, provider: ProviderId, secret: &str) -> Result<(), AppError> {
        self.set_named(provider, None, secret)
    }

    #[cfg(test)]
    pub fn set_named(
        &mut self,
        provider: ProviderId,
        slot: Option<&str>,
        secret: &str,
    ) -> Result<(), AppError> {
        self.set_named_with_region(provider, slot, secret, None)
    }

    pub fn set_named_with_region(
        &mut self,
        provider: ProviderId,
        slot: Option<&str>,
        secret: &str,
        region: Option<GlmRegion>,
    ) -> Result<(), AppError> {
        let key = slot_key(provider, slot)?;
        let normalized = zeroize::Zeroizing::new(normalize_secret(&key, secret)?);
        self.store_secret(&key, &normalized, region)
    }

    pub fn delete_named(
        &mut self,
        provider: ProviderId,
        slot: Option<&str>,
    ) -> Result<(), AppError> {
        let key = slot_key(provider, slot)?;
        self.file.entries.remove(&key);
        self.persist()
    }

    pub fn is_configured_slot(&self, slot: &str) -> bool {
        self.file.entries.contains_key(slot)
    }

    pub fn reveal_slot(&self, slot: &str) -> Result<Vec<u8>, AppError> {
        self.reveal_key(slot, "尚未配置这把 API Key")
    }

    pub fn glm_coding_region(&self) -> GlmRegion {
        self.file
            .entries
            .get(GLM_CODING_SLOT)
            .and_then(|entry| entry.region)
            .unwrap_or_default()
    }

    fn store_secret(
        &mut self,
        key: &str,
        secret: &str,
        region: Option<GlmRegion>,
    ) -> Result<(), AppError> {
        let trimmed = secret.trim();
        if trimmed.is_empty() {
            return Err(AppError::new("EMPTY_SECRET", "API Key 不能为空"));
        }
        if trimmed.len() > MAX_SECRET_BYTES {
            return Err(AppError::new("SECRET_TOO_LARGE", "API Key 超出允许长度"));
        }
        let mut bytes = trimmed.as_bytes().to_vec();
        let protected = dpapi::protect(&bytes);
        bytes.zeroize();
        let protected = protected?;
        self.file.entries.insert(
            key.to_string(),
            SecretEntry {
                blob: STANDARD.encode(protected),
                region,
                updated_at: chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true),
            },
        );
        self.persist()
    }

    /// Decrypts a stored API key for an outbound provider request.
    /// This is intentionally not a Tauri command.
    #[cfg(test)]
    pub fn reveal_for_request(&self, provider: ProviderId) -> Result<Vec<u8>, AppError> {
        if !provider.stores_api_key() {
            return Err(AppError::new(
                "CLI_CREDENTIAL_FORBIDDEN",
                "CLI Token 不会被读取到应用密钥库",
            ));
        }
        self.reveal_key(
            provider.as_str(),
            &format!("{} 尚未配置 API Key", provider.display_name()),
        )
    }

    fn reveal_key(&self, key: &str, missing: &str) -> Result<Vec<u8>, AppError> {
        let entry = self
            .file
            .entries
            .get(key)
            .ok_or_else(|| AppError::new("NOT_CONFIGURED", missing))?;
        let blob = STANDARD
            .decode(entry.blob.as_bytes())
            .map_err(|_| AppError::new("VAULT_CORRUPT", "密钥库密文无法解码"))?;
        dpapi::unprotect(&blob)
    }

    fn persist(&self) -> Result<(), AppError> {
        let raw = serde_json::to_vec_pretty(&self.file)?;
        atomic_write(&self.path, &raw)
    }
}

fn atomic_write(path: &Path, bytes: &[u8]) -> Result<(), AppError> {
    crate::files::atomic_write(path, bytes)
        .map_err(|_| AppError::internal("密钥文件保存失败，旧凭据已保留"))
}

pub fn slot_key(provider: ProviderId, slot: Option<&str>) -> Result<String, AppError> {
    let slot = slot.map(str::trim).filter(|value| !value.is_empty());
    match (provider, slot) {
        (ProviderId::Glm, Some("coding")) => Ok(GLM_CODING_SLOT.to_string()),
        (ProviderId::Qwen, Some("account")) => Ok(QWEN_ACCOUNT_SLOT.to_string()),
        (provider, None | Some("standard")) if provider.stores_api_key() => {
            Ok(provider.as_str().to_string())
        }
        (provider, _) if !provider.stores_api_key() => Err(AppError::new(
            "CLI_CREDENTIAL_FORBIDDEN",
            "Codex / Grok 的登录凭据由 CLI 自己管理，用量中心不保存登录 Token",
        )),
        _ => Err(AppError::new("BAD_SLOT", "未知的凭据槽位")),
    }
}

fn normalize_secret(key: &str, secret: &str) -> Result<String, AppError> {
    if key != QWEN_ACCOUNT_SLOT {
        return Ok(secret.trim().to_string());
    }
    let Some((id, ak_secret)) = secret.split_once('\n') else {
        return Err(AppError::new(
            "BAD_SECRET",
            "阿里云 AccessKey 需要 ID 和 Secret",
        ));
    };
    let id = id.trim();
    let ak_secret = ak_secret.trim();
    if !valid_access_key_id(id) || !valid_access_key_secret(ak_secret) {
        return Err(AppError::new(
            "BAD_SECRET",
            "AccessKey ID 或 Secret 的格式不正确",
        ));
    }
    Ok(format!("{id}\n{ak_secret}"))
}

fn valid_access_key_id(value: &str) -> bool {
    let bytes = value.as_bytes();
    (8..=128).contains(&bytes.len()) && bytes.iter().all(|byte| byte.is_ascii_alphanumeric())
}

fn valid_access_key_secret(value: &str) -> bool {
    let bytes = value.as_bytes();
    (16..=128).contains(&bytes.len())
        && bytes.iter().all(|byte| {
            matches!(
                byte,
                b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'+' | b'/' | b'=' | b'_' | b'-'
            )
        })
}

#[cfg(windows)]
mod dpapi {
    use windows::Win32::Foundation::{LocalFree, HLOCAL};
    use windows::Win32::Security::Cryptography::{
        CryptProtectData, CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
    };

    use crate::quota::error::AppError;

    pub fn protect(plain: &[u8]) -> Result<Vec<u8>, AppError> {
        transform(plain, true)
    }

    pub fn unprotect(cipher: &[u8]) -> Result<Vec<u8>, AppError> {
        transform(cipher, false)
    }

    fn transform(input: &[u8], encrypt: bool) -> Result<Vec<u8>, AppError> {
        unsafe {
            let mut source = CRYPT_INTEGER_BLOB {
                cbData: u32::try_from(input.len())
                    .map_err(|_| AppError::new("SECRET_TOO_LARGE", "凭据超出 DPAPI 可处理长度"))?,
                pbData: input.as_ptr() as *mut u8,
            };
            let mut output = CRYPT_INTEGER_BLOB::default();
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
            if let Err(error) = result {
                return Err(AppError::new(
                    "DPAPI",
                    format!("Windows DPAPI 调用失败: {error}"),
                ));
            }
            if output.pbData.is_null() || output.cbData == 0 {
                return Err(AppError::new("DPAPI", "Windows DPAPI 返回空结果"));
            }
            let bytes = std::slice::from_raw_parts(output.pbData, output.cbData as usize).to_vec();
            std::ptr::write_bytes(output.pbData, 0, output.cbData as usize);
            let _ = LocalFree(Some(HLOCAL(output.pbData.cast())));
            let _ = &mut source;
            Ok(bytes)
        }
    }
}

#[cfg(target_os = "macos")]
mod dpapi {
    use crate::quota::error::AppError;

    pub fn protect(plain: &[u8]) -> Result<Vec<u8>, AppError> {
        crate::macos_keychain::protect(plain, true).map_err(|error| AppError::new("KEYCHAIN", error))
    }

    pub fn unprotect(cipher: &[u8]) -> Result<Vec<u8>, AppError> {
        crate::macos_keychain::protect(cipher, false).map_err(|error| AppError::new("KEYCHAIN", error))
    }
}

#[cfg(not(any(windows, target_os = "macos")))]
mod dpapi {
    use crate::quota::error::AppError;

    pub fn protect(_plain: &[u8]) -> Result<Vec<u8>, AppError> {
        Err(AppError::new("DPAPI", "DPAPI 只在 Windows 上可用"))
    }

    pub fn unprotect(_cipher: &[u8]) -> Result<Vec<u8>, AppError> {
        Err(AppError::new("DPAPI", "DPAPI 只在 Windows 上可用"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn status_json_never_names_a_secret_field() {
        let status = CredentialStatus {
            provider: ProviderId::Deepseek,
            credential_configured: true,
            coding_configured: None,
            account_configured: None,
        };
        let json = serde_json::to_string(&status).expect("json");
        assert!(json.contains("credentialConfigured"));
        assert!(!json.to_ascii_lowercase().contains("apikey"));
        assert!(!json.contains("secret"));
        assert!(!json.contains("token"));
    }

    #[cfg(windows)]
    #[test]
    fn dpapi_file_roundtrip_does_not_store_plaintext() {
        let dir = tempfile::tempdir().expect("temp dir");
        let path = dir.path().join("secrets.dat");
        let plaintext = "sk-unit-test-key-not-for-network";
        let mut vault = Vault::open(&path).expect("open");
        vault.set(ProviderId::Deepseek, plaintext).expect("set");

        let stored = std::fs::read(&path).expect("read secrets");
        assert!(
            !stored
                .windows(plaintext.len())
                .any(|window| window == plaintext.as_bytes()),
            "secrets.dat contains the plaintext API key"
        );

        let reloaded = Vault::open(&path).expect("reload");
        let revealed = reloaded
            .reveal_for_request(ProviderId::Deepseek)
            .expect("reveal");
        assert_eq!(revealed, plaintext.as_bytes());
        assert!(reloaded.status(ProviderId::Deepseek).credential_configured);
        assert!(!reloaded.status(ProviderId::Kimi).credential_configured);

        vault
            .set_named(ProviderId::Glm, None, "glm-standard-unit-key")
            .expect("standard");
        vault
            .set_named(ProviderId::Glm, Some("coding"), "glm-coding-unit-key")
            .expect("coding");
        let reloaded = Vault::open(&path).expect("reload glm");
        let standard = reloaded
            .reveal_for_request(ProviderId::Glm)
            .expect("standard reveal");
        let coding = reloaded
            .reveal_slot(GLM_CODING_SLOT)
            .expect("coding reveal");
        assert_eq!(standard, b"glm-standard-unit-key");
        assert_eq!(coding, b"glm-coding-unit-key");
        let mut again = Vault::open(&path).expect("reload delete");
        again
            .delete_named(ProviderId::Glm, Some("coding"))
            .expect("delete coding");
        assert!(again.is_configured(ProviderId::Glm));
        assert!(!again.is_configured_slot(GLM_CODING_SLOT));
        let status = again.status(ProviderId::Glm);
        assert!(status.credential_configured);
        assert_eq!(status.coding_configured, Some(false));
    }

    #[cfg(windows)]
    #[test]
    fn qwen_account_slot_rejects_malformed_pairs_and_hides_plaintext() {
        let dir = tempfile::tempdir().expect("temp dir");
        let path = dir.path().join("secrets.dat");
        let mut vault = Vault::open(&path).expect("open");
        let rejected = vault
            .set_named(ProviderId::Qwen, Some("account"), "bad id\nshort")
            .expect_err("malformed");
        assert_eq!(rejected.code, "BAD_SECRET");
        let id = "LTAIunittestkey1";
        let secret = "unittestsecretvalue1";
        vault
            .set_named(
                ProviderId::Qwen,
                Some("account"),
                &format!("{id}\n{secret}"),
            )
            .expect("account");
        let stored = std::fs::read(&path).expect("read");
        assert!(!stored
            .windows(id.len())
            .any(|window| window == id.as_bytes()));
        assert!(!stored
            .windows(secret.len())
            .any(|window| window == secret.as_bytes()));
        let revealed = vault.reveal_slot(QWEN_ACCOUNT_SLOT).expect("reveal");
        assert_eq!(revealed, format!("{id}\n{secret}").as_bytes());
        let status = vault.status(ProviderId::Qwen);
        assert_eq!(status.account_configured, Some(true));
        assert!(!status.credential_configured);
    }

    #[test]
    fn cli_tokens_cannot_be_stored() {
        let dir = tempfile::tempdir().expect("temp dir");
        let mut vault = Vault::open(&dir.path().join("secrets.dat")).expect("open");
        let error = vault
            .set(ProviderId::Codex, "oauth-access-token")
            .expect_err("codex token must be rejected");
        assert_eq!(error.code, "CLI_CREDENTIAL_FORBIDDEN");
        let error = vault
            .set(ProviderId::Grok, "oauth-access-token")
            .expect_err("grok token must be rejected");
        assert_eq!(error.code, "CLI_CREDENTIAL_FORBIDDEN");
        assert!(vault.set(ProviderId::Deepseek, "   ").is_err());
    }
}
