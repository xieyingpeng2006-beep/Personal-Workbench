use serde::{Deserialize, Serialize};

use crate::quota::error::AppError;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, PartialOrd, Ord)]
#[serde(rename_all = "snake_case")]
pub enum ProviderId {
    Deepseek,
    Kimi,
    Glm,
    Qwen,
    Codex,
    Grok,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum LedgerProvider {
    Gemini,
    Custom,
}

impl LedgerProvider {
    pub fn parse(value: &str) -> Option<Self> {
        match value {
            "gemini" => Some(Self::Gemini),
            "custom" => Some(Self::Custom),
            _ => None,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Gemini => "gemini",
            Self::Custom => "custom",
        }
    }

    pub fn display_name(self) -> &'static str {
        match self {
            Self::Gemini => "Gemini",
            Self::Custom => "第三方 API",
        }
    }
}

pub const LEDGER_TOKEN_METRIC: &str = "usage.30d.total_tokens";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum AlertProvider {
    Remote(ProviderId),
    Ledger(LedgerProvider),
}

impl AlertProvider {
    pub fn parse(value: &str) -> Result<Self, AppError> {
        if let Some(provider) = LedgerProvider::parse(value) {
            return Ok(Self::Ledger(provider));
        }
        ProviderId::parse(value).map(Self::Remote)
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Remote(provider) => provider.as_str(),
            Self::Ledger(provider) => provider.as_str(),
        }
    }

    pub fn display_name(self) -> &'static str {
        match self {
            Self::Remote(provider) => provider.display_name(),
            Self::Ledger(provider) => provider.display_name(),
        }
    }
}

impl ProviderId {
    pub const ALL: [ProviderId; 6] = [
        ProviderId::Deepseek,
        ProviderId::Kimi,
        ProviderId::Glm,
        ProviderId::Qwen,
        ProviderId::Codex,
        ProviderId::Grok,
    ];

    pub fn parse(value: &str) -> Result<Self, AppError> {
        match value {
            "deepseek" => Ok(Self::Deepseek),
            "kimi" => Ok(Self::Kimi),
            "glm" => Ok(Self::Glm),
            "qwen" => Ok(Self::Qwen),
            "codex" => Ok(Self::Codex),
            "grok" => Ok(Self::Grok),
            _ => Err(AppError::new(
                "UNKNOWN_PROVIDER",
                format!("未知 Provider: {value}"),
            )),
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Deepseek => "deepseek",
            Self::Kimi => "kimi",
            Self::Glm => "glm",
            Self::Qwen => "qwen",
            Self::Codex => "codex",
            Self::Grok => "grok",
        }
    }

