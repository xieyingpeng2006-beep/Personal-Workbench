mod aliyun_rpc;
mod codex;
mod common;
mod deepseek;
mod glm;
mod grok;
mod http;
mod kimi;
mod qwen;

use crate::llm_providers::GlmRegion;
use crate::quota::model::{ProviderId, ProviderSnapshot};

pub use codex::SystemCodex;
pub(crate) use codex::run_app_server as codex_app_server;
pub use common::{shell_snapshot, FetchOutcome};
pub use grok::SystemGrok;
pub use http::{HttpTransport, ReqwestTransport};

pub fn fetch_api(
    provider: ProviderId,
    transport: &dyn HttpTransport,
    api_key: &str,
    region: Option<&str>,
) -> FetchOutcome {
    match provider {
        ProviderId::Deepseek => deepseek::fetch(transport, api_key),
        ProviderId::Kimi => kimi::fetch(transport, api_key, region),
        ProviderId::Glm => glm::fetch(transport, Some((GlmRegion::Cn, api_key)), None),
        ProviderId::Qwen => fetch_qwen(transport, Some(api_key), None),
        ProviderId::Codex | ProviderId::Grok => common::fail_outcome(
            provider,
            crate::quota::model::SnapshotSource::Cli,
            crate::quota::model::ProviderStatus::Error,
            "CLI_CREDENTIAL_FORBIDDEN",
            "CLI Provider 不使用保存的 API Key",
            false,
            None,
            None,
            false,
            false,
            None,
        ),
    }
}

pub fn fetch_codex(
    transport: &dyn HttpTransport,
    cache: Option<&ProviderSnapshot>,
) -> FetchOutcome {
    codex::fetch(&SystemCodex, transport, cache)
}

pub fn fetch_grok(transport: &dyn HttpTransport) -> FetchOutcome {
    grok::fetch(&SystemGrok, transport)
}

pub fn fetch_glm(
    transport: &dyn HttpTransport,
    standard_key: Option<(GlmRegion, &str)>,
    coding_key: Option<(GlmRegion, &str)>,
) -> FetchOutcome {
    glm::fetch(transport, standard_key, coding_key)
}

pub fn fetch_qwen(
    transport: &dyn HttpTransport,
    api_key: Option<&str>,
    account: Option<(&str, &str)>,
) -> FetchOutcome {
    qwen::fetch(
        transport,
        qwen::QwenSecrets {
            api_key,
            access_key_id: account.map(|pair| pair.0),
            access_key_secret: account.map(|pair| pair.1),
        },
    )
}

pub fn common_not_configured(provider: ProviderId) -> FetchOutcome {
    let source = match provider.kind() {
        crate::quota::model::ProviderKind::ApiKey => {
            crate::quota::model::SnapshotSource::OfficialApi
        }
        crate::quota::model::ProviderKind::Cli => crate::quota::model::SnapshotSource::Cli,
    };
    common::fail_outcome(
        provider,
        source,
        crate::quota::model::ProviderStatus::NotConfigured,
        "NOT_CONFIGURED",
        "未配置 API Key",
        false,
        None,
        None,
        false,
        false,
        None,
    )
}

pub fn rejected_secret(provider: ProviderId) -> FetchOutcome {
    common::fail_outcome(
        provider,
        crate::quota::model::SnapshotSource::OfficialApi,
        crate::quota::model::ProviderStatus::Error,
        "SECRET_REJECTED",
        "响应里出现疑似凭据，已拒绝保存",
        false,
        None,
        None,
        false,
        false,
        None,
    )
}