    pub fn display_name(self) -> &'static str {
        match self {
            Self::Deepseek => "DeepSeek",
            Self::Kimi => "Kimi",
            Self::Glm => "GLM",
            Self::Qwen => "Qwen",
            Self::Codex => "ChatGPT",
            Self::Grok => "Grok",
        }
    }

    pub fn kind(self) -> ProviderKind {
        match self {
            Self::Deepseek | Self::Kimi | Self::Glm | Self::Qwen => ProviderKind::ApiKey,
            Self::Codex | Self::Grok => ProviderKind::Cli,
        }
    }

    pub fn stores_api_key(self) -> bool {
        self.kind() == ProviderKind::ApiKey
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ProviderKind {
    ApiKey,
    Cli,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ProviderStatus {
    Ok,
    Warning,
    Error,
    Unauthorized,
    NotConfigured,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SnapshotSource {
    OfficialApi,
    Cli,
    CliAuth,
    LocalCache,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PlanInfo {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tier: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct MonetaryBalance {
    pub currency: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub available: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cash: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub granted: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub voucher: Option<f64>,
    /// Wallet balances omit this. Codex subscription credits use "credits"
    /// and must not drive wallet health, alerts, or balance history.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kind: Option<String>,
}

impl MonetaryBalance {
    pub fn counts_as_wallet(&self) -> bool {
        self.kind.as_deref() != Some("credits")
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct QuotaWindow {
    pub id: String,
    pub label: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub used_percent: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub remaining_percent: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub used: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub limit: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub window_minutes: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reset_at: Option<String>,
    /// 资源包计量单位：`"tokens"`（按量）或 `"times"`（按次）。
    /// 百分比型额度窗口（Codex/Grok 套餐、GLM Coding Plan 等）为 None。
    /// 旧快照 payload 没有该字段时反序列化为 None（`serde(default)`）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub unit: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ProviderError {
    pub code: String,
    pub message: String,
    pub retryable: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SubscriptionResets {
    pub available_count: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub expirations: Option<Vec<String>>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ProviderSnapshot {
    pub provider: ProviderId,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub account_id: Option<String>,
    pub display_name: String,
    pub status: ProviderStatus,
    pub source: SnapshotSource,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub plan: Option<PlanInfo>,
    pub monetary_balances: Vec<MonetaryBalance>,
    pub quota_windows: Vec<QuotaWindow>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub subscription_resets: Option<SubscriptionResets>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_updated: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<ProviderError>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub parser_version: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub debug_note: Option<String>,
}

#[cfg(test)]
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CredentialStatus {
    pub provider: ProviderId,
    pub credential_configured: bool,
    /// GLM only. Standard API key stays in credential_configured.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub coding_configured: Option<bool>,
    /// Qwen only. Aliyun account AccessKey, independent from the DashScope API key.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub account_configured: Option<bool>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Health {
    Normal,
    Warning,
    Critical,
    Error,
    Offline,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ProviderOverview {
    pub provider: ProviderId,
    pub display_name: String,
    pub kind: ProviderKind,
    pub credential_configured: bool,
    /// GLM only. Independent from the standard API key.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub coding_configured: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub coding_region: Option<crate::llm_providers::GlmRegion>,
    /// Qwen only. Independent from the DashScope API key.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub account_configured: Option<bool>,
    pub snapshot: ProviderSnapshot,
    pub health: Health,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AlertOperator {
    Lt,
    Lte,
    Gt,
    Gte,
}

impl AlertOperator {
    pub fn parse(value: &str) -> Result<Self, AppError> {
        match value {
            "lt" => Ok(Self::Lt),
            "lte" => Ok(Self::Lte),
            "gt" => Ok(Self::Gt),
            "gte" => Ok(Self::Gte),
            _ => Err(AppError::new(
                "UNKNOWN_OPERATOR",
                format!("未知比较符: {value}"),
            )),
        }
    }

    pub fn matches(self, value: f64, threshold: f64) -> bool {
        match self {
            Self::Lt => value < threshold,
            Self::Lte => value <= threshold,
            Self::Gt => value > threshold,
            Self::Gte => value >= threshold,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AlertRule {
    pub id: String,
    pub provider: AlertProvider,
    pub metric: String,
    pub operator: AlertOperator,
    pub threshold: f64,
    pub cooldown_minutes: u32,
    pub enabled: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AlertEvent {
    pub id: i64,
    pub rule_id: Option<String>,
    pub provider: AlertProvider,
    pub metric: String,
    pub message: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RangeSummary {
    pub label: String,
    pub delta: Option<f64>,
    pub spend: Option<f64>,
    pub average_daily_spend: Option<f64>,
    pub estimated_exhaustion: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct HistoryPoint {
    pub recorded_at: String,
    pub available: Option<f64>,
    pub currency: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct QuotaSummary {
    pub window_id: String,
    pub label: String,
    pub remaining_percent: Option<f64>,
    pub burn_percent_per_day: Option<f64>,
    pub reset_at: Option<String>,
    pub estimated_exhaustion: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct HistoryReport {
    pub provider: ProviderId,
    pub display_name: String,
    pub currency: Option<String>,
    pub day: RangeSummary,
    pub week: RangeSummary,
    pub month: RangeSummary,
    pub series: Vec<HistoryPoint>,
    pub quotas: Vec<QuotaSummary>,
}
